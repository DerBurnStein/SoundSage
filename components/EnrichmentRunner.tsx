// SoundSage — EnrichmentRunner
// Drives the background "fill in the details" work for the signed-in
// user: genres, artist portraits, album artwork. The server does it in
// short batches (see lib/enrichment.ts); this component asks for the next
// batch while there is work left and batches keep making progress, then
// refreshes the page data so the charts pick up what was found.
//
// It shows a small unobtrusive status chip while working. Nothing renders
// when there is nothing to do, which is the usual case.

'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';

interface BatchResult {
  remaining?: number;
  progress?: number;
  busy?: boolean;
}

/** Other components dispatch this after an import to restart the loop. */
export const ENRICH_EVENT = 'soundsage:enrich';

const MAX_BATCHES = 60;

// Once a library is fully enriched there's nothing to ask about for a
// while; remember that for the tab so ordinary page loads skip the check.
const IDLE_KEY = 'soundsage:enrich-idle-at';
const IDLE_TTL_MS = 10 * 60_000;

function recentlyIdle(): boolean {
  try {
    const at = Number(sessionStorage.getItem(IDLE_KEY) ?? 0);
    return Date.now() - at < IDLE_TTL_MS;
  } catch {
    return false;
  }
}

function markIdle(idle: boolean): void {
  try {
    if (idle) sessionStorage.setItem(IDLE_KEY, String(Date.now()));
    else sessionStorage.removeItem(IDLE_KEY);
  } catch {}
}

export function EnrichmentRunner() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [remaining, setRemaining] = useState<number | null>(null);
  const [working, setWorking] = useState(false);
  const runningRef = useRef(false);
  const isDemo = session?.demo === true;

  useEffect(() => {
    if (status !== 'authenticated' || isDemo) return;
    let cancelled = false;

    async function run(force = false) {
      if (runningRef.current) return;
      if (!force && recentlyIdle()) return;
      runningRef.current = true;
      try {
        const peek = await fetch('/api/enrich', { cache: 'no-store' });
        if (!peek.ok) return;
        const first = (await peek.json()) as BatchResult;
        if (cancelled) return;
        if (!first.remaining) {
          markIdle(true);
          return;
        }
        markIdle(false);

        setRemaining(first.remaining);
        setWorking(true);

        let idle = 0;
        let refreshed = false;
        for (let i = 0; i < MAX_BATCHES && !cancelled; i++) {
          // Don't burn lookups for a tab nobody is looking at; the cron
          // carries on at its own pace.
          if (document.visibilityState === 'hidden') {
            await new Promise((r) => setTimeout(r, 5000));
            continue;
          }
          const res = await fetch('/api/enrich', { method: 'POST' });
          if (!res.ok && res.status !== 202) break;
          const batch = (await res.json()) as BatchResult;
          if (cancelled) return;

          setRemaining(batch.remaining ?? 0);
          if ((batch.progress ?? 0) > 0) {
            idle = 0;
            // Show the first results early, then hold further refreshes
            // until the end so charts aren't redrawn every twenty seconds.
            if (!refreshed) {
              refreshed = true;
              router.refresh();
            }
          } else if (!batch.busy) {
            idle++;
          }
          if (!batch.remaining) {
            markIdle(true);
            break;
          }
          if (idle >= 2) {
            // Work remains but the lookup services aren't giving answers
            // right now; leave it to the scheduled batches for a while.
            markIdle(true);
            break;
          }
          await new Promise((r) => setTimeout(r, batch.busy ? 4000 : 800));
        }
        if (!cancelled) router.refresh();
      } catch {
        // Offline or the request was aborted — the next page load retries.
      } finally {
        runningRef.current = false;
        if (!cancelled) setWorking(false);
      }
    }

    run();
    // An import just finished: there is certainly new work, so skip the
    // idle check.
    const onKick = () => run(true);
    window.addEventListener(ENRICH_EVENT, onKick);
    return () => {
      cancelled = true;
      window.removeEventListener(ENRICH_EVENT, onKick);
    };
  }, [status, isDemo, router]);

  if (!working || !remaining) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      // The class lifts the note clear of the player bar when that is open.
      className="enrich-note"
      style={{
        position: 'fixed',
        left: 16,
        zIndex: 60,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 12px',
        background: 'var(--paper)',
        border: '1px solid var(--rule)',
        boxShadow: '0 2px 10px rgba(0, 0, 0, 0.12)',
        fontFamily: 'var(--font-mono)',
        fontSize: 10,
        letterSpacing: '0.06em',
        color: 'var(--muted)',
        maxWidth: 'calc(100vw - 32px)',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 6,
          height: 6,
          borderRadius: '50%',
          background: 'var(--ember)',
          animation: 'pulse 1.4s ease-in-out infinite',
          flexShrink: 0,
        }}
      />
      <span>
        GATHERING GENRES &amp; ARTWORK · {remaining.toLocaleString('en-US')} TO GO
      </span>
    </div>
  );
}
