// SoundSage — the Sage's programme: which sets run in which order, how
// tracks are dealt into them, and the words that introduce each.
import { describe, it, expect } from 'vitest';
import {
  INTRO,
  MAX_SETS,
  MIN_SET,
  SET_SIZE,
  assemble,
  monthOf,
  monthTitle,
  occasion,
  runningOrder,
  setAt,
  setBoundaries,
  type CandidateTrack,
  type SetCandidate,
  type SetKind,
} from '@/lib/programme-core';

const ALL: SetKind[] = ['now', 'rotation', 'anniversary', 'month', 'artist', 'rediscover', 'deep', 'first'];

// ─── The running order ──────────────────────────────────────────────────────

describe('runningOrder', () => {
  it('opens with now and rotation, looks back, spotlights an artist, then goes further afield', () => {
    const order = runningOrder(ALL, 'someone:2026-12-05');
    expect(order).toHaveLength(MAX_SETS);
    expect(order.slice(0, 2)).toEqual(['now', 'rotation']);
    expect(['anniversary', 'month']).toContain(order[2]);
    expect(order.slice(3, 5)).toEqual(['artist', 'rediscover']);
    expect(['deep', 'first']).toContain(order[5]);
  });

  it('never lists a kind twice', () => {
    for (let edition = 0; edition < 6; edition++) {
      const order = runningOrder(ALL, 'seed', edition);
      expect(new Set(order).size).toBe(order.length);
    }
  });

  it('gives the next edition a different shape: the alternates take turns', () => {
    const first = runningOrder(ALL, 'someone:2026-12-05', 0);
    const second = runningOrder(ALL, 'someone:2026-12-05', 1);
    const third = runningOrder(ALL, 'someone:2026-12-05', 2);
    expect(second[2]).not.toBe(first[2]);
    expect(second[5]).not.toBe(first[5]);
    expect(third).toEqual(first);
  });

  it('is the same every time for the same day and edition', () => {
    expect(runningOrder(ALL, 'a:2026-12-05', 3)).toEqual(runningOrder(ALL, 'a:2026-12-05', 3));
  });

  it('uses whichever alternate exists when only one does', () => {
    for (let edition = 0; edition < 4; edition++) {
      const order = runningOrder(['now', 'rotation', 'month', 'artist', 'rediscover', 'first'], 'seed', edition);
      expect(order).toEqual(['now', 'rotation', 'month', 'artist', 'rediscover', 'first']);
    }
  });

  it('leaves out what can’t be made, and fills the room with the spare alternates', () => {
    // A short history: nothing to look back on a year, no artist deep enough.
    const order = runningOrder(['now', 'rotation', 'rediscover', 'deep', 'first'], 'seed');
    expect(order.slice(0, 3)).toEqual(['now', 'rotation', 'rediscover']);
    expect(order.slice(3).sort()).toEqual(['deep', 'first']);
  });

  it('returns nothing when nothing can be made', () => {
    expect(runningOrder([], 'seed')).toEqual([]);
  });
});

// ─── Dealing the tracks ─────────────────────────────────────────────────────

let serial = 0;
const song = (name: string, artist = 'Artist', plays = 10): CandidateTrack => ({
  id: `id-${++serial}`,
  name,
  artist,
  album: null,
  imageUrl: null,
  durationMs: 200_000,
  plays,
  lastAt: Date.UTC(2026, 0, 1),
});

/** `n` songs by `n` different artists, most played first. */
const many = (prefix: string, n: number): CandidateTrack[] =>
  Array.from({ length: n }, (_, i) => song(`${prefix} ${i + 1}`, `${prefix} artist ${i + 1}`, 100 - i));

const candidate = (kind: SetKind, tracks: CandidateTrack[], extra: Partial<SetCandidate> = {}): SetCandidate => ({
  kind,
  id: kind,
  tracks,
  intro: (lead) => ({ title: `${kind} set`, note: `Opens with ${lead.name}, played ${lead.plays} times.` }),
  ...extra,
});

describe('assemble', () => {
  it('makes a set of five from each candidate, in running order', () => {
    const sets = assemble([candidate('rotation', many('R', 9)), candidate('now', many('N', 9))], ['now', 'rotation'], 'seed');
    expect(sets.map((s) => s.kind)).toEqual(['now', 'rotation']);
    for (const set of sets) expect(set.tracks).toHaveLength(SET_SIZE);
  });

  it('never plays a track twice in a programme', () => {
    const shared = many('S', 8);
    const sets = assemble(
      [candidate('now', shared), candidate('rotation', [...shared, ...many('R', 8)])],
      ['now', 'rotation'],
      'seed'
    );
    const ids = sets.flatMap((s) => s.tracks.map((t) => t.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('counts a remaster or single edit as the same song', () => {
    const original = song('Let Down', 'Radiohead');
    const remaster = song('Let Down - Remastered', 'Radiohead');
    const sets = assemble(
      [candidate('now', [original, ...many('N', 2)]), candidate('rotation', [remaster, ...many('R', 4)])],
      ['now', 'rotation'],
      'seed'
    );
    const names = sets.flatMap((s) => s.tracks.map((t) => t.name));
    expect(names.filter((n) => n.startsWith('Let Down'))).toHaveLength(1);
  });

  it('keeps any one artist to two songs in a set', () => {
    const tracks = [...Array.from({ length: 6 }, (_, i) => song(`Hog ${i}`, 'One Band')), ...many('Other', 6)];
    const [set] = assemble([candidate('now', tracks)], ['now'], 'seed');
    expect(set!.tracks.filter((t) => t.artist === 'One Band').length).toBeLessThanOrEqual(2);
  });

  it('lets a set that is about one artist be all that artist', () => {
    const tracks = Array.from({ length: 8 }, (_, i) => song(`Song ${i}`, 'One Band', 50 - i));
    const [set] = assemble([candidate('artist', tracks, { oneArtist: true })], ['artist'], 'seed');
    expect(set!.tracks).toHaveLength(SET_SIZE);
    expect(set!.tracks.every((t) => t.artist === 'One Band')).toBe(true);
  });

  it('drops a set that is left with too few songs', () => {
    const shared = many('S', MIN_SET - 1 + SET_SIZE);
    const sets = assemble(
      [candidate('now', shared.slice(0, SET_SIZE)), candidate('rotation', shared.slice(0, SET_SIZE + MIN_SET - 1))],
      ['now', 'rotation'],
      'seed'
    );
    // Rotation had only two songs that weren't already in the first set.
    expect(sets.map((s) => s.kind)).toEqual(['now']);
  });

  it('keeps ranked sets in ranked order', () => {
    const tracks = many('R', 12);
    const [set] = assemble([candidate('rotation', tracks, { ranked: true })], ['rotation'], 'seed');
    const positions = set!.tracks.map((t) => tracks.findIndex((x) => x.id === t.id));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('opens every set with the song its introduction names', () => {
    for (const ranked of [true, false]) {
      const [set] = assemble([candidate('now', many('N', 12), { ranked })], ['now'], `seed-${ranked}`);
      expect(set!.note).toContain(`Opens with ${set!.tracks[0]!.name},`);
    }
  });

  it('never introduces a set with a song that went to an earlier one', () => {
    // Both lists are led by the same song. It goes to the first set, so the
    // second set's note has to be about a song that is actually in it.
    const hit = song('The Hit', 'Hitmaker', 500);
    const sets = assemble(
      [candidate('now', [hit, ...many('N', 6)]), candidate('rotation', [hit, ...many('R', 6)], { ranked: true })],
      ['now', 'rotation'],
      'seed'
    );
    expect(sets[0]!.tracks[0]!.name).toBe('The Hit');
    expect(sets[1]!.note).not.toContain('The Hit');
    expect(sets[1]!.note).toContain(sets[1]!.tracks[0]!.name);
  });

  it('gives the player plain tracks, without the figures used for the introduction', () => {
    const [set] = assemble([candidate('now', many('N', 6))], ['now'], 'seed');
    expect(set!.tracks[0]).not.toHaveProperty('plays');
    expect(set!.tracks[0]).not.toHaveProperty('lastAt');
    expect(set!.tracks[0]).toMatchObject({ durationMs: 200_000 });
  });

  it('draws the same songs for the same seed and different ones for another', () => {
    const tracks = many('N', 12);
    const pick = (seed: string) => assemble([candidate('now', tracks)], ['now'], seed)[0]!.tracks.map((t) => t.id);
    expect(pick('monday')).toEqual(pick('monday'));
    const draws = new Set(['a', 'b', 'c', 'd', 'e', 'f'].map((s) => pick(s).join()));
    expect(draws.size).toBeGreaterThan(1);
  });

  it('stops at six sets and skips kinds it has no candidate for', () => {
    const candidates = ALL.map((kind) => candidate(kind, many(kind, 8)));
    expect(assemble(candidates, ALL, 'seed')).toHaveLength(MAX_SETS);
    expect(assemble([candidate('now', many('N', 8))], ['rotation', 'now'], 'seed').map((s) => s.kind)).toEqual(['now']);
  });
});

// ─── Finding the set that is on ─────────────────────────────────────────────

describe('setBoundaries / setAt', () => {
  const sets = assemble(
    [candidate('now', many('N', 5)), candidate('rotation', many('R', 3)), candidate('artist', many('A', 5))],
    ['now', 'rotation', 'artist'],
    'seed'
  );
  const bounds = setBoundaries(sets);

  it('says where each set starts in the programme played end to end', () => {
    expect(bounds).toEqual([
      { from: 0, count: 5 },
      { from: 5, count: 3 },
      { from: 8, count: 5 },
    ]);
  });

  it('finds the set a queue position falls in', () => {
    expect(setAt(bounds, 0)).toBe(0);
    expect(setAt(bounds, 4)).toBe(0);
    expect(setAt(bounds, 5)).toBe(1);
    expect(setAt(bounds, 7)).toBe(1);
    expect(setAt(bounds, 12)).toBe(2);
  });

  it('says so when the position is outside the programme', () => {
    expect(setAt(bounds, 13)).toBe(-1);
    expect(setAt(bounds, -1)).toBe(-1);
    expect(setAt([], 0)).toBe(-1);
  });
});

// ─── Words ──────────────────────────────────────────────────────────────────

describe('occasion', () => {
  it('names the day and the part of it', () => {
    expect(occasion(6, 20)).toBe('Saturday evening');
    expect(occasion(1, 8)).toBe('Monday morning');
    expect(occasion(3, 14)).toBe('Wednesday afternoon');
    expect(occasion(5, 23)).toBe('Friday night');
  });

  it('counts the small hours as the night before', () => {
    expect(occasion(0, 2)).toBe('Saturday night');
    expect(occasion(1, 0)).toBe('Sunday night');
    // Five o'clock is morning again.
    expect(occasion(0, 5)).toBe('Sunday morning');
  });
});

describe('monthTitle / monthOf', () => {
  it('writes a month out', () => {
    expect(monthTitle('2025-12')).toBe('December 2025');
    expect(monthTitle('2026-02')).toBe('February 2026');
    expect(monthOf(new Date(Date.UTC(2025, 2, 15)))).toBe('March 2025');
  });

  it('hands back what it can’t read', () => {
    expect(monthTitle('whenever')).toBe('whenever');
  });
});

describe('the Sage’s introductions', () => {
  it('quote the listener’s own figures', () => {
    expect(INTRO.now('evening', { name: 'Treefingers', plays: 64 })).toEqual({
      title: 'Evening regulars',
      note: 'To begin, what you tend to reach for in the evening. “Treefingers” has been on 64 times at this time of day.',
    });
    expect(INTRO.rotation({ name: 'Fireworks', plays: 18 }).note).toBe(
      'Your most-played of the past four weeks, led by “Fireworks” with 18 plays.'
    );
    expect(INTRO.artist({ name: 'Khruangbin', plays: 1670, tracks: 26 }).note).toBe(
      'Khruangbin is in your almanac 1,670 times, across 26 songs. These are the ones you come back to.'
    );
    expect(INTRO.rediscover({ name: 'Have a Cigar', plays: 24, lastAt: Date.UTC(2025, 11, 9) }).note).toBe(
      'You wore these out and then left them alone. “Have a Cigar” had 24 plays; you last heard it in December 2025.'
    );
  });

  it('get singular and plural right', () => {
    expect(INTRO.rotation({ name: 'X', plays: 1 }).note).toContain('with 1 play.');
    expect(INTRO.now('morning', { name: 'X', plays: 1 }).note).toContain('has been on 1 time at');
    expect(INTRO.first(1).note).toContain('1 newcomer so far');
    expect(INTRO.first(4).note).toContain('4 newcomers so far');
  });

  it('title a look back by what it is', () => {
    expect(INTRO.month('2025-12', 1034, true).title).toBe('This month, last year');
    expect(INTRO.month('2026-02', 993, false).title).toBe('Back to February 2026');
    expect(INTRO.month('2026-02', 993, false).note).toBe('February 2026 came to 993 plays in your almanac. These were on top.');
    expect(INTRO.anniversary(2025, { name: 'A Pearl' })).toEqual({
      title: 'This week in 2025',
      note: 'A year ago this week you were playing these, “A Pearl” most of all.',
    });
  });

  it('have a heading for every part of the day', () => {
    expect(INTRO.now('morning', { name: 'X', plays: 2 }).title).toBe('Morning regulars');
    expect(INTRO.now('afternoon', { name: 'X', plays: 2 }).title).toBe('Afternoon regulars');
    expect(INTRO.now('late-night', { name: 'X', plays: 2 }).title).toBe('Late-night regulars');
    expect(INTRO.now('late-night', { name: 'X', plays: 2 }).note).toContain('late at night');
  });
});
