// SoundSage — Spotify library: shapes and mapping
//
// Turns what Spotify's playlist, saved-track and album endpoints return into
// the shapes the Listen pages use. Pure functions only — no database, no
// network — so they can be imported anywhere and tested directly.
//
// Spotify renamed parts of these responses in 2026 (a playlist's `tracks`
// became `items`, and each entry's `track` became `item`). Both spellings
// are read here, so the pages keep working whichever one an account gets.

import type { TrackWrite } from './catalog-write';
import type { PlayerTrack } from './playback';
import { cleanTrackName } from '@/components/primitives';

// ─── What the pages use ─────────────────────────────────────────────────────

export interface PlaylistSummary {
  /** Spotify playlist id, or 'liked' for Liked Songs. */
  id: string;
  kind: 'liked' | 'playlist';
  name: string;
  description: string | null;
  imageUrl: string | null;
  /** Covers to tile when there is no single image (the demo's playlists). */
  mosaic?: string[];
  owner: string | null;
  trackCount: number | null;
  /**
   * False for playlists made by someone else: Spotify lists them, but only
   * shares the tracks of playlists the listener made or co-edits.
   */
  openable: boolean;
  spotifyUrl: string | null;
}

export interface LibraryTrack extends PlayerTrack {
  /** When it was added to the playlist (ISO), if Spotify says. */
  addedAt: string | null;
}

export interface TrackPage {
  tracks: LibraryTrack[];
  total: number;
  /** Offset to ask for next, or null at the end. */
  next: number | null;
  /** Entries that can't be played here: local files, podcast episodes, removed tracks. */
  skipped: number;
}

// ─── What Spotify sends (the parts that are read) ───────────────────────────

interface SpImage {
  url: string;
  width?: number | null;
  height?: number | null;
}

export interface SpTrack {
  id?: string | null;
  name?: string | null;
  type?: string;
  /** Set on podcast episodes when they are sent in the older, track-shaped form. */
  episode?: boolean;
  is_local?: boolean;
  duration_ms?: number | null;
  artists?: { id?: string | null; name?: string | null }[] | null;
  album?: { id?: string | null; name?: string | null; images?: SpImage[] | null } | null;
}

export interface SpPlaylist {
  id?: string | null;
  name?: string | null;
  description?: string | null;
  collaborative?: boolean;
  images?: SpImage[] | null;
  owner?: { id?: string | null; display_name?: string | null } | null;
  external_urls?: { spotify?: string } | null;
  items?: { total?: number } | null;
  tracks?: { total?: number } | null;
}

export interface SpPlaylistEntry {
  added_at?: string | null;
  is_local?: boolean;
  item?: SpTrack | null;
  track?: SpTrack | null;
}

export interface SpPaging<T> {
  items?: (T | null)[] | null;
  total?: number;
  limit?: number;
  offset?: number;
  next?: string | null;
}

export interface SpAlbum {
  id?: string | null;
  name?: string | null;
  images?: SpImage[] | null;
  tracks?: SpPaging<SpTrack> | null;
}

// ─── Mapping ────────────────────────────────────────────────────────────────

const SPOTIFY_ID_RE = /^[A-Za-z0-9]{22}$/;

/** The largest rendition, which is what the catalogue stores. */
function bestImage(images: SpImage[] | null | undefined): string | null {
  if (!images || images.length === 0) return null;
  const sorted = images
    .filter((i) => i && typeof i.url === 'string' && i.url.startsWith('https://'))
    .sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
  return sorted[0]?.url ?? null;
}

/**
 * A Spotify track as a catalogue row, or null when it isn't something that
 * can be played here: a podcast episode, a local file, an entry whose track
 * has been removed from Spotify.
 */
export function trackFromSpotify(
  t: SpTrack | null | undefined,
  album?: { id: string | null; name: string | null; imageUrl: string | null }
): TrackWrite | null {
  if (!t || t.is_local || t.episode === true) return null;
  if (t.type && t.type !== 'track') return null;
  if (!t.id || !SPOTIFY_ID_RE.test(t.id) || !t.name) return null;
  const artists = (t.artists ?? []).filter((a) => a && a.name);
  return {
    id: t.id,
    name: t.name,
    artistNames: artists.map((a) => a.name as string),
    // Keep the two arrays parallel; every reader unnests them together.
    artistIds: artists.map((a) => a.id ?? ''),
    albumName: t.album?.name ?? album?.name ?? null,
    albumId: t.album?.id ?? album?.id ?? null,
    imageUrl: bestImage(t.album?.images) ?? album?.imageUrl ?? null,
    durationMs: t.duration_ms && t.duration_ms > 0 ? t.duration_ms : null,
  };
}

/** A catalogue row as the player and the track lists want it. */
export function toLibraryTrack(w: TrackWrite, addedAt: string | null = null): LibraryTrack {
  return {
    id: w.id,
    name: cleanTrackName(w.name),
    artist: w.artistNames.length > 0 ? w.artistNames.join(', ') : 'Unknown artist',
    album: w.albumName,
    imageUrl: w.imageUrl,
    durationMs: w.durationMs,
    addedAt,
  };
}

/** Spotify writes playlist descriptions as HTML-escaped text, sometimes with links. */
export function plainDescription(html: string | null | undefined): string | null {
  if (!html) return null;
  const text = html
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&#x2F;|&#47;/g, '/')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.slice(0, 300) : null;
}

/**
 * One of the listener's playlists. `me` is their Spotify user id, which
 * decides whether the tracks can be opened here.
 */
export function playlistFromSpotify(p: SpPlaylist | null | undefined, me: string | null): PlaylistSummary | null {
  if (!p || !p.id || !SPOTIFY_ID_RE.test(p.id)) return null;
  const count = p.items?.total ?? p.tracks?.total;
  const mine = !!me && p.owner?.id === me;
  const link = p.external_urls?.spotify;
  return {
    id: p.id,
    kind: 'playlist',
    name: (p.name ?? '').trim() || 'Untitled playlist',
    description: plainDescription(p.description),
    imageUrl: bestImage(p.images),
    owner: p.owner?.display_name ?? p.owner?.id ?? null,
    trackCount: typeof count === 'number' ? count : null,
    openable: mine || p.collaborative === true,
    // Only ever link to Spotify itself, whatever the response says.
    spotifyUrl: link && link.startsWith('https://open.spotify.com/') ? link : `https://open.spotify.com/playlist/${p.id}`,
  };
}

/** The Liked Songs entry that heads the playlist shelf. */
export function likedSummary(total: number | null): PlaylistSummary {
  return {
    id: 'liked',
    kind: 'liked',
    name: 'Liked Songs',
    description: 'Everything you have saved on Spotify, newest first.',
    imageUrl: null,
    owner: null,
    trackCount: total,
    openable: true,
    spotifyUrl: 'https://open.spotify.com/collection/tracks',
  };
}

/**
 * One page of a playlist (or of Liked Songs, whose entries have the same
 * shape) as playable tracks plus the catalogue rows to store for them.
 */
export function pageFromEntries(
  body: SpPaging<SpPlaylistEntry> | null | undefined,
  requestedOffset: number
): { page: TrackPage; writes: TrackWrite[] } {
  const entries = body?.items ?? [];
  const offset = typeof body?.offset === 'number' ? body.offset : requestedOffset;
  const total = typeof body?.total === 'number' ? body.total : offset + entries.length;

  const writes: TrackWrite[] = [];
  const tracks: LibraryTrack[] = [];
  let skipped = 0;
  for (const entry of entries) {
    const write = entry && !entry.is_local ? trackFromSpotify(entry.item ?? entry.track) : null;
    if (!write) {
      skipped += 1;
      continue;
    }
    writes.push(write);
    tracks.push(toLibraryTrack(write, entry?.added_at ?? null));
  }

  const end = offset + entries.length;
  // Trust the count over `next`: an empty page must end the paging even if
  // Spotify's total is stale.
  const next = entries.length > 0 && end < total ? end : null;
  return { page: { tracks, total, next, skipped }, writes };
}

/** An album's tracks, in running order. */
export function tracksFromAlbum(album: SpAlbum | null | undefined): TrackWrite[] {
  if (!album?.id) return [];
  const parent = { id: album.id, name: album.name ?? null, imageUrl: bestImage(album.images) };
  const out: TrackWrite[] = [];
  for (const t of album.tracks?.items ?? []) {
    const write = trackFromSpotify(t, parent);
    if (write) out.push(write);
  }
  return out;
}
