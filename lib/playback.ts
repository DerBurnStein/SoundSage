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

/** Where a queue came from — shown as "Playing from …" in the player. */
export interface PlaySource {
  label: string;
  /** A page in the app that shows the same list, when there is one. */
  href?: string | null;
  /**
   * For a queue made of introduced sets (the Sage's programme): each set's
   * heading and note, and the stretch of the queue it covers, so the Now
   * Playing panel can say which set is on and why.
   */
  sets?: { title: string; note: string; from: number; count: number }[];
}

/** What SoundSage has always asked Spotify for: read-only listening data. */
export const BASE_SCOPES = [
  'user-read-recently-played',
  'user-read-currently-playing',
  'user-top-read',
  'user-read-email',
  'user-library-read', // for liked songs / saved tracks
  // The listener's own playlists, for the Listen page. Still read-only.
  'playlist-read-private',
  'playlist-read-collaborative',
];

/**
 * The extra permissions full-track playback needs. They are only requested
 * when a listener asks for in-page playback, so someone who just wants the
 * almanac is never asked to let it control their Spotify.
 *   • streaming + user-read-private — required by Spotify's Web Playback SDK
 *   • user-modify-playback-state    — to start a track on this page's player,
 *     and to pause, skip or move what is playing on another device
 *   • user-read-playback-state      — to say *which* device is playing
 *     ("Playing on Kitchen speaker"). Added after the first three, so a
 *     connection can have playback without it; nothing depends on it.
 */
export const PLAYBACK_SCOPES = [
  'streaming',
  'user-read-private',
  'user-modify-playback-state',
  'user-read-playback-state',
];

/** True when a stored scope string covers full-track playback. */
export function hasPlaybackScopes(scopes: string | null | undefined): boolean {
  const granted = new Set((scopes ?? '').split(/\s+/).filter(Boolean));
  return granted.has('streaming') && granted.has('user-modify-playback-state');
}

/**
 * True when a stored scope string lets the app ask which device is playing.
 * Without it Spotify still says what is playing, just not where.
 */
export function hasDeviceScope(scopes: string | null | undefined): boolean {
  return (scopes ?? '').split(/\s+/).includes('user-read-playback-state');
}

/**
 * True when a stored scope string lets the app read the listener's
 * playlists. Connections made before playlists were added don't have it,
 * and are asked for it the first time the Listen page needs it.
 */
export function hasPlaylistScopes(scopes: string | null | undefined): boolean {
  return (scopes ?? '').split(/\s+/).includes('playlist-read-private');
}

/** True when a stored scope string covers Liked Songs. */
export function hasLibraryScope(scopes: string | null | undefined): boolean {
  return (scopes ?? '').split(/\s+/).includes('user-library-read');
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

/**
 * A shuffled copy of a list (Fisher–Yates). `random` can be swapped for a
 * seeded generator where the order has to be repeatable.
 */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * A small repeatable random-number generator (mulberry32) seeded from a
 * string. Used where a "random" pick should stay put for a while — a shelf
 * of suggestions that changes daily, not on every page load.
 */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** "1 h 12 min" / "48 min" — the length of a list of tracks. */
export function formatDuration(ms: number): string {
  const mins = Math.max(0, Math.round((Number.isFinite(ms) ? ms : 0) / 60_000));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
