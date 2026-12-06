// SoundSage — NowPlaying widget
// The "now playing" card in the masthead: whatever the listener can hear at
// the moment, and where it is coming from — this page's own player, or
// Spotify on another of their devices. It shows the same thing as the player
// bar at the bottom of the window (both read PlayerProvider), and pressing it
// brings the bar and the Now Playing panel into view.
//
// The polling of Spotify that feeds it lives in components/player/
// useSpotifyNow.ts, shared with the bar.
//
// The widget always renders its outer container so the masthead height
// stays constant — when nothing's playing we just swap the inner content
// for an idle placeholder. That avoids the layout shift that happens when
// playback starts/stops.

'use client';

import { useSession } from 'next-auth/react';
import { Caps, Mono, pad2 } from './primitives';
import { whereLabel } from '@/lib/now-playing';
import { useAudible, usePositionOf } from './player/PlayerProvider';

const ART_SIZE = 56;

function formatTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${pad2(s)}`;
}

export function NowPlaying() {
  const { status } = useSession();
  const { audible, reveal } = useAudible();
  const position = usePositionOf(audible);

  // No widget at all when signed out — no music identity to surface.
  // For 'loading' (the brief moment after page load before session resolves)
  // we still render the placeholder so the masthead height is stable from
  // the very first frame — otherwise the header would grow when auth lands.
  if (status === 'unauthenticated') return null;

  const now = audible
    ? {
        // What, and where — in the bar's own words: "Previewing here",
        // "Playing on Kitchen speaker".
        label: audible.djTalking
          ? 'Spotify DJ is talking'
          : audible.where === 'here' && audible.mode === 'preview'
            ? 'Previewing here'
            : whereLabel(audible.where, true, audible.device),
        name: audible.track.name,
        artistLine: audible.track.artist,
        album: audible.track.album ?? '',
        imageUrl: audible.track.imageUrl ?? null,
        progressMs: Math.min(position, audible.durationMs || position),
        durationMs: audible.durationMs,
      }
    : null;
  const isPlaying = now !== null;

  const progressPct =
    now && now.durationMs > 0 ? Math.min(100, (now.progressMs / now.durationMs) * 100) : 0;
  const remaining = now ? Math.max(0, now.durationMs - now.progressMs) : 0;

  return (
    <button
      type="button"
      className="masthead-np-card"
      onClick={reveal}
      disabled={!isPlaying}
      data-where={audible?.where}
      aria-label={
        now ? `${now.label}: ${now.name} by ${now.artistLine}. Show the player.` : 'Nothing currently playing'
      }
      title={now ? 'Show the player and song details' : undefined}
      style={{
        // Inline in the masthead logo row, between hanko/title and the
        // connection pill. Always rendered (even when idle) so the row
        // height is stable.
        flex: '1 1 auto',
        minWidth: 0,
        maxWidth: 506,
        margin: '0 24px',
        padding: '10px 14px',
        background: 'var(--paper-2)',
        border: '1px solid var(--rule)',
        display: 'grid',
        gridTemplateColumns: `${ART_SIZE}px 1fr auto`,
        alignItems: 'center',
        gap: 14,
        // It is a button now; keep it looking like the card it was.
        font: 'inherit',
        color: 'inherit',
        textAlign: 'left',
        cursor: isPlaying ? 'pointer' : 'default',
      }}
    >
      {/* Album art (or 聴 placeholder when idle / no image) */}
      <span
        style={{
          width: ART_SIZE,
          height: ART_SIZE,
          background: 'var(--ink)',
          border: '1px solid var(--rule)',
          flexShrink: 0,
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {now?.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={now.imageUrl}
            alt=""
            width={ART_SIZE}
            height={ART_SIZE}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <span
            style={{
              fontFamily: 'var(--font-mincho)',
              color: 'var(--paper)',
              fontSize: 26,
              opacity: 0.85,
            }}
          >
            聴
          </span>
        )}
      </span>

      {/* Title block */}
      <span style={{ minWidth: 0, display: 'block' }}>
        <span
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            marginBottom: 2,
            minWidth: 0,
          }}
        >
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: isPlaying ? 'var(--ember)' : 'var(--dim)',
              animation: isPlaying ? 'pulse 1.6s ease-in-out infinite' : 'none',
              flexShrink: 0,
            }}
          />
          {/* A device can have a long name; the label gives way with an ellipsis. */}
          <Caps className="masthead-np-label">
            <span>{now?.label ?? 'Now playing'}</span>
          </Caps>
        </span>

        {/* Always render two lines — title + sub — so the title block is
            the same height in both playing and idle states. */}
        <span
          style={{
            display: 'block',
            fontFamily: 'var(--font-serif)',
            fontWeight: 500,
            fontSize: 16,
            color: isPlaying ? 'var(--ink)' : 'var(--dim)',
            fontStyle: isPlaying ? 'normal' : 'italic',
            letterSpacing: '-0.005em',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {now ? now.name : 'Nothing currently playing'}
        </span>
        <span
          style={{
            display: 'block',
            fontFamily: 'var(--font-mincho)',
            fontStyle: 'italic',
            fontSize: 12,
            color: 'var(--muted)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            marginTop: 1,
            // Non-breaking space keeps the line height when no content
            minHeight: '1em',
          }}
        >
          {now ? (
            <>
              {now.artistLine}
              {now.album && (
                <>
                  {' · '}
                  <span style={{ color: 'var(--dim)' }}>{now.album}</span>
                </>
              )}
            </>
          ) : (
            ' '
          )}
        </span>

        {/* Progress bar — always present so the title block height is stable */}
        <span
          style={{
            display: 'block',
            position: 'relative',
            height: 2,
            marginTop: 8,
            background: 'var(--paper-3)',
          }}
        >
          <span
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              height: '100%',
              width: `${progressPct}%`,
              background: 'var(--ember)',
            }}
          />
        </span>
      </span>

      {/* Time readouts */}
      <span
        style={{
          textAlign: 'right',
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
          flexShrink: 0,
        }}
      >
        <Mono style={{ fontSize: 11, color: isPlaying ? 'var(--ink)' : 'var(--dim)' }}>
          {now ? formatTime(now.progressMs) : '—:——'}
        </Mono>
        <Mono style={{ fontSize: 10, color: 'var(--dim)' }}>
          {isPlaying ? `−${formatTime(remaining)}` : '—:——'}
        </Mono>
      </span>
    </button>
  );
}
