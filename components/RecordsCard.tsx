// SoundSage — RecordsCard
// The almanac's standing records: how long it has been kept, the current
// and longest unbroken runs of listening days, and the single busiest day.
// Server-rendered; all figures arrive precomputed from lib/page-data.

import Link from 'next/link';
import { Caps, Mono, fmtMins } from './primitives';
import type { ListeningRecords } from '@/lib/page-data';

interface RecordsCardProps {
  records: ListeningRecords;
}

/** "Sat, Nov 7, 2026" from a YYYY-MM-DD calendar date (no timezone math). */
export function formatCalendarDate(
  date: string,
  options: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }
): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
}

const days = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'day' : 'days'}`;

export function RecordsCard({ records }: RecordsCardProps) {
  if (!records.firstPlayDate) return null;

  const cells: { label: string; value: React.ReactNode; note: React.ReactNode }[] = [
    {
      label: 'Current streak',
      value: records.currentStreak > 0 ? days(records.currentStreak) : '—',
      note:
        records.currentStreak > 0
          ? 'in a row with music'
          : 'no plays yesterday or today',
    },
    {
      label: 'Longest streak',
      value: days(records.longestStreak),
      note:
        records.longestStreakEnd && records.currentStreak < records.longestStreak
          ? `ended ${formatCalendarDate(records.longestStreakEnd, { month: 'short', day: 'numeric', year: 'numeric' })}`
          : 'and still going',
    },
    {
      label: 'Busiest day',
      value: records.busiestDay ? (
        <Link href={`/history?day=${records.busiestDay.date}`} className="quiet-link">
          {formatCalendarDate(records.busiestDay.date, { month: 'short', day: 'numeric', year: 'numeric' })}
        </Link>
      ) : (
        '—'
      ),
      note: records.busiestDay
        ? `${records.busiestDay.plays.toLocaleString()} plays · ${fmtMins(records.busiestDay.mins)}`
        : '',
    },
    {
      label: 'Kept since',
      value: formatCalendarDate(records.firstPlayDate, { month: 'short', day: 'numeric', year: 'numeric' }),
      note: `${days(records.daysListened)} with music`,
    },
  ];

  return (
    <div style={{ padding: '24px 28px', borderBottom: '1px solid var(--rule)' }}>
      <div style={{ marginBottom: 14 }}>
        <Caps>Records</Caps>
        <h3
          style={{
            fontFamily: 'var(--font-serif)',
            fontWeight: 400,
            fontSize: 22,
            marginTop: 6,
            letterSpacing: '-0.01em',
          }}
        >
          For the <em>almanac</em>
        </h3>
      </div>

      <div className="records-grid">
        {cells.map((c) => (
          <div key={c.label} className="records-cell">
            <Mono style={{ fontSize: 9, color: 'var(--dim)', letterSpacing: '0.08em', display: 'block' }}>
              {c.label.toUpperCase()}
            </Mono>
            <div
              style={{
                fontFamily: 'var(--font-serif)',
                fontSize: 20,
                fontWeight: 500,
                marginTop: 6,
                color: 'var(--ink)',
              }}
            >
              {c.value}
            </div>
            <Mono style={{ fontSize: 10, color: 'var(--muted)', display: 'block', marginTop: 4 }}>
              {c.note}
            </Mono>
          </div>
        ))}
      </div>
    </div>
  );
}
