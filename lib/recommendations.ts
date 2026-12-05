// SoundSage — what else to listen to
//
// Spotify closed its recommendation and related-artist endpoints to apps
// like this one, so the Listen page's suggestions are worked out here, from
// two kinds of source:
//
//   • the listener's own almanac (getHistoryShelves) — things they loved and
//     drifted away from, and what they tend to put on at this hour. Fast,
//     and unlike anything a catalogue could suggest;
//   • open catalogues (getDiscoverShelves) — records by their favourite
//     artists that they have never played (Spotify's catalogue, with the
//     app's own token), and artists that fans of their favourites also play
//     (Deezer's related artists or ListenBrainz's similar artists — see
//     lib/similar-artists.ts — matched back to Spotify so every suggestion
//     can be played and linked like any other track). Slower, so it is
//     worked out at most twice a day per listener and remembered.
//
// Nothing about the listener is sent anywhere: the catalogues are asked
// about artists by name, never about a person.

import { db } from './db';
import { redis } from './redis';
import logger from './logger';
import { getAppAccessToken, spotifyTry } from './spotify';
import { upsertTracks, type TrackWrite } from './catalog-write';
import { getTopArtists } from './page-data';
import { parseRange } from './range';
import { isSpotifyId, seededRandom, shuffled } from './playback';
import { normalizeName } from './artist-ids';
import { titleKey } from './preview-match';
import { toLibraryTrack, trackFromSpotify, type SpPaging, type SpTrack } from './library-map';
import { similarArtists } from './similar-artists';
import { cleanAlbumName, cleanTrackName } from '@/components/primitives';
import {
  daypart,
  hourName,
  longAgo,
  rotate,
  spreadByArtist,
  tracksBy,
  unheardAlbums,
  yearOf,
  type CandidateAlbum,
  type RecAlbum,
  type RecShelf,
  type RecTrack,
} from './recommend-core';

export type { RecAlbum, RecShelf, RecTrack } from './recommend-core';

const DAY_MS = 86_400_000;
const SHELF_SIZE = 12;

// ─── Small helpers ──────────────────────────────────────────────────────────

/** The listener's calendar date and hour right now. */
function localClock(now: Date, tz: string): { date: string; hour: number } {
  try {
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now);
    const hour = Number(
      new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: tz }).format(now)
    );
    return { date, hour: Number.isFinite(hour) ? hour % 24 : now.getUTCHours() };
  } catch {
    return { date: now.toISOString().slice(0, 10), hour: now.getUTCHours() };
  }
}

async function cacheRead<T>(key: string): Promise<T | null> {
  try {
    const raw = await redis.get(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
const cacheWrite = (key: string, value: unknown, ttl: number) =>
  redis.set(key, JSON.stringify(value), 'EX', ttl).catch(() => undefined);

/** Resolves with `fallback` if `work` hasn't finished in time. */
function within<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    work.catch((err) => {
      logger.warn({ err: String(err) }, 'recommendations: a shelf failed');
      return fallback;
    }),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

/** Runs `worker` over `items`, a few at a time. */
async function pool<T, R>(items: T[], size: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await worker(items[i]!);
      }
    })
  );
  return out;
}

interface TrackRow {
  id: string;
  name: string;
  artistNames: string[];
  albumName: string | null;
  imageUrl: string | null;
  durationMs: number | null;
  plays: number;
  last_at: Date;
}

function toRecTrack(r: TrackRow, reason?: string): RecTrack {
  return {
    id: r.id,
    name: cleanTrackName(r.name),
    artist: r.artistNames.length > 0 ? r.artistNames.join(', ') : 'Unknown artist',
    album: r.albumName,
    imageUrl: r.imageUrl || null,
    durationMs: r.durationMs && r.durationMs > 0 ? r.durationMs : null,
    reason,
  };
}

const plays = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'play' : 'plays'}`;

// ─── From the listener's own almanac ────────────────────────────────────────

const HOUR_TITLES: Record<ReturnType<typeof daypart>, string> = {
  morning: 'Your morning regulars',
  afternoon: 'Your afternoon regulars',
  evening: 'Your evening regulars',
  'late-night': 'Your late-night regulars',
};

/** What they usually have on within an hour either side of now. */
async function hourShelf(userId: string, tz: string, now: Date, seed: string): Promise<RecShelf | null> {
  const { hour } = localClock(now, tz);
  const rows = await db.$queryRawUnsafe<TrackRow[]>(
    `WITH hits AS (
       SELECT e."trackId", COUNT(*)::int AS plays, MAX(e."playedAt") AS last_at
       FROM listening_events e
       WHERE e."userId" = $1
         AND ((EXTRACT(hour FROM (e."playedAt" AT TIME ZONE 'UTC' AT TIME ZONE $2))::int - $3 + 24) % 24)
             IN (23, 0, 1)
       GROUP BY e."trackId"
       HAVING COUNT(*) >= 3
     )
     SELECT t.id, t.name, t."artistNames", t."albumName", t."imageUrl", t."durationMs",
            h.plays, h.last_at
     FROM hits h
     JOIN tracks t ON t.id = h."trackId"
     ORDER BY h.plays DESC, t.id
     LIMIT 80`,
    userId,
    tz,
    hour
  );
  // Leave out what was on in the last couple of hours — that's not a suggestion.
  const recent = now.getTime() - 2 * 3_600_000;
  const candidates = spreadByArtist(
    rows.filter((r) => new Date(r.last_at).getTime() < recent).map((r) => toRecTrack(r, `${plays(r.plays)} around this hour`)),
    2
  );
  if (candidates.length < 4) return null;
  return {
    id: 'hour',
    kind: 'tracks',
    kicker: `By the clock · ${hourName(hour)}`,
    title: HOUR_TITLES[daypart(hour)],
    blurb: 'What your almanac says you tend to put on around this time of day.',
    tracks: rotate(candidates, 30, SHELF_SIZE, `${seed}:hour:${hour}`),
  };
}

/** Old favourites that have gone quiet. */
async function rediscoverShelf(userId: string, now: Date, seed: string): Promise<RecShelf | null> {
  const rows = await db.$queryRawUnsafe<TrackRow[]>(
    `SELECT t.id, t.name, t."artistNames", t."albumName", t."imageUrl", t."durationMs",
            COUNT(*)::int AS plays, MAX(e."playedAt") AS last_at
     FROM listening_events e
     JOIN tracks t ON t.id = e."trackId"
     WHERE e."userId" = $1
     GROUP BY t.id
     HAVING COUNT(*) >= 4 AND MAX(e."playedAt") < $2
     ORDER BY COUNT(*) DESC, t.id
     LIMIT 150`,
    userId,
    new Date(now.getTime() - 45 * DAY_MS)
  );
  const candidates = spreadByArtist(
    rows.map((r) => toRecTrack(r, `${plays(r.plays)} · ${longAgo(new Date(r.last_at), now)}`)),
    2
  );
  if (candidates.length < 4) return null;
  return {
    id: 'rediscover',
    kind: 'tracks',
    kicker: 'From your almanac',
    title: 'Back in rotation?',
    blurb: 'Songs you played often, then stopped. A different handful each day.',
    tracks: rotate(candidates, 48, SHELF_SIZE, `${seed}:rediscover`),
  };
}

interface AlbumRow {
  album_key: string;
  album_id: string | null;
  album_name: string;
  artist_name: string | null;
  image_url: string | null;
  plays: number;
  last_at: Date;
}

/** Albums they once played through and haven't returned to. */
async function albumsAgainShelf(userId: string, now: Date, seed: string): Promise<RecShelf | null> {
  const rows = await db.$queryRawUnsafe<AlbumRow[]>(
    `SELECT COALESCE(NULLIF(t."albumId", ''), 'name:' || lower(t."albumName")) AS album_key,
            MAX(NULLIF(t."albumId", '')) AS album_id,
            MAX(t."albumName") AS album_name,
            MODE() WITHIN GROUP (ORDER BY t."artistNames"[1]) AS artist_name,
            MAX(NULLIF(t."imageUrl", '')) AS image_url,
            COUNT(*)::int AS plays,
            MAX(e."playedAt") AS last_at
     FROM listening_events e
     JOIN tracks t ON t.id = e."trackId"
     WHERE e."userId" = $1 AND t."albumName" IS NOT NULL AND t."albumName" <> ''
     GROUP BY album_key
     HAVING COUNT(DISTINCT e."trackId") >= 3 AND COUNT(*) >= 8 AND MAX(e."playedAt") < $2
     ORDER BY plays DESC, album_key
     LIMIT 60`,
    userId,
    new Date(now.getTime() - 60 * DAY_MS)
  );
  const candidates = spreadByArtist(
    rows.map(
      (r): RecAlbum => ({
        id: r.album_id ?? r.album_key,
        name: cleanAlbumName(r.album_name),
        artist: r.artist_name ?? 'Unknown artist',
        imageUrl: r.image_url,
        reason: `${plays(r.plays)} · ${longAgo(new Date(r.last_at), now)}`,
        source: 'history',
      })
    ),
    1
  );
  if (candidates.length < 3) return null;
  return {
    id: 'albums-again',
    kind: 'albums',
    kicker: 'From your almanac',
    title: 'Albums worth another spin',
    blurb: 'Records you once played through and haven’t returned to.',
    albums: rotate(candidates, 24, 10, `${seed}:albums`),
  };
}

/**
 * Suggestions drawn from the listener's own history. Cheap (three queries),
 * and remembered for a quarter of an hour so paging around the site doesn't
 * repeat them.
 */
export async function getHistoryShelves(userId: string, tz: string, now: Date = new Date()): Promise<RecShelf[]> {
  const { date, hour } = localClock(now, tz);
  const key = `listen:recs:history:v1:${userId}:${date}:${hour}`;
  const hit = await cacheRead<RecShelf[]>(key);
  if (hit) return hit;

  const seed = `${userId}:${date}`;
  const settled = await Promise.all([
    within(hourShelf(userId, tz, now, seed), 8000, null),
    within(rediscoverShelf(userId, now, seed), 8000, null),
    within(albumsAgainShelf(userId, now, seed), 8000, null),
  ]);
  const shelves = settled.filter((s): s is RecShelf => s !== null);
  await cacheWrite(key, shelves, 900);
  return shelves;
}

// ─── From the catalogues ────────────────────────────────────────────────────

interface Seed {
  id: string;
  name: string;
}

interface SpAlbumSimple {
  id?: string;
  name?: string;
  album_type?: string;
  total_tracks?: number;
  release_date?: string;
  images?: { url: string; width?: number | null }[];
  artists?: { name?: string }[];
}

/** Albums by the listener's favourite artists that they have never played. */
async function unheardShelf(userId: string, seeds: Seed[], token: string, seed: string): Promise<RecShelf | null> {
  const played = await db.$queryRawUnsafe<{ id: string | null; name: string | null }[]>(
    `SELECT DISTINCT t."albumId" AS id, t."albumName" AS name
     FROM listening_events e
     JOIN tracks t ON t.id = e."trackId"
     WHERE e."userId" = $1 AND t."albumName" IS NOT NULL AND t."albumName" <> ''`,
    userId
  );
  const playedIds = new Set(played.map((p) => p.id).filter((id): id is string => !!id));
  const playedTitles = new Set(played.map((p) => titleKey(p.name ?? '')).filter(Boolean));

  const perArtist = await pool(seeds.slice(0, 6), 3, async (artist) => {
    const res = await spotifyTry<SpPaging<SpAlbumSimple>>(
      `/artists/${artist.id}/albums?include_groups=album&limit=10`,
      token,
      5000
    );
    const want = normalizeName(artist.name);
    const candidates: CandidateAlbum[] = (res.data?.items ?? [])
      .filter((a): a is SpAlbumSimple => !!a && !!a.id && !!a.name)
      // Their own records only — not a soundtrack or compilation they are
      // merely credited on.
      .filter((a) => normalizeName(a.artists?.[0]?.name ?? '') === want)
      .map((a) => ({
        id: a.id!,
        name: a.name!,
        artist: a.artists?.[0]?.name ?? artist.name,
        imageUrl: a.images?.[0]?.url ?? null,
        albumType: a.album_type ?? null,
        releaseDate: a.release_date ?? null,
        totalTracks: a.total_tracks ?? null,
      }));
    const fresh = unheardAlbums(candidates, playedIds, playedTitles);
    return shuffled(fresh, seededRandom(`${seed}:unheard:${artist.id}`)).slice(0, 2);
  });

  // Deal them out one artist at a time so the shelf alternates.
  const albums: RecAlbum[] = [];
  for (let round = 0; round < 2; round++) {
    for (const list of perArtist) {
      const album = list[round];
      if (!album) continue;
      const year = yearOf(album.releaseDate);
      albums.push({
        id: album.id,
        name: cleanAlbumName(album.name),
        artist: album.artist,
        imageUrl: album.imageUrl,
        reason: year ? `${year} · never played` : 'never played',
        source: 'spotify',
      });
    }
  }
  if (albums.length < 3) return null;
  return {
    id: 'unheard',
    kind: 'albums',
    kicker: 'From artists you love',
    title: 'Records you haven’t played',
    blurb: 'Albums by your most-played artists that have never come up in your almanac.',
    albums: albums.slice(0, 10),
  };
}

/** A couple of tracks by `artistName`, as Spotify tracks. */
async function tracksOf(artistName: string, token: string): Promise<TrackWrite[]> {
  const q = `artist:"${artistName.replace(/["\\]/g, ' ')}"`;
  const res = await spotifyTry<{ tracks?: SpPaging<SpTrack> }>(
    `/search?q=${encodeURIComponent(q)}&type=track&limit=6`,
    token,
    5000
  );
  const writes = (res.data?.tracks?.items ?? [])
    .map((t) => trackFromSpotify(t))
    .filter((t): t is TrackWrite => t !== null);
  return tracksBy(artistName, writes, 2);
}

interface NeighbourResult {
  shelves: RecShelf[];
  /** False when no source of similar artists could be reached for any seed — worth retrying soon. */
  asked: boolean;
}

/** "Because you listen to …": artists near a favourite that the listener has never played. */
async function neighbourShelves(
  userId: string,
  seeds: Seed[],
  token: string,
  seed: string
): Promise<NeighbourResult> {
  const known = await db.$queryRawUnsafe<{ name: string }[]>(
    `SELECT DISTINCT u.name
     FROM listening_events e
     JOIN tracks t ON t.id = e."trackId"
     CROSS JOIN LATERAL UNNEST(t."artistNames") AS u(name)
     WHERE e."userId" = $1 AND u.name IS NOT NULL`,
    userId
  );
  const knownNames = new Set(known.map((k) => normalizeName(k.name)).filter(Boolean));

  // A different few favourites each day, so the shelves don't calcify.
  const picked = shuffled(seeds.slice(0, 8), seededRandom(`${seed}:neighbours`)).slice(0, 3);
  const claimed = new Set<string>();
  let asked = false;

  const built = await Promise.all(
    picked.map(async (artist): Promise<RecShelf | null> => {
      const related = await similarArtists(artist.name);
      if (related === null) return null;
      asked = true;

      const strangers: string[] = [];
      for (const name of related) {
        const key = normalizeName(name);
        if (!key || knownNames.has(key) || claimed.has(key)) continue;
        claimed.add(key);
        strangers.push(name);
        if (strangers.length === 6) break;
      }
      if (strangers.length < 2) return null;

      const found = (await pool(strangers, 3, (name) => tracksOf(name, token))).flat();
      if (found.length < 4) return null;
      await upsertTracks(found).catch((err) =>
        logger.warn({ err: String(err) }, 'recommendations: could not store suggested tracks')
      );

      // One track from each artist first, then the seconds.
      const firsts: TrackWrite[] = [];
      const seconds: TrackWrite[] = [];
      const seenArtist = new Set<string>();
      for (const t of found) {
        const key = normalizeName(t.artistNames[0] ?? '');
        if (seenArtist.has(key)) seconds.push(t);
        else {
          seenArtist.add(key);
          firsts.push(t);
        }
      }
      return {
        id: `neighbours:${artist.id}`,
        kind: 'tracks',
        kicker: 'New to you',
        title: `Because you listen to ${artist.name}`,
        blurb: `Artists that ${artist.name}’s listeners also play. None of them are in your almanac yet.`,
        tracks: [...firsts, ...seconds].slice(0, SHELF_SIZE).map((w) => {
          const { addedAt: _addedAt, ...track } = toLibraryTrack(w);
          return track;
        }),
      };
    })
  );

  return { shelves: built.filter((s): s is RecShelf => s !== null).slice(0, 2), asked };
}

const DISCOVER_TTL = 12 * 3600;
const DISCOVER_RETRY_TTL = 30 * 60;

/**
 * Suggestions that need the outside world: unplayed records by favourite
 * artists, and artists adjacent to them. Takes a few seconds the first time
 * each day; remembered after that.
 */
export async function getDiscoverShelves(userId: string, tz: string, now: Date = new Date()): Promise<RecShelf[]> {
  const { date } = localClock(now, tz);
  const key = `listen:recs:discover:v1:${userId}:${date}`;
  const hit = await cacheRead<RecShelf[]>(key);
  if (hit) return hit;

  // Who they have been playing lately; all-time when "lately" is too thin.
  let top = (await getTopArtists(userId, parseRange('6m'), 10)).artists;
  if (top.length < 4) top = (await getTopArtists(userId, parseRange('all'), 10)).artists;
  const seeds: Seed[] = top.filter((a) => isSpotifyId(a.id) && a.name).map((a) => ({ id: a.id, name: a.name }));
  if (seeds.length === 0) return [];

  let token: string;
  try {
    token = await getAppAccessToken();
  } catch (err) {
    logger.warn({ err: String(err) }, 'recommendations: no app token');
    return [];
  }

  const seed = `${userId}:${date}`;
  const [neighbours, unheard] = await Promise.all([
    // Generous: the first time, each favourite may need looking up in
    // MusicBrainz, which answers one request a second.
    within(neighbourShelves(userId, seeds, token, seed), 20_000, { shelves: [], asked: false }),
    within(unheardShelf(userId, seeds, token, seed), 9_000, null),
  ]);

  // Interleave: a shelf of strangers, the unplayed records, then the other strangers.
  const shelves: RecShelf[] = [];
  if (neighbours.shelves[0]) shelves.push(neighbours.shelves[0]);
  if (unheard) shelves.push(unheard);
  if (neighbours.shelves[1]) shelves.push(neighbours.shelves[1]);

  const complete = neighbours.asked && unheard !== null;
  await cacheWrite(key, shelves, complete ? DISCOVER_TTL : DISCOVER_RETRY_TTL);
  return shelves;
}
