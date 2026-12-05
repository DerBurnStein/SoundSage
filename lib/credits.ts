// SoundSage — song credits for the Now Playing panel
//
// Who wrote, produced and played on the track that is on. Spotify doesn't
// share its credits with other apps, so they come from MusicBrainz, the open
// music encyclopedia, found by the recording's ISRC (which Spotify does
// report). Two requests per track, a second apart as MusicBrainz asks, then
// remembered for a month. MusicBrainz's coverage is uneven — thorough for
// well-documented records, empty for many others — so "nothing found" is a
// normal answer and the panel simply leaves the section out.

import { redis } from './redis';
import logger from './logger';
import { musicBrainzGet } from './musicbrainz';
import { findCatalogTrack } from './catalog-read';
import { isSpotifyId } from './playback';
import { getTrackMeta } from './track-info';
import {
  creditsFromRecording,
  pickRecording,
  type CreditGroup,
  type MbRecording,
} from './credits-parse';

export type { CreditGroup, CreditPerson } from './credits-parse';

export interface Credits {
  /**
   * 'found' — groups to show; 'none' — MusicBrainz has no credits for it;
   * 'unavailable' — couldn't ask just now, worth trying again later.
   */
  state: 'found' | 'none' | 'unavailable';
  groups: CreditGroup[];
  /** The recording's page on MusicBrainz, for attribution. */
  url: string | null;
}

const KEY = (id: string) => `credits:v1:${id}`;
const FOUND_TTL = 30 * 24 * 3600;
const MISS_TTL = 7 * 24 * 3600;
// Someone is looking at the panel, and MusicBrainz says "busy" often but
// briefly — so be more persistent than background work would be.
const ATTEMPTS = 4;

const NONE: Credits = { state: 'none', groups: [], url: null };
const UNAVAILABLE: Credits = { state: 'unavailable', groups: [], url: null };

async function remember(trackId: string, credits: Credits): Promise<Credits> {
  const ttl = credits.state === 'found' ? FOUND_TTL : MISS_TTL;
  await redis.set(KEY(trackId), JSON.stringify(credits), 'EX', ttl).catch(() => undefined);
  return credits;
}

/** Credits for a track in the catalogue. Never throws. */
export async function resolveCredits(trackId: string): Promise<Credits> {
  try {
    const hit = await redis.get(KEY(trackId));
    if (hit) return JSON.parse(hit) as Credits;
  } catch {
    // fall through to a fresh lookup
  }

  try {
    const track = await findCatalogTrack(trackId);
    // Imported history can hold tracks Spotify has never heard of; with no
    // ISRC there is nothing to look them up by.
    if (!track || !isSpotifyId(trackId)) return NONE;
    const meta = await getTrackMeta(trackId);
    // Spotify couldn't be reached for the ISRC: try again next time.
    if (!meta) return UNAVAILABLE;
    if (!meta.isrc) return remember(trackId, NONE);

    const byIsrc = await musicBrainzGet<{ recordings?: MbRecording[] }>(
      `/isrc/${encodeURIComponent(meta.isrc)}?fmt=json`,
      ATTEMPTS
    );
    if (!byIsrc.ok) {
      return byIsrc.reason === 'not_found' ? remember(trackId, NONE) : UNAVAILABLE;
    }
    const recording = pickRecording(byIsrc.data.recordings ?? [], track.durationMs);
    if (!recording?.id) return remember(trackId, NONE);

    const full = await musicBrainzGet<MbRecording>(
      `/recording/${encodeURIComponent(recording.id)}?fmt=json&inc=artist-rels+work-rels+work-level-rels`,
      ATTEMPTS
    );
    if (!full.ok) {
      return full.reason === 'not_found' ? remember(trackId, NONE) : UNAVAILABLE;
    }
    const groups = creditsFromRecording(full.data);
    if (groups.length === 0) return remember(trackId, NONE);
    return remember(trackId, {
      state: 'found',
      groups,
      url: `https://musicbrainz.org/recording/${recording.id}`,
    });
  } catch (err) {
    logger.warn({ trackId, err: String(err) }, 'Credits lookup failed');
    return UNAVAILABLE;
  }
}
