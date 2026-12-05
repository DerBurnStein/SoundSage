// SoundSage — playlists for whoever is asking
//
// The Listen pages and their routes don't care whether a visitor is a real
// listener (playlists come from Spotify) or browsing the demo (playlists are
// assembled from the demo catalogue). This is the one place that decides.

import {
  getPlaylistTracks,
  listPlaylists,
  openPlaylist,
  PAGE_SIZE,
  type LibraryFailure,
  type LibraryResult,
  type PlaylistListing,
  type PlaylistSummary,
  type TrackPage,
} from './spotify-library';
import { demoPlaylistSummary, demoPlaylistTracks, demoPlaylists } from './demo/playlists';

export interface Listener {
  userId: string;
  demo?: boolean;
}

export async function listingFor(who: Listener): Promise<LibraryResult<PlaylistListing>> {
  if (who.demo) {
    const { liked, playlists } = demoPlaylists();
    return { ok: true, value: { liked, playlists, playlistAccess: true } };
  }
  return listPlaylists(who.userId);
}

export async function openPlaylistFor(
  who: Listener,
  id: string
): Promise<LibraryResult<{ summary: PlaylistSummary; page: TrackPage }>> {
  if (who.demo) {
    const summary = demoPlaylistSummary(id);
    const page = demoPlaylistTracks(id, 0, PAGE_SIZE * 2);
    return summary && page ? { ok: true, value: { summary, page } } : { ok: false, reason: 'not_found' };
  }
  return openPlaylist(who.userId, id);
}

export async function playlistTracksFor(
  who: Listener,
  id: string,
  offset: number
): Promise<LibraryResult<TrackPage>> {
  if (who.demo) {
    const page = demoPlaylistTracks(id, offset, PAGE_SIZE);
    return page ? { ok: true, value: page } : { ok: false, reason: 'not_found' };
  }
  return getPlaylistTracks(who.userId, id, offset);
}

/** The HTTP status each way of failing is reported with by the Listen routes. */
export const LIBRARY_STATUS: Record<LibraryFailure, number> = {
  not_connected: 409,
  needs_permission: 403,
  reconnect: 409,
  forbidden: 403,
  not_found: 404,
  rate_limited: 429,
  unavailable: 502,
};
