// SoundSage — public demo account
//
// Keeps the demo user's listening history present and current. The history
// comes from the deterministic engine in ./engine.ts driven by the static
// catalogue in ./catalog.json, so nothing here depends on a real person's
// account or on any third-party API being reachable.
//
// `ensureDemo()` is idempotent and cheap when nothing is due:
//   • first run (or after the database is rebuilt): writes the catalogue
//     and ~18 months of plays;
//   • every later run: inserts the plays that have "happened" since the
//     newest stored one and prunes anything older than the window.
// The 15-minute sync cron calls it, as does the demo's own now-playing
// widget when a track ends, so the demo dashboard is always live.

import { db } from '../db';
import { redis } from '../redis';
import { invalidatePrefix } from '../cache';
import { upsertArtists, upsertTracks } from '../catalog-write';
import logger from '../logger';
import rawCatalog from './catalog.json';
import { generateBetween, type Catalog, type DemoPlay } from './engine';
import {
  DEMO_USER_ID,
  DEMO_TIMEZONE,
  DEMO_WINDOW_DAYS,
} from './constants';

export { DEMO_USER_ID, DEMO_COOKIE, DEMO_TIMEZONE } from './constants';

const catalog = rawCatalog as Catalog;

const DAY_MS = 86_400_000;
const LOCK_KEY = 'demo:lock';
const CATALOG_FLAG = `demo:catalog:v${catalog.version}`;

export interface EnsureDemoResult {
  action: 'seeded' | 'topped-up' | 'current' | 'busy';
  inserted: number;
  pruned: number;
}

interface EnsureDemoOptions {
  /** Throw away existing demo plays and regenerate the whole window. */
  reset?: boolean;
  now?: Date;
}

// Per-process memo of when the account + catalogue were last verified and
// when the history was last topped up, so the frequent "is the demo
// current?" check on demo page loads costs nothing most of the time.
let foundationsCheckedAt = 0;
let lastRefreshAt = 0;
const FOUNDATIONS_TTL_MS = 60 * 60_000;
const REFRESH_INTERVAL_MS = 45_000;

/**
 * Brings the demo up to the present if it hasn't been done in the last
 * ~45 seconds. Called on every demo request (from the auth wrapper), so a
 * visitor always lands on a dashboard whose latest play is minutes old,
 * not however long ago the cron last ran. Never throws.
 */
export async function ensureDemoRecent(minIntervalMs: number = REFRESH_INTERVAL_MS): Promise<void> {
  const now = Date.now();
  if (now - lastRefreshAt < minIntervalMs) return;
  lastRefreshAt = now; // claim the slot first so concurrent requests don't pile in
  try {
    await ensureDemo();
  } catch (err) {
    logger.warn({ err: String(err) }, 'demo: refresh failed');
  }
}

export async function ensureDemo(options: EnsureDemoOptions = {}): Promise<EnsureDemoResult> {
  const now = options.now ?? new Date();

  // One writer at a time. If Redis is unreachable we carry on — the unique
  // index makes concurrent runs safe, just wasteful.
  let locked = true;
  try {
    locked = (await redis.set(LOCK_KEY, '1', 'EX', 120, 'NX')) === 'OK';
  } catch {
    locked = true;
  }
  if (!locked) return { action: 'busy', inserted: 0, pruned: 0 };

  try {
    if (options.reset || Date.now() - foundationsCheckedAt > FOUNDATIONS_TTL_MS) {
      await ensureDemoAccount(now);
      await ensureCatalog();
      foundationsCheckedAt = Date.now();
    }

    if (options.reset) {
      await db.listeningEvent.deleteMany({ where: { userId: DEMO_USER_ID } });
    }

    const windowStart = new Date(now.getTime() - DEMO_WINDOW_DAYS * DAY_MS);
    const newest = await db.listeningEvent.findFirst({
      where: { userId: DEMO_USER_ID },
      orderBy: { playedAt: 'desc' },
      select: { playedAt: true },
    });

    const isSeed = !newest || newest.playedAt < windowStart;
    const after = isSeed ? windowStart : newest.playedAt;
    const plays = generateBetween(catalog, after, now, DEMO_TIMEZONE);
    const inserted = await insertPlays(plays);

    const pruned = (
      await db.listeningEvent.deleteMany({
        where: { userId: DEMO_USER_ID, playedAt: { lt: windowStart } },
      })
    ).count;

    if (inserted > 0 || pruned > 0) {
      const latest = plays.length > 0 ? plays[plays.length - 1]!.playedAt : newest?.playedAt;
      await db.spotifyAccount.update({
        where: { userId: DEMO_USER_ID },
        data: { lastSyncAt: now, ...(latest ? { cursor: latest } : {}) },
      });
      await invalidatePrefix(`stats:${DEMO_USER_ID}:`);
    }

    lastRefreshAt = Date.now();
    const action = isSeed ? 'seeded' : inserted > 0 ? 'topped-up' : 'current';
    if (action !== 'current') {
      logger.info({ action, inserted, pruned }, 'demo: history refreshed');
    }
    return { action, inserted, pruned };
  } finally {
    await redis.del(LOCK_KEY).catch(() => undefined);
  }
}

/**
 * What the demo listener has on right now, if anything — the play whose
 * span covers `now`. Lets the masthead's now-playing widget come alive in
 * demo mode without a Spotify connection.
 */
export function demoNowPlaying(now: Date = new Date()): {
  track: Catalog['tracks'][number];
  progressMs: number;
} | null {
  // Anything ending within the next 20 minutes could be the current track.
  const upcoming = generateBetween(
    catalog,
    now,
    new Date(now.getTime() + 20 * 60_000),
    DEMO_TIMEZONE
  );
  const current = upcoming[0];
  if (!current) return null;
  const startedAt = current.playedAt.getTime() - current.msPlayed;
  if (startedAt > now.getTime()) return null; // between sessions
  const track = trackById().get(current.trackId);
  if (!track) return null;
  return { track, progressMs: now.getTime() - startedAt };
}

// ─── Internals ──────────────────────────────────────────────────────────────

let trackIndex: Map<string, Catalog['tracks'][number]> | null = null;
function trackById() {
  if (!trackIndex) trackIndex = new Map(catalog.tracks.map((t) => [t.id, t]));
  return trackIndex;
}

async function ensureDemoAccount(now: Date): Promise<void> {
  await db.user.upsert({
    where: { id: DEMO_USER_ID },
    create: {
      id: DEMO_USER_ID,
      name: 'Demo Visitor',
      email: 'demo@soundsage.dev',
      timezone: DEMO_TIMEZONE,
      onboardingCompletedAt: now,
      onboardingChoice: 'synthetic',
    },
    update: { timezone: DEMO_TIMEZONE },
  });

  // The dashboard's "connected" check needs a SpotifyAccount row. The token
  // columns hold a sentinel that can never decrypt: every write path
  // rejects demo sessions long before a token would be used.
  await db.spotifyAccount.upsert({
    where: { userId: DEMO_USER_ID },
    create: {
      userId: DEMO_USER_ID,
      spotifyUserId: 'demo-spotify-account',
      displayName: 'Demo Visitor',
      imageUrl: null,
      accessToken: 'demo:placeholder',
      refreshToken: 'demo:placeholder',
      expiresAt: new Date(now.getTime() + 3650 * DAY_MS),
      scopes: 'user-read-recently-played user-read-currently-playing user-top-read',
      lastSyncAt: now,
    },
    update: { needsReconnect: false, failureCount: 0 },
  });
}

/** Writes the catalogue's artists and tracks. Skipped once done per version. */
async function ensureCatalog(): Promise<void> {
  const flagged = await redis.get(CATALOG_FLAG).catch(() => null);
  if (flagged) {
    // Redis says it's done — but trust the database, not the flag, in case
    // the database was rebuilt underneath it.
    const sample = catalog.tracks.slice(0, 25).map((t) => t.id);
    const present = await db.track.count({ where: { id: { in: sample } } });
    if (present === sample.length) return;
  }

  await upsertArtists(
    catalog.artists.map((a) => ({ id: a.id, name: a.n, imageUrl: a.img, genres: a.g }))
  );

  // Featured artists: a name is enough to render; the enrichment batches
  // fill in genres and portraits when they get to them.
  await db.artist.createMany({
    data: catalog.guests.map((g) => ({ id: g.id, name: g.n })),
    skipDuplicates: true,
  });

  await upsertTracks(
    catalog.tracks.map((t) => ({
      id: t.id,
      name: t.n,
      artistNames: t.an,
      artistIds: t.a,
      albumName: t.al,
      albumId: t.ali,
      imageUrl: t.img,
      durationMs: t.d,
    }))
  );

  await redis.set(CATALOG_FLAG, '1').catch(() => undefined);
  logger.info(
    { artists: catalog.artists.length, tracks: catalog.tracks.length },
    'demo: catalogue written'
  );
}

async function insertPlays(plays: DemoPlay[]): Promise<number> {
  let inserted = 0;
  const CHUNK = 2000;
  for (let i = 0; i < plays.length; i += CHUNK) {
    const result = await db.listeningEvent.createMany({
      data: plays.slice(i, i + CHUNK).map((p) => ({
        userId: DEMO_USER_ID,
        trackId: p.trackId,
        playedAt: p.playedAt,
        msPlayed: p.msPlayed,
        source: 'synthetic',
      })),
      skipDuplicates: true,
    });
    inserted += result.count;
  }
  return inserted;
}
