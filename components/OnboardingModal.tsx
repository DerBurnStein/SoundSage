// SoundSage — First-login onboarding modal
//
// Spotify's API only exposes the last ~50 plays, so a brand-new user lands
// on a dashboard of near-empty charts. This dialog asks how they'd like to
// fill it in:
//
//   1. Estimate — an instant, plausible year built from their top tracks
//      and artists; marked as estimated and replaced when real data lands.
//   2. Spotify ZIP — their Extended Streaming History export. The real
//      thing, but Spotify takes weeks to send it.
//   3. Last.fm scrobbles — only offered while Last.fm's API accepts this
//      app's key (it currently does not; see lastFmAvailable()).
//
// Shown automatically when /api/onboarding/state returns
// { completed: false, spotifyConnected: true }. Dismissible; can be
// re-opened from Settings.

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Caps } from './primitives';
import { ENRICH_EVENT } from './EnrichmentRunner';
import type { OnboardingState } from '@/app/api/onboarding/state/route';

type Tab = 'synthetic' | 'esh' | 'lastfm';

export function OnboardingModal() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const { data: session, status } = useSession();
  const isDemo = session?.demo === true;

  const { data, isLoading } = useQuery<OnboardingState>({
    queryKey: ['onboarding-state'],
    queryFn: async () => {
      const r = await fetch('/api/onboarding/state');
      if (!r.ok) throw new Error('failed');
      return (await r.json()) as OnboardingState;
    },
    enabled: status === 'authenticated' && !isDemo,
    staleTime: 60_000,
  });

  const [forceOpen, setForceOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('synthetic');
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  // Re-openable from Settings via a `soundsage:open-onboarding` event.
  useEffect(() => {
    function onOpen() {
      setBusyMsg(null);
      setForceOpen(true);
    }
    window.addEventListener('soundsage:open-onboarding', onOpen);
    return () => window.removeEventListener('soundsage:open-onboarding', onOpen);
  }, []);

  const firstRun = !!data && !data.completed && data.spotifyConnected;
  const shouldShow = !!data && (forceOpen || firstRun);

  const close = useCallback(
    async (markSkipped: boolean) => {
      if (markSkipped) {
        await fetch('/api/onboarding/state', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ choice: 'skip' }),
        }).catch(() => undefined);
      }
      setForceOpen(false);
      setBusyMsg(null);
      queryClient.invalidateQueries({ queryKey: ['onboarding-state'] });
    },
    [queryClient]
  );

  /** Called by a tab when its import finished and the data is in. */
  const finished = useCallback(() => {
    setWorking(false);
    queryClient.invalidateQueries({ queryKey: ['onboarding-state'] });
    queryClient.invalidateQueries({ queryKey: ['recent-history'] });
    // New history means new artists to look up, and every server-rendered
    // chart is now out of date.
    window.dispatchEvent(new Event(ENRICH_EVENT));
    router.refresh();
    setTimeout(() => {
      setForceOpen(false);
      setBusyMsg(null);
    }, 1600);
  }, [queryClient, router]);

  // Escape closes — as "later" on a first run, as a plain close otherwise.
  // Never while an import is mid-flight.
  useEffect(() => {
    if (!shouldShow) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !working) close(firstRun && !forceOpen);
    }
    document.addEventListener('keydown', onKey);
    cardRef.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [shouldShow, working, firstRun, forceOpen, close]);

  if (isLoading || !data || !shouldShow) return null;

  // With real history imported there is nothing left to estimate, so that
  // option steps aside and the ZIP tab (for a newer export) leads.
  const tabs: { id: Tab; label: string; sub: string }[] = [
    ...(data.hasImportedHistory
      ? []
      : [{ id: 'synthetic' as const, label: 'Estimate', sub: 'Instant' }]),
    { id: 'esh', label: 'Spotify ZIP', sub: 'Most accurate' },
    ...(data.lastfmAvailable
      ? [{ id: 'lastfm' as const, label: 'Last.fm', sub: 'If you scrobble' }]
      : []),
  ];
  const activeTab: Tab = tabs.some((t) => t.id === tab) ? tab : tabs[0]!.id;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'rgba(20, 18, 14, 0.55)',
        backdropFilter: 'blur(2px)',
        display: 'grid',
        placeItems: 'center',
        padding: 24,
      }}
    >
      <div
        ref={cardRef}
        tabIndex={-1}
        className="onboarding-modal-card"
        style={{
          maxWidth: 640,
          width: '100%',
          maxHeight: '90vh',
          overflow: 'auto',
          background: 'var(--paper)',
          border: '1px solid var(--rule)',
          padding: 28,
          fontFamily: 'var(--font-sans)',
          color: 'var(--ink)',
          outline: 'none',
        }}
      >
        <Caps>{firstRun ? 'Welcome — let’s fill in the blanks' : 'Listening history'}</Caps>

        <h2
          id="onboarding-title"
          style={{
            fontFamily: 'var(--font-serif)',
            fontSize: 22,
            fontWeight: 500,
            margin: '12px 0 8px',
            letterSpacing: '-0.01em',
          }}
        >
          Bring your listening history with you
        </h2>

        <p style={{ fontSize: 13, lineHeight: 1.55, color: 'var(--muted)', marginBottom: 16 }}>
          {data.hasImportedHistory
            ? 'Your Spotify history is imported. Uploading a newer export adds whatever has been played since — plays already on record are skipped.'
            : 'Spotify only shares your last fifty or so plays with apps like this one, so most charts start out thin and fill in as you listen. Pick how you’d like to give them a head start.'}
        </p>

        <div
          role="tablist"
          aria-label="Ways to add history"
          style={{ display: 'flex', gap: 0, borderBottom: '1px solid var(--rule)', marginBottom: 16 }}
        >
          {tabs.map((t) => {
            const selected = activeTab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={selected}
                disabled={working}
                onClick={() => {
                  setTab(t.id);
                  setBusyMsg(null);
                }}
                style={{
                  flex: 1,
                  padding: '10px 12px',
                  background: selected ? 'var(--paper-2)' : 'transparent',
                  border: 'none',
                  borderBottom: selected ? '2px solid var(--ink)' : '2px solid transparent',
                  cursor: working ? 'default' : 'pointer',
                  color: selected ? 'var(--ink)' : 'var(--muted)',
                  fontFamily: 'var(--font-sans)',
                  fontSize: 13,
                  fontWeight: selected ? 600 : 500,
                  textAlign: 'left',
                  transition: 'background 120ms, color 120ms, border-color 120ms',
                }}
              >
                <div>{t.label}</div>
                <div style={{ fontSize: 10, color: 'var(--dim)', marginTop: 2 }}>{t.sub}</div>
              </button>
            );
          })}
        </div>

        {activeTab === 'synthetic' && (
          <SyntheticTab
            hasSynthetic={data.hasSyntheticData}
            working={working}
            onStart={() => setWorking(true)}
            onFail={() => setWorking(false)}
            onBusy={setBusyMsg}
            onDone={finished}
          />
        )}
        {activeTab === 'esh' && (
          <EshTab
            working={working}
            onStart={() => setWorking(true)}
            onFail={() => setWorking(false)}
            onBusy={setBusyMsg}
            onDone={finished}
          />
        )}
        {activeTab === 'lastfm' && (
          <LastfmTab
            working={working}
            onStart={() => setWorking(true)}
            onFail={() => setWorking(false)}
            onBusy={setBusyMsg}
            onDone={finished}
          />
        )}

        {busyMsg && (
          <p
            role="status"
            aria-live="polite"
            style={{
              marginTop: 14,
              padding: '10px 12px',
              background: 'var(--paper-2)',
              border: '1px solid var(--rule)',
              fontSize: 12,
              lineHeight: 1.5,
              fontFamily: 'var(--font-mono)',
              color: 'var(--muted)',
              overflowWrap: 'anywhere',
            }}
          >
            {busyMsg}
          </p>
        )}

        <p
          style={{
            marginTop: 18,
            paddingTop: 14,
            borderTop: '1px dashed var(--rule)',
            fontSize: 11,
            lineHeight: 1.5,
            color: 'var(--dim)',
          }}
        >
          Whatever you choose now, uploading your Extended Streaming History
          later replaces estimated plays with the real record. You can come
          back to this from Settings.
        </p>

        <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end' }}>
          <button
            onClick={() => close(firstRun && !forceOpen)}
            disabled={working}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--muted)',
              fontSize: 12,
              cursor: working ? 'default' : 'pointer',
              opacity: working ? 0.5 : 1,
              padding: '6px 8px',
              fontFamily: 'var(--font-sans)',
            }}
          >
            {firstRun && !forceOpen ? 'I’ll set this up later →' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface TabProps {
  working: boolean;
  onStart: () => void;
  onFail: () => void;
  onBusy: (m: string | null) => void;
  onDone: () => void;
}

/** Reads a failed response's `error` field without ever showing raw HTML. */
async function errorText(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (typeof body.error === 'string' && body.error.length < 240) return body.error;
  } catch {
    // not JSON
  }
  if (res.status === 413) return 'That file is too large to upload here.';
  if (res.status === 401) return 'You’ve been signed out — sign in again and retry.';
  return fallback;
}

// ─── Estimate tab ────────────────────────────────────────────────────────────

function SyntheticTab({
  hasSynthetic,
  working,
  onStart,
  onFail,
  onBusy,
  onDone,
}: TabProps & { hasSynthetic: boolean }) {
  async function generate() {
    onStart();
    onBusy('Building a year of listening from your top tracks and artists — about half a minute…');
    try {
      const r = await fetch('/api/import/synthetic', { method: 'POST' });
      if (!r.ok) {
        onBusy(await errorText(r, 'That didn’t work. Give it another try in a minute.'));
        onFail();
        return;
      }
      const result = (await r.json()) as { totalPlaysGenerated: number };
      if (!result.totalPlaysGenerated) {
        onBusy(
          'Spotify didn’t return any top tracks for this account yet, so there is nothing to build from. Listen for a few days and try again.'
        );
        onFail();
        return;
      }
      onBusy(`Done — ${result.totalPlaysGenerated.toLocaleString('en-US')} estimated plays added. Your charts are filling in.`);
      onDone();
    } catch {
      onBusy('The request didn’t go through. Check your connection and try again.');
      onFail();
    }
  }

  return (
    <div>
      <p style={{ fontSize: 13, lineHeight: 1.55, color: 'var(--ink)', marginBottom: 10 }}>
        We’ll sketch a plausible year from what Spotify knows you favour — your
        top tracks and artists over the last month, half-year and year — spread
        across your usual listening hours.
      </p>
      <p style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5, marginBottom: 14 }}>
        It’s an estimate, and your overview says so while it’s in use. Real
        plays are recorded alongside it from today, and the estimate is
        dropped the moment you import your actual history.
      </p>

      <button onClick={generate} disabled={working} style={primaryButton(!working)}>
        {working ? 'Working…' : hasSynthetic ? 'Regenerate estimate' : 'Generate estimate'}
      </button>
    </div>
  );
}

// ─── ESH ZIP tab ─────────────────────────────────────────────────────────────

interface ImportState {
  status: string;
  inserted: number;
  totalEntries: number;
  errorMessage?: string;
}

function EshTab({ working, onStart, onFail, onBusy, onDone }: TabProps) {
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<ImportState | null>(null);

  async function upload() {
    if (!file) return;
    onStart();
    setProgress(null);
    onBusy('Uploading — large libraries can take a minute or two.');

    // The server imports inside the upload request, so that call stays open
    // until the whole job is done. We name the job ourselves and watch its
    // progress on the side while the upload is in flight.
    const jobId = crypto.randomUUID();
    const fd = new FormData();
    fd.append('file', file);
    fd.append('jobId', jobId);

    let uploadSettled = false;
    let uploadError: string | null = null;
    const uploadPromise = fetch('/api/import/spotify-zip', { method: 'POST', body: fd })
      .then(async (r) => {
        if (!r.ok) uploadError = await errorText(r, 'The upload was rejected.');
      })
      .catch(() => {
        uploadError = 'The upload was interrupted. Check your connection and try again.';
      })
      .finally(() => {
        uploadSettled = true;
      });

    const started = Date.now();
    let last: ImportState | null = null;
    while (Date.now() - started < 20 * 60_000) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        const sr = await fetch(`/api/import/spotify-zip/status?jobId=${jobId}`, { cache: 'no-store' });
        if (sr.ok) {
          last = (await sr.json()) as ImportState;
          setProgress(last);
          if (last.status === 'running') onBusy('Reading your history…');
        }
      } catch {
        // transient — keep polling
      }
      if (last?.status === 'complete' || last?.status === 'failed') break;
      if (uploadSettled && uploadError) break;
      // Upload finished but no terminal state seen yet: one more look.
      if (uploadSettled && last === null && Date.now() - started > 15_000) break;
    }
    await Promise.race([uploadPromise, new Promise((r) => setTimeout(r, 2000))]);

    if (last?.status === 'complete') {
      onBusy(
        `Done — ${last.inserted.toLocaleString('en-US')} plays imported. Artwork and genres will fill in over the next few minutes.`
      );
      onDone();
      return;
    }
    onBusy(
      last?.status === 'failed'
        ? last.errorMessage ?? 'The import failed.'
        : uploadError ?? 'The import is taking longer than expected. Reload the page in a few minutes to check on it.'
    );
    onFail();
  }

  return (
    <div>
      <p style={{ fontSize: 13, lineHeight: 1.55, color: 'var(--ink)', marginBottom: 10 }}>
        Spotify can send you every play since your account began. It takes
        them up to <strong>30 days</strong> to prepare, but nothing else is as
        complete.
      </p>
      <ol style={{ fontSize: 12, lineHeight: 1.6, color: 'var(--muted)', paddingLeft: 18, marginBottom: 14 }}>
        <li>
          Open{' '}
          <a
            href="https://www.spotify.com/account/privacy/"
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: 'var(--ink)' }}
          >
            spotify.com/account/privacy
          </a>
        </li>
        <li>
          Under “Download your data”, tick <strong>Extended streaming history</strong> only —
          the ordinary “Account data” export is a different file
        </li>
        <li>Wait for Spotify’s email with the ZIP</li>
        <li>Upload it here, unopened</li>
      </ol>

      <input
        type="file"
        accept=".zip,application/zip,application/x-zip-compressed"
        aria-label="Extended streaming history ZIP"
        disabled={working}
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        style={{ fontSize: 12, marginBottom: 10, display: 'block', maxWidth: '100%' }}
      />

      <button onClick={upload} disabled={!file || working} style={primaryButton(!!file && !working)}>
        {working ? 'Importing…' : 'Upload ZIP'}
      </button>

      {progress && progress.status === 'running' && (
        <p style={{ marginTop: 10, fontSize: 11, color: 'var(--muted)', fontFamily: 'var(--font-mono)' }}>
          {progress.inserted.toLocaleString('en-US')} plays saved · {progress.totalEntries.toLocaleString('en-US')} entries read
        </p>
      )}
    </div>
  );
}

// ─── Last.fm tab ─────────────────────────────────────────────────────────────

function LastfmTab({ working, onStart, onFail, onBusy, onDone }: TabProps) {
  const [username, setUsername] = useState('');

  async function start() {
    const name = username.trim();
    if (!name) return;
    onStart();
    onBusy('Fetching your scrobbles from Last.fm…');
    let jobId: string;
    try {
      const r = await fetch('/api/import/lastfm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: name }),
      });
      if (!r.ok) {
        onBusy(await errorText(r, 'Last.fm import couldn’t be started.'));
        onFail();
        return;
      }
      jobId = ((await r.json()) as { jobId: string }).jobId;
    } catch {
      onBusy('The request didn’t go through. Check your connection and try again.');
      onFail();
      return;
    }

    const startedAt = Date.now();
    while (Date.now() - startedAt < 30 * 60_000) {
      await new Promise((r) => setTimeout(r, 2000));
      const sr = await fetch(`/api/import/lastfm/status?jobId=${jobId}`).catch(() => null);
      if (!sr || !sr.ok) continue;
      const state = (await sr.json()) as {
        status: string;
        inserted: number;
        pagesProcessed: number;
        totalPages: number;
        unresolvedTracks: number;
        errorMessage?: string;
      };
      if (state.status === 'complete') {
        onBusy(`Done — ${state.inserted.toLocaleString('en-US')} plays imported from Last.fm.`);
        onDone();
        return;
      }
      if (state.status === 'failed') {
        onBusy(state.errorMessage ?? 'The import failed.');
        onFail();
        return;
      }
      onBusy(
        `Page ${state.pagesProcessed} of ${state.totalPages || '…'} — ` +
          `${state.inserted.toLocaleString('en-US')} plays imported` +
          (state.unresolvedTracks > 0 ? `, ${state.unresolvedTracks} not found on Spotify` : '')
      );
    }
    onBusy('Still importing — this can keep going after you close the dialog.');
    onFail();
  }

  return (
    <div>
      <p style={{ fontSize: 13, lineHeight: 1.55, color: 'var(--ink)', marginBottom: 10 }}>
        If you scrobble to Last.fm, we can read your public scrobble history
        and match each one to its Spotify track.
      </p>
      <p style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 14 }}>
        Scrobbles of songs that aren’t on Spotify are skipped.
      </p>

      <label
        htmlFor="lastfm-username"
        style={{ display: 'block', fontSize: 11, color: 'var(--muted)', marginBottom: 6 }}
      >
        Last.fm username
      </label>
      <input
        id="lastfm-username"
        type="text"
        value={username}
        disabled={working}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setUsername(e.target.value)}
        style={{
          width: '100%',
          padding: '8px 10px',
          fontSize: 13,
          background: 'var(--paper-2)',
          border: '1px solid var(--rule)',
          color: 'var(--ink)',
          fontFamily: 'var(--font-mono)',
          marginBottom: 12,
        }}
      />

      <button
        onClick={start}
        disabled={!username.trim() || working}
        style={primaryButton(!!username.trim() && !working)}
      >
        {working ? 'Importing…' : 'Import scrobbles'}
      </button>
    </div>
  );
}

// ─── Shared button style ─────────────────────────────────────────────────────

function primaryButton(enabled: boolean): React.CSSProperties {
  return {
    padding: '9px 16px',
    background: enabled ? 'var(--ink)' : 'var(--paper-3)',
    color: enabled ? 'var(--paper)' : 'var(--dim)',
    border: 'none',
    fontSize: 13,
    fontWeight: 600,
    fontFamily: 'var(--font-sans)',
    letterSpacing: '0.02em',
    cursor: enabled ? 'pointer' : 'not-allowed',
    transition: 'opacity 120ms',
  };
}
