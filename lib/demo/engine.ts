// SoundSage — demo listening-history engine
//
// Pure, deterministic generator for the public demo account. Given the
// static catalogue and a calendar day it returns the plays "the demo
// listener" made that day. No database, no network, no Math.random — the
// same day always produces the same plays, which is what makes the demo
// self-healing: a scheduled job simply asks for every day from the last
// stored play up to now and inserts whatever has "happened" since, and the
// unique index on (user, track, playedAt) makes re-runs harmless.
//
// The model is stationary in absolute time rather than anchored to the day
// it was seeded, so the demo never goes stale:
//
//   • Volume — a base rate shaped by weekday, a slow yearly swell, a
//     multi-week "mood" wobble and day-level noise, with the occasional
//     quiet day or binge.
//   • Taste — every artist and every track rides its own recurring wave.
//     Heavy-rotation artists are always present; occasional ones surface
//     for a few weeks and then disappear for longer than the history
//     window, so they return as genuine "new this month" discoveries.
//   • Season — artists lean toward a time of year (ambient and jazz in
//     winter, city pop and funk in summer), which gives the seasonal
//     genre view real structure.
//   • Sessions — plays come in back-to-back runs that tend to stay on one
//     album or artist, starting at hours drawn from a three-peak day
//     curve (later on weekends).

import { wallClockToUTC } from '../history-window';

// ─── Catalogue shapes (lib/demo/catalog.json) ───────────────────────────────

export interface CatalogArtist {
  id: string;
  /** name */
  n: string;
  img: string | null;
  /** genres */
  g: string[];
  /** tier: 1 heavy rotation, 2 regular, 3 occasional */
  t: number;
  /** season the artist leans toward: 0 winter, 1 spring, 2 summer, 3 autumn */
  s: number;
}

export interface CatalogTrack {
  id: string;
  /** name */
  n: string;
  /** artist ids */
  a: string[];
  /** artist names (parallel to `a`) */
  an: string[];
  /** album name */
  al: string;
  /** album id */
  ali: string;
  img: string | null;
  /** duration ms */
  d: number;
  /** primary (catalogue) artist id */
  p: string;
}

export interface Catalog {
  version: number;
  artists: CatalogArtist[];
  guests: { id: string; n: string }[];
  tracks: CatalogTrack[];
}

export interface DemoPlay {
  trackId: string;
  playedAt: Date;
  msPlayed: number;
}

/** A calendar day in the demo listener's own timezone. */
export interface LocalDay {
  y: number;
  m: number; // 1-12
  d: number; // 1-31
}

// ─── Seeded randomness ──────────────────────────────────────────────────────

function hashString(str: string): number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** mulberry32 — small, fast, good enough for shaping a demo. */
export function rng(seed: string): () => number {
  let a = hashString(seed);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand: () => number, mean: number, sd: number): number {
  const u1 = Math.max(1e-10, rand());
  const u2 = rand();
  return mean + Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) * sd;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function pickWeighted(weights: number[], total: number, rand: () => number): number {
  let r = rand() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]!;
    if (r <= 0) return i;
  }
  return weights.length - 1;
}

// ─── Calendar helpers ───────────────────────────────────────────────────────

const DAY_MS = 86_400_000;

/** Days since 1970-01-01 for a calendar date (timezone-free). */
export function dayNumber(day: LocalDay): number {
  return Math.round(Date.UTC(day.y, day.m - 1, day.d) / DAY_MS);
}

export function dayFromNumber(n: number): LocalDay {
  const dt = new Date(n * DAY_MS);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

/** The calendar day it currently is in `tz`. */
export function localDayOf(instant: Date, tz: string): LocalDay {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (k: string) => Number(parts.find((p) => p.type === k)?.value ?? 0);
  return { y: get('year'), m: get('month'), d: get('day') };
}

function dayOfYear(day: LocalDay): number {
  return dayNumber(day) - dayNumber({ y: day.y, m: 1, d: 1 });
}

/** 0 = Sunday … 6 = Saturday */
function weekday(day: LocalDay): number {
  return new Date(Date.UTC(day.y, day.m - 1, day.d)).getUTCDay();
}

// ─── Tunables ───────────────────────────────────────────────────────────────

const SEED = 'soundsage-demo-v1';
const BASE_PLAYS_PER_DAY = 34;
const MAX_PLAYS_PER_DAY = 82;

// Sun … Sat. A small weekend lift, a midweek dip.
const WEEKDAY_MULT = [1.06, 0.93, 0.94, 0.96, 0.99, 1.08, 1.16];

// Mid-season day-of-year for winter / spring / summer / autumn.
const SEASON_PEAK_DOY = [15, 105, 196, 288];

const TIER_WEIGHT: Record<number, number> = { 1: 1.0, 2: 0.42, 3: 0.3 };

// Hour-of-day start curves for listening sessions (index = local hour).
const WEEKDAY_HOURS = [
  0.22, 0.1, 0.04, 0.03, 0.03, 0.06, 0.3, 0.62, 0.8, 0.72, 0.55, 0.58,
  0.8, 0.72, 0.52, 0.55, 0.64, 0.85, 0.95, 1.0, 0.96, 0.86, 0.66, 0.42,
];
const WEEKEND_HOURS = [
  0.5, 0.3, 0.12, 0.05, 0.03, 0.03, 0.08, 0.2, 0.42, 0.66, 0.84, 0.9,
  0.88, 0.86, 0.8, 0.76, 0.74, 0.8, 0.88, 0.94, 1.0, 0.96, 0.86, 0.7,
];

// ─── Prepared catalogue (precomputed once per process) ──────────────────────

interface Wave {
  period: number;
  phase: number;
  sigma: number;
}

interface PreparedTrack {
  id: string;
  durationMs: number;
  artistIdx: number;
  albumId: string;
  /** Position within its album, for "keep playing the record" runs. */
  albumPos: number;
  popularity: number;
  wave: Wave;
}

interface PreparedArtist {
  tier: number;
  season: number;
  /** Personal appetite for this artist — makes a few clear favourites. */
  base: number;
  floor: number;
  swing: number;
  wave: Wave;
}

interface Prepared {
  artists: PreparedArtist[];
  tracks: PreparedTrack[];
  /** albumId → track indexes in album order */
  albums: Map<string, number[]>;
}

const preparedCache = new WeakMap<Catalog, Prepared>();

function prepare(catalog: Catalog): Prepared {
  const cached = preparedCache.get(catalog);
  if (cached) return cached;

  const artistIndex = new Map<string, number>();
  const artists: PreparedArtist[] = catalog.artists.map((a, i) => {
    artistIndex.set(a.id, i);
    const r = rng(`${SEED}:artist:${a.id}`);
    const base = TIER_WEIGHT[a.t]! * Math.exp(gaussian(r, 0, 0.42));
    // Heavy-rotation artists never leave; occasional ones have no floor at
    // all and a period longer than the history window, so each return
    // reads as a fresh discovery.
    if (a.t === 1) {
      return {
        tier: 1, season: a.s, base, floor: 0.7, swing: 0.7,
        wave: { period: 120 + r() * 130, phase: r() * 400, sigma: 24 + r() * 26 },
      };
    }
    if (a.t === 2) {
      return {
        tier: 2, season: a.s, base, floor: 0.22, swing: 1.1,
        wave: { period: 170 + r() * 200, phase: r() * 500, sigma: 18 + r() * 26 },
      };
    }
    return {
      tier: 3, season: a.s, base, floor: 0, swing: 1.6,
      wave: { period: 600 + r() * 420, phase: r() * 1100, sigma: 10 + r() * 16 },
    };
  });

  // Rank tracks within each artist by a seeded shuffle so two or three
  // become the "hits" — album order is not popularity order.
  const byArtist = new Map<number, number[]>();
  catalog.tracks.forEach((t, i) => {
    const ai = artistIndex.get(t.p);
    if (ai === undefined) return;
    if (!byArtist.has(ai)) byArtist.set(ai, []);
    byArtist.get(ai)!.push(i);
  });

  const popularity = new Array<number>(catalog.tracks.length).fill(0);
  for (const [ai, idxs] of byArtist) {
    const r = rng(`${SEED}:rank:${catalog.artists[ai]!.id}`);
    const order = idxs
      .map((i) => ({ i, k: r() }))
      .sort((x, y) => x.k - y.k)
      .map((x) => x.i);
    order.forEach((ti, rank) => {
      popularity[ti] = 1 / Math.pow(rank + 1, 0.72);
    });
  }

  const albums = new Map<string, number[]>();
  const tracks: PreparedTrack[] = [];
  catalog.tracks.forEach((t, i) => {
    const ai = artistIndex.get(t.p);
    if (ai === undefined) return;
    const r = rng(`${SEED}:track:${t.id}`);
    const idx = tracks.length;
    if (!albums.has(t.ali)) albums.set(t.ali, []);
    const list = albums.get(t.ali)!;
    tracks.push({
      id: t.id,
      durationMs: t.d,
      artistIdx: ai,
      albumId: t.ali,
      albumPos: list.length,
      popularity: popularity[i]!,
      wave: { period: 230 + r() * 300, phase: r() * 530, sigma: 9 + r() * 24 },
    });
    list.push(idx);
  });

  const prepared = { artists, tracks, albums };
  preparedCache.set(catalog, prepared);
  return prepared;
}

/** Recurring gaussian bump: 1 at each crest, ~0 between them. */
function waveAt(w: Wave, dayNum: number): number {
  const pos = (((dayNum - w.phase) % w.period) + w.period) % w.period;
  const dist = Math.min(pos, w.period - pos);
  return Math.exp(-(dist * dist) / (2 * w.sigma * w.sigma));
}

function seasonAffinity(season: number, doy: number): number {
  return 1 + 0.5 * Math.cos((2 * Math.PI * (doy - SEASON_PEAK_DOY[season]!)) / 365.25);
}

// ─── Day volume ─────────────────────────────────────────────────────────────

export function playsForDay(day: LocalDay): number {
  const n = dayNumber(day);
  const r = rng(`${SEED}:volume:${n}`);

  // Slow wobble with incommensurate periods — reads as week-to-week mood
  // without needing state carried from one day to the next.
  const mood =
    1 +
    0.17 * Math.sin((2 * Math.PI * n) / 23.3 + 1.1) +
    0.11 * Math.sin((2 * Math.PI * n) / 9.7 + 4.2) +
    0.09 * Math.sin((2 * Math.PI * n) / 61 + 2.6);
  const yearly = 1 + 0.1 * Math.cos((2 * Math.PI * (dayOfYear(day) - 20)) / 365.25);
  const noise = clamp(gaussian(r, 1, 0.24), 0.4, 1.7);

  let type = 1;
  const roll = r();
  if (roll < 0.07) type = clamp(gaussian(r, 0.12, 0.09), 0, 0.32); // quiet day
  else if (roll < 0.12) type = clamp(gaussian(r, 1.6, 0.22), 1.3, 2.1); // binge
  else if (roll < 0.13) type = clamp(gaussian(r, 2.2, 0.3), 1.9, 2.8); // all-day

  const target = BASE_PLAYS_PER_DAY * WEEKDAY_MULT[weekday(day)]! * mood * yearly * noise * type;
  return clamp(Math.round(target), 0, MAX_PLAYS_PER_DAY);
}

// ─── Day generation ─────────────────────────────────────────────────────────

/**
 * Every play the demo listener made on `day` (a calendar day in `tz`),
 * oldest first. Deterministic: same inputs, same output.
 */
export function generateDay(catalog: Catalog, day: LocalDay, tz: string): DemoPlay[] {
  const { artists, tracks, albums } = prepare(catalog);
  const total = playsForDay(day);
  if (total === 0 || tracks.length === 0) return [];

  const n = dayNumber(day);
  const doy = dayOfYear(day);
  const r = rng(`${SEED}:day:${n}`);

  // Today's appetite for each artist, then each track.
  const artistNow = artists.map(
    (a) =>
      a.base *
      (a.floor + a.swing * waveAt(a.wave, n)) *
      seasonAffinity(a.season, doy)
  );
  const weights = tracks.map(
    (t) => artistNow[t.artistIdx]! * t.popularity * (0.1 + waveAt(t.wave, n))
  );
  const weightSum = weights.reduce((s, w) => s + w, 0);
  if (weightSum <= 0) return [];

  const dow = weekday(day);
  const hourCurve = dow === 0 || dow === 6 ? WEEKEND_HOURS : WEEKDAY_HOURS;
  const hourSum = hourCurve.reduce((s, w) => s + w, 0);

  // Split the day into sessions of back-to-back plays.
  const sessionCount = clamp(Math.round(total / (5 + r() * 7)), 1, 7);
  const sizes = new Array<number>(sessionCount).fill(1);
  for (let i = sessionCount; i < total; i++) {
    sizes[Math.floor(r() * sessionCount)]!++;
  }

  // Pick a start time for each session, then lay them end to end in clock
  // order — one listener can't be in two sessions at once.
  const starts = sizes
    .map(() => {
      const hour = pickWeighted(hourCurve, hourSum, r);
      return (
        wallClockToUTC(day.y, day.m, day.d, hour, tz).getTime() +
        Math.floor(r() * 3_600_000)
      );
    })
    .sort((a, b) => a - b);

  const playedToday = new Map<number, number>();
  const plays: DemoPlay[] = [];
  let lastEnd = 0;

  for (let s = 0; s < sizes.length; s++) {
    const size = sizes[s]!;
    let cursor = starts[s]!;
    if (cursor < lastEnd + 5 * 60_000) {
      cursor = lastEnd + (5 + Math.floor(r() * 35)) * 60_000;
    }

    let prev = -1;
    for (let p = 0; p < size; p++) {
      let idx = -1;

      // Mostly stay with what's on: the next track of the same record, or
      // something else by the same artist.
      if (prev >= 0) {
        const roll = r();
        if (roll < 0.42) {
          const album = albums.get(tracks[prev]!.albumId)!;
          const next = album[tracks[prev]!.albumPos + 1];
          if (next !== undefined) idx = next;
        } else if (roll < 0.58) {
          const sameArtist = tracks[prev]!.artistIdx;
          for (let tries = 0; tries < 6 && idx < 0; tries++) {
            const cand = pickWeighted(weights, weightSum, r);
            if (tracks[cand]!.artistIdx === sameArtist && cand !== prev) idx = cand;
          }
        }
      }
      // Otherwise reach for whatever today's taste favours — re-rolling
      // once or twice to avoid looping one song all day.
      for (let tries = 0; tries < 4 && idx < 0; tries++) {
        const cand = pickWeighted(weights, weightSum, r);
        if ((playedToday.get(cand) ?? 0) < 3 || tries === 3) idx = cand;
      }

      const track = tracks[idx]!;
      playedToday.set(idx, (playedToday.get(idx) ?? 0) + 1);

      // Most plays run to the end; some are cut short; a few are skipped.
      const c = r();
      const fraction =
        c < 0.78 ? 0.9 + r() * 0.1 : c < 0.95 ? 0.5 + r() * 0.4 : 0.14 + r() * 0.3;
      const msPlayed = Math.max(31_000, Math.round(track.durationMs * fraction));

      // Timestamp is the moment the play finished, matching what Spotify's
      // recently-played feed reports.
      cursor += msPlayed + Math.floor(r() * 4000);
      plays.push({ trackId: track.id, playedAt: new Date(cursor), msPlayed });
      prev = idx;
    }
    lastEnd = cursor;
  }

  return plays;
}

/**
 * All plays between two instants (exclusive start, inclusive end), walking
 * whole calendar days in `tz`. Used both for the initial seed and for the
 * rolling top-up — the caller chooses the window.
 */
export function generateBetween(
  catalog: Catalog,
  after: Date,
  until: Date,
  tz: string
): DemoPlay[] {
  if (until.getTime() <= after.getTime()) return [];
  // A session that starts late in the evening spills past midnight, so
  // begin one day early and let the time filter drop what's out of range.
  const first = dayNumber(localDayOf(after, tz)) - 1;
  const last = dayNumber(localDayOf(until, tz));
  const out: DemoPlay[] = [];
  for (let n = first; n <= last; n++) {
    for (const play of generateDay(catalog, dayFromNumber(n), tz)) {
      const t = play.playedAt.getTime();
      if (t > after.getTime() && t <= until.getTime()) out.push(play);
    }
  }
  return out;
}
