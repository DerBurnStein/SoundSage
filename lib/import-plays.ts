// SoundSage — recording plays imported from another service
//
// The listener's browser reads their Apple Music or YouTube Music export
// (lib/imports) and sends the plays here in batches. This writes them to the
// same listening_events table as everything else, so every chart and page
// counts them without knowing where they came from.
//
// The catch is identity. Spotify plays arrive with a catalogue track id;
// these arrive with a title and an artist. So each imported track is first
// filed under a provisional id — its "alias":
//
//   yt:<video id>   for YouTube Music (the video id is stable and unique)
//   am:<hash>       for Apple Music (a hash of artist, title and album)
//
// and a provisional row is added to `tracks` so the play shows up at once,
// by name. A background pass (matchImportedTracks in lib/enrichment.ts) then
// works out which catalogue track each alias is and moves its plays there;
// the track_aliases table remembers the answer, so a later import of the
// same track goes straight to the right place — which is also what makes
// importing the same file twice harmless.

import { z } from 'zod';
import { db } from './db';
import { invalidatePrefix } from './cache';
import { placeholderArtistId, isPlaceholderArtistId } from './artist-ids';
import { aliasFor, isAliasSql } from './imports/alias';
import {
  IMPORT_BATCH_SIZE,
  IMPORT_SOURCE,
  type ImportService,
  type ImportedPlay,
} from './imports/types';

// ─── What the route accepts ─────────────────────────────────────────────────

const EARLIEST = Date.UTC(2000, 0, 1);

const playSchema = z.object({
  title: z.string().trim().min(1).max(300),
  artist: z.string().trim().max(200).nullable(),
  album: z.string().trim().max(300).nullable(),
  playedAt: z
    .string()
    .max(40)
    .refine((v) => {
      const t = Date.parse(v);
      // Nothing from before streaming existed, nothing from the future.
      return Number.isFinite(t) && t >= EARLIEST && t <= Date.now() + 86_400_000;
    }, 'not a plausible date'),
  msPlayed: z.number().int().min(0).max(86_400_000).nullable(),
  durationMs: z.number().int().min(1).max(86_400_000).nullable(),
  ref: z.string().max(64).nullable(),
});

export const importBatchSchema = z.object({
  service: z.enum(['apple_music', 'youtube_music']),
  plays: z.array(playSchema).min(1).max(IMPORT_BATCH_SIZE),
});

// ─── Writing a batch ────────────────────────────────────────────────────────

export interface ImportBatchResult {
  /** Plays in the batch. */
  received: number;
  /** Plays that were new (the rest were already recorded). */
  inserted: number;
}

export { ALIAS_PREFIXES, aliasFor, isAliasSql } from './imports/alias';

export async function persistImportedPlays(
  userId: string,
  service: ImportService,
  plays: ImportedPlay[]
): Promise<ImportBatchResult> {
  const filed = plays.map((play) => ({ play, alias: aliasFor(service, play) }));
  const aliases = [...new Set(filed.map((f) => f.alias))];

  // Which of these have already been identified?
  const known = await db.trackAlias.findMany({
    where: { alias: { in: aliases } },
    select: { alias: true, trackId: true },
  });
  const canonical = new Map(known.filter((k) => k.trackId).map((k) => [k.alias, k.trackId as string]));

  // The rest need a provisional track to hang their plays on.
  const provisional = new Map<string, ImportedPlay>();
  for (const { play, alias } of filed) {
    if (!canonical.has(alias) && !provisional.has(alias)) provisional.set(alias, play);
  }

  if (provisional.size > 0) {
    // Artists get an id the same way history imports from Spotify do: the
    // real one when an artist of exactly that name is already known,
    // otherwise a placeholder derived from the name.
    const names = [...new Set([...provisional.values()].map((p) => p.artist).filter((a): a is string => !!a))];
    const existing = names.length
      ? await db.artist.findMany({ where: { name: { in: names } }, select: { id: true, name: true, imageUrl: true } })
      : [];
    const idByName = new Map<string, string>();
    for (const a of existing) {
      const current = idByName.get(a.name);
      const better =
        !current ||
        (isPlaceholderArtistId(current) && !isPlaceholderArtistId(a.id)) ||
        (!isPlaceholderArtistId(a.id) && !!a.imageUrl);
      if (better) idByName.set(a.name, a.id);
    }
    const artistIdFor = (name: string) => idByName.get(name) ?? placeholderArtistId(name);

    await db.artist.createMany({
      data: names.filter((name) => !idByName.has(name)).map((name) => ({ id: placeholderArtistId(name), name })),
      skipDuplicates: true,
    });
    await db.track.createMany({
      data: [...provisional.entries()].map(([alias, play]) => ({
        id: alias,
        name: play.title,
        artistNames: play.artist ? [play.artist] : [],
        artistIds: play.artist ? [artistIdFor(play.artist)] : [],
        albumName: play.album,
        durationMs: play.durationMs,
      })),
      skipDuplicates: true,
    });
  }

  // The unique index on (user, track, time) drops plays already recorded.
  const result = await db.listeningEvent.createMany({
    data: filed.map(({ play, alias }) => ({
      userId,
      trackId: canonical.get(alias) ?? alias,
      playedAt: new Date(play.playedAt),
      msPlayed: play.msPlayed,
      source: IMPORT_SOURCE[service],
    })),
    skipDuplicates: true,
  });

  if (result.count > 0) await invalidatePrefix(`stats:${userId}:`);
  return { received: plays.length, inserted: result.count };
}

// ─── Looking at, and undoing, an import ─────────────────────────────────────

export interface SourceCount {
  plays: number;
  /** ISO timestamps of the first and last play from this source. */
  first: string | null;
  last: string | null;
}

export interface SourcesSummary {
  /** Plays by the `source` recorded on them. */
  bySource: Record<string, SourceCount>;
  /** Imported tracks still waiting to be identified in the catalogue. */
  awaitingMatch: number;
  /** Imported tracks looked for and not found; they stay under the name the file gave. */
  unmatched: number;
}

export async function sourcesSummary(userId: string): Promise<SourcesSummary> {
  const [counts, pending] = await Promise.all([
    db.$queryRawUnsafe<{ source: string; plays: number; first: Date | null; last: Date | null }[]>(
      `SELECT source, COUNT(*)::int AS plays, MIN("playedAt") AS first, MAX("playedAt") AS last
       FROM listening_events WHERE "userId" = $1 GROUP BY source`,
      userId
    ),
    db.$queryRawUnsafe<{ awaiting: number; unmatched: number }[]>(
      `SELECT COUNT(*) FILTER (WHERE a.alias IS NULL)::int AS awaiting,
              COUNT(*) FILTER (WHERE a.alias IS NOT NULL AND a."trackId" IS NULL)::int AS unmatched
       FROM (SELECT DISTINCT e."trackId" AS id FROM listening_events e
             WHERE e."userId" = $1 AND ${isAliasSql('e."trackId"')}) p
       LEFT JOIN track_aliases a ON a.alias = p.id`,
      userId
    ),
  ]);
  const bySource: Record<string, SourceCount> = {};
  for (const row of counts) {
    bySource[row.source] = {
      plays: row.plays,
      first: row.first ? new Date(row.first).toISOString() : null,
      last: row.last ? new Date(row.last).toISOString() : null,
    };
  }
  return { bySource, awaitingMatch: pending[0]?.awaiting ?? 0, unmatched: pending[0]?.unmatched ?? 0 };
}

/** Removes every play a service's import added. Returns how many went. */
export async function removeImportedPlays(userId: string, service: ImportService): Promise<number> {
  const result = await db.listeningEvent.deleteMany({ where: { userId, source: IMPORT_SOURCE[service] } });
  if (result.count > 0) await invalidatePrefix(`stats:${userId}:`);
  return result.count;
}

/** True when anything at all has been recorded for this listener, from any source. */
export async function hasAnyPlays(userId: string): Promise<boolean> {
  const one = await db.listeningEvent.findFirst({ where: { userId }, select: { id: true } });
  return one !== null;
}
