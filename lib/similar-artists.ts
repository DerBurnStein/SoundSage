// SoundSage — who sounds like whom
//
// "Because you listen to X" needs a list of artists that X's listeners also
// play. Spotify no longer says, so two open sources are asked, in order:
//
//   1. Deezer — its "related artists" for X. One fast, well-kept list. But
//      Deezer rations requests by IP address, and on shared cloud addresses
//      (which is where this app runs in production) the ration is usually
//      spent by someone else, so it often doesn't answer at all.
//   2. ListenBrainz — artists that the same people listen to, worked out
//      from its users' listening sessions. It identifies artists by
//      MusicBrainz id, so the artist is first looked up in MusicBrainz by
//      name (once; the id is then remembered for months).
//
// Neither needs a key. Only an artist's name or id is ever sent.

import { redis } from './redis';
import logger from './logger';
import { normalizeName } from './artist-ids';
import { clientUserAgent, musicBrainzGet } from './musicbrainz';
import { pickArtistMatch } from './genres';

const TIMEOUT_MS = 4_000;

// ─── Deezer ─────────────────────────────────────────────────────────────────

interface DeezerArtist {
  id: number;
  name: string;
  nb_fan?: number;
}

// Once Deezer has refused, don't spend every later lookup finding out again.
let deezerQuietUntil = 0;
const DEEZER_QUIET_MS = 10 * 60_000;

async function deezer<T>(path: string): Promise<T | null> {
  let why = 'no answer';
  try {
    const res = await fetch(`https://api.deezer.com${path}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) {
      const body = (await res.json()) as T & { error?: { message?: string; code?: number } };
      if (!(body && typeof body === 'object' && 'error' in body && body.error)) return body;
      why = `error ${body.error?.code ?? ''} ${body.error?.message ?? ''}`.trim();
    } else {
      why = `HTTP ${res.status}`;
    }
  } catch (err) {
    why = String(err).slice(0, 120);
  }
  deezerQuietUntil = Date.now() + DEEZER_QUIET_MS;
  logger.info({ why }, 'similar artists: Deezer did not answer; using ListenBrainz for a while');
  return null;
}

/** Null when Deezer couldn't be asked; an empty list when it had nothing to say. */
async function fromDeezer(name: string): Promise<string[] | null> {
  if (Date.now() < deezerQuietUntil) return null;
  const search = await deezer<{ data?: DeezerArtist[] }>(`/search/artist?limit=5&q=${encodeURIComponent(name)}`);
  if (!search) return null;
  const want = normalizeName(name);
  const match = (search.data ?? [])
    .filter((a) => normalizeName(a.name) === want)
    .sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0))[0];
  if (!match) return [];
  const related = await deezer<{ data?: DeezerArtist[] }>(`/artist/${match.id}/related?limit=14`);
  if (!related) return null;
  return (related.data ?? []).map((a) => a.name).filter(Boolean);
}

// ─── ListenBrainz ───────────────────────────────────────────────────────────

const MBID_KEY = (name: string) => `mbid:artist:v1:${normalizeName(name)}`;
const MBID_TTL = 90 * 24 * 3600;
const MBID_MISS_TTL = 7 * 24 * 3600;

/** The artist's MusicBrainz id. `undefined` when MusicBrainz couldn't be asked. */
async function artistMbid(name: string): Promise<string | null | undefined> {
  const key = MBID_KEY(name);
  try {
    const hit = await redis.get(key);
    if (hit !== null) return hit || null; // '' remembers "not in MusicBrainz"
  } catch {
    // fall through to a lookup
  }
  const query = `artist:"${name.replace(/["\\]/g, ' ')}"`;
  const res = await musicBrainzGet<{ artists?: { id?: string; name: string; score?: number }[] }>(
    `/artist?fmt=json&limit=8&query=${encodeURIComponent(query)}`,
    3
  );
  if (!res.ok) return undefined;
  const match = pickArtistMatch(name, res.data.artists ?? []);
  const mbid = match?.id && /^[0-9a-f-]{36}$/i.test(match.id) ? match.id : null;
  await redis.set(key, mbid ?? '', 'EX', mbid ? MBID_TTL : MBID_MISS_TTL).catch(() => undefined);
  return mbid;
}

async function listenBrainz<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': clientUserAgent(), Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS + 2_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** Co-listening over ListenBrainz's whole history; the parameters are the ones its own site uses. */
const LB_ALGORITHM =
  'session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30';

/**
 * Names out of either of ListenBrainz's answers — a ranked list, or its
 * "radio" map of similar artist → recordings — minus the artist asked about.
 */
export function namesFromListenBrainz(body: unknown, seedName: string): string[] {
  const seed = normalizeName(seedName);
  const raw: unknown[] = Array.isArray(body)
    ? body.map((a) => (a as { name?: unknown })?.name)
    : body && typeof body === 'object'
      ? Object.values(body as Record<string, unknown>).map(
          (list) => (Array.isArray(list) ? (list[0] as { similar_artist_name?: unknown })?.similar_artist_name : null)
        )
      : [];
  const seen = new Set<string>([seed]);
  const names: string[] = [];
  for (const value of raw) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const key = normalizeName(value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    names.push(value.trim());
  }
  return names;
}

async function fromListenBrainz(name: string): Promise<string[] | null> {
  const mbid = await artistMbid(name);
  if (mbid === undefined) return null;
  if (mbid === null) return [];

  // The ranked list first; the radio endpoint (smaller, unranked, but part
  // of the stable API) if that one is unavailable.
  const ranked = await listenBrainz<unknown>(
    `https://labs.api.listenbrainz.org/similar-artists/json?artist_mbids=${mbid}&algorithm=${LB_ALGORITHM}`
  );
  if (Array.isArray(ranked)) return namesFromListenBrainz(ranked, name);
  const radio = await listenBrainz<unknown>(
    `https://api.listenbrainz.org/1/lb-radio/artist/${mbid}?mode=easy&max_similar_artists=16&max_recordings_per_artist=1&pop_begin=0&pop_end=100`
  );
  if (radio && typeof radio === 'object' && !('error' in radio)) return namesFromListenBrainz(radio, name);
  return null;
}

// ─── Public ─────────────────────────────────────────────────────────────────

/**
 * Artists that `name`'s listeners also play, best match first. Null when no
 * source could be asked (worth trying again later); an empty list when they
 * were asked and had nothing to say.
 */
export async function similarArtists(name: string): Promise<string[] | null> {
  const first = await fromDeezer(name).catch(() => null);
  if (first && first.length > 0) return first;
  const second = await fromListenBrainz(name).catch((err) => {
    logger.warn({ err: String(err) }, 'similar artists: ListenBrainz lookup threw');
    return null;
  });
  if (second) return second;
  // Deezer answered "nothing" and ListenBrainz couldn't be asked: that is an answer.
  return first;
}
