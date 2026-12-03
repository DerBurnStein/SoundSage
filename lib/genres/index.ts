// SoundSage — artist genre lookup
//
// Spotify stopped returning `genres` on artist objects, and the Last.fm API
// this app used as a fallback now rejects the key outright, so genres come
// from open catalogues instead:
//
//   1. MusicBrainz — community tags on the artist, kept only when they are
//      in MusicBrainz's own genre vocabulary (vocabulary.json). That strips
//      the "british", "seen live", "1990s" noise without a second request.
//      Fine-grained ("art rock", "jazz rap", "city pop").
//   2. Deezer — the genre of the artist's albums. Coarse ("alternative",
//      "hip hop") but fast and almost always present; used when MusicBrainz
//      has nothing or is temporarily refusing requests.
//
// Neither needs an API key. MusicBrainz asks for at most one request per
// second per client and an identifying User-Agent; both are honoured here,
// with the pacing held in Redis so it applies across instances.

import { redis } from '../redis';
import logger from '../logger';
import vocabulary from './vocabulary.json';
import { normalizeName } from '../artist-ids';

export { normalizeName };

const GENRES = new Set<string>(vocabulary as string[]);

export interface GenreLookup {
  genres: string[];
  /**
   * True when the answer is final for now (found, or genuinely unknown).
   * False when a provider was unreachable and the lookup is worth retrying.
   */
  definitive: boolean;
  source: 'musicbrainz' | 'deezer' | 'none';
}

const MAX_GENRES = 5;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function userAgent(): string {
  // MusicBrainz requires clients to say who they are. The app's public URL
  // is the contact; nothing about any individual user is ever sent — only
  // the artist name being looked up.
  const site = process.env.NEXTAUTH_URL ?? 'https://soundsage.dev';
  return `SoundSage/1.0 ( ${site} )`;
}

// ─── MusicBrainz ────────────────────────────────────────────────────────────

interface MbTag {
  name: string;
  count: number;
}
interface MbArtist {
  name: string;
  score?: number;
  tags?: MbTag[];
  aliases?: { name: string }[];
}
interface MbSearchResponse {
  artists?: MbArtist[];
}

const MB_SLOT_KEY = 'musicbrainz:slot';
const MB_SPACING_MS = 1100;

// MusicBrainz answers 503 in bursts when it is busy or thinks a client is
// too eager. Hammering it with retries only prolongs that, so after two
// refusals in a row we stop asking for a while and let the fallback carry
// the load; lookups made meanwhile are marked non-definitive and retried.
const MB_COOLDOWN_KEY = 'musicbrainz:cooldown';
const MB_COOLDOWN_SECONDS = 90;
let mbConsecutiveFailures = 0;
let mbLocalCooldownUntil = 0;

async function musicBrainzCoolingDown(): Promise<boolean> {
  if (Date.now() < mbLocalCooldownUntil) return true;
  try {
    return (await redis.exists(MB_COOLDOWN_KEY)) === 1;
  } catch {
    return false;
  }
}

async function noteMusicBrainzResult(ok: boolean): Promise<void> {
  if (ok) {
    mbConsecutiveFailures = 0;
    return;
  }
  mbConsecutiveFailures++;
  if (mbConsecutiveFailures >= 2) {
    mbConsecutiveFailures = 0;
    mbLocalCooldownUntil = Date.now() + MB_COOLDOWN_SECONDS * 1000;
    await redis.set(MB_COOLDOWN_KEY, '1', 'EX', MB_COOLDOWN_SECONDS).catch(() => undefined);
    logger.info('genres: MusicBrainz is refusing requests — cooling down');
  }
}

/** Wait for this process's turn; one MusicBrainz request per ~second overall. */
async function acquireMusicBrainzSlot(): Promise<void> {
  for (let i = 0; i < 40; i++) {
    try {
      const ok = await redis.set(MB_SLOT_KEY, '1', 'PX', MB_SPACING_MS, 'NX');
      if (ok === 'OK') return;
    } catch {
      // Redis unavailable — fall back to a plain local delay.
      await sleep(MB_SPACING_MS);
      return;
    }
    await sleep(150);
  }
}

/**
 * Picks the genre tags out of a MusicBrainz tag list: only names in the
 * genre vocabulary, most-voted first. Exported for tests.
 */
export function genresFromTags(tags: MbTag[] | undefined): string[] {
  if (!tags) return [];
  return tags
    .map((t) => ({ name: t.name.toLowerCase().trim(), count: t.count }))
    .filter((t) => t.count > 0 && GENRES.has(t.name))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, MAX_GENRES)
    .map((t) => t.name);
}

/** Chooses the search hit that actually is the artist we asked about. */
export function pickArtistMatch(name: string, artists: MbArtist[]): MbArtist | null {
  const want = normalizeName(name);
  if (!want) return null;
  const exact = artists.filter(
    (a) =>
      normalizeName(a.name) === want ||
      (a.aliases ?? []).some((al) => normalizeName(al.name) === want)
  );
  // Several artists can share a name; the one with the most tag votes is
  // almost always the one people are listening to.
  const votes = (a: MbArtist) => (a.tags ?? []).reduce((s, t) => s + Math.max(0, t.count), 0);
  exact.sort((a, b) => votes(b) - votes(a) || (b.score ?? 0) - (a.score ?? 0));
  return exact[0] ?? null;
}

async function fromMusicBrainz(name: string): Promise<GenreLookup> {
  const query = `artist:"${name.replace(/["\\]/g, ' ')}"`;
  const url = `https://musicbrainz.org/ws/2/artist?fmt=json&limit=8&query=${encodeURIComponent(query)}`;

  if (await musicBrainzCoolingDown()) {
    return { genres: [], definitive: false, source: 'none' };
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    await acquireMusicBrainzSlot();
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { 'User-Agent': userAgent(), Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      continue;
    }
    // 503 is MusicBrainz's rate-limit answer; back off once and try again.
    if (res.status === 503 || res.status === 429) {
      await sleep(2200);
      continue;
    }
    if (!res.ok) break;

    const data = (await res.json().catch(() => null)) as MbSearchResponse | null;
    if (!data) break;
    await noteMusicBrainzResult(true);
    const match = pickArtistMatch(name, data.artists ?? []);
    return {
      genres: match ? genresFromTags(match.tags) : [],
      definitive: true,
      source: 'musicbrainz',
    };
  }
  await noteMusicBrainzResult(false);
  return { genres: [], definitive: false, source: 'none' };
}

// ─── Deezer ─────────────────────────────────────────────────────────────────

// Deezer's top-level genres, renamed to match the vocabulary used above.
const DEEZER_GENRES: Record<number, string> = {
  132: 'pop',
  116: 'hip hop',
  122: 'reggaeton',
  152: 'rock',
  113: 'dance',
  165: 'r&b',
  85: 'alternative rock',
  186: 'christian',
  106: 'electronic',
  466: 'folk',
  144: 'reggae',
  129: 'jazz',
  84: 'country',
  67: 'salsa',
  65: 'regional mexican',
  98: 'classical',
  173: 'soundtrack',
  464: 'metal',
  169: 'soul',
  2: 'afrobeats',
  16: 'asian pop',
  153: 'blues',
  75: 'mpb',
  71: 'cumbia',
  81: 'indian classical',
  95: 'children\'s music',
  197: 'latin',
};

interface DeezerArtistSearch {
  data?: { id: number; name: string; nb_fan?: number }[];
}
interface DeezerAlbums {
  data?: { genre_id?: number }[];
}

async function deezerGet<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const body = (await res.json()) as T & { error?: unknown };
    if (body && typeof body === 'object' && 'error' in body && body.error) return null;
    return body;
  } catch {
    return null;
  }
}

async function fromDeezer(name: string): Promise<GenreLookup> {
  const search = await deezerGet<DeezerArtistSearch>(
    `https://api.deezer.com/search/artist?limit=5&q=${encodeURIComponent(name)}`
  );
  if (!search) return { genres: [], definitive: false, source: 'none' };

  const want = normalizeName(name);
  const hit = (search.data ?? [])
    .filter((a) => normalizeName(a.name) === want)
    .sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0))[0];
  if (!hit) return { genres: [], definitive: true, source: 'deezer' };

  const albums = await deezerGet<DeezerAlbums>(
    `https://api.deezer.com/artist/${hit.id}/albums?limit=15`
  );
  if (!albums) return { genres: [], definitive: false, source: 'none' };

  const tally = new Map<string, number>();
  for (const al of albums.data ?? []) {
    const g = al.genre_id != null ? DEEZER_GENRES[al.genre_id] : undefined;
    if (g) tally.set(g, (tally.get(g) ?? 0) + 1);
  }
  // Album genres are noisy (one soundtrack credit shouldn't define an
  // artist): keep the clear leader, plus a runner-up only if it is close.
  const ranked = [...tally.entries()].sort((a, b) => b[1] - a[1]);
  const genres = ranked
    .filter(([, n], i) => i === 0 || (i === 1 && n >= ranked[0]![1] * 0.6))
    .map(([g]) => g);
  return { genres, definitive: true, source: 'deezer' };
}

// ─── Public lookup ──────────────────────────────────────────────────────────

/**
 * Best available genres for an artist name. Never throws; an unreachable
 * provider yields `definitive: false` so the caller can retry later.
 */
export async function lookupArtistGenres(name: string): Promise<GenreLookup> {
  const trimmed = name.trim();
  if (!trimmed) return { genres: [], definitive: true, source: 'none' };

  const mb = await fromMusicBrainz(trimmed).catch((err) => {
    logger.warn({ name: trimmed, err: String(err) }, 'genres: MusicBrainz lookup threw');
    return { genres: [], definitive: false, source: 'none' } as GenreLookup;
  });
  if (mb.genres.length > 0) return mb;

  const dz = await fromDeezer(trimmed).catch(() => ({
    genres: [],
    definitive: false,
    source: 'none',
  } as GenreLookup));

  if (dz.genres.length > 0) {
    // Coarse answer from the fallback. If MusicBrainz simply wasn't
    // reachable, leave the door open for a finer answer next time.
    return { genres: dz.genres, definitive: mb.definitive, source: 'deezer' };
  }
  return {
    genres: [],
    definitive: mb.definitive && dz.definitive,
    source: 'none',
  };
}
