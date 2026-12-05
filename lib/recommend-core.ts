// SoundSage — suggestions: shapes and selection rules
//
// The pure half of lib/recommendations.ts: what a shelf of suggestions looks
// like, and the rules for filling one — keep any single artist from taking
// over, rotate the picks once a day, don't offer an album the listener has
// already played under another name. No database or network.

import { normalizeName } from './artist-ids';
import { titleKey } from './preview-match';
import { seededRandom, shuffled, type PlayerTrack } from './playback';

export interface RecTrack extends PlayerTrack {
  /** A short line under the title: why it is being suggested. */
  reason?: string;
}

export interface RecAlbum {
  id: string;
  name: string;
  artist: string;
  imageUrl: string | null;
  reason?: string;
  /**
   * Where its tracks come from when play is pressed: the listener's own
   * plays of it ('history'), or the album's running order from Spotify.
   */
  source: 'history' | 'spotify';
}

interface ShelfBase {
  id: string;
  kicker: string;
  title: string;
  blurb?: string;
}
export type RecShelf =
  | (ShelfBase & { kind: 'tracks'; tracks: RecTrack[] })
  | (ShelfBase & { kind: 'albums'; albums: RecAlbum[] });

/** "9 PM", "12 AM" — an hour of the day in words. */
export function hourName(hour: number): string {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h === 0) return '12 AM';
  if (h === 12) return '12 PM';
  return h < 12 ? `${h} AM` : `${h - 12} PM`;
}

/** The part of the day an hour falls in, for shelf titles. */
export function daypart(hour: number): 'morning' | 'afternoon' | 'evening' | 'late-night' {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h >= 5 && h < 12) return 'morning';
  if (h >= 12 && h < 17) return 'afternoon';
  if (h >= 17 && h < 22) return 'evening';
  return 'late-night';
}

/** The first credited artist, normalised, for "is this the same artist" checks. */
function leadArtist(artist: string): string {
  return normalizeName(artist.split(',')[0] ?? artist);
}

/**
 * Keeps the list's order but lets each artist appear at most `perArtist`
 * times, so one heavy favourite can't fill a whole shelf.
 */
export function spreadByArtist<T extends { artist: string }>(items: T[], perArtist: number): T[] {
  const counts = new Map<string, number>();
  return items.filter((item) => {
    const key = leadArtist(item.artist);
    const n = counts.get(key) ?? 0;
    if (n >= perArtist) return false;
    counts.set(key, n + 1);
    return true;
  });
}

/**
 * Picks `count` items from the best `pool` of a ranked list. The pick is
 * random but seeded, so it holds steady for whatever period the seed covers
 * (a day, an hour) instead of reshuffling on every visit.
 */
export function rotate<T>(ranked: T[], pool: number, count: number, seed: string): T[] {
  return shuffled(ranked.slice(0, pool), seededRandom(seed)).slice(0, count);
}

/** Catalogue filler that isn't "a record you haven't played". */
const NOT_A_STUDIO_ALBUM =
  /\b(live|remix(es|ed)?|rmx|karaoke|commentary|instrumentals?|demos?|sessions?|acoustic versions?)\b/i;

export interface CandidateAlbum {
  id: string;
  name: string;
  artist: string;
  imageUrl: string | null;
  albumType?: string | null;
  releaseDate?: string | null;
  totalTracks?: number | null;
}

/**
 * From an artist's discography, the albums the listener hasn't played.
 * "Played" is judged by id and by title — a deluxe edition or remaster of a
 * record they know ("OK Computer OKNOTOK 1997 2017") isn't new to them.
 */
export function unheardAlbums(
  albums: CandidateAlbum[],
  playedIds: ReadonlySet<string>,
  playedTitleKeys: ReadonlySet<string>
): CandidateAlbum[] {
  const playedKeys = [...playedTitleKeys].filter((k) => k.length >= 3);
  const seen = new Set<string>();
  return albums.filter((album) => {
    if (!album.id || playedIds.has(album.id)) return false;
    if (album.albumType && album.albumType !== 'album') return false;
    if ((album.totalTracks ?? 99) < 4) return false;
    if (NOT_A_STUDIO_ALBUM.test(album.name)) return false;
    const key = titleKey(album.name);
    if (!key || seen.has(key)) return false;
    // The same title, or a known title plus an edition suffix.
    if (playedKeys.some((k) => key === k || key.startsWith(`${k} `))) return false;
    seen.add(key);
    return true;
  });
}

/** "1997" from "1997-05-28". */
export function yearOf(date: string | null | undefined): string | null {
  const m = /^(\d{4})/.exec(date ?? '');
  return m ? m[1]! : null;
}

/** "last March", "in 2024" — how long ago something was last played, roughly. */
export function longAgo(then: Date, now: Date): string {
  const month = then.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
  const months =
    (now.getUTCFullYear() - then.getUTCFullYear()) * 12 + (now.getUTCMonth() - then.getUTCMonth());
  if (months < 12) return `last heard in ${month}`;
  return `last heard in ${month} ${then.getUTCFullYear()}`;
}

/**
 * Of the tracks a search for an artist returned, the ones that really are
 * by that artist — a search for "Low" also returns tracks merely featuring
 * the word. At most `count`, no song twice.
 */
export function tracksBy<T extends { name: string; artistNames: string[] }>(
  artistName: string,
  results: T[],
  count: number
): T[] {
  const want = normalizeName(artistName);
  if (!want) return [];
  const titles = new Set<string>();
  const out: T[] = [];
  for (const t of results) {
    if (out.length >= count) break;
    if (normalizeName(t.artistNames[0] ?? '') !== want) continue;
    const key = titleKey(t.name);
    if (!key || titles.has(key)) continue;
    titles.add(key);
    out.push(t);
  }
  return out;
}
