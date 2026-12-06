'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Caps, Display } from './primitives';

// ─── Not signed in ────────────────────────────────────────────────────────────

interface SignInPromptProps {
  /** Component to render below — typically the SignInButton */
  action: React.ReactNode;
}

export function SignInPrompt({ action }: SignInPromptProps) {
  return (
    <section
      style={{
        padding: '80px 28px',
        borderBottom: '1px solid var(--rule)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        textAlign: 'center',
        gap: 24,
      }}
    >
      <Caps>聴 · Begin listening</Caps>
      <Display size="clamp(34px, 5vw, 56px)" weight={500} style={{ maxWidth: '24ch', lineHeight: 1.05 }}>
        Sign in to begin keeping your <em style={{ fontFamily: 'var(--font-mincho)' }}>almanac</em>.
      </Display>
      <p
        style={{
          fontFamily: 'var(--font-mincho)',
          fontStyle: 'italic',
          color: 'var(--muted)',
          fontSize: 17,
          maxWidth: '52ch',
          lineHeight: 1.5,
        }}
      >
        SoundSage records what you have been listening to and remembers
        the patterns of your days.
      </p>
      <div
        style={{
          marginTop: 8,
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          alignItems: 'center',
          gap: 12,
        }}
      >
        {action}
        {/* Demo entry — sets the soundsage_demo cookie via /demo/start
            and redirects home, where the auth wrapper synthesizes a
            session backed by the public demo user. Plain anchor (not
            client-side fetch) so the cookie is set on the same response
            that issues the redirect. */}
        <a href="/demo/start" className="button-secondary">
          Browse the demo →
        </a>
      </div>
    </section>
  );
}

// ─── Signed in, but nothing to show yet ──────────────────────────────────────
//
// Shown where a page has no listening to draw on: no Spotify connection and
// nothing imported. Spotify is the quick way in, but not the only one —
// Apple Music and YouTube Music history can be imported on /sources — so the
// prompt offers both, unless the page it stands in for really is about
// Spotify (the playlist pages), which says so with `spotifyOnly`.

interface ConnectSpotifyPromptProps {
  onConnect?: () => void;
  spotifyOnly?: boolean;
}

export function ConnectSpotifyPrompt({ onConnect, spotifyOnly = false }: ConnectSpotifyPromptProps) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function handleConnect() {
    if (onConnect) return onConnect();
    setBusy(true);
    setFailed(false);
    try {
      const r = await fetch('/api/spotify/connect/start', { method: 'POST' });
      const { url } = r.ok ? ((await r.json()) as { url?: string }) : { url: undefined };
      if (url) {
        window.location.href = url;
        return;
      }
    } catch {
      // fall through to the failure message
    }
    setBusy(false);
    setFailed(true);
  }

  return (
    <section
      style={{
        padding: '64px 28px 72px',
        borderBottom: '1px solid var(--rule)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        textAlign: 'center',
        gap: 22,
      }}
    >
      <div
        style={{
          width: 64,
          height: 64,
          background: 'var(--seal)',
          color: 'var(--paper)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: 'var(--font-mincho)',
          fontWeight: 700,
          fontSize: 32,
          borderRadius: 4,
          transform: 'rotate(-3deg)',
          boxShadow: 'inset 0 0 0 2px var(--paper)',
        }}
      >
        繋
      </div>
      <Caps>Connect a source</Caps>
      <Display size="clamp(30px, 4.4vw, 42px)" weight={500} style={{ maxWidth: '24ch', lineHeight: 1.05 }}>
        {spotifyOnly ? 'Connect Spotify to see your playlists.' : 'Connect Spotify to begin.'}
      </Display>
      <p
        style={{
          fontFamily: 'var(--font-mincho)',
          fontStyle: 'italic',
          color: 'var(--muted)',
          fontSize: 16,
          maxWidth: '52ch',
        }}
      >
        Read-only access to what you play. Once linked, new plays are noted
        every fifteen minutes, and you can disconnect at any time.
      </p>
      <button
        onClick={handleConnect}
        disabled={busy}
        className="button-primary"
        style={{ marginTop: 6 }}
      >
        {busy ? 'Opening Spotify…' : 'Connect Spotify'}
      </button>
      {failed && (
        <p role="alert" style={{ fontFamily: 'var(--font-sans)', fontSize: 13, color: 'var(--ember)' }}>
          Couldn’t reach Spotify just now. Give it another try in a moment.
        </p>
      )}
      {!spotifyOnly && (
        <p style={{ fontFamily: 'var(--font-sans)', fontSize: 13, color: 'var(--muted)', maxWidth: '52ch', lineHeight: 1.5 }}>
          Listen somewhere else?{' '}
          <a href="/sources" style={{ color: 'var(--ink)' }}>
            Bring in your Apple Music or YouTube Music history
          </a>{' '}
          instead — no Spotify account needed.
        </p>
      )}
    </section>
  );
}

// ─── Connected but waiting on first events ───────────────────────────────────

export function FreshSyncWaiting() {
  // Lightweight progress beat. The previous version did a full
  // window.location.reload() every 5 seconds, which tore down the whole
  // page (masthead, NowPlaying widget, fonts, etc.) on every cycle and
  // looked like an infinite refresh loop to the user.
  //
  // The new version polls /api/sync/status — a cheap DB count — and only
  // calls router.refresh() (Next.js soft RSC re-render, no full reload)
  // when events have actually arrived. The dots animation stays as the
  // visible "we're working" cue.
  const [pulse, setPulse] = useState(0);
  const router = useRouter();

  useEffect(() => {
    // Dots animation — purely cosmetic.
    const dotsId = setInterval(() => setPulse((p) => (p + 1) % 3), 800);

    // Poll sync status every 4s. As soon as the user has events, soft-
    // refresh once so the parent (app/page.tsx) re-renders the dashboard
    // with real data instead of this empty-state. After the soft refresh
    // the page will replace this component with charts and the polling
    // stops with it.
    let cancelled = false;
    const pollId = setInterval(async () => {
      try {
        const r = await fetch('/api/sync/status', { cache: 'no-store' });
        if (!r.ok || cancelled) return;
        const data = (await r.json()) as { eventCount?: number };
        if ((data.eventCount ?? 0) > 0) {
          router.refresh();
        }
      } catch {
        // Network blip — try again on the next tick.
      }
    }, 4000);

    return () => {
      cancelled = true;
      clearInterval(dotsId);
      clearInterval(pollId);
    };
  }, [router]);

  return (
    <section
      style={{
        padding: '64px 28px',
        borderBottom: '1px solid var(--rule)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        textAlign: 'center',
        gap: 18,
      }}
    >
      <Caps>First sync running</Caps>
      <Display size="clamp(26px, 4vw, 36px)" weight={500} style={{ maxWidth: '32ch', lineHeight: 1.1 }}>
        Gathering your recent plays<span aria-hidden="true">{'.'.repeat(pulse + 1)}</span>
      </Display>
      <p
        style={{
          fontFamily: 'var(--font-mincho)',
          fontStyle: 'italic',
          color: 'var(--muted)',
          fontSize: 15,
          maxWidth: '46ch',
        }}
      >
        Nothing has been recorded yet. Play something on Spotify, or run a
        sync below — this page updates on its own as soon as plays arrive.
      </p>
    </section>
  );
}
