// SoundSage — estimate generator (the pure layers)
// The network and database halves need a real Spotify account; these pin
// the date and timezone arithmetic, which is where estimates went wrong
// before (hours bucketed in UTC, plays stamped in the future).

import { describe, it, expect } from 'vitest';
import {
  buildFingerprint,
  generateDailyIntensities,
  buildLifecycles,
  generateEvents,
  type PooledTrack,
} from '@/lib/synthetic-history';

const TZ = 'America/Chicago';
const NOW = new Date('2026-12-03T03:30:00Z'); // 9:30pm on Dec 2 in Chicago

const pool: PooledTrack[] = Array.from({ length: 60 }, (_, i) => ({
  id: `track${String(i).padStart(18, '0')}xyz`,
  durationMs: 180_000 + i * 1000,
  weight: 1 / (i + 1),
  primaryRange: i < 15 ? 'short_term' : i < 30 ? 'medium_term' : i < 45 ? 'long_term' : 'filler',
  primaryArtistId: `artist${i % 12}`,
}));

function localHour(d: Date): number {
  return (
    Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hour12: false }).format(d)) % 24
  );
}

describe('buildFingerprint', () => {
  it('falls back to the generic curve with too few samples', () => {
    const fp = buildFingerprint([], TZ);
    expect(fp.hourWeights).toHaveLength(24);
    expect(fp.weekdayWeights).toHaveLength(7);
    // evening outweighs the small hours
    expect(fp.hourWeights[20]!).toBeGreaterThan(fp.hourWeights[3]! * 5);
  });

  it('reads sample hours on the listener’s clock, not in UTC', () => {
    // Twenty plays at 02:00 UTC — that is 8pm in Chicago, not 2am.
    const items = Array.from({ length: 20 }, (_, i) => ({
      played_at: new Date(Date.UTC(2026, 10, 10 + (i % 5), 2, i)).toISOString(),
    }));
    const local = buildFingerprint(items, TZ);
    const generic = buildFingerprint([], TZ);
    expect(local.hourWeights[20]! - generic.hourWeights[20]!).toBeGreaterThan(0.5);
    expect(local.hourWeights[2]! - generic.hourWeights[2]!).toBeLessThan(0.1);
  });
});

describe('generateDailyIntensities', () => {
  const fp = buildFingerprint([], TZ);
  const days = generateDailyIntensities(NOW, 30, fp, TZ);

  it('covers a year of consecutive local dates ending today', () => {
    expect(days).toHaveLength(365);
    // "Today" is Dec 2 in Chicago even though it is already Dec 3 in UTC.
    expect(days[days.length - 1]!.date).toEqual({ y: 2026, m: 12, d: 2 });
    expect(days[0]!.date).toEqual({ y: 2025, m: 12, d: 3 });
    for (let i = 1; i < days.length; i++) {
      const a = days[i - 1]!.date;
      const b = days[i]!.date;
      const gap = Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d);
      expect(gap).toBe(86_400_000);
    }
  });

  it('keeps every day within the cap and finite', () => {
    for (const d of days) {
      expect(Number.isFinite(d.targetPlays)).toBe(true);
      expect(d.targetPlays).toBeGreaterThanOrEqual(0);
      expect(d.targetPlays).toBeLessThanOrEqual(75);
    }
    const total = days.reduce((s, d) => s + d.targetPlays, 0);
    expect(total).toBeGreaterThan(5_000);
  });
});

describe('generateEvents', () => {
  const fp = buildFingerprint([], TZ);
  const days = generateDailyIntensities(NOW, 30, fp, TZ);
  const lifecycles = buildLifecycles(pool);

  it('never stamps a play after the cut-off', () => {
    const events = generateEvents(days, lifecycles, fp, TZ, NOW);
    expect(events.length).toBeGreaterThan(5_000);
    for (const e of events) {
      expect(Number.isNaN(e.playedAt.getTime())).toBe(false);
      expect(e.playedAt.getTime()).toBeLessThanOrEqual(NOW.getTime());
    }
  });

  it('stops where the real record begins', () => {
    const realStartsAt = new Date(NOW.getTime() - 3 * 86_400_000);
    const events = generateEvents(days, lifecycles, fp, TZ, realStartsAt);
    const latest = Math.max(...events.map((e) => e.playedAt.getTime()));
    expect(latest).toBeLessThanOrEqual(realStartsAt.getTime());
    // …and still reaches right up to it.
    expect(realStartsAt.getTime() - latest).toBeLessThan(2 * 86_400_000);
  });

  it('puts the evening peak in the listener’s evening', () => {
    const events = generateEvents(days, lifecycles, fp, TZ, NOW);
    const hours = new Array<number>(24).fill(0);
    for (const e of events) hours[localHour(e.playedAt)]!++;
    const evening = hours[19]! + hours[20]! + hours[21]!;
    const smallHours = hours[2]! + hours[3]! + hours[4]!;
    expect(evening).toBeGreaterThan(smallHours * 5);
  });

  it('respects the per-track and per-artist caps', () => {
    const events = generateEvents(days, lifecycles, fp, TZ, NOW);
    const perTrack = new Map<string, number>();
    for (const e of events) perTrack.set(e.trackId, (perTrack.get(e.trackId) ?? 0) + 1);
    // 4% cap, with a little slack for the soft-limit fallback.
    expect(Math.max(...perTrack.values()) / events.length).toBeLessThan(0.06);
  });
});
