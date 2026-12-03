// SoundSage — YearCalendar
// The last year of listening as a calendar: one small square per day,
// darker for more plays, a week per column (Monday at the top). Each day
// with plays links to that day's page. Server-rendered — the squares are
// plain links with native tooltips, so there is no client JavaScript here.

import Link from 'next/link';
import { Caps, Mono, fmtMins } from '../primitives';
import type { DayCount } from '@/lib/page-data';

interface YearCalendarProps {
  /** Per-day totals; days without plays may simply be absent. */
  days:   DayCount[];
  /** The listener's current calendar date, YYYY-MM-DD. */
  today:  string;
  /** How many week-columns to draw. */
  weeks?: number;
}

const DAY_MS = 86_400_000;
const toNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
const toDate = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_LABELS = ['Mon', '', 'Wed', '', 'Fri', '', 'Sun'];

function longDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * Play-count thresholds for the four shades, taken from the listener's own
 * distribution so a light listener's calendar has as much contrast as a
 * heavy one's.
 */
function shadeThresholds(counts: number[]): [number, number, number] {
  const sorted = counts.filter((c) => c > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return [1, 2, 3];
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))]!;
  const a = Math.max(1, at(0.25));
  const b = Math.max(a + 1, at(0.55));
  const c = Math.max(b + 1, at(0.85));
  return [a, b, c];
}

export function YearCalendar({ days, today, weeks = 53 }: YearCalendarProps) {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const todayN = toNumber(today);
  // Monday = 0 … Sunday = 6
  const todayWeekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const lastMonday = todayN - todayWeekday;
  const firstMonday = lastMonday - (weeks - 1) * 7;

  const inWindow = days.filter((d) => {
    const n = toNumber(d.date);
    return n >= firstMonday && n <= todayN && d.plays > 0;
  });
  const [t1, t2, t3] = shadeThresholds(inWindow.map((d) => d.plays));
  const busiest = inWindow.reduce<DayCount | null>(
    (best, d) => (!best || d.plays > best.plays ? d : best),
    null
  );
  const totalPlays = inWindow.reduce((s, d) => s + d.plays, 0);
  const totalMins = inWindow.reduce((s, d) => s + d.mins, 0);
  const spanDays = todayN - firstMonday + 1;

  const level = (plays: number) => (plays <= 0 ? 0 : plays < t1 ? 1 : plays < t2 ? 2 : plays < t3 ? 3 : 4);

  const columns = Array.from({ length: weeks }, (_, w) => {
    const monday = firstMonday + w * 7;
    // Label a column when a new month begins somewhere in it.
    const month = new Date((monday + 6) * DAY_MS).getUTCMonth();
    const startsMonth = w === 0 || new Date((monday - 1) * DAY_MS).getUTCMonth() !== month;
    return {
      key: monday,
      label: startsMonth ? MONTHS[month]! : '',
      // Columns older than half a year are dropped on narrow screens.
      old: w < weeks - 27,
      cells: Array.from({ length: 7 }, (_, d) => {
        const n = monday + d;
        const date = toDate(n);
        return { n, date, entry: byDate.get(date) ?? null, future: n > todayN };
      }),
    };
  });

  return (
    <section style={{ padding: '24px 28px 28px', borderBottom: '1px solid var(--rule)' }}>
      <div style={{ maxWidth: 1200, margin: '0 auto' }}>
        <div className="chart-head">
          <div style={{ minWidth: 0 }}>
            <Caps>Fig. 暦 — The year, day by day</Caps>
            <h3
              style={{
                fontFamily: 'var(--font-serif)',
                fontWeight: 400,
                fontSize: 28,
                marginTop: 6,
                letterSpacing: '-0.01em',
              }}
            >
              <em>{inWindow.length.toLocaleString()}</em> of the last {spanDays.toLocaleString()} days had music
            </h3>
          </div>
          <div className="chart-head-aside">
            <div style={{ fontFamily: 'var(--font-serif)', fontSize: 26, fontWeight: 500, lineHeight: 1 }}>
              {totalPlays.toLocaleString()}
            </div>
            <Mono style={{ fontSize: 10, color: 'var(--dim)', letterSpacing: '0.1em', marginTop: 4, display: 'block' }}>
              PLAYS · {fmtMins(totalMins).toUpperCase()}
            </Mono>
            {busiest && (
              <div
                style={{
                  fontFamily: 'var(--font-mincho)',
                  fontStyle: 'italic',
                  fontSize: 13,
                  color: 'var(--muted)',
                  marginTop: 6,
                }}
              >
                busiest:{' '}
                <Link href={`/history?day=${busiest.date}`} className="quiet-link">
                  {longDate(busiest.date)}
                </Link>
              </div>
            )}
          </div>
        </div>

        <div className="year-cal" role="group" aria-label="Plays per day over the last year">
          <div className="year-cal-weekdays" aria-hidden="true">
            <span className="year-cal-month" />
            {WEEKDAY_LABELS.map((l, i) => (
              <span key={i} className="year-cal-weekday">{l}</span>
            ))}
          </div>

          {columns.map((col) => (
            <div key={col.key} className={col.old ? 'year-cal-col year-cal-col--old' : 'year-cal-col'}>
              <span className="year-cal-month" aria-hidden="true">{col.label}</span>
              {col.cells.map((cell) => {
                if (cell.future) return <span key={cell.n} className="year-cal-cell" data-future="true" />;
                const plays = cell.entry?.plays ?? 0;
                const isPeak = busiest != null && cell.date === busiest.date;
                const isToday = cell.n === todayN;
                if (plays === 0) {
                  return (
                    <span
                      key={cell.n}
                      className="year-cal-cell"
                      data-level="0"
                      data-today={isToday ? 'true' : undefined}
                      title={`${longDate(cell.date)} — no plays`}
                    />
                  );
                }
                const label = `${longDate(cell.date)} — ${plays.toLocaleString()} ${plays === 1 ? 'play' : 'plays'} · ${fmtMins(cell.entry!.mins)}`;
                return (
                  <Link
                    key={cell.n}
                    href={`/history?day=${cell.date}`}
                    prefetch={false}
                    className="year-cal-cell"
                    data-level={isPeak ? 'peak' : String(level(plays))}
                    data-today={isToday ? 'true' : undefined}
                    title={label}
                    aria-label={label}
                  />
                );
              })}
            </div>
          ))}
        </div>

        <div className="year-cal-legend" aria-hidden="true">
          <Mono style={{ fontSize: 10, color: 'var(--dim)', letterSpacing: '0.08em' }}>FEWER</Mono>
          {['0', '1', '2', '3', '4'].map((l) => (
            <span key={l} className="year-cal-cell year-cal-swatch" data-level={l} />
          ))}
          <Mono style={{ fontSize: 10, color: 'var(--dim)', letterSpacing: '0.08em' }}>MORE</Mono>
          <span className="year-cal-cell year-cal-swatch" data-level="peak" style={{ marginLeft: 14 }} />
          <Mono style={{ fontSize: 10, color: 'var(--dim)', letterSpacing: '0.08em' }}>BUSIEST DAY</Mono>
        </div>
      </div>
    </section>
  );
}
