// SoundSage — streaks and records
import { describe, it, expect } from 'vitest';
import { computeRecords, localDateString, sameDayLastYear, type DayCount } from '@/lib/records';

const day = (date: string, plays: number, mins = plays * 3): DayCount => ({ date, plays, mins });

describe('computeRecords', () => {
  it('handles an empty history', () => {
    const r = computeRecords([], '2026-12-02');
    expect(r.firstPlayDate).toBeNull();
    expect(r.currentStreak).toBe(0);
    expect(r.longestStreak).toBe(0);
    expect(r.busiestDay).toBeNull();
  });

  it('counts a streak that runs through today', () => {
    const r = computeRecords(
      [day('2026-11-29', 4), day('2026-11-30', 9), day('2026-12-01', 2), day('2026-12-02', 5)],
      '2026-12-02'
    );
    expect(r.currentStreak).toBe(4);
    expect(r.longestStreak).toBe(4);
    expect(r.daysListened).toBe(4);
    expect(r.totalPlays).toBe(20);
  });

  it('keeps a streak alive when today has no plays yet', () => {
    const r = computeRecords([day('2026-11-30', 9), day('2026-12-01', 2)], '2026-12-02');
    expect(r.currentStreak).toBe(2);
  });

  it('ends the streak after a full missed day', () => {
    const r = computeRecords([day('2026-11-29', 9), day('2026-11-30', 2)], '2026-12-02');
    expect(r.currentStreak).toBe(0);
    expect(r.longestStreak).toBe(2);
    expect(r.longestStreakEnd).toBe('2026-11-30');
  });

  it('finds the longest run even when it is not the latest', () => {
    const r = computeRecords(
      [
        day('2026-01-01', 1), day('2026-01-02', 1), day('2026-01-03', 1), day('2026-01-04', 1),
        day('2026-01-06', 1),
        day('2026-12-01', 1), day('2026-12-02', 1),
      ],
      '2026-12-02'
    );
    expect(r.longestStreak).toBe(4);
    expect(r.longestStreakEnd).toBe('2026-01-04');
    expect(r.currentStreak).toBe(2);
  });

  it('crosses month and year boundaries', () => {
    const r = computeRecords(
      [day('2025-12-30', 1), day('2025-12-31', 1), day('2026-01-01', 1), day('2026-01-02', 1)],
      '2026-01-02'
    );
    expect(r.longestStreak).toBe(4);
    expect(r.firstPlayDate).toBe('2025-12-30');
  });

  it('picks the busiest day and ignores zero-play days and input order', () => {
    const r = computeRecords(
      [day('2026-03-03', 12), day('2026-03-01', 40, 150), day('2026-03-02', 0), day('2026-03-04', 39)],
      '2026-03-10'
    );
    expect(r.busiestDay).toEqual({ date: '2026-03-01', plays: 40, mins: 150 });
    expect(r.daysListened).toBe(3);
    // the zero-play day breaks the run between the 1st and the 3rd
    expect(r.longestStreak).toBe(2);
  });
});

describe('sameDayLastYear', () => {
  it('steps back one year on the same date', () => {
    expect(sameDayLastYear('2026-12-02')).toBe('2025-12-02');
    expect(sameDayLastYear('2026-01-01')).toBe('2025-01-01');
  });

  it('lands on 28 February when last year had no 29th', () => {
    expect(sameDayLastYear('2028-02-29')).toBe('2027-02-28');
  });

  it('keeps 29 February when stepping into a leap year is not involved', () => {
    expect(sameDayLastYear('2029-02-28')).toBe('2028-02-28');
  });
});

describe('localDateString', () => {
  it('uses the listener’s calendar', () => {
    const instant = new Date('2026-12-03T03:30:00Z');
    expect(localDateString(instant, 'America/Chicago')).toBe('2026-12-02');
    expect(localDateString(instant, 'Asia/Tokyo')).toBe('2026-12-03');
    expect(localDateString(instant, 'UTC')).toBe('2026-12-03');
  });

  it('falls back to UTC for an unknown zone', () => {
    expect(localDateString(new Date('2026-12-03T03:30:00Z'), 'Not/AZone')).toBe('2026-12-03');
  });
});
