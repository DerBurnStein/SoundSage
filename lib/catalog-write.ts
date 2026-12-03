// Batched writes for the shared track / artist catalogue tables.
//
// Several paths write hundreds of tracks at once (connecting Spotify, the
// synthetic-history generator, the demo seed). Prisma has no bulk upsert,
// and one round-trip per row is slow enough on a small database to push
// those requests toward their time limit, so these helpers send a whole
// batch as a single INSERT … ON CONFLICT statement.

import { db } from './db';

export interface TrackWrite {
  id: string;
  name: string;
  artistNames: string[];
  artistIds: string[];
  albumName: string | null;
  albumId: string | null;
  imageUrl: string | null;
  durationMs: number | null;
}

export interface ArtistWrite {
  id: string;
  name: string;
  imageUrl?: string | null;
  /** When given (even empty), replaces the stored genres and marks them settled. */
  genres?: string[];
}

const CHUNK = 400;

/**
 * Inserts tracks, or refreshes them if they exist. Artwork and duration are
 * only ever improved — a batch that lacks them never blanks stored values.
 */
export async function upsertTracks(tracks: TrackWrite[]): Promise<void> {
  const unique = [...new Map(tracks.filter((t) => t.id).map((t) => [t.id, t])).values()];
  for (let i = 0; i < unique.length; i += CHUNK) {
    await db.$executeRawUnsafe(
      `INSERT INTO tracks (id, name, "artistNames", "artistIds", "albumName", "albumId", "imageUrl", "durationMs", "updatedAt")
       SELECT x.id, x.name, x."artistNames", x."artistIds", x."albumName", x."albumId", x."imageUrl", x."durationMs", now()
       FROM jsonb_to_recordset($1::jsonb)
         AS x(id text, name text, "artistNames" text[], "artistIds" text[],
              "albumName" text, "albumId" text, "imageUrl" text, "durationMs" int)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         "artistNames" = EXCLUDED."artistNames",
         "artistIds" = EXCLUDED."artistIds",
         "albumName" = COALESCE(EXCLUDED."albumName", tracks."albumName"),
         "albumId" = COALESCE(EXCLUDED."albumId", tracks."albumId"),
         "imageUrl" = COALESCE(EXCLUDED."imageUrl", tracks."imageUrl"),
         "durationMs" = COALESCE(EXCLUDED."durationMs", tracks."durationMs"),
         "updatedAt" = now()`,
      JSON.stringify(unique.slice(i, i + CHUNK))
    );
  }
}

/**
 * Inserts artists, or refreshes name / portrait if they exist. Genres are
 * only touched when the caller supplies them.
 */
export async function upsertArtists(artists: ArtistWrite[]): Promise<void> {
  const unique = [...new Map(artists.filter((a) => a.id).map((a) => [a.id, a])).values()];
  for (let i = 0; i < unique.length; i += CHUNK) {
    const rows = unique.slice(i, i + CHUNK).map((a) => ({
      id: a.id,
      name: a.name,
      imageUrl: a.imageUrl ?? null,
      genres: a.genres ?? null,
    }));
    await db.$executeRawUnsafe(
      `INSERT INTO artists (id, name, "imageUrl", genres, "genresSynced", "updatedAt")
       SELECT x.id, x.name, x."imageUrl", COALESCE(x.genres, '{}'::text[]), x.genres IS NOT NULL, now()
       FROM jsonb_to_recordset($1::jsonb)
         AS x(id text, name text, "imageUrl" text, genres text[])
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         "imageUrl" = COALESCE(EXCLUDED."imageUrl", NULLIF(artists."imageUrl", '')),
         genres = CASE WHEN EXCLUDED."genresSynced" THEN EXCLUDED.genres ELSE artists.genres END,
         "genresSynced" = artists."genresSynced" OR EXCLUDED."genresSynced",
         "updatedAt" = now()`,
      JSON.stringify(rows)
    );
  }
}
