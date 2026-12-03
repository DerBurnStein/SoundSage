// SoundSage — library enrichment
//
// Everything the dashboard needs beyond "a track was played at a time":
// artist genres, artist portraits, album artwork and track durations. None
// of it arrives with the plays themselves any more — Spotify's listening
// endpoints return artists without genres, and history imports carry only
// names — so it is filled in afterwards, in small time-boxed batches.
//
// The work is deliberately resumable rather than one long background job.
// Cloud Run only gives a container CPU while it is answering a request, so
// "fire and forget" work stalls the moment the response is sent. Instead:
//
//   • the browser calls POST /api/enrich in a loop while there is work left
//     for the signed-in user (each call does one ~20s batch), and
//   • the 15-minute sync cron runs a batch for everyone, so libraries keep
//     filling in even when nobody has the page open.
//
// Phases, in priority order:
//   A. make sure every artist referenced by a played track has a row;
//   B. resolve placeholder artists created by history imports to their real
//      Spotify ids (one track lookup settles an artist everywhere);
//   C. look up genres for artists that have none (MusicBrainz → Deezer);
//   D. fetch missing artist portraits;
//   E. fetch missing artwork / durations for tracks.
// Most-played first throughout, so the charts people look at fill in first.

import { db } from './db';
import { redis } from './redis';
import { invalidatePrefix } from './cache';
import { lookupArtistGenres } from './genres';
import { PLACEHOLDER_ARTIST_PREFIX, placeholderArtistId } from './artist-ids';
import {
  getAppAccessToken,
  spotifyGet,
  SpotifyRateLimitError,
  type SpotifyTrackDetails,
  type SpotifyArtistDetails,
} from './spotify';
import logger from './logger';

export interface EnrichmentResult {
  /** Artists whose genres were settled in this batch. */
  genres: number;
  /** Placeholder artists resolved to real Spotify artists. */
  artistsResolved: number;
  /** Artist portraits fetched. */
  artistImages: number;
  /** Tracks whose artwork / duration were fetched. */
  tracks: number;
  /** Rough count of items still waiting, so callers know whether to continue. */
  remaining: number;
  /** How many items this batch actually settled — zero means "stop asking". */
  progress: number;
}

interface EnrichOptions {
  /** Limit the work to one user's library. Omit to work across everyone's. */
  userId?: string;
  /** Wall-clock budget for this batch. */
  budgetMs?: number;
}

export async function enrichLibrary(options: EnrichOptions = {}): Promise<EnrichmentResult> {
  const { userId } = options;
  const deadline = Date.now() + (options.budgetMs ?? 20_000);

  await ensureArtistRows(userId).catch((err) =>
    logger.warn({ userId, err: String(err) }, 'enrich: ensureArtistRows failed')
  );

  // Spotify work and genre work talk to different services, so run the two
  // lanes side by side; each lane is sequential internally.
  const [spotify, genres] = await Promise.all([
    runSpotifyLane(userId, deadline),
    runGenreLane(userId, deadline),
  ]);

  const remaining = await countRemaining(userId).catch(() => 0);
  const changed = genres + spotify.artistsResolved + spotify.artistImages + spotify.tracks;
  const result: EnrichmentResult = { ...spotify, genres, remaining, progress: changed };

  if (changed > 0) {
    // Genre charts, artist lists and artwork are all cached under stats:*.
    if (userId) {
      await invalidatePrefix(`stats:${userId}:`);
    } else {
      await invalidatePrefix('stats:');
    }
    logger.info({ userId: userId ?? 'all', ...result }, 'enrich: batch complete');
  }
  return result;
}

// ─── Phase A: artist rows ───────────────────────────────────────────────────

/**
 * Inserts an Artist row for every (id, name) pair on tracks that have been
 * played, so genre lookups and portraits have somewhere to land.
 */
export async function ensureArtistRows(userId?: string): Promise<number> {
  const scope = userId
    ? `AND t.id IN (SELECT DISTINCT "trackId" FROM listening_events WHERE "userId" = $1)`
    : `AND t.id IN (SELECT DISTINCT "trackId" FROM listening_events)`;
  const sql = `
    INSERT INTO artists (id, name, genres, "genresSynced", "updatedAt")
    SELECT DISTINCT ON (u.artist_id) u.artist_id, u.artist_name, '{}'::text[], false, now()
    FROM tracks t
    CROSS JOIN LATERAL UNNEST(t."artistIds", t."artistNames") AS u(artist_id, artist_name)
    WHERE u.artist_id IS NOT NULL AND u.artist_id <> ''
      AND u.artist_name IS NOT NULL AND u.artist_name <> ''
      ${scope}
    ON CONFLICT (id) DO NOTHING`;
  const inserted = userId
    ? await db.$executeRawUnsafe(sql, userId)
    : await db.$executeRawUnsafe(sql);
  return Number(inserted);
}

// ─── Shared helpers ─────────────────────────────────────────────────────────

/** SQL fragment restricting artist ids to those a user has played. */
function playedArtistsCte(userId?: string): string {
  const where = userId ? `WHERE e."userId" = $1` : '';
  return `
    played AS (
      SELECT u.artist_id, COUNT(*)::int AS plays
      FROM listening_events e
      JOIN tracks t ON t.id = e."trackId"
      CROSS JOIN LATERAL UNNEST(t."artistIds") AS u(artist_id)
      ${where}
      GROUP BY u.artist_id
    )`;
}

// Enrichment shares the app's Spotify allowance with the sync that keeps
// everyone's history current, and the sync matters more. Cap enrichment at
// a fraction of the per-minute allowance so a large import can never push
// a user's sync into a rate-limit failure.
const ENRICH_CALLS_KEY = 'spotify:enrich_calls';
const ENRICH_CALLS_PER_MINUTE = 90;

class EnrichBudgetExhausted extends Error {}

async function spendSpotifyCall(): Promise<void> {
  try {
    const count = await redis.incr(ENRICH_CALLS_KEY);
    if (count === 1) await redis.expire(ENRICH_CALLS_KEY, 60);
    if (count > ENRICH_CALLS_PER_MINUTE) throw new EnrichBudgetExhausted();
  } catch (err) {
    if (err instanceof EnrichBudgetExhausted) throw err;
    // Redis unavailable: carry on; spotifyGet has its own guard.
  }
}

async function catalogueGet<T>(path: string, token: string): Promise<T | null> {
  await spendSpotifyCall();
  try {
    return await spotifyGet<T>(path, token);
  } catch (err) {
    if (err instanceof SpotifyRateLimitError) throw err;
    return null; // 404 / transient — treated as "not available"
  }
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  deadline: number,
  worker: (item: T) => Promise<boolean>
): Promise<number> {
  let done = 0;
  let index = 0;
  let stopped = false;
  async function next(): Promise<void> {
    while (!stopped && index < items.length && Date.now() < deadline) {
      const item = items[index++]!;
      try {
        if (await worker(item)) done++;
      } catch (err) {
        if (err instanceof SpotifyRateLimitError || err instanceof EnrichBudgetExhausted) {
          stopped = true; // let the window clear; a later batch resumes
          return;
        }
        // One bad item must not sink the batch.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, next));
  return done;
}

// ─── Lane 1: Spotify (phases B, D, E) ───────────────────────────────────────

async function runSpotifyLane(
  userId: string | undefined,
  deadline: number
): Promise<Pick<EnrichmentResult, 'artistsResolved' | 'artistImages' | 'tracks'>> {
  const out = { artistsResolved: 0, artistImages: 0, tracks: 0 };

  let token: string;
  try {
    // Catalogue lookups don't need a user's permission, so the app's own
    // token is used. That also lets the cron enrich without anyone online.
    token = await getAppAccessToken();
  } catch (err) {
    logger.warn({ err: String(err) }, 'enrich: no Spotify app token; skipping Spotify lane');
    return out;
  }

  out.artistsResolved = await resolvePlaceholderArtists(userId, token, deadline);
  if (Date.now() < deadline) out.artistImages = await fillArtistImages(userId, token, deadline);
  if (Date.now() < deadline) out.tracks = await fillTrackMetadata(userId, token, deadline);
  return out;
}

async function writeTrack(t: SpotifyTrackDetails): Promise<void> {
  await db.track.update({
    where: { id: t.id },
    data: {
      name: t.name,
      artistNames: t.artists.map((a) => a.name),
      artistIds: t.artists.map((a) => a.id),
      albumName: t.album?.name ?? null,
      albumId: t.album?.id ?? null,
      imageUrl: t.album?.images?.[0]?.url ?? null,
      durationMs: t.duration_ms,
    },
  });
  await db.artist.createMany({
    data: t.artists.map((a) => ({ id: a.id, name: a.name })),
    skipDuplicates: true,
  });
}

/** '' / 0 mean "looked this up; Spotify has nothing" — never retried. */
async function markTrackUnavailable(trackId: string): Promise<void> {
  await db.$executeRawUnsafe(
    `UPDATE tracks
     SET "imageUrl" = COALESCE("imageUrl", ''),
         "durationMs" = COALESCE("durationMs", 0),
         "updatedAt" = now()
     WHERE id = $1`,
    trackId
  );
}

/**
 * Phase B. History imports know an artist only by name, so they file plays
 * under a placeholder id. Looking up a single track by that artist reveals
 * the real id, which is then swapped in on every track that used the
 * placeholder — so one request settles the artist across the library.
 */
async function resolvePlaceholderArtists(
  userId: string | undefined,
  token: string,
  deadline: number
): Promise<number> {
  // One candidate track per placeholder: its most-played track that hasn't
  // already been found missing from Spotify ('' marks "looked, not there").
  const scope = userId ? `AND e."userId" = $1` : '';
  const sql = `
    SELECT placeholder, track_id FROM (
      SELECT DISTINCT ON (c.placeholder) c.placeholder, c.track_id, c.artist_plays
      FROM (
        SELECT u.artist_id AS placeholder, t.id AS track_id,
               COUNT(*) AS plays,
               SUM(COUNT(*)) OVER (PARTITION BY u.artist_id) AS artist_plays
        FROM listening_events e
        JOIN tracks t ON t.id = e."trackId"
        CROSS JOIN LATERAL UNNEST(t."artistIds") AS u(artist_id)
        WHERE u.artist_id LIKE '${PLACEHOLDER_ARTIST_PREFIX}%'
          AND t."imageUrl" IS DISTINCT FROM '' ${scope}
        GROUP BY u.artist_id, t.id
      ) c
      ORDER BY c.placeholder, c.plays DESC
    ) best
    ORDER BY artist_plays DESC
    LIMIT 200`;
  const rows = userId
    ? await db.$queryRawUnsafe<{ placeholder: string; track_id: string }[]>(sql, userId)
    : await db.$queryRawUnsafe<{ placeholder: string; track_id: string }[]>(sql);
  if (rows.length === 0) return 0;

  return runPool(rows, 3, deadline, async ({ placeholder, track_id }) => {
    const track = await catalogueGet<SpotifyTrackDetails>(`/tracks/${track_id}`, token);
    if (!track) {
      // Gone from Spotify. Mark it as looked-at so the next batch tries a
      // different track by the same artist instead of looping on this one.
      await markTrackUnavailable(track_id);
      return false;
    }
    await writeTrack(track);

    // Which of the track's artists is the one the placeholder stood for?
    const real =
      track.artists.find((a) => placeholderArtistId(a.name) === placeholder) ?? track.artists[0];
    if (!real) return false;

    await db.$executeRawUnsafe(
      `UPDATE tracks
       SET "artistIds" = array_replace("artistIds", $1, $2), "updatedAt" = now()
       WHERE $1 = ANY("artistIds")`,
      placeholder,
      real.id
    );
    // Carry over genres already found under the placeholder so the lookup
    // isn't repeated for the real row.
    await db.$executeRawUnsafe(
      `UPDATE artists a
       SET genres = p.genres, "genresSynced" = true, "updatedAt" = now()
       FROM artists p
       WHERE p.id = $1 AND a.id = $2 AND p."genresSynced" = true AND a."genresSynced" = false`,
      placeholder,
      real.id
    );
    return true;
  });
}

/** Phase D. Portraits for real (non-placeholder) artists that lack one. */
async function fillArtistImages(
  userId: string | undefined,
  token: string,
  deadline: number
): Promise<number> {
  const sql = `
    WITH ${playedArtistsCte(userId)}
    SELECT a.id
    FROM artists a
    JOIN played p ON p.artist_id = a.id
    WHERE a."imageUrl" IS NULL AND a.id NOT LIKE '${PLACEHOLDER_ARTIST_PREFIX}%'
    ORDER BY p.plays DESC
    LIMIT 120`;
  const rows = userId
    ? await db.$queryRawUnsafe<{ id: string }[]>(sql, userId)
    : await db.$queryRawUnsafe<{ id: string }[]>(sql);
  if (rows.length === 0) return 0;

  return runPool(rows, 3, deadline, async ({ id }) => {
    const artist = await catalogueGet<SpotifyArtistDetails>(`/artists/${id}`, token);
    // An empty string marks "looked, nothing there" so the row isn't retried
    // on every batch; readers treat '' the same as null.
    const imageUrl = artist?.images?.[0]?.url ?? '';
    await db.artist.update({ where: { id }, data: { imageUrl } });
    return imageUrl !== '';
  });
}

/** Phase E. Artwork, album and duration for tracks that arrived bare. */
async function fillTrackMetadata(
  userId: string | undefined,
  token: string,
  deadline: number
): Promise<number> {
  const scope = userId ? `WHERE e."userId" = $1` : '';
  const sql = `
    SELECT t.id
    FROM tracks t
    JOIN (
      SELECT e."trackId", COUNT(*)::int AS plays
      FROM listening_events e ${scope}
      GROUP BY e."trackId"
    ) p ON p."trackId" = t.id
    WHERE (t."imageUrl" IS NULL OR t."durationMs" IS NULL)
      AND t.id NOT LIKE 'seed\\_%'
    ORDER BY p.plays DESC
    LIMIT 150`;
  const rows = userId
    ? await db.$queryRawUnsafe<{ id: string }[]>(sql, userId)
    : await db.$queryRawUnsafe<{ id: string }[]>(sql);
  if (rows.length === 0) return 0;

  return runPool(rows, 3, deadline, async ({ id }) => {
    const track = await catalogueGet<SpotifyTrackDetails>(`/tracks/${id}`, token);
    if (!track) {
      await markTrackUnavailable(id);
      return false;
    }
    await writeTrack(track);
    return true;
  });
}

// ─── Lane 2: genres (phase C) ───────────────────────────────────────────────

async function runGenreLane(userId: string | undefined, deadline: number): Promise<number> {
  const sql = `
    WITH ${playedArtistsCte(userId)}
    SELECT a.id, a.name
    FROM artists a
    JOIN played p ON p.artist_id = a.id
    WHERE a."genresSynced" = false
    -- Artists with nothing at all come before ones that already have a
    -- coarse fallback genre and are only waiting on a finer answer.
    ORDER BY (cardinality(a.genres) = 0) DESC, p.plays DESC
    LIMIT 60`;
  const rows = userId
    ? await db.$queryRawUnsafe<{ id: string; name: string }[]>(sql, userId)
    : await db.$queryRawUnsafe<{ id: string; name: string }[]>(sql);

  let settled = 0;
  for (const artist of rows) {
    // A lookup can take a couple of seconds with pacing; don't start one
    // that would overrun the batch.
    if (Date.now() > deadline - 2500) break;
    const result = await lookupArtistGenres(artist.name);
    if (!result.definitive && result.genres.length === 0) continue; // retry later

    await db.artist
      .update({
        where: { id: artist.id },
        data: {
          ...(result.genres.length > 0 ? { genres: result.genres } : {}),
          genresSynced: result.definitive,
        },
      })
      .catch(() => undefined);
    if (result.definitive || result.genres.length > 0) settled++;
  }
  return settled;
}

// ─── Remaining work ─────────────────────────────────────────────────────────

async function countRemaining(userId?: string): Promise<number> {
  const scope = userId ? `WHERE e."userId" = $1` : '';
  const sql = `
    WITH ${playedArtistsCte(userId)},
    played_tracks AS (
      SELECT DISTINCT e."trackId" AS id FROM listening_events e ${scope}
    )
    SELECT
      (SELECT COUNT(*)::int FROM artists a JOIN played p ON p.artist_id = a.id
        WHERE a."genresSynced" = false) AS genres,
      (SELECT COUNT(*)::int FROM artists a JOIN played p ON p.artist_id = a.id
        WHERE a."imageUrl" IS NULL AND a.id NOT LIKE '${PLACEHOLDER_ARTIST_PREFIX}%') AS images,
      (SELECT COUNT(*)::int FROM played p
        WHERE p.artist_id LIKE '${PLACEHOLDER_ARTIST_PREFIX}%') AS placeholders,
      (SELECT COUNT(*)::int FROM tracks t JOIN played_tracks pt ON pt.id = t.id
        WHERE (t."imageUrl" IS NULL OR t."durationMs" IS NULL)
          AND t.id NOT LIKE 'seed\\_%') AS tracks`;
  const [row] = userId
    ? await db.$queryRawUnsafe<
        { genres: number; images: number; placeholders: number; tracks: number }[]
      >(sql, userId)
    : await db.$queryRawUnsafe<
        { genres: number; images: number; placeholders: number; tracks: number }[]
      >(sql);
  if (!row) return 0;
  return row.genres + row.images + row.placeholders + row.tracks;
}

/** Cheap check used by the client to decide whether to start the loop. */
export async function enrichmentRemaining(userId: string): Promise<number> {
  return countRemaining(userId);
}
