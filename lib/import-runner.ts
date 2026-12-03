import { db } from './db';
import { redis } from './redis';
import { invalidatePrefix } from './cache';
import { parseSpotifyHistoryZip, type ParsedHistoryEvent, type ParseStats } from './import-parser';
import { placeholderArtistId, isPlaceholderArtistId } from './artist-ids';
import logger from './logger';

// ─── Job state in Redis ───────────────────────────────────────────────────────
// Polled by the UI to render a progress bar. TTL'd so old jobs roll off.

export type ImportStatus = 'running' | 'complete' | 'failed';

export interface ImportJobState {
  status: ImportStatus;
  userId: string;
  startedAt: string;
  completedAt?: string;
  // Cumulative counters — incremented as the parser streams.
  totalEntries: number;
  inserted: number;
  filteredPodcast: number;
  filteredAudiobook: number;
  filteredIncomplete: number;
  filteredTooShort: number;
  errorMessage?: string;
}

const JOB_TTL_SECONDS = 24 * 60 * 60;

export async function getImportJob(jobId: string): Promise<ImportJobState | null> {
  const raw = await redis.get(importKey(jobId)).catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ImportJobState;
  } catch {
    return null;
  }
}

async function writeJob(jobId: string, state: ImportJobState): Promise<void> {
  await redis
    .set(importKey(jobId), JSON.stringify(state), 'EX', JOB_TTL_SECONDS)
    .catch((err) => logger.warn({ jobId, err: String(err) }, 'import: writeJob failed'));
}

function importKey(jobId: string): string {
  return `import:${jobId}`;
}

// ─── Runner ───────────────────────────────────────────────────────────────────

/**
 * Streams a Spotify Extended History ZIP into the user's listening_events
 * + tracks tables, writing progress to Redis as it goes. The upload route
 * awaits this — the request stays open for the duration so the work keeps
 * its CPU — while the browser polls the job's progress in parallel.
 *
 * Idempotent across re-uploads of the same export — the unique index on
 * (userId, trackId, playedAt) silently dedupes.
 */
export async function runImport(
  jobId: string,
  userId: string,
  zipBuffer: Buffer
): Promise<void> {
  const start: ImportJobState = {
    status: 'running',
    userId,
    startedAt: new Date().toISOString(),
    totalEntries: 0,
    inserted: 0,
    filteredPodcast: 0,
    filteredAudiobook: 0,
    filteredIncomplete: 0,
    filteredTooShort: 0,
  };
  await writeJob(jobId, start);

  let inserted = 0;

  // Real history supersedes synthetic data. The onboarding flow tells the
  // user this explicitly ("uploading your real history will replace the
  // estimated values"), so we delete first, then insert. Failure here is
  // non-fatal — the import should still proceed even if the cleanup hits
  // a transient DB error.
  await db.listeningEvent
    .deleteMany({ where: { userId, source: 'synthetic' } })
    .catch((err) =>
      logger.warn({ userId, err: String(err) }, 'import: synthetic cleanup failed')
    );

  try {
    const finalStats = await parseSpotifyHistoryZip(zipBuffer, {
      batchSize: 1000,
      progressEveryN: 5000,
      onBatch: async (events) => {
        inserted += await persistBatch(userId, events);
      },
      onProgress: async (stats) => {
        await writeJob(jobId, mergeStats(start, stats, inserted));
      },
    });

    // The most common mistake: uploading Spotify's ordinary "Account data"
    // export, which has no extended-history files in it at all. Reporting
    // "imported 0 plays" for that would look like a bug.
    if (finalStats.filesProcessed === 0) {
      throw new ImportProblem(
        "This ZIP has no extended streaming history in it. Spotify's regular " +
          '"Account data" export is a different file — request "Extended ' +
          'streaming history" on the privacy page and upload that ZIP.'
      );
    }

    const final: ImportJobState = {
      ...mergeStats(start, finalStats, inserted),
      status: 'complete',
      completedAt: new Date().toISOString(),
    };
    await writeJob(jobId, final);

    // Invalidate stats cache so the dashboard reflects the new history.
    await invalidatePrefix(`stats:${userId}:`);

    logger.info(
      {
        jobId,
        userId,
        inserted,
        totalEntries: finalStats.totalEntries,
        durationMs: Date.now() - new Date(start.startedAt).getTime(),
      },
      'Import complete'
    );
  } catch (err) {
    logger.error({ jobId, userId, err: String(err) }, 'Import failed');
    await writeJob(jobId, {
      ...start,
      status: 'failed',
      completedAt: new Date().toISOString(),
      errorMessage:
        err instanceof ImportProblem
          ? err.message
          : err instanceof Error && /end of central directory|invalid|FILE_ENDED/i.test(err.message)
            ? 'That file is not a readable ZIP archive.'
            : 'The archive could not be read. Check that it is the ZIP Spotify emailed you.',
    });
  }
}

/** A failure whose message is written for the person uploading. */
class ImportProblem extends Error {}

function mergeStats(base: ImportJobState, stats: ParseStats, inserted: number): ImportJobState {
  return {
    ...base,
    totalEntries: stats.totalEntries,
    inserted,
    filteredPodcast: stats.filteredOut.podcast,
    filteredAudiobook: stats.filteredOut.audiobook,
    filteredIncomplete: stats.filteredOut.incomplete,
    filteredTooShort: stats.filteredOut.tooShort,
  };
}

// ─── Batch persistence ────────────────────────────────────────────────────────

async function persistBatch(
  userId: string,
  events: ParsedHistoryEvent[]
): Promise<number> {
  // Deduplicate Track upserts within the batch — same trackId may appear
  // many times (re-listens), and we only need to write its metadata once.
  const trackById = new Map<
    string,
    { id: string; name: string; artistName: string; albumName: string }
  >();
  for (const e of events) {
    if (!trackById.has(e.trackId)) {
      trackById.set(e.trackId, {
        id: e.trackId,
        name: e.trackName,
        artistName: e.artistName,
        albumName: e.albumName,
      });
    }
  }

  // The export names each play's artist but carries no artist id. Without
  // one the artist charts have nothing to group by, so every artist gets an
  // id up front: the real Spotify id when we already know an artist by
  // exactly that name, otherwise a placeholder derived from the name.
  // Enrichment later swaps placeholders for real ids (lib/enrichment.ts).
  const artistNames = [...new Set(Array.from(trackById.values()).map((t) => t.artistName))];
  const known = await db.artist.findMany({
    where: { name: { in: artistNames } },
    select: { id: true, name: true, imageUrl: true },
  });
  const idByName = new Map<string, string>();
  for (const a of known) {
    const current = idByName.get(a.name);
    // Prefer a real artist over a placeholder, and one with a portrait
    // over one without, when several rows share the name.
    const better =
      !current ||
      (isPlaceholderArtistId(current) && !isPlaceholderArtistId(a.id)) ||
      (!isPlaceholderArtistId(a.id) && !!a.imageUrl);
    if (better) idByName.set(a.name, a.id);
  }
  const artistIdFor = (name: string) => idByName.get(name) ?? placeholderArtistId(name);

  await db.artist.createMany({
    data: artistNames
      .filter((name) => !idByName.has(name))
      .map((name) => ({ id: placeholderArtistId(name), name })),
    skipDuplicates: true,
  });

  // Upsert tracks first so the LEFT JOIN in dashboard queries finds them.
  // Don't overwrite existing rows that might already have richer data
  // (artistIds, albumId, imageUrl) from a recently-played sync.
  await db.track.createMany({
    data: Array.from(trackById.values()).map((t) => ({
      id: t.id,
      name: t.name,
      artistNames: [t.artistName],
      artistIds: [artistIdFor(t.artistName)],
      albumName: t.albumName || null,
      durationMs: null,
    })),
    skipDuplicates: true,
  });

  // Tracks imported before artists were given ids: fill the gap now so a
  // re-upload repairs an older import.
  const bare = await db.track.findMany({
    where: { id: { in: Array.from(trackById.keys()) }, artistIds: { isEmpty: true } },
    select: { id: true },
  });
  for (const row of bare) {
    const t = trackById.get(row.id);
    if (!t) continue;
    await db.track.update({
      where: { id: row.id },
      data: { artistNames: [t.artistName], artistIds: [artistIdFor(t.artistName)] },
    });
  }

  // Insert events; dedupe handled by unique index (userId, trackId, playedAt)
  const result = await db.listeningEvent.createMany({
    data: events.map((e) => ({
      userId,
      trackId: e.trackId,
      playedAt: e.playedAt,
      msPlayed: e.msPlayed,
      source: 'extended_history',
    })),
    skipDuplicates: true,
  });

  return result.count;
}
