// SoundSage — in-page player: shared pieces
//
// Small, dependency-free helpers used by both the browser player and the
// routes behind it. Nothing here touches the database or the network, so
// it is safe to import from client components.

/** A track as the player knows it: enough to show it and to look it up. */
export interface PlayerTrack {
  /** Track id as stored in the catalogue (a Spotify id for anything synced). */
  id: string;
  name: string;
  /** Artist names, already joined for display. */
  artist: string;
  album?: string | null;
  imageUrl?: string | null;
  durationMs?: number | null;
}

/** What SoundSage has always asked Spotify for: read-only listening data. */
export const BASE_SCOPES = [
  'user-read-recently-played',
  'user-read-currently-playing',
  'user-top-read',
  'user-read-email',
  'user-library-read', // for liked songs / saved tracks
];

/**
 * The extra permissions full-track playback needs. They are only requested
 * when a listener asks for in-page playback, so someone who just wants the
 * almanac is never asked to let it control their Spotify.
 *   • streaming + user-read-private — required by Spotify's Web Playback SDK
 *   • user-modify-playback-state    — to start a track on this page's player
 */
export const PLAYBACK_SCOPES = ['streaming', 'user-read-private', 'user-modify-playback-state'];

/** True when a stored scope string covers full-track playback. */
export function hasPlaybackScopes(scopes: string | null | undefined): boolean {
  const granted = new Set((scopes ?? '').split(/\s+/).filter(Boolean));
  return granted.has('streaming') && granted.has('user-modify-playback-state');
}

const SPOTIFY_ID_RE = /^[A-Za-z0-9]{22}$/;

/** Imported history can carry ids Spotify has never heard of; those can't be queued there. */
export function isSpotifyId(id: string | null | undefined): id is string {
  return typeof id === 'string' && SPOTIFY_ID_RE.test(id);
}

/**
 * The slice of a queue to hand to Spotify when the listener presses play on
 * `index`. Spotify takes a plain list of tracks plus a starting position, so
 * ids it can't play are dropped and the list is windowed around the chosen
 * track when it is long. Returns null when the chosen track itself is not a
 * Spotify track.
 */
export function playbackWindow(
  ids: string[],
  index: number,
  max = 100
): { ids: string[]; index: number } | null {
  if (!isSpotifyId(ids[index])) return null;
  const playable: string[] = [];
  let position = 0;
  ids.forEach((id, i) => {
    if (!isSpotifyId(id)) return;
    if (i === index) position = playable.length;
    playable.push(id);
  });
  if (playable.length <= max) return { ids: playable, index: position };
  // Keep a little of what came before so "previous" still works, and as
  // much as possible of what comes next.
  const start = Math.max(0, Math.min(position - 20, playable.length - max));
  return { ids: playable.slice(start, start + max), index: position - start };
}

/** "3:07" — player clock. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
