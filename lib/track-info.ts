// SoundSage — "about this song", for the Now Playing panel
//
// Gathers what is known about the track that is playing, from three places:
//
//   • the catalogue — title, artists, album, artwork;
//   • Spotify's catalogue (the app's own token) — when it came out, where it
//     sits on the record, who holds the copyright. Kept for a month;
//   • the listener's own almanac — how often they have played it, when they
//     first and last heard it, where it ranks. This is the part no other
//     player can show.

import { db } from './db';
import { redis } from './redis';
import logger from './logger';
import { getAppAccessToken, spotifyTry } from './spotify';
import { isSpotifyId } from './playback';
import { isPlaceholderArtistId } from './artist-ids';
import { findCatalogTrack, type CatalogTrackRow } from './catalog-read';
import { copyrightLine, type SpCopyright } from './credits-parse';
import { cleanTrackName } from '@/components/primitives';

// ─── Shapes ─────────────────────────────────────────────────────────────────

export interface TrackRelease {
  /** As Spotify gives it: "1997", "1997-05" or "1997-05-28". */
  date: string | null;
  precision: 'year' | 'month' | 'day' | null;
  albumType: string | null;
  trackNumber: number | null;
  totalTracks: number | null;
  explicit: boolean | null;
  /** The ℗ / © line from the record. */
  copyright: string | null;
}

export interface TrackInfo {
  track: {
    id: string;
    name: string;
    artists: { id: string; name: string }[];
    album: { id: string | null; name: string | null; imageUrl: string | null };
    durationMs: number | null;
  };
  release: TrackRelease | null;
  you: {
    plays: number;
    firstPlayedAt: string | null;
    lastPlayedAt: string | null;
    /** Time actually spent on it, where plays recorded a length. */
    totalMs: number;
    /** 1 = the listener's most-played track. Null when never played. */
    rank: number | null;
    /** The calendar month it was played most ("2026-03"), with the count. */
    peak: { month: string; plays: number } | null;
  };
  artist: {
    id: string;
    name: string;
    imageUrl: string | null;
    genres: string[];
    plays: number;
    tracksHeard: number;
  } | null;
}

// ─── Spotify catalogue details (cached) ─────────────────────────────────────

/** What Spotify's catalogue adds to a track. Also read by lib/credits for the ISRC. */
export interface TrackMeta {
  releaseDate: string | null;
  precision: 'year' | 'month' | 'day' | null;
  albumType: string | null;
  trackNumber: number | null;
  totalTracks: number | null;
  explicit: boolean | null;
  isrc: string | null;
}

const META_TTL = 30 * 24 * 3600;

async function cacheRead<T>(key: string): Promise<T | null> {
  try {
    const raw = await redis.get(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
const cacheWrite = (key: string, value: unknown, ttl = META_TTL) =>
  redis.set(key, JSON.stringify(value), 'EX', ttl).catch(() => undefined);

interface SpTrackDetails {
  explicit?: boolean;
  track_number?: number;
  external_ids?: { isrc?: string };
  album?: {
    album_type?: string;
    total_tracks?: number;
    release_date?: string;
    release_date_precision?: string;
  };
}

function precisionOf(value: string | undefined): TrackMeta['precision'] {
  return value === 'year' || value === 'month' || value === 'day' ? value : null;
}

/** Null when the track isn't a Spotify track or Spotify couldn't be reached. */
export async function getTrackMeta(trackId: string): Promise<TrackMeta | null> {
  if (!isSpotifyId(trackId)) return null;
  const key = `trackmeta:v1:${trackId}`;
  const hit = await cacheRead<TrackMeta>(key);
  if (hit) return hit;

  let token: string;
  try {
    token = await getAppAccessToken();
  } catch {
    return null;
  }
  const res = await spotifyTry<SpTrackDetails>(`/tracks/${trackId}`, token, 5000);
  if (!res.data) return null;
  const isrc = res.data.external_ids?.isrc;
  const meta: TrackMeta = {
    releaseDate: res.data.album?.release_date ?? null,
    precision: precisionOf(res.data.album?.release_date_precision),
    albumType: res.data.album?.album_type ?? null,
    trackNumber: res.data.track_number ?? null,
    totalTracks: res.data.album?.total_tracks ?? null,
    explicit: typeof res.data.explicit === 'boolean' ? res.data.explicit : null,
    isrc: isrc && /^[A-Za-z0-9-]{10,15}$/.test(isrc) ? isrc.replace(/-/g, '').toUpperCase() : null,
  };
  await cacheWrite(key, meta);
  return meta;
}

async function getAlbumCopyright(albumId: string | null): Promise<string | null> {
  if (!isSpotifyId(albumId)) return null;
  const key = `albummeta:v1:${albumId}`;
  const hit = await cacheRead<{ copyright: string | null }>(key);
  if (hit) return hit.copyright;

  let token: string;
  try {
    token = await getAppAccessToken();
  } catch {
    return null;
  }
  const res = await spotifyTry<{ copyrights?: SpCopyright[] }>(`/albums/${albumId}`, token, 5000);
  if (!res.data) return null;
  const copyright = copyrightLine(res.data.copyrights);
  await cacheWrite(key, { copyright });
  return copyright;
}

async function getArtistPortrait(artistId: string): Promise<string | null> {
  if (!isSpotifyId(artistId)) return null;
  const key = `artistimg:v1:${artistId}`;
  const hit = await cacheRead<{ url: string | null }>(key);
  if (hit) return hit.url;

  let token: string;
  try {
    token = await getAppAccessToken();
  } catch {
    return null;
  }
  const res = await spotifyTry<{ images?: { url: string }[] }>(`/artists/${artistId}`, token, 5000);
  if (!res.data) return null;
  const url = res.data.images?.[0]?.url ?? null;
  await cacheWrite(key, { url });
  return url;
}

// ─── The listener's own numbers ─────────────────────────────────────────────

interface StatsRow {
  plays: number;
  first_at: Date | null;
  last_at: Date | null;
  total_ms: bigint | number | null;
}

async function listenerStats(userId: string, trackId: string, tz: string): Promise<TrackInfo['you']> {
  const [stats] = await db.$queryRawUnsafe<StatsRow[]>(
    `SELECT COUNT(*)::int AS plays,
            MIN(e."playedAt") AS first_at,
            MAX(e."playedAt") AS last_at,
            COALESCE(SUM(e."msPlayed"), 0)::bigint AS total_ms
     FROM listening_events e
     WHERE e."userId" = $1 AND e."trackId" = $2`,
    userId,
    trackId
  );
  const plays = stats?.plays ?? 0;
  if (plays === 0) {
    return { plays: 0, firstPlayedAt: null, lastPlayedAt: null, totalMs: 0, rank: null, peak: null };
  }

  const [rankRows, peakRows] = await Promise.all([
    db.$queryRawUnsafe<{ ahead: number }[]>(
      `SELECT COUNT(*)::int AS ahead FROM (
         SELECT e."trackId" FROM listening_events e
         WHERE e."userId" = $1
         GROUP BY e."trackId"
         HAVING COUNT(*) > $2
       ) busier`,
      userId,
      plays
    ),
    db.$queryRawUnsafe<{ month: string; plays: number }[]>(
      `SELECT to_char(e."playedAt" AT TIME ZONE 'UTC' AT TIME ZONE $3, 'YYYY-MM') AS month,
              COUNT(*)::int AS plays
       FROM listening_events e
       WHERE e."userId" = $1 AND e."trackId" = $2
       GROUP BY month
       ORDER BY plays DESC, month DESC
       LIMIT 1`,
      userId,
      trackId,
      tz
    ),
  ]);

  return {
    plays,
    firstPlayedAt: stats?.first_at ? new Date(stats.first_at).toISOString() : null,
    lastPlayedAt: stats?.last_at ? new Date(stats.last_at).toISOString() : null,
    totalMs: Number(stats?.total_ms ?? 0),
    rank: (rankRows[0]?.ahead ?? 0) + 1,
    peak: peakRows[0] ? { month: peakRows[0].month, plays: peakRows[0].plays } : null,
  };
}

async function artistFor(userId: string, track: CatalogTrackRow): Promise<TrackInfo['artist']> {
  const id = track.artistIds[0];
  const name = track.artistNames[0];
  if (!id || !name) return null;

  const [row, counts] = await Promise.all([
    db.artist.findUnique({ where: { id }, select: { name: true, imageUrl: true, genres: true } }),
    db.$queryRawUnsafe<{ plays: number; tracks: number }[]>(
      `SELECT COUNT(*)::int AS plays, COUNT(DISTINCT e."trackId")::int AS tracks
       FROM listening_events e
       JOIN tracks t ON t.id = e."trackId"
       WHERE e."userId" = $1 AND $2 = ANY(t."artistIds")`,
      userId,
      id
    ),
  ]);
  const imageUrl =
    row?.imageUrl || (isPlaceholderArtistId(id) ? null : await getArtistPortrait(id).catch(() => null));
  return {
    id,
    name: row?.name ?? name,
    imageUrl: imageUrl || null,
    genres: (row?.genres ?? []).slice(0, 4),
    plays: counts[0]?.plays ?? 0,
    tracksHeard: counts[0]?.tracks ?? 0,
  };
}

// ─── Public ─────────────────────────────────────────────────────────────────

/** Everything the panel shows about a track, for one listener. Null if the track is unknown. */
export async function getTrackInfo(userId: string, trackId: string, tz: string): Promise<TrackInfo | null> {
  const track = await findCatalogTrack(trackId);
  if (!track) return null;

  const settle = <T>(p: Promise<T>, fallback: T, what: string): Promise<T> =>
    p.catch((err) => {
      logger.warn({ trackId, err: String(err) }, `track info: ${what} failed`);
      return fallback;
    });

  const [meta, copyright, you, artist] = await Promise.all([
    settle(getTrackMeta(trackId), null, 'release details'),
    settle(getAlbumCopyright(track.albumId), null, 'copyright'),
    settle(
      listenerStats(userId, trackId, tz),
      { plays: 0, firstPlayedAt: null, lastPlayedAt: null, totalMs: 0, rank: null, peak: null },
      'listener stats'
    ),
    settle(artistFor(userId, track), null, 'artist'),
  ]);

  return {
    track: {
      id: track.id,
      name: cleanTrackName(track.name),
      artists: track.artistNames.map((name, i) => ({ id: track.artistIds[i] ?? '', name })),
      album: { id: track.albumId || null, name: track.albumName || null, imageUrl: track.imageUrl },
      durationMs: track.durationMs,
    },
    release:
      meta || copyright
        ? {
            date: meta?.releaseDate ?? null,
            precision: meta?.precision ?? null,
            albumType: meta?.albumType ?? null,
            trackNumber: meta?.trackNumber ?? null,
            totalTracks: meta?.totalTracks ?? null,
            explicit: meta?.explicit ?? null,
            copyright,
          }
        : null,
    you,
    artist,
  };
}
