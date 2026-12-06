// SoundSage — Sources
// Where a listener's plays come from, and how to bring more in. Spotify is
// recorded as it happens; Apple Music is imported from the history file
// Apple lets anyone download about themselves. The files are read here, in
// the browser (see useImporter), and only the plays in them are sent.
//
// YouTube Music's import is built but switched off (OFFERED_IMPORTS in
// lib/imports/types.ts): its card isn't shown, though anything imported
// while it was on is still listed and can be removed.

'use client';

import { useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { Caps, Mono } from '../primitives';
import {
  IMPORT_SERVICES,
  IMPORT_SOURCE,
  OFFERED_IMPORTS,
  SERVICE_NAME,
  isOffered,
  type ImportService,
  type ImportSummary,
} from '@/lib/imports/types';
import type { SourcesSummary, SourceCount } from '@/lib/import-plays';
import { useImporter, type ImportState } from './useImporter';

const number = (n: number) => n.toLocaleString('en-US');
const plays = (n: number) => `${number(n)} ${n === 1 ? 'play' : 'plays'}`;

function dateRange(count: SourceCount | undefined): string | null {
  if (!count?.first || !count.last) return null;
  const format = (iso: string) =>
    new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const first = format(count.first);
  const last = format(count.last);
  return first === last ? first : `${first} – ${last}`;
}

interface Connection {
  connected: boolean;
  displayName?: string | null;
  needsReconnect?: boolean;
}

export function SourcesManager() {
  const { data: session } = useSession();
  const isDemo = session?.demo === true;

  const { data: summary } = useQuery<SourcesSummary>({
    queryKey: ['sources'],
    queryFn: async () => {
      const r = await fetch('/api/sources', { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as SourcesSummary;
    },
    // While imported tracks are being identified, keep the count moving.
    refetchInterval: (query) => ((query.state.data?.awaitingMatch ?? 0) > 0 ? 8000 : false),
    staleTime: 15_000,
  });
  const { data: conn } = useQuery<Connection>({
    queryKey: ['spotify-connection'],
    queryFn: async () => {
      const r = await fetch('/api/spotify/connection');
      if (!r.ok) return { connected: false };
      return (await r.json()) as Connection;
    },
    staleTime: 5 * 60_000,
  });

  const by = summary?.bySource ?? {};
  return (
    <div className="sources">
      {summary && summary.awaitingMatch > 0 && (
        <p className="sources-status" role="status">
          <span className="sources-dot" aria-hidden="true" />
          Identifying {number(summary.awaitingMatch)} imported {summary.awaitingMatch === 1 ? 'track' : 'tracks'} in the
          catalogue. They are in your almanac already, by name; artwork, artists and genres fill in as each one is
          found. This carries on by itself, here or in the background.
        </p>
      )}

      <SpotifyCard conn={conn} by={by} isDemo={isDemo} />

      {OFFERED_IMPORTS.map((service) => (
        <ImportCard
          key={service}
          service={service}
          count={by[IMPORT_SOURCE[service]]}
          isDemo={isDemo}
          {...IMPORT_CARDS[service]}
        />
      ))}

      {/* History brought in from a service whose import has since been
          switched off is still here, and can still be taken back. */}
      {IMPORT_SERVICES.filter((service) => !isOffered(service) && (by[IMPORT_SOURCE[service]]?.plays ?? 0) > 0).map(
        (service) => (
          <RetiredCard key={service} service={service} count={by[IMPORT_SOURCE[service]]!} isDemo={isDemo} />
        )
      )}

      {summary && summary.unmatched > 0 && (
        <p className="sources-note">
          {number(summary.unmatched)} imported {summary.unmatched === 1 ? 'track' : 'tracks'} couldn’t be found in the
          catalogue — obscure uploads, mostly, or files that gave too little to go on. They stay in your almanac under
          the name the file gave them.
        </p>
      )}
    </div>
  );
}

// ─── Spotify ────────────────────────────────────────────────────────────────

function SpotifyCard({
  conn,
  by,
  isDemo,
}: {
  conn: Connection | undefined;
  by: Record<string, SourceCount>;
  isDemo: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const recorded = (by.recently_played?.plays ?? 0) + (by.currently_playing?.plays ?? 0);
  const exported = by.extended_history?.plays ?? 0;
  const estimated = by.synthetic?.plays ?? 0;
  const connected = conn?.connected === true;

  async function connect() {
    setBusy(true);
    try {
      const r = await fetch('/api/spotify/connect/start', { method: 'POST' });
      const body = r.ok ? ((await r.json()) as { url?: string }) : null;
      if (body?.url) {
        window.location.href = body.url;
        return;
      }
    } catch {
      // fall through
    }
    setBusy(false);
  }

  return (
    <section className="source-card" aria-label="Spotify">
      <div className="source-head">
        <div>
          <Caps>{isDemo ? 'Sample data' : connected ? (conn?.needsReconnect ? 'Needs reconnecting' : 'Connected') : 'Not connected'}</Caps>
          <h2 className="source-name">Spotify</h2>
        </div>
        <Tally
          lines={[
            recorded > 0 ? `${plays(recorded)} recorded` : null,
            exported > 0 ? `${plays(exported)} from your Spotify export` : null,
            estimated > 0 ? `${plays(estimated)} ${isDemo ? 'generated for the demo' : 'estimated'}` : null,
          ]}
        />
      </div>
      <p className="source-blurb">
        {connected && !isDemo
          ? `Recorded as you listen${conn?.displayName ? `, as ${conn.displayName}` : ''}: new plays are noted every fifteen minutes. Your full past history can be added from Spotify’s “extended streaming history” export.`
          : isDemo
            ? 'The demo’s history is generated. With an account of your own, Spotify plays are recorded as you listen.'
            : 'Connect Spotify and plays are recorded as you listen, every fifteen minutes, with read-only access. Your playlists appear on the Listen page.'}
      </p>
      {!isDemo && (
        <div className="source-actions">
          {connected && !conn?.needsReconnect ? (
            <button
              type="button"
              className="button-secondary"
              onClick={() => window.dispatchEvent(new Event('soundsage:open-onboarding'))}
            >
              Add your Spotify export
            </button>
          ) : (
            <button type="button" className="button-primary" onClick={() => void connect()} disabled={busy}>
              {busy ? 'Opening Spotify…' : connected ? 'Reconnect Spotify' : 'Connect Spotify'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Tally({ lines }: { lines: (string | null)[] }) {
  const shown = lines.filter((l): l is string => !!l);
  if (shown.length === 0) return null;
  return (
    <div className="source-tally">
      {shown.map((line) => (
        <Mono key={line}>{line}</Mono>
      ))}
    </div>
  );
}

// ─── A service imported from a file ─────────────────────────────────────────

/** What a card says about its service: the words, and which files it takes. */
interface ImportCardCopy {
  accept: string;
  multiple?: boolean;
  blurb: string;
  fileHint: string;
  privacy: string;
  steps: React.ReactNode[];
  footnote?: string;
}

interface ImportCardProps extends ImportCardCopy {
  service: ImportService;
  count: SourceCount | undefined;
  isDemo: boolean;
}

/**
 * The card for each service the importer can read. Only the ones in
 * OFFERED_IMPORTS are shown; YouTube Music's words are kept here for when
 * its import is switched back on (see lib/imports/types.ts and TODO.md).
 */
const IMPORT_CARDS: Record<ImportService, ImportCardCopy> = {
  apple_music: {
    accept: '.csv,text/csv',
    multiple: true,
    blurb:
      'Everything you have played on Apple Music, from the copy of your data Apple will send you. Times are exact, to the second.',
    fileHint: 'Apple Music Play Activity.csv — and Play History Daily Tracks.csv too, if it is there',
    privacy: 'The files are read on this device. Only the plays in them are sent to SoundSage.',
    steps: [
      <>
        Go to <a href="https://privacy.apple.com" target="_blank" rel="noopener noreferrer">privacy.apple.com</a>,
        sign in, and choose <strong>Request a copy of your data</strong>.
      </>,
      <>
        Tick <strong>Apple Media Services information</strong> and submit. Apple emails you when the download is
        ready, usually within a few days.
      </>,
      <>
        Download it and unzip it. There are zip files inside the zip file — keep unzipping until you reach a folder
        called <strong>Apple Music Activity</strong>.
      </>,
      <>
        Choose <strong>Apple Music Play Activity.csv</strong> below. If{' '}
        <strong>Apple Music - Play History Daily Tracks.csv</strong> is in the folder too, choose both at once: it
        supplies the artist names that the first file leaves out.
      </>,
    ],
  },
  youtube_music: {
    accept: '.json,application/json',
    blurb:
      'Everything you have played in YouTube Music, from Google Takeout. YouTube offers no other way to read listening history.',
    fileHint: 'watch-history.json',
    privacy:
      'That file lists every YouTube video you have ever watched. It is read on this device, and only the music in it is sent — the rest never leaves your browser.',
    steps: [
      <>
        Go to <a href="https://takeout.google.com" target="_blank" rel="noopener noreferrer">takeout.google.com</a>.
        Click <strong>Deselect all</strong>, then tick <strong>YouTube and YouTube Music</strong>.
      </>,
      <>
        Click <strong>All YouTube data included</strong> and keep only <strong>history</strong>.
      </>,
      <>
        Click <strong>Multiple formats</strong> and change History from HTML to <strong>JSON</strong>. (HTML is the
        default, and can’t be imported.)
      </>,
      <>
        Create the export. When Google emails you, download it, unzip it, and choose{' '}
        <strong>watch-history.json</strong> below — it is in the folder <em>YouTube and YouTube Music / history</em>.
      </>,
    ],
    footnote: 'Takeout records when something was played but not for how long, so every play it lists is counted.',
  },
};

/** A service whose import is switched off, for someone who used it while it was on. */
function RetiredCard({ service, count, isDemo }: { service: ImportService; count: SourceCount; isDemo: boolean }) {
  const name = SERVICE_NAME[service];
  return (
    <section className="source-card" aria-label={name}>
      <div className="source-head">
        <div>
          <Caps>Imported earlier</Caps>
          <h2 className="source-name">{name}</h2>
        </div>
        <Tally lines={[plays(count.plays), dateRange(count)]} />
      </div>
      <p className="source-blurb">
        Importing from {name} isn’t offered at the moment. What you brought in earlier is still part of your almanac.
      </p>
      {!isDemo && <RemoveImport service={service} name={name} count={count.plays} disabled={false} />}
    </section>
  );
}

function ImportCard({ service, count, isDemo, accept, multiple, blurb, fileHint, privacy, steps, footnote }: ImportCardProps) {
  const name = SERVICE_NAME[service];
  const { state, start, cancel, reset } = useImporter(service);
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const working = state.phase === 'reading' || state.phase === 'sending';
  const range = dateRange(count);

  function choose(list: FileList | null) {
    const files = list ? Array.from(list) : [];
    if (files.length > 0) start(files);
    if (inputRef.current) inputRef.current.value = '';
  }

  return (
    <section className="source-card" aria-label={name}>
      <div className="source-head">
        <div>
          <Caps>{count?.plays ? 'Imported' : 'Import from a file'}</Caps>
          <h2 className="source-name">{name}</h2>
        </div>
        <Tally lines={[count?.plays ? plays(count.plays) : null, range]} />
      </div>
      <p className="source-blurb">{blurb}</p>

      {isDemo ? (
        <p className="sources-note">Sign in with an account of your own to import your history.</p>
      ) : (
        <>
          <div
            className="source-drop"
            data-over={over ? 'true' : undefined}
            data-busy={working ? 'true' : undefined}
            onDragOver={(e) => {
              if (working) return;
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              if (!working) choose(e.dataTransfer.files);
            }}
          >
            {working ? (
              <Progress state={state} onCancel={cancel} />
            ) : (
              <>
                <input
                  ref={inputRef}
                  type="file"
                  accept={accept}
                  multiple={multiple}
                  className="sr-only"
                  id={`import-${service}`}
                  onChange={(e) => choose(e.target.files)}
                />
                <label htmlFor={`import-${service}`} className="button-primary source-choose">
                  Choose {multiple ? 'files' : 'file'}
                </label>
                <span className="source-drop-hint">
                  or drop {multiple ? 'them' : 'it'} here · <em>{fileHint}</em>
                </span>
              </>
            )}
          </div>

          {state.phase === 'done' && <Outcome state={state} name={name} onDismiss={reset} />}
          {state.phase === 'failed' && state.problem && (
            <p className="source-problem" role="alert">
              {state.problem}
            </p>
          )}

          <details className="source-steps">
            <summary>How to get your {name} history</summary>
            <ol>
              {steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
            <p>{privacy}</p>
            {footnote && <p>{footnote}</p>}
          </details>

          {count?.plays ? <RemoveImport service={service} name={name} count={count.plays} disabled={working} /> : null}
        </>
      )}
    </section>
  );
}

function Progress({ state, onCancel }: { state: ImportState; onCancel: () => void }) {
  const reading = state.phase === 'reading';
  const fraction = reading ? state.readFraction : state.total > 0 ? state.sent / state.total : 0;
  return (
    <div className="source-progress" role="status" aria-live="polite">
      <div className="source-progress-text">
        {reading
          ? `Reading the file… ${number(state.found)} ${state.found === 1 ? 'play' : 'plays'} found so far`
          : `Adding ${number(state.sent)} of ${plays(state.total)}…`}
      </div>
      <div className="source-bar" aria-hidden="true">
        <div style={{ width: `${Math.round(fraction * 100)}%` }} />
      </div>
      <button type="button" className="source-cancel" onClick={onCancel}>
        Stop
      </button>
    </div>
  );
}

/** Why things were left out, in words. Only the reasons that actually occurred are listed. */
const REASONS: Record<string, (n: number) => string> = {
  notMusic: (n) => `${number(n)} YouTube ${n === 1 ? 'video that wasn’t' : 'videos that weren’t'} music`,
  advert: (n) => `${number(n)} ${n === 1 ? 'advert' : 'adverts'}`,
  removed: (n) => `${number(n)} ${n === 1 ? 'video' : 'videos'} since removed from YouTube`,
  duplicates: (n) => `${number(n)} listed twice`,
  tooShort: (n) => `${number(n)} skipped within thirty seconds`,
  notAudio: (n) => `${number(n)} ${n === 1 ? 'video' : 'videos'}`,
  notAPlay: (n) => `${number(n)} ${n === 1 ? 'entry that wasn’t' : 'entries that weren’t'} a play`,
  skippedOnly: (n) => `${number(n)} only ever skipped`,
  untitled: (n) => `${number(n)} with no title`,
  undated: (n) => `${number(n)} with no usable date`,
};

function leftOut(summary: ImportSummary | null): string | null {
  if (!summary) return null;
  const parts = Object.entries(summary.skipped)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([reason, n]) => (REASONS[reason] ?? ((k: number) => `${number(k)} other`))(n));
  return parts.length > 0 ? parts.join(', ') : null;
}

function Outcome({ state, name, onDismiss }: { state: ImportState; name: string; onDismiss: () => void }) {
  const already = state.total - state.inserted;
  const omitted = leftOut(state.summary);
  return (
    <div className="source-outcome" role="status">
      <div>
        <strong>
          {state.inserted > 0
            ? `${plays(state.inserted)} added from ${name}.`
            : `Nothing new: all ${plays(state.total)} were already in your almanac.`}
        </strong>{' '}
        {state.inserted > 0 && already > 0 && <>{number(already)} more were already here. </>}
        {omitted && <>Left out: {omitted}.</>}
      </div>
      <button type="button" className="source-cancel" onClick={onDismiss}>
        Done
      </button>
    </div>
  );
}

/** Takes an import back. Asks first — it can be thousands of plays. */
function RemoveImport({
  service,
  name,
  count,
  disabled,
}: {
  service: ImportService;
  name: string;
  count: number;
  disabled: boolean;
}) {
  const [stage, setStage] = useState<'idle' | 'confirm' | 'working' | 'failed'>('idle');
  const queryClient = useQueryClient();
  const router = useRouter();

  async function remove() {
    setStage('working');
    try {
      const r = await fetch(`/api/import/plays?service=${service}`, { method: 'DELETE' });
      if (!r.ok) throw new Error(String(r.status));
      await queryClient.invalidateQueries({ queryKey: ['sources'] });
      router.refresh();
      setStage('idle');
    } catch {
      setStage('failed');
    }
  }

  if (stage === 'idle') {
    return (
      <button type="button" className="source-remove" onClick={() => setStage('confirm')} disabled={disabled}>
        Remove these plays
      </button>
    );
  }
  return (
    <div className="source-confirm" role="group" aria-label={`Remove ${name} plays`}>
      <span>
        {stage === 'failed'
          ? 'Couldn’t remove them just now.'
          : `Remove all ${plays(count)} imported from ${name}? Your other history isn’t touched.`}
      </span>
      <button type="button" className="source-cancel" onClick={() => void remove()} disabled={stage === 'working'}>
        {stage === 'working' ? 'Removing…' : stage === 'failed' ? 'Try again' : 'Remove'}
      </button>
      <button type="button" className="source-cancel" onClick={() => setStage('idle')} disabled={stage === 'working'}>
        Keep
      </button>
    </div>
  );
}
