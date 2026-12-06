// Force per-request rendering so the demo cookie + any search-param change
// always re-evaluate session state. Without this Next.js can serve a cached
// "no session" payload after the cookie is set, leaving the layout's demo
// banner showing while the page body renders the sign-in prompt.
export const dynamic = 'force-dynamic';

import Link from 'next/link';
import type { Metadata } from 'next';
import { auth } from '@/lib/auth';
import { hasAnyPlays } from '@/lib/import-plays';
import { parseRange } from '@/lib/range';
import { resolveUserTimezone } from '@/lib/timezone';
import { wallClockToUTC } from '@/lib/history-window';
import {
  getSpotifyConnection,
  getHistoryCounts,
  getActivity,
  getEventsBetween,
  getDailyCounts,
  historyWindow,
  localDateString,
  sameDayLastYear,
} from '@/lib/page-data';
import type { RecentEvent } from '@/types';

import { TabIndex, type TabIndexItem } from '@/components/TabIndex';
import { ViewHeader } from '@/components/ViewHeader';
import { StatStrip, type StatTile } from '@/components/StatStrip';
import { ActivityRibbon } from '@/components/charts/ActivityRibbon';
import { YearCalendar } from '@/components/charts/YearCalendar';
import { RecentStream } from '@/components/lists/RecentStream';
import { SignInPrompt, ConnectSpotifyPrompt } from '@/components/EmptyState';
import { SignInButton } from '@/components/SignInButton';
import { Caps, fmtMins } from '@/components/primitives';

export const metadata: Metadata = { title: 'History' };

const HISTORY_VIEWS = ['today', 'yesterday', 'this-week', 'last-week'] as const;
type HistoryView = (typeof HISTORY_VIEWS)[number];

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

interface PageProps {
  searchParams: { view?: string; day?: string };
}

/** A valid calendar date string, or null. Rejects things like 2026-02-31. */
function parseDay(input: string | undefined): { y: number; m: number; d: number; date: string } | null {
  const match = input ? DAY_RE.exec(input) : null;
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    return null;
  }
  return { y, m, d, date: input! };
}

const shiftDay = (date: string, by: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10);

export default async function HistoryPage({ searchParams }: PageProps) {
  const session = await auth();
  if (!session) return <SignInPrompt action={<SignInButton />} />;

  const conn = await getSpotifyConnection(session.userId);
  // Something to show: a Spotify connection, or history imported from elsewhere.
  if (!conn.connected && !(await hasAnyPlays(session.userId))) return <ConnectSpotifyPrompt />;

  const tz = await resolveUserTimezone(session.userId, null);
  const today = localDateString(new Date(), tz);

  // ─── A single day ──────────────────────────────────────────────────────────
  const day = parseDay(searchParams.day);
  if (day && day.date <= today) {
    return <DayView userId={session.userId} tz={tz} day={day} today={today} />;
  }

  const view = HISTORY_VIEWS.includes(searchParams.view as HistoryView)
    ? (searchParams.view as HistoryView)
    : null;

  // ─── Today / yesterday / this week / last week ─────────────────────────────
  if (view) {
    const win = historyWindow(view, tz);
    const events = await getEventsBetween(session.userId, win.from, win.to, 500);
    const capped = events.length >= 500;
    return (
      <>
        <ViewHeader
          backHref="/history"
          kicker={`View · ${win.label}`}
          title={win.label}
          subtitle={
            capped
              ? 'The latest 500 plays in this window.'
              : `${events.length.toLocaleString()} ${events.length === 1 ? 'play' : 'plays'} in this window.`
          }
        />
        {events.length > 0 ? (
          <RecentStream
            events={events}
            live={view === 'today'}
            liveSince={view === 'today' ? win.from.toISOString() : undefined}
            timeFormat={view === 'today' ? 'relative' : view === 'yesterday' ? 'clock' : 'day-clock'}
            timeZone={tz}
            standalone
            kicker={`${win.label} — in order`}
            title={<>Latest <em>first</em></>}
          />
        ) : (
          <EmptyView label={win.label} />
        )}
      </>
    );
  }

  // ─── Index ─────────────────────────────────────────────────────────────────
  const parsedRange = parseRange('4w');
  const [counts, activity, daily] = await Promise.all([
    getHistoryCounts(session.userId, tz),
    getActivity(session.userId, parsedRange, 'day', tz),
    getDailyCounts(session.userId, tz),
  ]);

  const plays = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'play' : 'plays'}`;
  const items: [TabIndexItem, TabIndexItem, TabIndexItem, TabIndexItem] = [
    { kanji: '一', label: 'Today',     hint: plays(counts.today),     href: '/history?view=today' },
    { kanji: '二', label: 'Yesterday', hint: plays(counts.yesterday), href: '/history?view=yesterday' },
    { kanji: '三', label: 'This week', hint: plays(counts.thisWeek),  href: '/history?view=this-week' },
    { kanji: '四', label: 'Last week', hint: plays(counts.lastWeek),  href: '/history?view=last-week' },
  ];

  // An almanac's oldest trick: what was happening on this date a year ago.
  // Shown only when something was actually played that day.
  const lastYear = sameDayLastYear(today);
  const onThisDay = daily.find((d) => d.date === lastYear && d.plays > 0) ?? null;

  return (
    <>
      <TabIndex
        subtitle="A chronicle of every play, in tide order."
        items={items}
      />
      {onThisDay && (
        <section style={{ padding: '0 28px', borderBottom: '1px solid var(--rule)' }}>
          <div style={{ maxWidth: 1200, margin: '0 auto' }}>
            <Link href={`/history?day=${lastYear}`} className="almanac-note">
              <span aria-hidden="true" className="almanac-note-mark">去年</span>
              <span style={{ minWidth: 0, flex: 1 }}>
                <Caps>On this day last year</Caps>
                <span className="almanac-note-text">
                  {new Date(`${lastYear}T00:00:00Z`).toLocaleDateString('en-US', {
                    weekday: 'long',
                    month: 'long',
                    day: 'numeric',
                    year: 'numeric',
                    timeZone: 'UTC',
                  })}
                  {' — '}
                  {plays(onThisDay.plays)}, {fmtMins(onThisDay.mins)} of listening
                </span>
              </span>
              <span aria-hidden="true" className="tab-index-arrow almanac-note-arrow">→</span>
            </Link>
          </div>
        </section>
      )}
      <YearCalendar days={daily} today={today} />
      <ActivityRibbon data={activity.buckets} grain={activity.grain} />
    </>
  );
}

// ─── Single-day view ─────────────────────────────────────────────────────────

async function DayView({
  userId,
  tz,
  day,
  today,
}: {
  userId: string;
  tz: string;
  day: { y: number; m: number; d: number; date: string };
  today: string;
}) {
  // Local midnight to local midnight, as UTC instants. The end is found
  // from the next calendar date rather than "+24h" so the 23- and 25-hour
  // days around daylight-saving changes come out right.
  const next = shiftDay(day.date, 1);
  const [ny, nm, nd] = next.split('-').map(Number) as [number, number, number];
  const from = wallClockToUTC(day.y, day.m, day.d, 0, tz);
  const to = wallClockToUTC(ny, nm, nd, 0, tz);

  const events = await getEventsBetween(userId, from, to, 1000);

  const title = new Date(`${day.date}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const prev = shiftDay(day.date, -1);
  const hasNext = next <= today;

  const pager = (
    <nav aria-label="Other days" className="day-pager">
      <Link href={`/history?day=${prev}`} className="day-pager-link" rel="prev">
        ← Day before
      </Link>
      {hasNext ? (
        <Link href={`/history?day=${next}`} className="day-pager-link" rel="next">
          Day after →
        </Link>
      ) : (
        <span className="day-pager-link" aria-disabled="true">Day after →</span>
      )}
    </nav>
  );

  if (events.length === 0) {
    return (
      <>
        <ViewHeader
          backHref="/history"
          backLabel="Back to history"
          kicker="View · A single day"
          title={title}
          subtitle="A quiet day — nothing was played."
          aside={pager}
        />
        <EmptyView label={day.date === today ? 'today' : 'this day'} />
      </>
    );
  }

  const summary = summarizeDay(events);
  const clock = (iso: string) =>
    new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });

  const tiles: StatTile[] = [
    {
      label: 'Plays',
      value: events.length.toLocaleString(),
      footnote: `${summary.uniqueTracks.toLocaleString()} different ${summary.uniqueTracks === 1 ? 'track' : 'tracks'}`,
    },
    {
      label: 'Listening time',
      value: fmtMins(summary.mins),
      footnote: `${summary.uniqueArtists.toLocaleString()} ${summary.uniqueArtists === 1 ? 'artist' : 'artists'}`,
    },
    {
      label: 'Most played artist',
      value: <span className="stat-text">{summary.topArtist?.name ?? '—'}</span>,
      footnote: summary.topArtist
        ? `${summary.topArtist.plays} ${summary.topArtist.plays === 1 ? 'play' : 'plays'}`
        : undefined,
      accent: 'ember',
    },
    {
      label: 'First to last',
      value: (
        <span className="stat-text">
          {clock(events[events.length - 1]!.playedAt)} – {clock(events[0]!.playedAt)}
        </span>
      ),
      footnote: 'first and last play of the day',
    },
  ];

  return (
    <>
      <ViewHeader
        backHref="/history"
        backLabel="Back to history"
        kicker="View · A single day"
        title={title}
        subtitle={
          day.date === today
            ? 'Today, so far.'
            : `${events.length.toLocaleString()} ${events.length === 1 ? 'play' : 'plays'}, ${fmtMins(summary.mins)} of listening.`
        }
        aside={pager}
      />
      <StatStrip tiles={tiles} />
      <RecentStream
        events={events}
        timeFormat="clock"
        timeZone={tz}
        standalone
        kicker="The day — in order"
        title={<>Latest <em>first</em></>}
      />
    </>
  );
}

function summarizeDay(events: RecentEvent[]) {
  const tracks = new Set<string>();
  const artists = new Map<string, { name: string; plays: number }>();
  let ms = 0;
  for (const ev of events) {
    tracks.add(ev.track.id);
    ms += ev.msPlayed ?? ev.track.durationMs ?? 0;
    for (const a of ev.track.artists) {
      const key = a.id || a.name;
      const entry = artists.get(key) ?? { name: a.name, plays: 0 };
      entry.plays++;
      artists.set(key, entry);
    }
  }
  const topArtist = [...artists.values()].sort((a, b) => b.plays - a.plays)[0] ?? null;
  return {
    uniqueTracks: tracks.size,
    uniqueArtists: artists.size,
    mins: Math.round(ms / 60_000),
    topArtist,
  };
}

function EmptyView({ label }: { label: string }) {
  return (
    <section style={{ padding: '64px 28px', textAlign: 'center', borderBottom: '1px solid var(--rule)' }}>
      <p
        style={{
          fontFamily: 'var(--font-mincho)',
          fontStyle: 'italic',
          fontSize: 18,
          color: 'var(--muted)',
        }}
      >
        No plays recorded for {label.toLowerCase()}.
      </p>
    </section>
  );
}
