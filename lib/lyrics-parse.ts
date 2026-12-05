// SoundSage — lyrics: parsing and matching
//
// The pure half of lib/lyrics.ts. Reads the LRC format that timed lyrics
// come in ("[01:02.50] a line"), works out which line is being sung at a
// given moment, and decides which of a lyrics catalogue's search results is
// the song being played. No database or network, so it runs in the browser
// (the panel uses activeLineIndex) and in unit tests.

import { normalizeName } from './artist-ids';
import { artistMatches, titleKey } from './preview-match';

export interface LyricLine {
  /** When the line starts, in ms from the top of the track; null when untimed. */
  t: number | null;
  /** The line. Empty for a pause between verses. */
  text: string;
}

const MAX_LINES = 600;
const MAX_LINE_LENGTH = 300;

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const LEADING_TAGS = /^\s*((?:\[[^\]\n]*\])+)(.*)$/;
const OFFSET_TAG = /^\[offset:\s*([+-]?\d+)\s*\]$/i;
/** Word-by-word timing inside a line ("<00:12.30>"), which isn't used here. */
const WORD_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

function clean(text: string): string {
  return text.replace(WORD_TAG, '').replace(/\s+/g, ' ').trim().slice(0, MAX_LINE_LENGTH);
}

/** Drops blank lines at either end and collapses runs of them to one. */
function tidy(lines: LyricLine[]): LyricLine[] {
  const out: LyricLine[] = [];
  for (const line of lines) {
    if (line.text === '' && (out.length === 0 || out[out.length - 1]!.text === '')) continue;
    out.push(line);
  }
  while (out.length > 0 && out[out.length - 1]!.text === '') out.pop();
  return out.slice(0, MAX_LINES);
}

/**
 * Timed lyrics in LRC form, as lines in the order they are sung. A line
 * tagged with several times (a repeated chorus) appears once per time.
 * Lines without a time tag — titles, credits — are left out.
 */
export function parseLrc(text: string): LyricLine[] {
  const lines: LyricLine[] = [];
  let offset = 0;
  for (const raw of text.split(/\r?\n/)) {
    const shift = OFFSET_TAG.exec(raw.trim());
    if (shift) {
      // A positive offset means the lyrics should appear earlier.
      offset = -Number(shift[1]);
      continue;
    }
    const m = LEADING_TAGS.exec(raw);
    if (!m) continue;
    const body = clean(m[2] ?? '');
    for (const tag of (m[1] ?? '').matchAll(TIME_TAG)) {
      const minutes = Number(tag[1]);
      const seconds = Number(tag[2]);
      const fraction = tag[3] ? Number(`0.${tag[3]}`) : 0;
      if (seconds >= 60) continue;
      lines.push({ t: Math.round((minutes * 60 + seconds + fraction) * 1000), text: body });
    }
  }
  if (offset !== 0) {
    for (const line of lines) line.t = Math.max(0, (line.t ?? 0) + offset);
  }
  // Stable for equal times: Array.prototype.sort is stable.
  lines.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
  return tidy(lines);
}

/** Untimed lyrics, one entry per line; a blank line is a pause. */
export function plainToLines(text: string): LyricLine[] {
  return tidy(text.split(/\r?\n/).map((line) => ({ t: null, text: clean(line) })));
}

/**
 * The line being sung at `positionMs`: the last one that has started.
 * Returns -1 before the first line. `lines` must be timed and in order.
 */
export function activeLineIndex(lines: LyricLine[], positionMs: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((lines[mid]!.t ?? Infinity) <= positionMs) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

// ─── Matching ───────────────────────────────────────────────────────────────

export interface LyricsTarget {
  name: string;
  artists: string[];
  durationMs: number | null;
}

/** One entry from the lyrics catalogue. */
export interface LyricsCandidate {
  trackName: string;
  artistName: string;
  durationMs: number | null;
  instrumental: boolean;
  plain: string | null;
  synced: string | null;
}

export interface LyricsPick {
  candidate: LyricsCandidate;
  /** Whether its timings can be trusted for the version being played. */
  useSynced: boolean;
}

/** Timings drift audibly when two versions differ by more than this. */
const SYNC_TOLERANCE_MS = 3_000;
/** Beyond this it is a different cut altogether (a live take, an edit). */
const VERSION_TOLERANCE_MS = 20_000;

/**
 * Picks the catalogue entry for the song being played: same title, same
 * artist, closest in length. Timed lyrics are only used when the lengths
 * agree to within a few seconds — the words of a different version are
 * still the right words, but its timings are not.
 */
export function pickLyrics(target: LyricsTarget, candidates: LyricsCandidate[]): LyricsPick | null {
  const wantKey = titleKey(target.name);
  if (!wantKey) return null;
  const wantArtists = target.artists.map(normalizeName).filter(Boolean);

  let best: LyricsPick | null = null;
  let bestScore = -Infinity;
  for (const c of candidates) {
    if (titleKey(c.trackName) !== wantKey) continue;
    if (!artistMatches(c.artistName, wantArtists)) continue;
    const hasWords = !!(c.plain && c.plain.trim()) || !!(c.synced && c.synced.trim());
    if (!hasWords && !c.instrumental) continue;

    const off =
      target.durationMs && c.durationMs ? Math.abs(target.durationMs - c.durationMs) : null;
    const useSynced = !!(c.synced && c.synced.trim()) && (off === null || off <= SYNC_TOLERANCE_MS);

    let score = 0;
    if (off !== null) score += off <= SYNC_TOLERANCE_MS ? 6 : off <= VERSION_TOLERANCE_MS ? 2 : -4;
    if (useSynced) score += 3;
    if (hasWords) score += 2;
    if (wantArtists[0] && normalizeName(c.artistName) === wantArtists[0]) score += 1;
    // "Instrumental" is only believable for the same version.
    if (c.instrumental && !hasWords && off !== null && off > VERSION_TOLERANCE_MS) continue;

    if (score > bestScore) {
      best = { candidate: c, useSynced };
      bestScore = score;
    }
  }
  return best;
}
