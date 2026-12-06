// SoundSage — Apple Music history, from Apple's privacy export
//
// Apple lets anyone download a copy of their data (privacy.apple.com →
// "Request a copy of your data" → "Apple Media Services information"). In
// the folder "Apple Music Activity" of that download are, among others:
//
//   • Apple Music Play Activity.csv — one row per stretch of listening, to
//     the millisecond: song, album, when it started, how long it ran. The
//     most detailed record there is, but recent exports leave the artist's
//     name out of it.
//   • Apple Music - Play History Daily Tracks.csv — one row per song per
//     day: "Artist - Title", the date, the hours of the day it was played
//     in, and how many times.
//
// The two complement each other, so this importer takes either or both:
// plays come from Play Activity when it is given (with artists filled in
// from Daily Tracks where Apple left them out), and from Daily Tracks —
// accurate to the hour — when that is all there is.
//
// Apple has changed these files' columns more than once, so columns are
// found by name from a list of the names they have gone by, never by
// position. Runs in the listener's browser. Pure functions: no database,
// no network.

import { normalizeName } from '../artist-ids';
import { MIN_PLAY_MS, type ImportSummary, type ImportedPlay } from './types';

export type AppleFileKind = 'play-activity' | 'daily-tracks' | 'recently-played' | 'unknown';

/** Which of Apple's history files a CSV is, from its header row. */
export function appleFileKind(columns: string[]): AppleFileKind {
  const has = (name: string) => columns.includes(name);
  if (has('Date Played') && has('Track Description')) return 'daily-tracks';
  if (has('Last Event End Timestamp') || (has('Track Description') && has('Total plays'))) return 'recently-played';
  if (has('Play Duration Milliseconds') && (has('Song Name') || has('Content Name') || has('Event Start Timestamp'))) {
    return 'play-activity';
  }
  if (has('Track Description')) return 'recently-played';
  return 'unknown';
}

type Row = Record<string, string>;

/** The first of these columns that has something in it. */
function pick(row: Row, names: string[]): string {
  for (const name of names) {
    const value = row[name];
    if (value != null && value.trim() !== '') return value.trim();
  }
  return '';
}

function millis(value: string): number | null {
  if (!value) return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** "Artist - Title", the form Apple's summary files use. Splits at the first dash. */
export function splitDescription(description: string): { artist: string; title: string } | null {
  const text = description.trim();
  const at = text.indexOf(' - ');
  if (at <= 0 || at >= text.length - 3) return null;
  return { artist: text.slice(0, at).trim(), title: text.slice(at + 3).trim() };
}

// ─── Play Activity ──────────────────────────────────────────────────────────

/** A stretch of listening from Play Activity, before stretches of one play are joined. */
interface Stretch {
  title: string;
  artist: string;
  album: string;
  start: number;
  ms: number;
  duration: number | null;
}

type ActivitySkip = 'untitled' | 'notAudio' | 'notAPlay' | 'undated' | 'tooShort';

const TITLE_COLUMNS = ['Song Name', 'Content Name', 'Title', 'Original Title'];
const ARTIST_COLUMNS = ['Artist Name', 'Artist'];
const ALBUM_COLUMNS = ['Album Name', 'Container Album Name'];

function activityStretch(row: Row): Stretch | ActivitySkip {
  const title = pick(row, TITLE_COLUMNS);
  if (!title) return 'untitled';

  const media = pick(row, ['Media Type']).toUpperCase();
  if (media && media !== 'AUDIO') return 'notAudio';
  // Newer exports log more than plays (lyrics being opened, for one).
  const event = pick(row, ['Event Type']).toUpperCase();
  if (event && event !== 'PLAY_END') return 'notAPlay';

  const ms = millis(pick(row, ['Play Duration Milliseconds']));
  if (ms == null || ms <= 0) return 'notAPlay';

  let start = Date.parse(pick(row, ['Event Start Timestamp']));
  if (!Number.isFinite(start)) {
    const end = Date.parse(pick(row, ['Event End Timestamp', 'Event Timestamp', 'Event Received Timestamp']));
    start = Number.isFinite(end) ? end - ms : NaN;
  }
  if (!Number.isFinite(start)) return 'undated';

  const duration = millis(pick(row, ['Media Duration In Milliseconds']));
  return {
    title,
    artist: pick(row, ARTIST_COLUMNS),
    album: pick(row, ALBUM_COLUMNS),
    start,
    // A paused track can log far more "play" time than it has music.
    ms: duration && duration > 0 ? Math.min(ms, Math.round(duration * 1.1)) : Math.min(ms, 20 * 60_000),
    duration: duration && duration > 0 ? duration : null,
  };
}

// ─── Daily Tracks ───────────────────────────────────────────────────────────

interface DailyRow {
  artist: string;
  title: string;
  /** Midnight UTC of the day, ms. */
  day: number;
  hours: number[];
  plays: number;
  ms: number | null;
}

function dailyRow(row: Row): DailyRow | 'untitled' | 'undated' | 'notAudio' | 'skippedOnly' {
  const media = pick(row, ['Media type', 'Media Type']).toUpperCase();
  if (media && media !== 'AUDIO') return 'notAudio';
  const song = splitDescription(pick(row, ['Track Description']));
  if (!song) return 'untitled';
  const date = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(pick(row, ['Date Played']));
  if (!date) return 'undated';
  const day = Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3]));
  if (!Number.isFinite(day)) return 'undated';

  const plays = millis(pick(row, ['Play Count']));
  if (plays != null && plays <= 0) return 'skippedOnly';
  const hours = pick(row, ['Hours'])
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map(Number)
    .filter((h) => h >= 0 && h <= 23);
  return {
    ...song,
    day,
    hours: hours.length > 0 ? hours : [12],
    plays: Math.min(plays ?? 1, 200),
    ms: millis(pick(row, ['Play Duration Milliseconds'])),
  };
}

/** A small stable number from a string, for spreading plays within an hour repeatably. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ─── The importer ───────────────────────────────────────────────────────────

/** Two stretches this close together, of the same song, are one play that was paused. */
const SAME_PLAY_GAP_MS = 10 * 60_000;

/**
 * Collects Apple Music plays from whichever of Apple's history files are
 * given. Feed every row of every file with `addRow` (after `startFile` with
 * that file's header), then call `finish`.
 */
export class AppleMusicHistory {
  private kind: AppleFileKind = 'unknown';
  private stretches: Stretch[] = [];
  private daily: DailyRow[] = [];
  private read = 0;
  private skipped: Record<string, number> = {};
  private kinds = new Set<AppleFileKind>();
  /** Strings repeat endlessly in these files; keep one copy of each. */
  private pool = new Map<string, string>();

  /** Declares the file whose rows follow. Returns what kind of file it is. */
  startFile(columns: string[]): AppleFileKind {
    this.kind = appleFileKind(columns);
    this.kinds.add(this.kind);
    return this.kind;
  }

  addRow(row: Row): void {
    if (this.kind === 'play-activity') {
      this.read++;
      const s = activityStretch(row);
      if (typeof s === 'string') return this.skip(s);
      s.title = this.intern(s.title);
      s.artist = this.intern(s.artist);
      s.album = this.intern(s.album);
      this.stretches.push(s);
    } else if (this.kind === 'daily-tracks') {
      this.read++;
      const d = dailyRow(row);
      if (typeof d === 'string') return this.skip(d);
      d.title = this.intern(d.title);
      d.artist = this.intern(d.artist);
      this.daily.push(d);
    }
    // Other files carry nothing this importer can use; their rows are ignored.
  }

  /** How many usable rows have been gathered so far — for showing progress. */
  get found(): number {
    return this.stretches.length || this.daily.length;
  }

  get filesSeen(): AppleFileKind[] {
    return [...this.kinds];
  }

  finish(): { plays: ImportedPlay[]; summary: ImportSummary } {
    const plays = this.stretches.length > 0 ? this.fromActivity() : this.fromDaily();
    plays.sort((a, b) => (a.playedAt < b.playedAt ? -1 : a.playedAt > b.playedAt ? 1 : 0));
    return { plays, summary: { read: this.read, plays: plays.length, skipped: this.skipped } };
  }

  private skip(reason: string): void {
    this.skipped[reason] = (this.skipped[reason] ?? 0) + 1;
  }

  private intern(text: string): string {
    const known = this.pool.get(text);
    if (known !== undefined) return known;
    this.pool.set(text, text);
    return text;
  }

  /**
   * Who performs a title, according to Daily Tracks — for Play Activity rows
   * that name no artist. When several artists have a song of that name, the
   * one played on the same day wins, then the one played most.
   */
  private artistLookup(): (title: string, at: number) => string {
    const byTitle = new Map<string, Map<string, number>>();
    const byTitleDay = new Map<string, string>();
    for (const d of this.daily) {
      const key = normalizeName(d.title);
      if (!key) continue;
      const artists = byTitle.get(key) ?? new Map<string, number>();
      artists.set(d.artist, (artists.get(d.artist) ?? 0) + d.plays);
      byTitle.set(key, artists);
      byTitleDay.set(`${key}@${d.day}`, d.artist);
    }
    return (title, at) => {
      const key = normalizeName(title);
      const day = Math.floor(at / 86_400_000) * 86_400_000;
      // Play Activity is in UTC and Daily Tracks may be in local time, so
      // look a day either side as well.
      for (const offset of [0, -86_400_000, 86_400_000]) {
        const exact = byTitleDay.get(`${key}@${day + offset}`);
        if (exact) return exact;
      }
      const artists = byTitle.get(key);
      if (!artists) return '';
      return [...artists.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    };
  }

  private fromActivity(): ImportedPlay[] {
    const artistOf = this.daily.length > 0 ? this.artistLookup() : () => '';
    const stretches = this.stretches.sort((a, b) => a.start - b.start);
    const plays: ImportedPlay[] = [];
    // The stretch each song's current play began with, to join pauses onto.
    const open = new Map<string, { play: ImportedPlay; lastEnd: number; ms: number; duration: number | null }>();

    const settle = (entry: { play: ImportedPlay; ms: number; duration: number | null }) => {
      const enough = entry.ms >= MIN_PLAY_MS || (entry.duration != null && entry.ms >= entry.duration * 0.9);
      if (!enough) return this.skip('tooShort');
      entry.play.msPlayed = entry.ms;
      plays.push(entry.play);
    };

    for (const s of stretches) {
      const key = `${s.title}\u0000${s.artist}\u0000${s.album}`;
      const current = open.get(key);
      const cap = s.duration ? Math.round(s.duration * 1.1) : 20 * 60_000;
      if (current && s.start - current.lastEnd <= SAME_PLAY_GAP_MS && current.ms + s.ms <= cap) {
        current.ms += s.ms;
        current.lastEnd = s.start + s.ms;
        continue;
      }
      if (current) settle(current);
      open.set(key, {
        play: {
          title: s.title.slice(0, 300),
          artist: (s.artist || artistOf(s.title, s.start)).slice(0, 200) || null,
          album: s.album.slice(0, 300) || null,
          playedAt: new Date(s.start).toISOString(),
          msPlayed: null,
          durationMs: s.duration,
          ref: null,
        },
        lastEnd: s.start + s.ms,
        ms: s.ms,
        duration: s.duration,
      });
    }
    for (const entry of open.values()) settle(entry);
    return plays;
  }

  /**
   * Daily Tracks says a song was played N times on a day, in certain hours,
   * but not at which minute. Each play is given a time inside one of those
   * hours — the same time every time the file is imported, so importing it
   * twice doesn't double anything.
   */
  private fromDaily(): ImportedPlay[] {
    const plays: ImportedPlay[] = [];
    for (const d of this.daily) {
      const each = d.ms != null && d.plays > 0 ? Math.round(d.ms / d.plays) : null;
      if (each != null && each < MIN_PLAY_MS && d.plays === 1) {
        this.skip('tooShort');
        continue;
      }
      const seed = hash(`${d.artist}\u0000${d.title}`);
      for (let i = 0; i < d.plays; i++) {
        const hour = d.hours[i % d.hours.length]!;
        const round = Math.floor(i / d.hours.length);
        const minute = (seed % 50) + ((round * 7) % 10);
        const second = (seed >>> 8) % 60;
        plays.push({
          title: d.title.slice(0, 300),
          artist: d.artist.slice(0, 200) || null,
          album: null,
          playedAt: new Date(d.day + ((hour * 60 + minute) * 60 + second) * 1000 + round).toISOString(),
          msPlayed: each != null ? Math.min(each, 20 * 60_000) : null,
          durationMs: null,
          ref: null,
        });
      }
    }
    return plays;
  }
}
