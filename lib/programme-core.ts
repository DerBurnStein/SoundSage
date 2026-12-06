// SoundSage — the Sage's programme: shapes and running order
//
// A programme is the site's own take on a radio DJ, drawn entirely from the
// listener's almanac: a handful of short sets — what they reach for at this
// hour, what has been on repeat, a month they once wore out, songs they left
// behind — each introduced by a line that says, in their own numbers, why it
// is there. Pressing play runs the sets one after another.
//
// This is the pure half of lib/programme.ts: what a programme looks like,
// which sets go in which order, and how tracks are dealt into them so that
// nothing is heard twice. No database or network.

import { titleKey } from './preview-match';
import { seededRandom, shuffled, type PlayerTrack } from './playback';
import { daypart, spreadByArtist } from './recommend-core';

export type Daypart = ReturnType<typeof daypart>;

/** The hours of the day each part covers, in the listener's own time. */
export const DAYPART_HOURS: Record<Daypart, number[]> = {
  morning: [5, 6, 7, 8, 9, 10, 11],
  afternoon: [12, 13, 14, 15, 16],
  evening: [17, 18, 19, 20, 21],
  'late-night': [22, 23, 0, 1, 2, 3, 4],
};

export type SetKind =
  | 'now'         // what they tend to have on at this hour
  | 'rotation'    // most played of the last four weeks
  | 'anniversary' // what they were playing this week, a year ago
  | 'month'       // the top of some earlier month
  | 'artist'      // one favourite artist
  | 'rediscover'  // played often, then dropped
  | 'deep'        // little-played songs by much-played artists
  | 'first';      // first heard in the last month

/** One set of a programme. */
export interface ProgrammeSet {
  /** Stable for the life of a programme: the kind, plus what it is about ("month:2025-12"). */
  id: string;
  kind: SetKind;
  /** A heading: "Long time, no hear". */
  title: string;
  /** The Sage's introduction: a sentence or two built from the listener's own figures. */
  note: string;
  tracks: PlayerTrack[];
}

export interface Programme {
  /** The listener's calendar date it was drawn up for, and which draft of that day's this is. */
  date: string;
  edition: number;
  /** "Saturday evening" — when it is for. */
  heading: string;
  sets: ProgrammeSet[];
}

/** A track that might go in a set, with the figures an introduction can quote. */
export interface CandidateTrack extends PlayerTrack {
  /** Plays that count for this set (in the month, at this time of day, …). */
  plays: number;
  /** When it was last played, in epoch milliseconds. */
  lastAt: number;
}

/** A set as first worked out: more tracks than it will keep, best first. */
export interface SetCandidate {
  kind: SetKind;
  id: string;
  tracks: CandidateTrack[];
  /**
   * The heading and note, given the track that will open the set. Written
   * last, because which track that is isn't known until the sets have been
   * dealt: an introduction must never name a song that went to another set.
   */
  intro: (lead: CandidateTrack) => { title: string; note: string };
  /** The set is about one artist, so the usual "no artist more than twice" doesn't apply. */
  oneArtist?: boolean;
  /** Keep the tracks in ranked order ("most played first") rather than as drawn. */
  ranked?: boolean;
}

export const SET_SIZE = 5;
/** A set with fewer tracks than this isn't worth introducing. */
export const MIN_SET = 3;
export const MAX_SETS = 6;
/** How many drafts of one day's programme a listener can ask for: editions 0 to this. */
export const MAX_EDITION = 30;
/** Fewer sets than this and there is no programme to speak of. */
export const MIN_SETS = 2;

/**
 * The order the sets run in. Something for right now to open, what is in
 * rotation, a look back, a favourite artist, things gone quiet, and then
 * something less familiar to close. Where two kinds do the same job only one
 * is used, and they take turns from one edition to the next — so asking for
 * another programme gives a different shape, not just different songs.
 * (`seed` decides which of each pair goes first on a given day.)
 */
export function runningOrder(available: readonly SetKind[], seed: string, edition = 0): SetKind[] {
  const has = new Set(available);
  const random = seededRandom(`${seed}:order`);
  const either = (a: SetKind, b: SetKind): SetKind | null => {
    const turn = (Math.floor(random() * 2) + edition) % 2;
    const [first, second] = turn === 0 ? [a, b] : [b, a];
    return has.has(first) ? first : has.has(second) ? second : null;
  };

  const lookBack = either('anniversary', 'month');
  const closer = either('deep', 'first');
  const plan: (SetKind | null)[] = ['now', 'rotation', lookBack, 'artist', 'rediscover', closer];
  const order = plan.filter((k): k is SetKind => k !== null && has.has(k));
  // Room left over: bring in whichever of the alternates was passed up.
  for (const spare of ['month', 'anniversary', 'first', 'deep'] as const) {
    if (order.length >= MAX_SETS) break;
    if (has.has(spare) && !order.includes(spare)) order.push(spare);
  }
  return order.slice(0, MAX_SETS);
}

/** The same song under another id (a remaster, a single edit) is still the same song. */
const songKey = (t: PlayerTrack) => `${titleKey(t.name)}\u0000${(t.artist.split(',')[0] ?? '').trim().toLowerCase()}`;

/**
 * Deals tracks into the sets, in running order. No track is used twice in a
 * programme, no artist appears more than twice in a set (unless the set is
 * about that artist), and each set draws its handful from the top of its
 * list by the seed — so one day's first programme is the same every time it
 * is opened, and the next edition differs.
 */
export function assemble(candidates: readonly SetCandidate[], order: readonly SetKind[], seed: string): ProgrammeSet[] {
  const byKind = new Map(candidates.map((c) => [c.kind, c] as const));
  const usedIds = new Set<string>();
  const usedSongs = new Set<string>();
  const sets: ProgrammeSet[] = [];

  for (const kind of order) {
    const candidate = byKind.get(kind);
    if (!candidate) continue;

    const fresh: CandidateTrack[] = [];
    const seenHere = new Set<string>();
    for (const track of candidate.tracks) {
      const key = songKey(track);
      if (usedIds.has(track.id) || usedSongs.has(key) || seenHere.has(key)) continue;
      seenHere.add(key);
      fresh.push(track);
    }
    const eligible = candidate.oneArtist ? fresh : spreadByArtist(fresh, 2);
    if (eligible.length < MIN_SET) continue;

    // Draw from the best dozen. The highest-ranked of the draw opens the
    // set (it is the one the introduction may name); the rest follow in
    // ranked order where the set's point is the ranking, as drawn otherwise.
    const pool = eligible.slice(0, 12);
    const drawn = shuffled(pool, seededRandom(`${seed}:${candidate.id}`)).slice(0, SET_SIZE);
    const inRank = pool.filter((t) => drawn.includes(t));
    const lead = inRank[0]!;
    const chosen = candidate.ranked ? inRank : [lead, ...drawn.filter((t) => t !== lead)];

    for (const track of chosen) {
      usedIds.add(track.id);
      usedSongs.add(songKey(track));
    }
    sets.push({
      id: candidate.id,
      kind: candidate.kind,
      ...candidate.intro(lead),
      // The figures were for writing the introduction; the player doesn't need them.
      tracks: chosen.map(({ plays: _plays, lastAt: _lastAt, ...track }) => track),
    });
    if (sets.length === MAX_SETS) break;
  }
  return sets;
}

/** Where each set starts in the programme played end to end, for the player. */
export function setBoundaries(sets: readonly ProgrammeSet[]): { from: number; count: number }[] {
  let from = 0;
  return sets.map((set) => {
    const at = { from, count: set.tracks.length };
    from += set.tracks.length;
    return at;
  });
}

/** The index of the set that queue position `index` falls in, or -1. */
export function setAt(bounds: readonly { from: number; count: number }[], index: number): number {
  return bounds.findIndex((b) => index >= b.from && index < b.from + b.count);
}

// ─── Words ──────────────────────────────────────────────────────────────────

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const PART: Record<Daypart, string> = {
  morning: 'morning',
  afternoon: 'afternoon',
  evening: 'evening',
  'late-night': 'night',
};

/** "Saturday evening" — the occasion a programme is drawn up for. `weekday` is 0 for Sunday. */
export function occasion(weekday: number, hour: number): string {
  const part = daypart(hour);
  // The small hours still belong to the night before.
  const day = part === 'late-night' && hour < 5 ? (weekday + 6) % 7 : weekday;
  return `${WEEKDAYS[((day % 7) + 7) % 7]} ${PART[part]}`;
}

/** "December 2025" from "2025-12". */
export function monthTitle(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** "March 2025" for a moment in time. */
export function monthOf(when: Date): string {
  return when.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const quoted = (name: string) => `“${name}”`;

/**
 * The Sage's introductions. Each takes the figures behind a set and returns
 * its heading and its note. Kept together so the voice stays one voice:
 * plain, second person, and never claiming more than the numbers say.
 */
export const INTRO = {
  now(part: Daypart, top: { name: string; plays: number }) {
    const titles: Record<Daypart, string> = {
      morning: 'Morning regulars',
      afternoon: 'Afternoon regulars',
      evening: 'Evening regulars',
      'late-night': 'Late-night regulars',
    };
    const when: Record<Daypart, string> = {
      morning: 'in the morning',
      afternoon: 'in the afternoon',
      evening: 'in the evening',
      'late-night': 'late at night',
    };
    return {
      title: titles[part],
      note: `To begin, what you tend to reach for ${when[part]}. ${quoted(top.name)} has been on ${count(top.plays, 'time')} at this time of day.`,
    };
  },
  rotation(top: { name: string; plays: number }) {
    return {
      title: 'In heavy rotation',
      note: `Your most-played of the past four weeks, led by ${quoted(top.name)} with ${count(top.plays, 'play')}.`,
    };
  },
  anniversary(year: number, top: { name: string }) {
    return {
      title: `This week in ${year}`,
      note: `A year ago this week you were playing these, ${quoted(top.name)} most of all.`,
    };
  },
  month(month: string, total: number, sameMonthLastYear: boolean) {
    return {
      title: sameMonthLastYear ? 'This month, last year' : `Back to ${monthTitle(month)}`,
      note: `${monthTitle(month)} came to ${count(total, 'play')} in your almanac. These were on top.`,
    };
  },
  artist(artist: { name: string; plays: number; tracks: number }) {
    return {
      title: `A set of ${artist.name}`,
      note: `${artist.name} is in your almanac ${count(artist.plays, 'time')}, across ${count(artist.tracks, 'song')}. These are the ones you come back to.`,
    };
  },
  rediscover(top: { name: string; plays: number; lastAt: number }) {
    return {
      title: 'Long time, no hear',
      note: `You wore these out and then left them alone. ${quoted(top.name)} had ${count(top.plays, 'play')}; you last heard it in ${monthOf(new Date(top.lastAt))}.`,
    };
  },
  deep() {
    return {
      title: 'Deep cuts',
      note: 'Songs by artists you play all the time that you have only heard once or twice. A second hearing.',
    };
  },
  first(newcomers: number) {
    return {
      title: 'New to your almanac',
      note: `First heard in the last thirty days and already back for more: ${count(newcomers, 'newcomer')} so far, and these are the ones that stuck.`,
    };
  },
};
