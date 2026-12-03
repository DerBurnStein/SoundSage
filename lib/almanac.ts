// The masthead's edition line — "Vol. III · No. 49 · Winter".
//
// It used to be a fixed string, which read "Spring" in December. An
// almanac's numbering should mean something: the volume counts years since
// SoundSage began keeping records, the number is the ISO week of the year,
// and the season follows the reader's calendar.

const FIRST_VOLUME_YEAR = 2024;

const ROMAN: [number, string][] = [
  [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
  [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
];

export function toRoman(n: number): string {
  let rest = Math.max(1, Math.floor(n));
  let out = '';
  for (const [value, numeral] of ROMAN) {
    while (rest >= value) {
      out += numeral;
      rest -= value;
    }
  }
  return out;
}

/** ISO-8601 week number (1-53) of a calendar date. */
export function isoWeek(year: number, month: number, day: number): number {
  const date = new Date(Date.UTC(year, month - 1, day));
  // Thursday of the current week decides which year the week belongs to.
  const dow = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dow);
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  return Math.ceil(((date.getTime() - yearStart) / 86_400_000 + 1) / 7);
}

export type Season = 'Winter' | 'Spring' | 'Summer' | 'Autumn';

/** Meteorological season for a month (1-12), northern hemisphere. */
export function seasonOf(month: number): Season {
  if (month === 12 || month <= 2) return 'Winter';
  if (month <= 5) return 'Spring';
  if (month <= 8) return 'Summer';
  return 'Autumn';
}

export interface AlmanacEdition {
  volume: string;
  number: number;
  season: Season;
  /** "Vol. III · No. 49 · Winter" */
  label: string;
}

export function almanacEdition(now: Date, tz: string): AlmanacEdition {
  let year = now.getUTCFullYear();
  let month = now.getUTCMonth() + 1;
  let day = now.getUTCDate();
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const get = (k: string) => Number(parts.find((p) => p.type === k)?.value ?? 0);
    year = get('year') || year;
    month = get('month') || month;
    day = get('day') || day;
  } catch {
    // Unknown timezone — the UTC date is close enough for a masthead.
  }

  const volume = toRoman(Math.max(1, year - FIRST_VOLUME_YEAR + 1));
  const number = isoWeek(year, month, day);
  const season = seasonOf(month);
  return { volume, number, season, label: `Vol. ${volume} · No. ${number} · ${season}` };
}
