// SoundSage — masthead edition line
import { describe, it, expect } from 'vitest';
import { almanacEdition, isoWeek, seasonOf, toRoman } from '@/lib/almanac';

describe('toRoman', () => {
  it('writes small numbers', () => {
    expect([1, 3, 4, 9, 14, 40, 49].map(toRoman)).toEqual(['I', 'III', 'IV', 'IX', 'XIV', 'XL', 'XLIX']);
  });
  it('never returns an empty numeral', () => {
    expect(toRoman(0)).toBe('I');
    expect(toRoman(-5)).toBe('I');
  });
});

describe('isoWeek', () => {
  it('matches the ISO-8601 calendar', () => {
    expect(isoWeek(2026, 12, 2)).toBe(49);
    expect(isoWeek(2026, 1, 1)).toBe(1);
    // 1 Jan 2027 is a Friday, so it belongs to the last week of 2026.
    expect(isoWeek(2027, 1, 1)).toBe(53);
    expect(isoWeek(2024, 12, 30)).toBe(1);
  });
});

describe('seasonOf', () => {
  it('uses meteorological seasons', () => {
    expect(seasonOf(12)).toBe('Winter');
    expect(seasonOf(2)).toBe('Winter');
    expect(seasonOf(3)).toBe('Spring');
    expect(seasonOf(7)).toBe('Summer');
    expect(seasonOf(11)).toBe('Autumn');
  });
});

describe('almanacEdition', () => {
  it('describes the reader’s own date', () => {
    const edition = almanacEdition(new Date('2026-12-03T03:30:00Z'), 'America/Chicago');
    expect(edition.label).toBe('Vol. III · No. 49 · Winter');
  });

  it('changes with the season', () => {
    expect(almanacEdition(new Date('2026-05-10T12:00:00Z'), 'UTC').season).toBe('Spring');
    expect(almanacEdition(new Date('2027-08-10T12:00:00Z'), 'UTC').volume).toBe('IV');
  });

  it('survives an invalid timezone', () => {
    expect(almanacEdition(new Date('2026-12-03T12:00:00Z'), 'Nowhere/Land').label).toContain('Vol. III');
  });
});
