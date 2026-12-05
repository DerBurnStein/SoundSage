// SoundSage — lyrics for the Now Playing panel
//
// Spotify shows lyrics in its own apps but doesn't offer them to others, so
// they are looked up in LRCLIB (https://lrclib.net), an open, community-kept
// lyrics database that needs no key. Where it has them, lyrics come with
// timings, which lets the panel follow along line by line.
//
// Only a track's title, artist, album and length are sent. Results are kept
// for a month; LRCLIB is asked at most twice per track.

import { redis } from './redis';
import logger from './logger';
import { findCatalogTrack } from './catalog-read';
import { clientUserAgent } from './musicbrainz';
import { cleanTrackName } from '@/components/primitives';
import {
  parseLrc,
  pickLyrics,
  plainToLines,
  type LyricLine,
  type LyricsCandidate,
  type LyricsTarget,
} from './lyrics-parse';

export type { LyricLine } from './lyrics-parse';

export interface Lyrics {
  /** 'none' covers both "no entry" and "an entry with no words". */
  state: 'found' | 'instrumental' | 'none';
  /** Whether every line carries a time, so the panel can follow along. */
  synced: boolean;
  lines: LyricLine[];
}

const NONE: Lyrics = { state: 'none', synced: false, lines: [] };

const KEY = (id: string) => `lyrics:v1:${id}`;
const FOUND_TTL = 30 * 24 * 3600;
const MISS_TTL = 3 * 24 * 3600;
const TIMEOUT_MS = 6_000;
const API = 'https://lrclib.net/api';

interface LrclibRecord {
  trackName?: string;
  artistName?: string;
  duration?: number; // seconds
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

function toCandidate(r: LrclibRecord): LyricsCandidate | null {
  if (!r || !r.trackName) return null;
  return {
    trackName: r.trackName,
    artistName: r.artistName ?? '',
    durationMs: typeof r.duration === 'number' && r.duration > 0 ? Math.round(r.duration * 1000) : null,
    instrumental: r.instrumental === true,
    plain: r.plainLyrics ?? null,
    synced: r.syncedLyrics ?? null,
  };
}

/** `undefined` means LRCLIB couldn't be asked; `null` means it answered "nothing". */
async function ask<T>(path: string): Promise<T | null | undefined> {
  try {
    const res = await fetch(`${API}${path}`, {
      headers: { 'User-Agent': clientUserAgent(), Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 404) return null;
    if (!res.ok) return undefined;
    return (await res.json()) as T;
  } catch {
    return undefined;
  }
}

function build(target: LyricsTarget, candidates: LyricsCandidate[]): Lyrics | null {
  const pick = pickLyrics(target, candidates);
  if (!pick) return null;
  const { candidate, useSynced } = pick;
  if (useSynced && candidate.synced) {
    const lines = parseLrc(candidate.synced);
    if (lines.some((l) => l.text)) return { state: 'found', synced: true, lines };
  }
  // The words without the timings: from the plain text, or failing that
  // from the timed text with its times dropped.
  const untimed = candidate.plain?.trim()
    ? plainToLines(candidate.plain)
    : candidate.synced
      ? parseLrc(candidate.synced).map((l) => ({ t: null, text: l.text }))
      : [];
  if (untimed.some((l) => l.text)) return { state: 'found', synced: false, lines: untimed };
  if (candidate.instrumental) return { state: 'instrumental', synced: false, lines: [] };
  return null;
}

async function lookUp(target: LyricsTarget, album: string | null): Promise<{ lyrics: Lyrics; definitive: boolean }> {
  const title = cleanTrackName(target.name);
  const artist = target.artists[0] ?? '';
  if (!title || !artist) return { lyrics: NONE, definitive: true };
  let definitive = true;

  // 1. Ask for exactly this recording. LRCLIB matches on title, artist,
  //    album and length (to within a couple of seconds).
  const exact = new URLSearchParams({ track_name: title, artist_name: artist });
  if (album) exact.set('album_name', album);
  if (target.durationMs) exact.set('duration', String(Math.round(target.durationMs / 1000)));
  const record = await ask<LrclibRecord>(`/get?${exact}`);
  if (record === undefined) definitive = false;
  const fromExact = record ? toCandidate(record) : null;
  if (fromExact) {
    const lyrics = build(target, [fromExact]);
    if (lyrics) return { lyrics, definitive: true };
  }

  // 2. Search, and choose the closest version ourselves — the album is often
  //    worded differently, and a remaster's length can differ by a second.
  const query = new URLSearchParams({ track_name: title, artist_name: artist });
  const results = await ask<LrclibRecord[]>(`/search?${query}`);
  if (results === undefined) definitive = false;
  if (Array.isArray(results)) {
    const candidates = results.map(toCandidate).filter((c): c is LyricsCandidate => c !== null);
    const lyrics = build(target, candidates);
    if (lyrics) return { lyrics, definitive: true };
  }
  return { lyrics: NONE, definitive };
}

/**
 * Lyrics for a track in the catalogue. Never throws; when nothing is found
 * (or the track is unknown) the answer is `{ state: 'none' }`.
 */
export async function resolveLyrics(trackId: string): Promise<Lyrics> {
  try {
    const hit = await redis.get(KEY(trackId));
    if (hit) return JSON.parse(hit) as Lyrics;
  } catch {
    // fall through to a fresh lookup
  }

  const track = await findCatalogTrack(trackId);
  if (!track) return NONE;

  let result: { lyrics: Lyrics; definitive: boolean };
  try {
    result = await lookUp(
      { name: track.name, artists: track.artistNames, durationMs: track.durationMs },
      track.albumName
    );
  } catch (err) {
    logger.warn({ trackId, err: String(err) }, 'Lyrics lookup failed');
    return NONE;
  }

  // A miss is only remembered when LRCLIB actually answered.
  if (result.lyrics.state !== 'none' || result.definitive) {
    const ttl = result.lyrics.state === 'none' ? MISS_TTL : FOUND_TTL;
    await redis.set(KEY(trackId), JSON.stringify(result.lyrics), 'EX', ttl).catch(() => undefined);
  }
  return result.lyrics;
}
