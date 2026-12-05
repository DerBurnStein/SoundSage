// SoundSage — looking a track up in the catalogue
//
// The player's lookups (lyrics, "about this song", credits) all start from a
// row in the shared `tracks` table. Almost everything that can be played is
// already there — synced plays, playlist tracks, suggestions — but full-track
// playback can also be steered from another Spotify app onto this page, and
// then the track may be one the catalogue has never seen. In that case it is
// fetched from Spotify once and stored.

import { db } from './db';
import logger from './logger';
import { getAppAccessToken, spotifyTry } from './spotify';
import { upsertTracks } from './catalog-write';
import { isSpotifyId } from './playback';
import { trackFromSpotify, type SpTrack } from './library-map';

export interface CatalogTrackRow {
  id: string;
  name: string;
  artistNames: string[];
  artistIds: string[];
  albumName: string | null;
  albumId: string | null;
  imageUrl: string | null;
  durationMs: number | null;
}

const SELECT = {
  id: true,
  name: true,
  artistNames: true,
  artistIds: true,
  albumName: true,
  albumId: true,
  imageUrl: true,
  durationMs: true,
} as const;

/** Track ids as the app's routes accept them: Spotify ids, plus the ids history imports mint. */
export const TRACK_ID_RE = /^[A-Za-z0-9:_-]{1,80}$/;

/**
 * The catalogue row for a track, fetched from Spotify and stored first if
 * it isn't known yet. Null when the id is unknown everywhere.
 */
export async function findCatalogTrack(trackId: string): Promise<CatalogTrackRow | null> {
  if (!TRACK_ID_RE.test(trackId)) return null;
  const row = await db.track.findUnique({ where: { id: trackId }, select: SELECT });
  if (row) return normalise(row);
  if (!isSpotifyId(trackId)) return null;

  try {
    const token = await getAppAccessToken();
    const res = await spotifyTry<SpTrack>(`/tracks/${trackId}`, token, 5000);
    const write = trackFromSpotify(res.data);
    if (!write) return null;
    await upsertTracks([write]);
    return write;
  } catch (err) {
    logger.warn({ trackId, err: String(err) }, 'catalogue: could not fetch an unknown track');
    return null;
  }
}

function normalise(row: CatalogTrackRow): CatalogTrackRow {
  return {
    ...row,
    // '' and 0 are how enrichment marks "looked, Spotify has nothing".
    imageUrl: row.imageUrl || null,
    durationMs: row.durationMs && row.durationMs > 0 ? row.durationMs : null,
  };
}
