// SoundSage — the listener's Spotify library
//
// What the Listen pages read from Spotify on the listener's behalf: their
// playlists, their Liked Songs, and the running order of an album. All of it
// is read-only.
//
// Two things about Spotify's rules shape this file:
//
//   • Playlists need a permission ('playlist-read-private') that older
//     connections were never asked for. Those listeners still get Liked
//     Songs, and are offered the upgrade (see hasPlaylistScopes).
//   • Spotify only hands over the tracks of playlists the listener made or
//     co-edits. Playlists they merely follow are listed, but marked as not
//     openable here.
//
// Every track that passes through is written to the shared catalogue table,
// so the player's preview, lyrics and "about this song" lookups — which all
// start from a catalogue row — work for music the listener hasn't played yet.

import { db } from './db';
import { redis } from './redis';
import logger from './logger';
import { ensureFreshToken } from './spotify-tokens';
import { SpotifyAuthError, getAppAccessToken, spotifyTry, type SpotifyResult } from './spotify';
import { upsertTracks } from './catalog-write';
import { hasLibraryScope, hasPlaylistScopes, isSpotifyId } from './playback';
import {
  likedSummary,
  pageFromEntries,
  playlistFromSpotify,
  toLibraryTrack,
  tracksFromAlbum,
  type LibraryTrack,
  type PlaylistSummary,
  type SpAlbum,
  type SpPaging,
  type SpPlaylist,
  type SpPlaylistEntry,
  type TrackPage,
} from './library-map';

export type { LibraryTrack, PlaylistSummary, TrackPage } from './library-map';

export type LibraryFailure =
  | 'not_connected'
  | 'needs_permission' // connected, but never asked for playlists
  | 'reconnect'        // Spotify no longer honours the stored tokens
  | 'forbidden'        // not the listener's own playlist, or the account isn't allow-listed
  | 'not_found'
  | 'rate_limited'
  | 'unavailable';

export type LibraryResult<T> = { ok: true; value: T } | { ok: false; reason: LibraryFailure };

export interface PlaylistListing {
  liked: PlaylistSummary | null;
  playlists: PlaylistSummary[];
  /** False when the connection predates playlists: only Liked Songs is available. */
  playlistAccess: boolean;
}

/** Spotify serves at most this many entries per request on these endpoints. */
export const PAGE_SIZE = 50;
/** How many playlists are listed. Beyond this the shelf would be unusable anyway. */
const MAX_PLAYLISTS = 200;

const LIST_TTL = 300;
const PAGE_TTL = 120;
const ALBUM_TTL = 7 * 24 * 3600;

const fail = <T>(reason: LibraryFailure): LibraryResult<T> => ({ ok: false, reason });

function reasonFor(res: SpotifyResult<unknown>): LibraryFailure {
  if (res.status === 401) return 'reconnect';
  if (res.status === 403) {
    return /scope/i.test(res.message ?? '') ? 'needs_permission' : 'forbidden';
  }
  if (res.status === 404 || res.status === 400) return 'not_found';
  if (res.status === 429) return 'rate_limited';
  return 'unavailable';
}

async function cacheRead<T>(key: string): Promise<T | null> {
  try {
    const raw = await redis.get(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

async function cacheWrite(key: string, value: unknown, ttl: number): Promise<void> {
  await redis.set(key, JSON.stringify(value), 'EX', ttl).catch(() => undefined);
}

interface Access {
  token: string;
  spotifyUserId: string;
  scopes: string;
}

async function access(userId: string): Promise<LibraryResult<Access>> {
  const account = await db.spotifyAccount.findUnique({
    where: { userId },
    select: { spotifyUserId: true, scopes: true, needsReconnect: true },
  });
  if (!account) return fail('not_connected');
  if (account.needsReconnect) return fail('reconnect');
  try {
    const token = await ensureFreshToken(userId);
    return { ok: true, value: { token, spotifyUserId: account.spotifyUserId, scopes: account.scopes } };
  } catch (err) {
    if (err instanceof SpotifyAuthError) return fail('reconnect');
    logger.warn({ userId, err: String(err) }, 'library: could not get a Spotify token');
    return fail('unavailable');
  }
}

// ─── Playlists ──────────────────────────────────────────────────────────────

const listKey = (userId: string, withPlaylists: boolean) =>
  `listen:playlists:v1:${userId}:${withPlaylists ? 'p' : 'l'}`;

/** Forget the cached listing — after reconnecting, or granting playlist access. */
export async function forgetPlaylists(userId: string): Promise<void> {
  await redis.del(listKey(userId, true), listKey(userId, false)).catch(() => undefined);
}

/**
 * The listener's playlists, in the order they keep them, headed by Liked
 * Songs. Cached for a few minutes: the shelf appears on the home page.
 */
export async function listPlaylists(userId: string): Promise<LibraryResult<PlaylistListing>> {
  const acc = await access(userId);
  if (!acc.ok) return acc;
  const { token, spotifyUserId, scopes } = acc.value;
  const withPlaylists = hasPlaylistScopes(scopes);
  const withLiked = hasLibraryScope(scopes);

  const key = listKey(userId, withPlaylists);
  const hit = await cacheRead<PlaylistListing>(key);
  if (hit) return { ok: true, value: hit };

  const likedCall = withLiked
    ? spotifyTry<SpPaging<unknown>>('/me/tracks?limit=1', token)
    : Promise.resolve(null);

  let playlists: PlaylistSummary[] = [];
  let playlistAccess = withPlaylists;
  if (withPlaylists) {
    const first = await spotifyTry<SpPaging<SpPlaylist>>(`/me/playlists?limit=${PAGE_SIZE}&offset=0`, token);
    if (!first.data) {
      const reason = reasonFor(first);
      // The stored scopes said yes but Spotify says no: treat it as never granted.
      if (reason !== 'needs_permission') return fail(reason);
      playlistAccess = false;
    } else {
      const pages = [first.data];
      const total = Math.min(first.data.total ?? 0, MAX_PLAYLISTS);
      const rest: Promise<SpotifyResult<SpPaging<SpPlaylist>>>[] = [];
      for (let offset = PAGE_SIZE; offset < total; offset += PAGE_SIZE) {
        rest.push(spotifyTry<SpPaging<SpPlaylist>>(`/me/playlists?limit=${PAGE_SIZE}&offset=${offset}`, token));
      }
      for (const page of await Promise.all(rest)) {
        // A later page failing shouldn't cost the listener the first fifty.
        if (page.data) pages.push(page.data);
      }
      playlists = pages
        .flatMap((p) => p.items ?? [])
        .map((p) => playlistFromSpotify(p, spotifyUserId))
        .filter((p): p is PlaylistSummary => p !== null);
    }
  }

  const likedRes = await likedCall;
  const liked = likedRes?.data ? likedSummary(likedRes.data.total ?? null) : null;
  // Liked Songs should have been there and Spotify simply didn't answer:
  // show what there is, but don't remember the gap for long.
  const hiccup = !!likedRes && !liked && reasonFor(likedRes) !== 'needs_permission';

  const value: PlaylistListing = { liked, playlists, playlistAccess };
  await cacheWrite(key, value, hiccup ? 30 : LIST_TTL);
  return { ok: true, value };
}

/** What is known about one playlist: its name, cover, owner and length. */
export async function getPlaylistSummary(
  userId: string,
  id: string
): Promise<LibraryResult<PlaylistSummary>> {
  const listing = await listPlaylists(userId);
  if (!listing.ok) return listing;
  if (id === 'liked') {
    return listing.value.liked ? { ok: true, value: listing.value.liked } : fail('needs_permission');
  }
  if (!isSpotifyId(id)) return fail('not_found');
  const known = listing.value.playlists.find((p) => p.id === id);
  if (known) return { ok: true, value: known };
  if (!listing.value.playlistAccess) return fail('needs_permission');

  // Not among the first couple of hundred: ask for it by id.
  const acc = await access(userId);
  if (!acc.ok) return acc;
  const res = await spotifyTry<SpPlaylist>(`/playlists/${id}`, acc.value.token);
  const summary = res.data ? playlistFromSpotify(res.data, acc.value.spotifyUserId) : null;
  return summary ? { ok: true, value: summary } : fail(reasonFor(res));
}

/**
 * One page (up to fifty) of a playlist's tracks, or of Liked Songs when
 * `id` is 'liked'.
 */
export async function getPlaylistTracks(
  userId: string,
  id: string,
  offset = 0
): Promise<LibraryResult<TrackPage>> {
  const liked = id === 'liked';
  if (!liked && !isSpotifyId(id)) return fail('not_found');
  const from = Math.max(0, Math.floor(offset));

  const key = `listen:tracks:v1:${userId}:${id}:${from}`;
  const hit = await cacheRead<TrackPage>(key);
  if (hit) return { ok: true, value: hit };

  const acc = await access(userId);
  if (!acc.ok) return acc;
  const { token, scopes } = acc.value;
  if (liked ? !hasLibraryScope(scopes) : !hasPlaylistScopes(scopes)) return fail('needs_permission');

  const path = liked
    ? `/me/tracks?limit=${PAGE_SIZE}&offset=${from}`
    : // Naming both types makes Spotify label podcast episodes as episodes,
      // so they can be told apart from tracks and left out.
      `/playlists/${id}/items?limit=${PAGE_SIZE}&offset=${from}&additional_types=track,episode`;
  const res = await spotifyTry<SpPaging<SpPlaylistEntry>>(path, token);
  if (!res.data) return fail(reasonFor(res));

  const { page, writes } = pageFromEntries(res.data, from);
  try {
    await upsertTracks(writes);
  } catch (err) {
    // The list still renders; these tracks just can't be previewed until
    // a later visit stores them.
    logger.warn({ userId, id, err: String(err) }, 'library: could not store playlist tracks');
  }
  await cacheWrite(key, page, PAGE_TTL);
  return { ok: true, value: page };
}

/**
 * The first screenful of a playlist: its details plus up to a hundred
 * tracks (two of Spotify's pages, fetched side by side).
 */
export async function openPlaylist(
  userId: string,
  id: string
): Promise<LibraryResult<{ summary: PlaylistSummary; page: TrackPage }>> {
  const summary = await getPlaylistSummary(userId, id);
  if (!summary.ok) return summary;
  if (!summary.value.openable) return fail('forbidden');

  const [first, second] = await Promise.all([
    getPlaylistTracks(userId, id, 0),
    (summary.value.trackCount ?? 0) > PAGE_SIZE
      ? getPlaylistTracks(userId, id, PAGE_SIZE)
      : Promise.resolve(null),
  ]);
  if (!first.ok) return first;
  if (!second || !second.ok || first.value.next !== PAGE_SIZE) {
    return { ok: true, value: { summary: summary.value, page: first.value } };
  }
  return {
    ok: true,
    value: {
      summary: summary.value,
      page: {
        tracks: [...first.value.tracks, ...second.value.tracks],
        total: Math.max(first.value.total, second.value.total),
        next: second.value.next,
        skipped: first.value.skipped + second.value.skipped,
      },
    },
  };
}

// ─── Albums ─────────────────────────────────────────────────────────────────

/**
 * An album's tracks in running order, for pressing play on an album the
 * listener hasn't heard. Catalogue data, so the app's own token is enough —
 * which also makes it available to the demo.
 */
export async function getAlbumTracks(albumId: string): Promise<LibraryResult<LibraryTrack[]>> {
  if (!isSpotifyId(albumId)) return fail('not_found');
  const key = `listen:album:v1:${albumId}`;
  const hit = await cacheRead<LibraryTrack[]>(key);
  if (hit) return { ok: true, value: hit };

  let token: string;
  try {
    token = await getAppAccessToken();
  } catch (err) {
    logger.warn({ err: String(err) }, 'library: no app token for album lookup');
    return fail('unavailable');
  }
  const res = await spotifyTry<SpAlbum>(`/albums/${albumId}`, token);
  if (!res.data) return fail(reasonFor(res));

  const writes = tracksFromAlbum(res.data);
  if (writes.length === 0) return fail('not_found');
  try {
    await upsertTracks(writes);
  } catch (err) {
    logger.warn({ albumId, err: String(err) }, 'library: could not store album tracks');
  }
  const tracks = writes.map((w) => toLibraryTrack(w));
  await cacheWrite(key, tracks, ALBUM_TTL);
  return { ok: true, value: tracks };
}
