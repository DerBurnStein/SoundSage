// SoundSage — demo history engine
// The demo account is topped up by asking the engine for "everything since
// the last stored play". That only works if the engine is deterministic
// and if generating a span in pieces gives the same plays as generating it
// whole — those are the invariants pinned here.

import { describe, it, expect } from 'vitest';
import rawCatalog from '@/lib/demo/catalog.json';
import {
  generateDay,
  generateBetween,
  playsForDay,
  dayNumber,
  dayFromNumber,
  localDayOf,
  type Catalog,
} from '@/lib/demo/engine';

const catalog = rawCatalog as Catalog;
const TZ = 'America/New_York';
const trackById = new Map(catalog.tracks.map((t) => [t.id, t]));
const DAY_MS = 86_400_000;

describe('demo catalogue', () => {
  it('has artwork, a duration and a known primary artist for every track', () => {
    const artists = new Set(catalog.artists.map((a) => a.id));
    for (const t of catalog.tracks) {
      expect(t.img, t.n).toMatch(/^https:\/\/i\.scdn\.co\/image\//);
      expect(t.d).toBeGreaterThan(60_000);
      expect(artists.has(t.p), t.n).toBe(true);
      expect(t.a.length).toBe(t.an.length);
    }
  });

  it('gives every artist at least one genre', () => {
    for (const a of catalog.artists) expect(a.g.length, a.n).toBeGreaterThan(0);
  });
});

describe('generateDay', () => {
  const day = { y: 2026, m: 11, d: 7 };

  it('is deterministic', () => {
    const a = generateDay(catalog, day, TZ);
    const b = generateDay(catalog, day, TZ);
    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it('only plays tracks from the catalogue, for a plausible length of time', () => {
    for (const play of generateDay(catalog, day, TZ)) {
      const track = trackById.get(play.trackId);
      expect(track).toBeDefined();
      expect(play.msPlayed).toBeGreaterThanOrEqual(31_000);
      expect(play.msPlayed).toBeLessThanOrEqual(Math.max(31_000, track!.d));
    }
  });

  it('never has the listener in two places at once', () => {
    // Over a couple of months, each play must start after the one before
    // it finished (playedAt is the moment a play ended).
    for (let n = dayNumber(day) - 60; n <= dayNumber(day); n++) {
      const plays = generateDay(catalog, dayFromNumber(n), TZ);
      for (let i = 1; i < plays.length; i++) {
        const startedAt = plays[i]!.playedAt.getTime() - plays[i]!.msPlayed;
        expect(startedAt).toBeGreaterThanOrEqual(plays[i - 1]!.playedAt.getTime());
      }
    }
  });

  it('produces different days', () => {
    const other = generateDay(catalog, { y: 2026, m: 11, d: 8 }, TZ);
    expect(other.map((p) => p.trackId)).not.toEqual(generateDay(catalog, day, TZ).map((p) => p.trackId));
  });
});

describe('generateBetween', () => {
  const until = new Date('2026-12-02T23:10:00Z');
  const after = new Date(until.getTime() - 40 * DAY_MS);

  it('stays inside the requested window and is sorted', () => {
    const plays = generateBetween(catalog, after, until, TZ);
    expect(plays.length).toBeGreaterThan(400);
    for (let i = 0; i < plays.length; i++) {
      const t = plays[i]!.playedAt.getTime();
      expect(t).toBeGreaterThan(after.getTime());
      expect(t).toBeLessThanOrEqual(until.getTime());
      if (i > 0) expect(t).toBeGreaterThanOrEqual(plays[i - 1]!.playedAt.getTime());
    }
  });

  it('gives the same plays whether a span is generated whole or in pieces', () => {
    // This is exactly what the rolling top-up relies on.
    const whole = generateBetween(catalog, after, until, TZ);
    const cuts = [0, 3.5, 11.25, 11.26, 27, 39.9, 40].map((d) => new Date(after.getTime() + d * DAY_MS));
    const pieces = [];
    for (let i = 1; i < cuts.length; i++) {
      pieces.push(...generateBetween(catalog, cuts[i - 1]!, cuts[i]!, TZ));
    }
    expect(pieces).toEqual(whole);
  });

  it('never produces the same (track, instant) twice — the unique index would reject it', () => {
    const plays = generateBetween(catalog, new Date(until.getTime() - 200 * DAY_MS), until, TZ);
    const keys = new Set(plays.map((p) => `${p.trackId}:${p.playedAt.getTime()}`));
    expect(keys.size).toBe(plays.length);
  });

  it('returns nothing for an empty or inverted window', () => {
    expect(generateBetween(catalog, until, until, TZ)).toEqual([]);
    expect(generateBetween(catalog, until, after, TZ)).toEqual([]);
  });
});

describe('the shape of a generated year', () => {
  const until = new Date('2026-12-02T12:00:00Z');
  const plays = generateBetween(catalog, new Date(until.getTime() - 365 * DAY_MS), until, TZ);

  it('reads like a real listener: no single track or artist swallows the year', () => {
    const perTrack = new Map<string, number>();
    const perArtist = new Map<string, number>();
    for (const p of plays) {
      perTrack.set(p.trackId, (perTrack.get(p.trackId) ?? 0) + 1);
      const artist = trackById.get(p.trackId)!.p;
      perArtist.set(artist, (perArtist.get(artist) ?? 0) + 1);
    }
    expect(plays.length).toBeGreaterThan(8_000);
    expect(plays.length).toBeLessThan(18_000);
    expect(Math.max(...perTrack.values()) / plays.length).toBeLessThan(0.04);
    expect(Math.max(...perArtist.values()) / plays.length).toBeLessThan(0.25);
    expect(perTrack.size).toBeGreaterThan(500);
  });

  it('listens mostly in waking hours', () => {
    const hourOf = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hour12: false });
    let small = 0;
    for (const p of plays) {
      const h = Number(hourOf.format(p.playedAt)) % 24;
      if (h >= 2 && h < 6) small++;
    }
    expect(small / plays.length).toBeLessThan(0.05);
  });
});

describe('calendar helpers', () => {
  it('round-trips day numbers', () => {
    const day = { y: 2026, m: 2, d: 28 };
    expect(dayFromNumber(dayNumber(day))).toEqual(day);
    expect(dayFromNumber(dayNumber(day) + 1)).toEqual({ y: 2026, m: 3, d: 1 });
  });

  it('reads the local calendar day, not the UTC one', () => {
    // 03:30 UTC on the 3rd is still the evening of the 2nd in New York.
    expect(localDayOf(new Date('2026-12-03T03:30:00Z'), TZ)).toEqual({ y: 2026, m: 12, d: 2 });
  });

  it('keeps daily volume within its cap', () => {
    for (let n = dayNumber({ y: 2026, m: 1, d: 1 }); n < dayNumber({ y: 2026, m: 12, d: 31 }); n++) {
      const count = playsForDay(dayFromNumber(n));
      expect(count).toBeGreaterThanOrEqual(0);
      expect(count).toBeLessThanOrEqual(82);
    }
  });
});
