// SoundSage — the Sage's programme
//
// Spotify's own DJ can't be brought into the site (its API will neither list
// what the DJ plays nor start it), so the Listen page has one of its own,
// made from the only thing no other DJ has: the listener's almanac. A
// programme is a few short sets, each with a reason — see
// lib/programme-core.ts for what they are and how they are put in order.
// This file does the looking-up: one query per kind of set, all at once.
//
// Everything comes from the listener's own plays; nothing is asked of
// Spotify or anyone else, so it is quick and works the same in the demo.

import { db } from './db';
import { redis } from './redis';
import logger from './logger';
import { getTopArtists } from './page-data';
import { parseRange } from './range';
import { seededRandom, shuffled } from './playback';
import { daypart } from './recommend-core';
import { cleanTrackName } from '@/components/primitives';
import {
  DAYPART_HOURS,
  INTRO,
  MIN_SET,
  MIN_SETS,
  assemble,
  occasion,
  runningOrder,
  type CandidateTrack,
  type Daypart,
  type Programme,
  type SetCandidate,
} from './programme-core';

export type { Programme, ProgrammeSet } from './programme-core';
export { MAX_EDITION } from './programme-core';

const DAY_MS = 86_400_000;

// ─── Small helpers ──────────────────────────────────────────────────────────

interface Clock {
  /** "2026-12-05" */
  date: string;
  /** "2026-12" */
  month: string;
  year: number;
  hour: number;
  /** 0 = Sunday */
  weekday: number;
}

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The listener's own calendar and clock right now. */
function localClock(now: Date, tz: string): Clock {
  const read = (zone: string): Clock => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: 'numeric',
      hourCycle: 'h23',
      weekday: 'short',
    }).formatToParts(now);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    const year = Number(get('year'));
    const month = `${get('year')}-${get('month')}`;
    return {
      date: `${month}-${get('day')}`,
      month,
      year,
      hour: Number(get('hour')) % 24,
      weekday: WEEKDAY_INDEX[get('weekday')] ?? now.getUTCDay(),
    };
  };
  try {
    return read(tz);
  } catch {
    return read('UTC');
  }
}

async function cacheRead<T>(key: string): Promise<T | null> {
  try {
    const raw = await redis.get(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
const cacheWrite = (key: string, value: unknown, ttl: number) =>
  redis.set(key, JSON.stringify(value), 'EX', ttl).catch(() => undefined);

/** Resolves with null if a set can't be worked out, or takes too long: the programme goes on without it. */
function attempt(kind: string, work: Promise<SetCandidate | null>): Promise<SetCandidate | null> {
  return Promise.race([
    work.catch((err) => {
      logger.warn({ kind, err: String(err) }, 'programme: a set failed');
      return null;
    }),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 7000)),
  ]);
}

interface Row {
  id: string;
  name: string;
  artistNames: string[];
  albumName: string | null;
  imageUrl: string | null;
  durationMs: number | null;
  plays: number;
  last_at: Date;
}

const COLUMNS = `t.id, t.name, t."artistNames", t."albumName", t."imageUrl", t."durationMs"`;
const LOCAL = (tzParam: string) => `(e."playedAt" AT TIME ZONE 'UTC' AT TIME ZONE ${tzParam})`;

function toTrack(r: Row): CandidateTrack {
  return {
    id: r.id,
    name: cleanTrackName(r.name),
    artist: r.artistNames.length > 0 ? r.artistNames.join(', ') : 'Unknown artist',
    album: r.albumName,
    imageUrl: r.imageUrl || null,
    durationMs: r.durationMs && r.durationMs > 0 ? r.durationMs : null,
    plays: r.plays,
    lastAt: new Date(r.last_at).getTime(),
  };
}

/** Rows worth playing: named, and not on within the last couple of hours. */
function usable(rows: Row[], recent: ReadonlySet<string>): Row[] {
  return rows.filter((r) => !!r.name && r.name !== 'Unknown track' && !recent.has(r.id));
}

// ─── The sets ───────────────────────────────────────────────────────────────

/** What they tend to have on at this time of day. */
async function nowSet(userId: string, tz: string, part: Daypart, recent: ReadonlySet<string>): Promise<SetCandidate | null> {
  const rows = usable(
    await db.$queryRawUnsafe<Row[]>(
      `SELECT ${COLUMNS}, COUNT(*)::int AS plays, MAX(e."playedAt") AS last_at
       FROM listening_events e
       JOIN tracks t ON t.id = e."trackId"
       WHERE e."userId" = $1
         AND EXTRACT(hour FROM ${LOCAL('$2')})::int = ANY($3::int[])
       GROUP BY t.id
       HAVING COUNT(*) >= 3
       ORDER BY COUNT(*) DESC, t.id
       LIMIT 60`,
      userId,
      tz,
      DAYPART_HOURS[part]
    ),
    recent
  );
  if (rows.length < MIN_SET) return null;
  return { kind: 'now', id: `now:${part}`, intro: (lead) => INTRO.now(part, lead), tracks: rows.map(toTrack) };
}

/** The most played of the last four weeks. */
async function rotationSet(userId: string, now: Date, recent: ReadonlySet<string>): Promise<SetCandidate | null> {
  const rows = usable(
    await db.$queryRawUnsafe<Row[]>(
      `SELECT ${COLUMNS}, COUNT(*)::int AS plays, MAX(e."playedAt") AS last_at
       FROM listening_events e
       JOIN tracks t ON t.id = e."trackId"
       WHERE e."userId" = $1 AND e."playedAt" >= $2
       GROUP BY t.id
       HAVING COUNT(*) >= 2
       ORDER BY COUNT(*) DESC, t.id
       LIMIT 40`,
      userId,
      new Date(now.getTime() - 28 * DAY_MS)
    ),
    recent
  );
  if (rows.length < MIN_SET) return null;
  return { kind: 'rotation', id: 'rotation', intro: (lead) => INTRO.rotation(lead), tracks: rows.map(toTrack), ranked: true };
}

/** What they were playing this week, a year ago. */
async function anniversarySet(userId: string, now: Date, clock: Clock, recent: ReadonlySet<string>): Promise<SetCandidate | null> {
  const centre = now.getTime() - 365 * DAY_MS;
  const rows = usable(
    await db.$queryRawUnsafe<Row[]>(
      `SELECT ${COLUMNS}, COUNT(*)::int AS plays, MAX(e."playedAt") AS last_at
       FROM listening_events e
       JOIN tracks t ON t.id = e."trackId"
       WHERE e."userId" = $1 AND e."playedAt" >= $2 AND e."playedAt" < $3
       GROUP BY t.id
       ORDER BY COUNT(*) DESC, t.id
       LIMIT 24`,
      userId,
      new Date(centre - 3.5 * DAY_MS),
      new Date(centre + 3.5 * DAY_MS)
    ),
    recent
  );
  if (rows.length < MIN_SET) return null;
  return {
    kind: 'anniversary',
    id: `anniversary:${clock.year - 1}`,
    intro: (lead) => INTRO.anniversary(clock.year - 1, lead),
    tracks: rows.map(toTrack),
    ranked: true,
  };
}

/** The top of an earlier month — the same month last year when there is one, to start with. */
async function monthSet(
  userId: string,
  tz: string,
  now: Date,
  clock: Clock,
  edition: number,
  seed: string,
  recent: ReadonlySet<string>
): Promise<SetCandidate | null> {
  const months = await db.$queryRawUnsafe<{ month: string; plays: number }[]>(
    `SELECT to_char(${LOCAL('$2')}, 'YYYY-MM') AS month, COUNT(*)::int AS plays
     FROM listening_events e
     WHERE e."userId" = $1 AND e."playedAt" < $3
     GROUP BY 1
     HAVING COUNT(*) >= 40
     ORDER BY 1`,
    userId,
    tz,
    // Far enough back to be a memory rather than the recent past.
    new Date(now.getTime() - 75 * DAY_MS)
  );
  if (months.length === 0) return null;

  const lastYear = `${clock.year - 1}-${clock.month.slice(5)}`;
  const anniversary = months.find((m) => m.month === lastYear);
  const picked =
    edition === 0 && anniversary ? anniversary : shuffled(months, seededRandom(`${seed}:month`))[0]!;

  const rows = usable(
    await db.$queryRawUnsafe<Row[]>(
      `SELECT ${COLUMNS}, COUNT(*)::int AS plays, MAX(e."playedAt") AS last_at
       FROM listening_events e
       JOIN tracks t ON t.id = e."trackId"
       WHERE e."userId" = $1 AND to_char(${LOCAL('$2')}, 'YYYY-MM') = $3
       GROUP BY t.id
       ORDER BY COUNT(*) DESC, t.id
       LIMIT 24`,
      userId,
      tz,
      picked.month
    ),
    recent
  );
  if (rows.length < MIN_SET) return null;
  return {
    kind: 'month',
    id: `month:${picked.month}`,
    intro: () => INTRO.month(picked.month, picked.plays, picked.month === lastYear),
    tracks: rows.map(toTrack),
    ranked: true,
  };
}

/** One of their favourite artists: a different one each edition. */
async function artistSet(userId: string, seed: string, recent: ReadonlySet<string>): Promise<SetCandidate | null> {
  const top = (await getTopArtists(userId, parseRange('all'), 12)).artists.filter(
    (a) => !!a.id && !!a.name && a.uniqueTracks >= MIN_SET + 1
  );
  if (top.length === 0) return null;
  const artist = shuffled(top, seededRandom(`${seed}:artist`))[0]!;

  const rows = usable(
    await db.$queryRawUnsafe<Row[]>(
      `SELECT ${COLUMNS}, COUNT(*)::int AS plays, MAX(e."playedAt") AS last_at
       FROM listening_events e
       JOIN tracks t ON t.id = e."trackId"
       WHERE e."userId" = $1 AND $2 = ANY(t."artistIds")
       GROUP BY t.id
       ORDER BY COUNT(*) DESC, t.id
       LIMIT 30`,
      userId,
      artist.id
    ),
    recent
  );
  if (rows.length < MIN_SET) return null;
  return {
    kind: 'artist',
    id: `artist:${artist.id}`,
    intro: () => INTRO.artist({ name: artist.name, plays: artist.plays, tracks: artist.uniqueTracks }),
    tracks: rows.map(toTrack),
    oneArtist: true,
    ranked: true,
  };
}

/** Played often, then dropped — the longer ago the better. */
async function rediscoverSet(userId: string, now: Date, recent: ReadonlySet<string>): Promise<SetCandidate | null> {
  const rows = usable(
    await db.$queryRawUnsafe<Row[]>(
      `SELECT ${COLUMNS}, COUNT(*)::int AS plays, MAX(e."playedAt") AS last_at
       FROM listening_events e
       JOIN tracks t ON t.id = e."trackId"
       WHERE e."userId" = $1
       GROUP BY t.id
       HAVING COUNT(*) >= 4 AND MAX(e."playedAt") < $2
       ORDER BY COUNT(*) DESC, t.id
       LIMIT 150`,
      userId,
      new Date(now.getTime() - 45 * DAY_MS)
    ),
    recent
  );
  // Properly forgotten, where there are enough of those to make a set.
  const long = rows.filter((r) => new Date(r.last_at).getTime() < now.getTime() - 120 * DAY_MS);
  const chosen = long.length >= 8 ? long : rows;
  if (chosen.length < MIN_SET) return null;
  return { kind: 'rediscover', id: 'rediscover', intro: (lead) => INTRO.rediscover(lead), tracks: chosen.map(toTrack) };
}

/** Songs they have barely played, by the artists they play most. */
async function deepSet(userId: string, seed: string, recent: ReadonlySet<string>): Promise<SetCandidate | null> {
  const rows = usable(
    await db.$queryRawUnsafe<Row[]>(
      `WITH favourites AS (
         SELECT u.id AS artist_id
         FROM listening_events e
         JOIN tracks t ON t.id = e."trackId"
         CROSS JOIN LATERAL UNNEST(t."artistIds") AS u(id)
         WHERE e."userId" = $1
         GROUP BY u.id
         ORDER BY COUNT(*) DESC, u.id
         LIMIT 15
       )
       SELECT ${COLUMNS}, COUNT(*)::int AS plays, MAX(e."playedAt") AS last_at
       FROM listening_events e
       JOIN tracks t ON t.id = e."trackId"
       WHERE e."userId" = $1
         AND t."artistIds" && ARRAY(SELECT artist_id FROM favourites)
       GROUP BY t.id
       HAVING COUNT(*) <= 2
       ORDER BY md5(t.id || $2)
       LIMIT 60`,
      userId,
      seed
    ),
    recent
  );
  if (rows.length < MIN_SET) return null;
  return { kind: 'deep', id: 'deep', intro: () => INTRO.deep(), tracks: rows.map(toTrack) };
}

/** First heard in the last thirty days, and played again since. */
async function firstSet(userId: string, now: Date, recent: ReadonlySet<string>): Promise<SetCandidate | null> {
  const found = await db.$queryRawUnsafe<(Row & { total: number })[]>(
    `SELECT ${COLUMNS}, COUNT(*)::int AS plays, MAX(e."playedAt") AS last_at, (COUNT(*) OVER ())::int AS total
     FROM listening_events e
     JOIN tracks t ON t.id = e."trackId"
     WHERE e."userId" = $1
     GROUP BY t.id
     HAVING MIN(e."playedAt") >= $2 AND COUNT(*) >= 2
     ORDER BY COUNT(*) DESC, t.id
     LIMIT 30`,
    userId,
    new Date(now.getTime() - 30 * DAY_MS)
  );
  const rows = usable(found, recent);
  if (rows.length < MIN_SET) return null;
  return {
    kind: 'first',
    id: 'first',
    intro: () => INTRO.first(found[0]?.total ?? rows.length),
    tracks: rows.map(toTrack),
    ranked: true,
  };
}

// ─── The programme ──────────────────────────────────────────────────────────

/**
 * Draws up a programme for right now. `edition` 0 is the day's first; each
 * higher number is another draft with a different shape and different picks.
 * Remembered for half an hour, so the page and the player agree on what
 * "the programme" is while it plays. Null when there isn't enough history
 * to make two sets.
 */
export async function getProgramme(
  userId: string,
  tz: string,
  edition = 0,
  now: Date = new Date()
): Promise<Programme | null> {
  const clock = localClock(now, tz);
  const part = daypart(clock.hour);
  const key = `listen:programme:v1:${userId}:${clock.date}:${part}:${edition}`;
  const hit = await cacheRead<{ programme: Programme | null }>(key);
  if (hit) return hit.programme;

  const seed = `${userId}:${clock.date}:${edition}`;

  // What was on in the last couple of hours isn't a suggestion.
  const lately = await db.$queryRawUnsafe<{ id: string }[]>(
    `SELECT DISTINCT e."trackId" AS id FROM listening_events e WHERE e."userId" = $1 AND e."playedAt" >= $2`,
    userId,
    new Date(now.getTime() - 2 * 3_600_000)
  );
  const recent = new Set(lately.map((r) => r.id));

  const settled = await Promise.all([
    attempt('now', nowSet(userId, tz, part, recent)),
    attempt('rotation', rotationSet(userId, now, recent)),
    attempt('anniversary', anniversarySet(userId, now, clock, recent)),
    attempt('month', monthSet(userId, tz, now, clock, edition, seed, recent)),
    attempt('artist', artistSet(userId, seed, recent)),
    attempt('rediscover', rediscoverSet(userId, now, recent)),
    attempt('deep', deepSet(userId, seed, recent)),
    attempt('first', firstSet(userId, now, recent)),
  ]);
  const candidates = settled.filter((s): s is SetCandidate => s !== null);
  const sets = assemble(
    candidates,
    // The day decides which of each pair of alternates goes first; the
    // edition then takes them in turn.
    runningOrder(
      candidates.map((c) => c.kind),
      `${userId}:${clock.date}`,
      edition
    ),
    seed
  );

  const programme: Programme | null =
    sets.length >= MIN_SETS
      ? { date: clock.date, edition, heading: occasion(clock.weekday, clock.hour), sets }
      : null;
  await cacheWrite(key, { programme }, 1800);
  return programme;
}
