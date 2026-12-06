// SoundSage — ConnectNotice
// The Spotify OAuth callback sends people back to the dashboard with a
// `?spotify=` result code. This turns that code into a sentence — success,
// or what went wrong and what to do about it — then tidies the URL so a
// reload doesn't repeat it. Without it a failed connect just dropped the
// user back on the same "Connect Spotify" screen with no explanation.

'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

interface Notice {
  tone: 'good' | 'bad';
  title: string;
  body: string;
}

const NOTICES: Record<string, Notice> = {
  connected: {
    tone: 'good',
    title: 'Spotify connected',
    body: 'Your recent plays are in, and new ones will be added every fifteen minutes.',
  },
  playback_enabled: {
    tone: 'good',
    title: 'Full-track playback is on',
    body: 'Press play on any track and it plays here in full, through Spotify. This page shows up in your Spotify devices as “SoundSage” while it’s playing. Music playing on your other devices can be paused, skipped or brought here from the player bar.',
  },
  playlists_enabled: {
    tone: 'good',
    title: 'Your playlists are here',
    body: 'Spotify now shares your playlists with SoundSage, read-only. They’re on this page, ready to play.',
  },
  denied: {
    tone: 'bad',
    title: 'Spotify wasn’t connected',
    body: 'Access was declined on Spotify’s side, so nothing changed. You can connect whenever you’re ready.',
  },
  not_authorized_account: {
    tone: 'bad',
    title: 'Spotify refused this account',
    body: 'Spotify limits which accounts can use an app like this one until it has been approved for general use. The owner of this site needs to add your Spotify email to its allow-list; once that’s done, connect again.',
  },
  token_exchange_failed: {
    tone: 'bad',
    title: 'Couldn’t finish connecting',
    body: 'Spotify didn’t complete the hand-off. Nothing was changed — try connecting again.',
  },
  profile_fetch_failed: {
    tone: 'bad',
    title: 'Couldn’t finish connecting',
    body: 'Spotify signed you in but wouldn’t share your profile just now. Try connecting again in a minute.',
  },
  error: {
    tone: 'bad',
    title: 'Couldn’t finish connecting',
    body: 'The connection attempt expired or was interrupted. Nothing was changed — try connecting again.',
  },
};

export function ConnectNotice() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const [notice, setNotice] = useState<Notice | null>(null);

  const code = searchParams.get('spotify');

  useEffect(() => {
    if (!code) return;
    const found = NOTICES[code] ?? NOTICES.error!;
    setNotice(found);

    // Drop the result code from the address bar, keeping anything else.
    const rest = new URLSearchParams(searchParams.toString());
    rest.delete('spotify');
    const qs = rest.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    // Only the code matters here; the other values are read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  // Good news clears itself; bad news stays until dismissed.
  useEffect(() => {
    if (!notice || notice.tone !== 'good') return;
    const id = setTimeout(() => setNotice(null), 9000);
    return () => clearTimeout(id);
  }, [notice]);

  if (!notice) return null;

  const accent = notice.tone === 'good' ? 'var(--moss)' : 'var(--ember)';
  return (
    <div
      role={notice.tone === 'good' ? 'status' : 'alert'}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 14,
        padding: '14px 28px',
        borderBottom: '1px solid var(--rule)',
        borderLeft: `4px solid ${accent}`,
        background: 'var(--paper-2)',
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontFamily: 'var(--font-serif)',
            fontSize: 16,
            fontWeight: 500,
            color: 'var(--ink)',
          }}
        >
          {notice.title}
        </div>
        <p
          style={{
            fontFamily: 'var(--font-sans)',
            fontSize: 13,
            lineHeight: 1.5,
            color: 'var(--muted)',
            marginTop: 4,
            maxWidth: '72ch',
          }}
        >
          {notice.body}
        </p>
      </div>
      <button
        type="button"
        onClick={() => setNotice(null)}
        aria-label="Dismiss"
        style={{
          flexShrink: 0,
          width: 28,
          height: 28,
          background: 'transparent',
          border: '1px solid var(--rule)',
          color: 'var(--ink)',
          fontSize: 14,
          lineHeight: 1,
          cursor: 'pointer',
        }}
      >
        ×
      </button>
    </div>
  );
}
