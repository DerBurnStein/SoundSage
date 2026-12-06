// SoundSage — YouTube Music history, from Google Takeout
//
// YouTube Music has no API that reports what someone has listened to. What
// Google does offer is Takeout: the listener asks for a copy of their
// "YouTube and YouTube Music" history and gets a file, watch-history.json,
// listing everything they have ever watched or played — YouTube videos and
// YouTube Music plays alike — one entry each:
//
//   {
//     "header": "YouTube Music",
//     "title": "Watched Some Song",
//     "titleUrl": "https://music.youtube.com/watch?v=AbCdEfGhIjK",
//     "subtitles": [{ "name": "Some Artist - Topic", "url": "…" }],
//     "time": "2024-03-03T21:14:07.123Z"
//   }
//
// This module picks the music out of that file. It runs in the listener's
// browser, so the rest of their watch history never leaves their computer.
//
// What counts as music: anything played in YouTube Music (the header says
// so), plus plays on YouTube itself of an artist's auto-generated "Topic"
// channel, which only ever carries official audio.
//
// Pure functions: no database, no network.

import type { ImportSummary, ImportedPlay } from './types';

/** One entry of watch-history.json — the fields that are read. */
export interface TakeoutEntry {
  header?: unknown;
  title?: unknown;
  titleUrl?: unknown;
  subtitles?: unknown;
  time?: unknown;
  details?: unknown;
}

const TOPIC_SUFFIX = / - Topic$/;

/** The video id out of a watch URL, or null. */
export function videoIdOf(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const m =
    /[?&]v=([A-Za-z0-9_-]{11})(?:[&#]|$)/.exec(url) ?? /youtu\.be\/([A-Za-z0-9_-]{11})(?:[?&#/]|$)/.exec(url);
  return m ? m[1]! : null;
}

function channelOf(entry: TakeoutEntry): string | null {
  const first = Array.isArray(entry.subtitles) ? (entry.subtitles[0] as { name?: unknown } | undefined) : undefined;
  return typeof first?.name === 'string' && first.name.trim() ? first.name.trim() : null;
}

function isAd(entry: TakeoutEntry): boolean {
  return (
    Array.isArray(entry.details) &&
    entry.details.some((d) => typeof (d as { name?: unknown })?.name === 'string' && /google ads/i.test((d as { name: string }).name))
  );
}

/** What was kept from an entry until the whole file has been seen. */
interface Kept {
  rawTitle: string;
  channel: string;
  videoId: string;
  time: number;
}

/** Why an entry was left out — the keys of ImportSummary.skipped for this importer. */
type Skip = 'notMusic' | 'advert' | 'removed' | 'undated';

function sift(entry: TakeoutEntry): Kept | Skip {
  const channel = channelOf(entry);
  const inMusicApp = entry.header === 'YouTube Music';
  const artTrack = !!channel && TOPIC_SUFFIX.test(channel);
  if (!inMusicApp && !artTrack) return 'notMusic';
  if (isAd(entry)) return 'advert';
  const videoId = videoIdOf(entry.titleUrl);
  // A video that has since been deleted or made private keeps its entry but
  // loses its channel, and its "title" is just the URL.
  if (!videoId || !channel || typeof entry.title !== 'string' || !entry.title.trim()) return 'removed';
  const time = typeof entry.time === 'string' ? Date.parse(entry.time) : NaN;
  if (!Number.isFinite(time)) return 'undated';
  return { rawTitle: entry.title.trim(), channel, videoId, time };
}

// What Takeout writes around a title, in the languages whose wording is known.
const KNOWN_PREFIXES = ['Watched ', 'Vous avez regardé ', 'Has visto ', 'Hai guardato ', 'Você assistiu a ', 'Assistiu a '];
const KNOWN_SUFFIXES = [' angesehen', ' bekeken'];

/** Fewer plays than this and a shared opening word may just be a coincidence ("The …, The …"). */
const ENOUGH_TO_INFER = 50;

/**
 * The words Takeout wraps around every title — "Watched " in English,
 * "Vous avez regardé " in French, a trailing " angesehen" in German. Known
 * wordings are recognised outright; for any other language the wrapper is
 * worked out from the file itself, as whatever every title starts (or ends)
 * with, cut back to a whole word.
 */
export function wrapperOf(titles: string[]): { prefix: string; suffix: string } {
  const none = { prefix: '', suffix: '' };
  if (titles.length === 0) return none;
  for (const known of KNOWN_PREFIXES) {
    if (titles.every((t) => t.startsWith(known))) return { prefix: known, suffix: '' };
  }
  for (const known of KNOWN_SUFFIXES) {
    if (titles.every((t) => t.endsWith(known))) return { prefix: '', suffix: known };
  }
  if (titles.length < ENOUGH_TO_INFER) return none;

  let prefix = titles[0]!;
  let suffix = titles[0]!;
  for (const t of titles) {
    let i = 0;
    while (i < prefix.length && i < t.length && prefix[i] === t[i]) i++;
    prefix = prefix.slice(0, i);
    let j = 0;
    while (j < suffix.length && j < t.length && suffix[suffix.length - 1 - j] === t[t.length - 1 - j]) j++;
    suffix = suffix.slice(suffix.length - j);
    if (!prefix && !suffix) break;
  }
  // Whole words only, and nothing implausibly long.
  prefix = prefix.slice(0, prefix.lastIndexOf(' ') + 1);
  const firstSpace = suffix.indexOf(' ');
  suffix = firstSpace >= 0 ? suffix.slice(firstSpace) : '';
  if (prefix.length > 40) prefix = '';
  if (suffix.length > 40) suffix = '';
  return { prefix, suffix };
}

// "(Official Video)", "[Official Music Video]", "(Lyric Video)", "(Audio)",
// "[HD]", "(4K Remaster)", "【MV】" — what uploaders append to a song's name.
const VIDEO_NOISE =
  /\s*[([【](?:\s*(?:the\s+)?official\s*)?(?:(?:music\s+|lyrics?\s+|audio\s+)?video|audio|lyrics?|visuali[sz]er|m\/?v|hd|hq|4k(?:\s+remaster(?:ed)?)?|full\s+audio|video\s+oficial|clip\s+officiel|videoclip(?:\s+oficial)?)\s*[)\]】]\s*/gi;

/**
 * A song's title and artist from a YouTube title and channel name. An
 * artist's "Topic" channel names both cleanly. An ordinary music video is
 * usually titled "Artist - Song (Official Video)" on a channel called
 * anything at all, so the title is trusted over the channel there.
 */
export function songFromVideo(title: string, channel: string): { title: string; artist: string } {
  if (TOPIC_SUFFIX.test(channel)) {
    return { title: title.trim(), artist: channel.replace(TOPIC_SUFFIX, '').trim() };
  }
  const bare = title.replace(VIDEO_NOISE, ' ').replace(/\s+/g, ' ').trim() || title.trim();
  const split = /^(.{1,80}?)\s+[-–—]\s+(.+)$/.exec(bare);
  if (split) return { artist: split[1]!.trim(), title: split[2]!.trim() };
  const artist = channel
    .replace(/VEVO$/i, '')
    .replace(/\s+-\s+official.*$/i, '')
    .replace(/\s*\bofficial(?:\s+(?:channel|artist channel|music))?$/i, '')
    .trim();
  return { title: bare, artist: artist || channel };
}

/**
 * Collects the music out of a Takeout history as its entries are read.
 * Feed it every entry with `add`, then call `finish` for the plays.
 */
export class YouTubeMusicHistory {
  private kept: Kept[] = [];
  private read = 0;
  private skipped: Record<Skip, number> = { notMusic: 0, advert: 0, removed: 0, undated: 0 };

  add(entry: unknown): void {
    this.read++;
    if (!entry || typeof entry !== 'object') {
      this.skipped.notMusic++;
      return;
    }
    const result = sift(entry as TakeoutEntry);
    if (typeof result === 'string') this.skipped[result]++;
    else this.kept.push(result);
  }

  /** How many music plays have been found so far — for showing progress. */
  get found(): number {
    return this.kept.length;
  }

  finish(): { plays: ImportedPlay[]; summary: ImportSummary } {
    const { prefix, suffix } = wrapperOf(this.kept.map((k) => k.rawTitle));
    const seen = new Set<string>();
    const plays: ImportedPlay[] = [];
    let duplicates = 0;
    // Oldest first, so batches go to the server in the order they happened.
    this.kept.sort((a, b) => a.time - b.time);
    for (const k of this.kept) {
      // Takeout occasionally lists the same play twice.
      const key = `${k.videoId}@${k.time}`;
      if (seen.has(key)) {
        duplicates++;
        continue;
      }
      seen.add(key);
      let title = k.rawTitle;
      if (prefix && title.startsWith(prefix)) title = title.slice(prefix.length);
      if (suffix && title.endsWith(suffix)) title = title.slice(0, title.length - suffix.length);
      const song = songFromVideo(title, k.channel);
      if (!song.title) continue;
      plays.push({
        title: song.title.slice(0, 300),
        artist: song.artist.slice(0, 200) || null,
        album: null,
        playedAt: new Date(k.time).toISOString(),
        // Takeout says when something was played, not for how long.
        msPlayed: null,
        durationMs: null,
        ref: k.videoId,
      });
    }
    return {
      plays,
      summary: {
        read: this.read,
        plays: plays.length,
        skipped: { ...this.skipped, ...(duplicates > 0 ? { duplicates } : {}) },
      },
    };
  }
}

/** True for text that is Takeout's HTML version of the history rather than the JSON one. */
export function looksLikeTakeoutHtml(head: string): boolean {
  return /^\s*<(?:!doctype html|html)/i.test(head);
}
