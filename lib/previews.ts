// SoundSage — 30-second previews
//
// The in-page player can play whole tracks only for listeners who have
// Spotify Premium and have allowed it (see lib/playback.ts). Everyone else —
// including visitors to the demo — hears a short preview clip instead.
//
// Spotify no longer hands preview clips to apps like this one, so they are
// looked up in two open catalogues, neither of which needs an API key:
//
//   1. Deezer — search by artist and title; if that finds nothing exact,
//      by the recording's ISRC (which Spotify still reports), which pins the
//      very same recording.
//   2. Apple's iTunes Search — a second opinion when Deezer has no clip.
//
// Only a track's title and artist names are ever sent. The clip itself is
// streamed by the listener's browser straight from the catalogue's CDN.
//
// Deezer's clip URLs are signed and expire after about fifteen minutes, so
// what is remembered long-term is *which* Deezer track matched; a fresh URL
// is fetched for it when the old one has lapsed.

import { db } from './db';
import { redis } from './redis';
import logger from './logger';
import { getAppAccessToken } from './spotify';
import { isSpotifyId } from './playback';
import { cleanTrackName } from '@/components/primitives';
import {
  pickPreview,
  previewExpiry,
  type PreviewCandidate,
  type PreviewTarget,
} from './preview-match';

export { pickPreview, previewExpiry, titleKey } from './preview-match';
export type { PreviewCandidate, PreviewTarget } from './preview-match';

// ─── Types ──────────────────────────────────────────────────────────────────

export type PreviewSource = 'deezer' | 'itunes';

export interface Preview {
  /** Direct audio URL (MP3 from Deezer, AAC from Apple). */
  url: string;
  source: PreviewSource;
  /** The track's page on the source catalogue, for attribution. */
  link: string | null;
  /** When `url` stops working (ms since epoch), or null if it doesn't expire. */
  expiresAt: number | null;
}

/** Search terms can't contain the quotes that delimit them. */
function term(text: string): string {
  return text.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

// ─── Catalogue clients ──────────────────────────────────────────────────────

const TIMEOUT_MS = 4_000;

async function getJson<T>(url: string, headers?: Record<string, string>): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', ...headers },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

interface DeezerTrack {
  id?: number;
  title?: string;
  duration?: number; // seconds
  preview?: string;
  link?: string;
  artist?: { name?: string };
  error?: unknown;
}

function fromDeezer(t: DeezerTrack): PreviewCandidate | null {
  if (!t || t.error || !t.id || !t.title) return null;
  return {
    title: t.title,
    artist: t.artist?.name ?? '',
    durationMs: t.duration ? t.duration * 1000 : null,
    previewUrl: t.preview ?? '',
    link: t.link ?? `https://www.deezer.com/track/${t.id}`,
    ref: String(t.id),
  };
}

// Deezer rations requests by IP address, and from a shared cloud address
// the ration is often already spent — it then answers every search with an
// error. Worth a line in the log (not one per lookup) so the reason previews
// are all coming from the second catalogue is on record.
let deezerNotedAt = 0;
function noteDeezerSilence(why: string): void {
  const now = Date.now();
  if (now - deezerNotedAt < 10 * 60_000) return;
  deezerNotedAt = now;
  logger.info({ why }, 'previews: Deezer did not answer; relying on the other catalogue');
}

/** Search results, or null when Deezer couldn't be asked (down, timed out, over quota). */
async function deezerSearch(query: string): Promise<PreviewCandidate[] | null> {
  const data = await getJson<{ data?: DeezerTrack[]; error?: unknown }>(
    `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=15`
  );
  if (!data || data.error || !Array.isArray(data.data)) {
    noteDeezerSilence(data?.error ? JSON.stringify(data.error).slice(0, 160) : 'no response');
    return null;
  }
  return data.data.map(fromDeezer).filter((c): c is PreviewCandidate => c !== null);
}

async function deezerTrack(ref: string): Promise<PreviewCandidate | null> {
  const data = await getJson<DeezerTrack>(`https://api.deezer.com/track/${encodeURIComponent(ref)}`);
  return data ? fromDeezer(data) : null;
}

/** The recording's ISRC, from Spotify's catalogue (an app token is enough). */
async function spotifyIsrc(trackId: string): Promise<string | null> {
  if (!isSpotifyId(trackId)) return null;
  try {
    const token = await getAppAccessToken();
    const data = await getJson<{ external_ids?: { isrc?: string } }>(
      `https://api.spotify.com/v1/tracks/${trackId}`,
      { Authorization: `Bearer ${token}` }
    );
    const isrc = data?.external_ids?.isrc;
    return isrc && /^[A-Za-z0-9-]{10,15}$/.test(isrc) ? isrc : null;
  } catch {
    return null;
  }
}

interface ITunesResult {
  trackName?: string;
  artistName?: string;
  trackTimeMillis?: number;
  previewUrl?: string;
  trackViewUrl?: string;
}

async function itunesSearch(query: string): Promise<PreviewCandidate[] | null> {
  const qs = new URLSearchParams({ term: query, media: 'music', entity: 'song', limit: '12' });
  const data = await getJson<{ results?: ITunesResult[] }>(`https://itunes.apple.com/search?${qs}`);
  if (!data || !Array.isArray(data.results)) return null;
  return data.results
    .filter((r) => r.trackName && r.previewUrl)
    .map((r) => ({
      title: r.trackName!,
      artist: r.artistName ?? '',
      durationMs: r.trackTimeMillis ?? null,
      previewUrl: r.previewUrl!,
      link: r.trackViewUrl ?? null,
    }));
}

// ─── Lookup ─────────────────────────────────────────────────────────────────

interface Found {
  candidate: PreviewCandidate;
  source: PreviewSource;
}

/**
 * Works through the catalogues in order; the first convincing match wins.
 * `definitive` is false when a catalogue couldn't be reached, so a miss
 * isn't mistaken for "this track has no preview anywhere".
 */
async function findPreview(
  trackId: string,
  target: PreviewTarget
): Promise<{ found: Found | null; definitive: boolean }> {
  const artist = term(target.artists[0] ?? '');
  const title = term(cleanTrackName(target.name));
  let definitive = true;
  const done = (candidate: PreviewCandidate, source: PreviewSource) => ({
    found: { candidate, source },
    definitive: true,
  });

  // 1. Deezer, asked precisely.
  if (artist && title) {
    const results = await deezerSearch(`artist:"${artist}" track:"${title}"`);
    if (!results) definitive = false;
    const hit = pickPreview(target, results ?? []);
    if (hit) return done(hit, 'deezer');
  }

  // 2. Deezer by ISRC — the same recording, whatever it is titled there.
  const isrc = await spotifyIsrc(trackId);
  if (isrc) {
    const exact = await deezerTrack(`isrc:${isrc}`);
    if (exact?.previewUrl) return done(exact, 'deezer');
  }

  // 3. Deezer, asked loosely — the precise form trips on names with
  //    punctuation ("P!nk", "AC/DC") and on titles Deezer words differently.
  const loose = term(`${target.artists[0] ?? ''} ${cleanTrackName(target.name)}`);
  if (loose) {
    const results = await deezerSearch(loose);
    if (!results) definitive = false;
    const hit = pickPreview(target, results ?? []);
    if (hit) return done(hit, 'deezer');

    // 4. Apple.
    const apple = await itunesSearch(loose);
    if (!apple) definitive = false;
    const appleHit = pickPreview(target, apple ?? []);
    if (appleHit) return done(appleHit, 'itunes');
  }

  return { found: null, definitive };
}

// What is remembered about a track between plays.
type StoredRef =
  | { source: 'deezer'; ref: string }
  | { source: 'none' }; // looked, found nothing — don't keep asking

const URL_KEY = (id: string) => `preview:url:v1:${id}`;
const REF_KEY = (id: string) => `preview:ref:v1:${id}`;
const REF_TTL = 30 * 24 * 3600;
const MISS_TTL = 3 * 24 * 3600;
const STATIC_URL_TTL = 7 * 24 * 3600;
/** Never hand out a URL with less than this left on it — a clip is 30 s long. */
const MIN_LIFE_MS = 90_000;

function toPreview(found: Found): Preview {
  return {
    url: found.candidate.previewUrl,
    source: found.source,
    link: found.candidate.link,
    expiresAt: previewExpiry(found.candidate.previewUrl),
  };
}

async function remember(trackId: string, preview: Preview): Promise<void> {
  const ttl = preview.expiresAt
    ? Math.floor((preview.expiresAt - Date.now() - MIN_LIFE_MS) / 1000)
    : STATIC_URL_TTL;
  if (ttl < 30) return;
  await redis.set(URL_KEY(trackId), JSON.stringify(preview), 'EX', ttl).catch(() => undefined);
}

/**
 * Finds a playable preview clip for a track in the catalogue.
 * Returns null when the track is unknown or no catalogue has a clip for it.
 *
 * `fresh` skips the remembered URL — the player sets it after a clip fails
 * to load, in case the URL lapsed early.
 */
export async function resolvePreview(
  trackId: string,
  options: { fresh?: boolean } = {}
): Promise<Preview | null> {
  if (!options.fresh) {
    const hit = await redis.get(URL_KEY(trackId)).catch(() => null);
    if (hit) {
      try {
        const preview = JSON.parse(hit) as Preview;
        if (!preview.expiresAt || preview.expiresAt - Date.now() > MIN_LIFE_MS) return preview;
      } catch {
        // fall through to a fresh lookup
      }
    }
  }

  // A match from an earlier play: just ask Deezer for a new signed URL.
  let stored: StoredRef | null = null;
  try {
    const raw = await redis.get(REF_KEY(trackId));
    stored = raw ? (JSON.parse(raw) as StoredRef) : null;
  } catch {
    stored = null;
  }
  if (stored?.source === 'none') return null;
  if (stored?.source === 'deezer') {
    const again = await deezerTrack(stored.ref);
    if (again?.previewUrl) {
      const preview = toPreview({ candidate: again, source: 'deezer' });
      await remember(trackId, preview);
      return preview;
    }
    // Deezer no longer has it (or is unreachable) — look again from scratch.
  }

  const track = await db.track.findUnique({
    where: { id: trackId },
    select: { name: true, artistNames: true, durationMs: true },
  });
  if (!track) return null;

  const target: PreviewTarget = {
    name: track.name,
    artists: track.artistNames,
    durationMs: track.durationMs && track.durationMs > 0 ? track.durationMs : null,
  };

  let found: Found | null;
  let definitive: boolean;
  try {
    ({ found, definitive } = await findPreview(trackId, target));
  } catch (err) {
    logger.warn({ trackId, err: String(err) }, 'Preview lookup failed');
    return null;
  }

  if (!found) {
    // Only remember the miss when every catalogue actually answered.
    if (definitive) {
      await redis
        .set(REF_KEY(trackId), JSON.stringify({ source: 'none' } satisfies StoredRef), 'EX', MISS_TTL)
        .catch(() => undefined);
    }
    return null;
  }

  if (found.source === 'deezer' && found.candidate.ref) {
    const ref: StoredRef = { source: 'deezer', ref: found.candidate.ref };
    await redis.set(REF_KEY(trackId), JSON.stringify(ref), 'EX', REF_TTL).catch(() => undefined);
  }
  const preview = toPreview(found);
  await remember(trackId, preview);
  return preview;
}
