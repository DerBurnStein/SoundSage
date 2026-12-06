// SoundSage — importing a history file, in the browser
//
// Reads the export file(s) a listener chooses, on their own device, and
// sends the plays found in them to the server a thousand at a time. The
// reading is done by lib/imports; this is the plumbing around it: progress,
// retries, cancelling, and saying what went wrong in words that tell the
// listener what to do next.
//
// An import's state is kept here at module level, not in the component that
// started it. Pages in this app are rebuilt whenever the router refreshes —
// which the background enrichment does as its results come in — and state
// held in the page would be thrown away mid-import, leaving the upload
// running with nothing on screen to show for it. Held here, a rebuilt page
// simply picks the import up where it is.

'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { CsvTableReader, JsonArrayReader, feedText } from '@/lib/imports/readers';
import { AppleMusicHistory } from '@/lib/imports/apple-music';
import {
  IMPORT_BATCH_SIZE,
  isOffered,
  type ImportService,
  type ImportSummary,
  type ImportedPlay,
} from '@/lib/imports/types';
import { ENRICH_EVENT } from '../EnrichmentRunner';

export type ImportPhase = 'idle' | 'reading' | 'sending' | 'done' | 'failed';

export interface ImportState {
  phase: ImportPhase;
  /** How much of the chosen files has been read, 0–1. */
  readFraction: number;
  /** Plays found while reading. */
  found: number;
  /** Plays sent so far, of `total`. */
  sent: number;
  total: number;
  /** Plays the server didn't already have. */
  inserted: number;
  summary: ImportSummary | null;
  /** What went wrong, or what to do instead. */
  problem: string | null;
}

const IDLE: ImportState = {
  phase: 'idle',
  readFraction: 0,
  found: 0,
  sent: 0,
  total: 0,
  inserted: 0,
  summary: null,
  problem: null,
};

/** A failure whose message is written for the person importing. */
class Guidance extends Error {}
class Cancelled extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function isZip(file: File): Promise<boolean> {
  if (/\.zip$/i.test(file.name)) return true;
  return (await file.slice(0, 2).text()) === 'PK';
}

interface Reading {
  plays: ImportedPlay[];
  summary: ImportSummary;
}

type Tick = (bytes: number, found: number) => void;

async function readYouTubeMusic(files: File[], tick: Tick): Promise<Reading> {
  // Fetched only when used: this import is switched off for now (see
  // OFFERED_IMPORTS), so nobody's browser should be sent its reader.
  const { YouTubeMusicHistory, looksLikeTakeoutHtml } = await import('@/lib/imports/youtube-music');
  const history = new YouTubeMusicHistory();
  let before = 0;
  for (const file of files) {
    if (await isZip(file)) {
      throw new Guidance(
        'That’s the zip archive itself. Unzip it first, then choose the file watch-history.json from the folder “YouTube and YouTube Music / history”.'
      );
    }
    if (looksLikeTakeoutHtml(await file.slice(0, 400).text())) {
      throw new Guidance(
        'This is the HTML version of your history, which can’t be imported. In Google Takeout, click “Multiple formats” under YouTube and YouTube Music, change History from HTML to JSON, and create the export again.'
      );
    }
    const reader = new JsonArrayReader((entry) => history.add(entry));
    const base = before;
    await feedText(
      file,
      (chunk) => reader.push(chunk),
      (bytes) => tick(base + bytes, history.found)
    );
    reader.end();
    before += file.size;
    if (!reader.isArray) {
      throw new Guidance(
        `“${file.name}” isn’t a YouTube history file. The one to choose is watch-history.json, in the folder “YouTube and YouTube Music / history” of your Takeout download.`
      );
    }
  }
  const result = history.finish();
  if (result.plays.length === 0) {
    throw new Guidance(
      result.summary.read === 0
        ? 'That file has no history in it.'
        : `That file lists ${result.summary.read.toLocaleString('en-US')} things watched on YouTube, but none of them were played in YouTube Music.`
    );
  }
  return result;
}

async function readAppleMusic(files: File[], tick: Tick): Promise<Reading> {
  const history = new AppleMusicHistory();
  let before = 0;
  for (const file of files) {
    if (await isZip(file)) {
      throw new Guidance(
        'That’s a zip archive. Apple’s download has zips inside zips: keep unzipping until you reach the folder “Apple Music Activity”, then choose “Apple Music Play Activity.csv” from it.'
      );
    }
    const table = new CsvTableReader(
      (row) => history.addRow(row),
      (columns) => history.startFile(columns)
    );
    const base = before;
    await feedText(
      file,
      (chunk) => table.push(chunk),
      (bytes) => tick(base + bytes, history.found)
    );
    table.end();
    before += file.size;
  }
  const seen = history.filesSeen;
  if (!seen.includes('play-activity') && !seen.includes('daily-tracks')) {
    throw new Guidance(
      seen.includes('recently-played')
        ? 'That file only holds totals per track, not when each was played. Choose “Apple Music Play Activity.csv” (and “Apple Music - Play History Daily Tracks.csv” if it is there) from the same folder instead.'
        : 'None of those is an Apple Music history file. The ones to choose are “Apple Music Play Activity.csv” and “Apple Music - Play History Daily Tracks.csv”, in the folder “Apple Music Activity” of Apple’s download.'
    );
  }
  const result = history.finish();
  if (result.plays.length === 0) throw new Guidance('No plays were found in those files.');
  return result;
}

// ─── The store ──────────────────────────────────────────────────────────────

const states = new Map<ImportService, ImportState>();
const cancelled = new Set<ImportService>();
const listeners = new Set<() => void>();

function read(service: ImportService): ImportState {
  return states.get(service) ?? IDLE;
}

function write(service: ImportService, next: ImportState | ((was: ImportState) => ImportState)): void {
  states.set(service, typeof next === 'function' ? next(read(service)) : next);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function isBusy(service: ImportService): boolean {
  const phase = read(service).phase;
  return phase === 'reading' || phase === 'sending';
}

async function send(service: ImportService, plays: ImportedPlay[]): Promise<number> {
  let inserted = 0;
  for (let from = 0; from < plays.length; from += IMPORT_BATCH_SIZE) {
    if (cancelled.has(service)) throw new Cancelled();
    const batch = plays.slice(from, from + IMPORT_BATCH_SIZE);
    let attempt = 0;
    for (;;) {
      attempt++;
      let res: Response | null = null;
      try {
        res = await fetch('/api/import/plays', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ service, plays: batch }),
        });
      } catch {
        res = null;
      }
      if (res?.ok) {
        inserted += ((await res.json()) as { inserted: number }).inserted;
        break;
      }
      if (cancelled.has(service)) throw new Cancelled();
      if (res && (res.status === 401 || res.status === 403)) {
        throw new Guidance('You need to be signed in to import history.');
      }
      if (res && res.status === 400) {
        throw new Guidance('The server didn’t accept those plays. Nothing more was imported.');
      }
      if (attempt >= 5) {
        throw new Guidance(
          `The connection dropped after ${from.toLocaleString('en-US')} plays. Choose the same file again to carry on — what is already in won’t be added twice.`
        );
      }
      // Too fast (429) or a hiccup: wait, then send the same batch again.
      const wait = res?.status === 429 ? Number(res.headers.get('Retry-After') ?? 20) * 1000 : 1500 * attempt;
      await sleep(Math.min(wait, 30_000));
    }
    const sent = Math.min(from + batch.length, plays.length);
    write(service, (s) => ({ ...s, sent, inserted }));
  }
  return inserted;
}

async function run(service: ImportService, files: File[], queryClient: QueryClient): Promise<void> {
  if (files.length === 0 || isBusy(service) || !isOffered(service)) return;
  cancelled.delete(service);
  const totalBytes = files.reduce((n, f) => n + f.size, 0) || 1;
  write(service, { ...IDLE, phase: 'reading' });

  // The reader reports progress far more often than the page needs redrawing.
  let lastPaint = 0;
  const tick: Tick = (bytes, found) => {
    if (cancelled.has(service)) throw new Cancelled();
    const now = Date.now();
    if (now - lastPaint < 120) return;
    lastPaint = now;
    write(service, (s) => ({ ...s, readFraction: Math.min(1, bytes / totalBytes), found }));
  };

  try {
    const { plays, summary } =
      service === 'youtube_music' ? await readYouTubeMusic(files, tick) : await readAppleMusic(files, tick);
    write(service, (s) => ({ ...s, phase: 'sending', readFraction: 1, found: plays.length, total: plays.length, summary }));
    const inserted = await send(service, plays);
    write(service, (s) => ({ ...s, phase: 'done', sent: plays.length, inserted }));
    // There are now tracks to identify: wake the background pass.
    window.dispatchEvent(new Event(ENRICH_EVENT));
  } catch (err) {
    if (err instanceof Cancelled) {
      write(service, (s) =>
        s.sent > 0
          ? { ...s, phase: 'failed', problem: `Stopped after ${s.sent.toLocaleString('en-US')} plays. Those are in; the rest weren’t sent.` }
          : IDLE
      );
    } else {
      write(service, (s) => ({
        ...s,
        phase: 'failed',
        problem:
          err instanceof Guidance
            ? err.message
            : 'That file couldn’t be read. Check that it is the one named in the steps below.',
      }));
    }
  } finally {
    cancelled.delete(service);
    // Whatever happened, the counts on the page may have changed.
    void queryClient.invalidateQueries({ queryKey: ['sources'] });
    void queryClient.invalidateQueries({ queryKey: ['recent-history'] });
  }
}

// ─── The hook ───────────────────────────────────────────────────────────────

export function useImporter(service: ImportService) {
  const queryClient = useQueryClient();
  const state = useSyncExternalStore(
    subscribe,
    () => read(service),
    () => IDLE
  );
  const start = useCallback((files: File[]) => void run(service, files, queryClient), [service, queryClient]);
  const cancel = useCallback(() => {
    if (isBusy(service)) cancelled.add(service);
  }, [service]);
  const reset = useCallback(() => {
    if (!isBusy(service)) write(service, IDLE);
  }, [service]);
  return { state, start, cancel, reset };
}
