// Calendar-day arithmetic for the almanac: per-day totals, streaks and
// records. Pure functions with no database or framework imports, so they
// can be unit-tested directly.

export interface DayCount {
  /** Calendar date in the listener's timezone, YYYY-MM-DD. */
  date:  string;
  plays: number;
  mins:  number;
}

/** The calendar date (YYYY-MM-DD) it is in `tz` at `instant`. */
export function localDateString(instant: Date, tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(instant);
  } catch {
    return instant.toISOString().slice(0, 10);
  }
}

export interface ListeningRecords {
  firstPlayDate:    string | null; // YYYY-MM-DD, local
  totalPlays:       number;
  totalMins:        number;
  daysListened:     number;
  /** Consecutive days with at least one play, counting back from today. */
  currentStreak:    number;
  longestStreak:    number;
  longestStreakEnd: string | null;
  busiestDay:       DayCount | null;
}

const DAY_MS = 86_400_000;
const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);

/**
 * Pure streak / record arithmetic over per-day counts. `today` is the
 * listener's current local date. Exported for tests.
 */
export function computeRecords(days: DayCount[], today: string): ListeningRecords {
  const sorted = [...days].filter((d) => d.plays > 0).sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length === 0) {
    return {
      firstPlayDate: null, totalPlays: 0, totalMins: 0, daysListened: 0,
      currentStreak: 0, longestStreak: 0, longestStreakEnd: null, busiestDay: null,
    };
  }

  let totalPlays = 0;
  let totalMins = 0;
  let busiest = sorted[0]!;
  let longest = 0;
  let longestEnd = sorted[0]!.date;
  let run = 0;
  let prev = Number.NaN;

  for (const d of sorted) {
    totalPlays += d.plays;
    totalMins += d.mins;
    if (d.plays > busiest.plays) busiest = d;
    const n = dayNumber(d.date);
    run = n === prev + 1 ? run + 1 : 1;
    if (run > longest) {
      longest = run;
      longestEnd = d.date;
    }
    prev = n;
  }

  // The current streak is the run ending today — or yesterday, since a day
  // that isn't over yet shouldn't break a streak.
  const todayN = dayNumber(today);
  const lastN = dayNumber(sorted[sorted.length - 1]!.date);
  const currentStreak = lastN >= todayN - 1 ? run : 0;

  return {
    firstPlayDate: sorted[0]!.date,
    totalPlays,
    totalMins,
    daysListened: sorted.length,
    currentStreak,
    longestStreak: longest,
    longestStreakEnd: longestEnd,
    busiestDay: busiest,
  };
}

/**
 * The same calendar date one year earlier (YYYY-MM-DD in, YYYY-MM-DD out).
 * 29 February maps to 28 February in years that have no 29th.
 */
export function sameDayLastYear(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const year = y - 1;
  const daysInMonth = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const day = Math.min(d, daysInMonth);
  return `${String(year).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
