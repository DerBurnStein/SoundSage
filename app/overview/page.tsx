// SoundSage — Overview tab (/overview)
// The almanac's front page: the period's totals, charts and rankings. It was
// the site's home page until the Listen page took that place.
// Server component. Fetches all required data in parallel via DIRECT lib
// calls (no HTTP roundtrip, no redundant auth checks). Signed-out visitors
// are asked to sign in; connected-but-empty accounts get a waiting state.

import type { Metadata } from 'next';
import { auth } from '@/lib/auth';
import { hasAnyPlays } from '@/lib/import-plays';
import { parseRange } from '@/lib/range';
import { resolveUserTimezone } from '@/lib/timezone';
import {
  getSpotifyConnection,
  getOverview,
  getActivity,
  getHourly,
  getGenres,
  getWeekly,
  weeksForRange,
  getTopTracks,
  getTopArtists,
  getRecentHistory,
  getPreviousPeriod,
  getListeningRecords,
  hasEstimatedPlays,
} from '@/lib/page-data';
import type { TimeRange } from '@/types';

import { MotifRail } from '@/components/motif/MotifRail';
import { Lede, type LedeHighlight, LedeHighlights } from '@/components/Lede';
import { StatStrip, deltaOf, DeltaLine, type StatTile } from '@/components/StatStrip';
import { TweenNumber } from '@/components/TweenNumber';
import { ActivityRibbon } from '@/components/charts/ActivityRibbon';
import { HourlyMountain } from '@/components/charts/HourlyMountain';
import { GenreBar } from '@/components/charts/GenreBar';
import { WeeklySpark } from '@/components/charts/WeeklySpark';
import { TrackRankList, ArtistRankList } from '@/components/lists/RankList';
import { RecentStream } from '@/components/lists/RecentStream';
import { SyncCard } from '@/components/SyncCard';
import { RecordsCard } from '@/components/RecordsCard';
import { ConnectSpotifyPrompt, FreshSyncWaiting, SignInPrompt } from '@/components/EmptyState';
import { SignInButton } from '@/components/SignInButton';
import { cleanTrackName, fmtMins } from '@/components/primitives';

interface PageProps {
  searchParams: { range?: string };
}

// Force this route to render dynamically on every request. Without
// this, Next.js may serve a cached HTML/RSC payload from a prior
// request that didn't have the demo cookie, so changing the time-range
// search param re-uses the cached "no session" result and shows the
// landing page even though the layout (which always re-runs because
// it now awaits auth()) correctly shows the demo banner.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Overview' };

/** What a delta is measured against, in words. */
const PRIOR_LABEL: Record<TimeRange, string> = {
  '24h': 'the day before',
  '7d':  'the week before',
  '4w':  'the 4 weeks before',
  '6m':  'the 6 months before',
  '1y':  'the year before',
  'all': '',
};

const WINDOW_LABEL: Record<TimeRange, string> = {
  '24h': 'last 24 hours',
  '7d':  'last 7 days',
  '4w':  'last 4 weeks',
  '6m':  'last 6 months',
  '1y':  'last 12 months',
  'all': 'all time',
};

/** "Nov 5 – Dec 2, 2026" in the listener's own calendar. */
function formatWindow(
  fromIso: string,
  toIso: string,
  tz: string,
  allTime: boolean,
  firstDate: string | null
): string {
  const to = new Date(toIso);
  // "All time" starts at the first recorded play, not at the Unix epoch.
  // That date is already a local calendar date, so it is read back as UTC.
  const useFirst = allTime && firstDate != null;
  const from = useFirst ? new Date(`${firstDate}T12:00:00Z`) : new Date(fromIso);
  const fromTz = useFirst ? 'UTC' : tz;

  const yearOf = (d: Date, zone: string) =>
    d.toLocaleDateString('en-US', { year: 'numeric', timeZone: zone });
  const sameYear = yearOf(from, fromTz) === yearOf(to, tz);

  const fromText = from.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
    timeZone: fromTz,
  });
  const toText = to.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: tz,
  });
  return `${fromText} – ${toText}`;
}

export default async function OverviewPage({ searchParams }: PageProps) {
  const session = await auth();

  if (!session) return <SignInPrompt action={<SignInButton />} />;

  const userId = session.userId;
  const conn = await getSpotifyConnection(userId);
  // Something to show: a Spotify connection, or history imported from elsewhere.
  if (!conn.connected && !(await hasAnyPlays(userId))) {
    return (
      <>
        <MotifRail tab="overview" />
        <ConnectSpotifyPrompt />
      </>
    );
  }

  const parsedRange = parseRange(searchParams.range);
  const tz = await resolveUserTimezone(userId, null);
  const grain: 'day' | 'week' | 'month' =
    parsedRange.grain === 'hour' ? 'day' : parsedRange.grain;

  // Everything in parallel — direct DB hits or Redis cache hits, no HTTP.
  const [
    overview,
    activity,
    hourly,
    genres,
    weekly,
    topTracks,
    topArtists,
    recent,
    previous,
    records,
    estimated,
  ] = await Promise.all([
    getOverview(userId, parsedRange, tz),
    getActivity(userId, parsedRange, grain, tz),
    getHourly(userId, parsedRange, tz),
    getGenres(userId, parsedRange, 12),
    getWeekly(userId, tz, weeksForRange(parsedRange.range)),
    getTopTracks(userId, parsedRange, 8),
    getTopArtists(userId, parsedRange, 6),
    getRecentHistory(userId, null, 12),
    getPreviousPeriod(userId, parsedRange),
    getListeningRecords(userId, tz),
    session.demo ? Promise.resolve(false) : hasEstimatedPlays(userId),
  ]);

  // Connected, but nothing recorded at all yet.
  if (overview.totalPlays === 0 && records.totalPlays === 0) {
    return (
      <>
        <MotifRail tab="overview" />
        <FreshSyncWaiting />
        <SyncCard />
      </>
    );
  }

  // Every numeric readout on Overview is rendered through <TweenNumber>,
  // so the digits roll smoothly between values whenever the time-range
  // picker swaps datasets. Format keys are strings (not functions) because
  // <TweenNumber> is a client component and Next.js can't serialise
  // function props across the server-client boundary; the formatter table
  // lives inside components/TweenNumber.tsx.
  const totalMins  = Math.round(overview.totalMs / 60_000);
  const totalPlays = Math.max(1, overview.totalPlays);
  const versus     = PRIOR_LABEL[parsedRange.range];

  // Days the window actually covers, for per-day averages. All-time runs
  // from the first recorded play.
  const windowDays = Math.max(
    1,
    parsedRange.range === 'all' && records.firstPlayDate
      ? Math.ceil((Date.now() - Date.parse(`${records.firstPlayDate}T00:00:00Z`)) / 86_400_000)
      : Math.round(
          (new Date(overview.range.to).getTime() - new Date(overview.range.from).getTime()) / 86_400_000
        )
  );

  // Period highlights for the right side of the Lede — quick reads (top
  // track / top artist / top genre / discovery) from data already fetched.
  const top1Track  = topTracks.tracks[0];
  const top1Artist = topArtists.artists[0];
  const top1Genre  = genres.genres.find((g) => g.name !== 'other');
  const highlights: LedeHighlight[] = [];
  if (top1Track) {
    highlights.push({
      kicker: 'B — Top track',
      name:   cleanTrackName(top1Track.name),
      byline: top1Track.artists[0]?.name,
      imageUrl: top1Track.album.imageUrl,
      stat:   (
        <>
          <TweenNumber value={top1Track.plays} format="count" /> plays ·{' '}
          <TweenNumber value={top1Track.plays / totalPlays} format="percent" />
        </>
      ),
      share:  top1Track.plays / totalPlays,
      color:  'var(--ink)',
    });
  }
  if (top1Artist) {
    highlights.push({
      kicker: 'C — Top artist',
      name:   top1Artist.name,
      byline: top1Artist.genres.slice(0, 2).join(' · ') || undefined,
      imageUrl: top1Artist.imageUrl,
      roundImage: true,
      stat:   (
        <>
          <TweenNumber value={top1Artist.plays} format="count" /> plays ·{' '}
          <TweenNumber value={top1Artist.share} format="percent" />
        </>
      ),
      share:  top1Artist.share,
      color:  'var(--ember)',
    });
  }
  if (top1Genre) {
    highlights.push({
      kicker: 'D — Top genre',
      name:   top1Genre.name,
      byline: undefined,
      stat:   (
        <>
          <TweenNumber value={top1Genre.share} format="pctInt" /> of period
        </>
      ),
      share:  top1Genre.share,
      color:  'var(--seal)',
    });
  }
  highlights.push({
    kicker: 'E — Discovery',
    name:   (
      <>
        <TweenNumber value={overview.newArtists} format="count" /> new{' '}
        {overview.newArtists === 1 ? 'artist' : 'artists'}
      </>
    ),
    byline: 'first heard this period',
    stat:   (
      <>
        <TweenNumber value={overview.discoveryRate} format="pctInt" /> discovery rate
      </>
    ),
    share:  overview.discoveryRate,
    color:  'var(--gold)',
  });

  const tiles: StatTile[] = [
    {
      label: 'Unique tracks',
      value: <TweenNumber value={overview.uniqueTracks} format="count" />,
      footnote: WINDOW_LABEL[parsedRange.range],
      delta: deltaOf(overview.uniqueTracks, previous?.uniqueTracks, versus),
    },
    {
      label: 'Listening time',
      value: <TweenNumber value={overview.totalMs} format="ms" />,
      footnote: `about ${fmtMins(Math.round(totalMins / windowDays))} a day`,
      delta: deltaOf(overview.totalMs, previous?.ms, versus),
    },
    {
      label: 'Peak hour',
      value: <TweenNumber value={overview.topHour} format="hour" />,
      footnote: 'when you listen most',
      accent: 'ember',
    },
    {
      label: 'Discovery rate',
      value: <TweenNumber value={overview.discoveryRate} format="pctInt" />,
      footnote: (
        <>
          <TweenNumber value={overview.newArtists} format="count" /> of the artists were new to you
        </>
      ),
      accent: 'seal',
    },
  ];

  const playsDelta = deltaOf(overview.totalPlays, previous?.plays, versus);

  return (
    <>
      <MotifRail tab="overview" />
      <h1 className="sr-only">Overview — your listening over the {WINDOW_LABEL[parsedRange.range]}</h1>

      <Lede
        eyebrow="A — Plays this period"
        value={<TweenNumber value={overview.totalPlays} format="count" />}
        subtitle={
          <>
            <TweenNumber value={totalMins} format="mins" /> of listening · about{' '}
            <TweenNumber value={Math.round(overview.totalPlays / windowDays)} format="count" /> plays a day
          </>
        }
        note={
          playsDelta || estimated ? (
            <>
              {playsDelta && <DeltaLine delta={playsDelta} />}
              {estimated && (
                <span
                  className="estimate-chip"
                  title="Some of these plays are an estimate built from your Spotify top tracks. Import your listening history from Settings to replace them with the real record."
                >
                  <span aria-hidden="true" style={{ fontFamily: 'var(--font-mincho)' }}>推</span>
                  includes estimated plays
                </span>
              )}
            </>
          ) : undefined
        }
        readout={formatWindow(
          overview.range.from,
          overview.range.to,
          tz,
          parsedRange.range === 'all',
          records.firstPlayDate
        )}
        aside={highlights.length > 0 ? <LedeHighlights items={highlights} /> : undefined}
      />

      <StatStrip tiles={tiles} />

      {overview.totalPlays === 0 ? (
        <section style={{ padding: '56px 28px', textAlign: 'center', borderBottom: '1px solid var(--rule)' }}>
          <p
            style={{
              fontFamily: 'var(--font-mincho)',
              fontStyle: 'italic',
              fontSize: 18,
              color: 'var(--muted)',
            }}
          >
            Nothing was played in the {WINDOW_LABEL[parsedRange.range]}. Try a longer range above.
          </p>
        </section>
      ) : (
        <>
          <ActivityRibbon data={activity.buckets} grain={activity.grain} />

          {/* Mountain landscape — full width because the painting needs room
              to breathe. Genre composition follows below in its own band. */}
          <HourlyMountain data={hourly.buckets} />

          <GenreBar data={genres.genres} />

          <WeeklySpark data={weekly} />

          <TrackRankList title="Most played" kicker="Top tracks" items={topTracks.tracks} seeAllHref="/tracks" />
          <ArtistRankList title="Listened to most" kicker="Top artists" items={topArtists.artists} seeAllHref="/artists" />
        </>
      )}

      <div
        className="overview-stream-split"
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr)',
        }}
      >
        <RecentStream events={recent.events} live />
        <div className="overview-side">
          <SyncCard />
          <RecordsCard records={records} />
        </div>
      </div>
    </>
  );
}
