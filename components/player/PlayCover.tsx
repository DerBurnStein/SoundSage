// SoundSage — play buttons on the lists
//
// <PlayCover> is a cover (or artist portrait) that doubles as a play button:
// the artwork with a play / pause control laid over it. It gets its tracks
// one of two ways:
//
//   • inside a <TrackQueue>, by position — pressing play starts that track
//     and queues the rest of the list after it;
//   • with `collection`, for an artist or an album — the listener's own
//     most-played tracks from it are fetched when play is pressed.
//
// Both are client components so the server-rendered lists (RankList) can
// use them without becoming client components themselves.

'use client';

import { createContext, useContext, useState } from 'react';
import { Artwork } from '../primitives';
import { usePlayer, type PlayerTrack } from './PlayerProvider';

const QueueContext = createContext<PlayerTrack[] | null>(null);

/** Declares the tracks of a list, in order, for the <PlayCover>s inside it. */
export function TrackQueue({ tracks, children }: { tracks: PlayerTrack[]; children: React.ReactNode }) {
  return <QueueContext.Provider value={tracks}>{children}</QueueContext.Provider>;
}

interface PlayCoverProps {
  src:       string | null | undefined;
  size:      number;
  round?:    boolean;
  fallback?: string;
  /** Position in the surrounding <TrackQueue>. */
  index?:    number;
  /** Or: a whole artist / album. `name` is used for the button's label. */
  collection?: { kind: 'artist' | 'album'; id: string; name: string };
}

export function PlayCover({ src, size, round, fallback, index, collection }: PlayCoverProps) {
  const player = usePlayer();
  const queue = useContext(QueueContext);
  const [fetching, setFetching] = useState(false);

  const track = index != null && queue ? queue[index] : undefined;
  const key = collection ? `${collection.kind}:${collection.id}` : null;

  const art = <Artwork src={src} size={size} round={round} fallback={fallback} />;
  // Nothing to play (a list with no queue declared): just the picture.
  if (!track && !collection) return art;

  const active = player.open && (key ? player.collectionKey === key : player.track?.id === track!.id);
  const playing = active && player.status === 'playing';
  const loading = fetching || (active && player.status === 'loading');

  async function onClick() {
    if (active) {
      player.toggle();
      return;
    }
    if (track && queue) {
      player.playQueue(queue, index!);
      return;
    }
    if (!collection || fetching) return;
    // The tracks arrive after a round trip, by which time the browser no
    // longer counts this as "inside the click" — so unlock audio now.
    player.prime();
    setFetching(true);
    try {
      const r = await fetch(
        `/api/player/queue?${collection.kind}=${encodeURIComponent(collection.id)}`,
        { cache: 'no-store' }
      );
      const body = r.ok ? ((await r.json()) as { tracks: PlayerTrack[] }) : { tracks: [] };
      if (body.tracks.length > 0) player.playQueue(body.tracks, 0, key);
    } catch {
      // Nothing started; the button simply returns to "play".
    } finally {
      setFetching(false);
    }
  }

  const what = track ? `${track.name} by ${track.artist}` : collection!.name;
  const label = playing ? `Pause ${what}` : `Play ${what}`;

  return (
    <span
      className="play-cover"
      data-active={active ? 'true' : undefined}
      data-round={round ? 'true' : undefined}
    >
      {art}
      <button
        type="button"
        className="play-cover-btn"
        onClick={onClick}
        aria-label={label}
        title={label}
        aria-pressed={playing}
      >
        <span className="play-cover-glyph" aria-hidden="true">
          {loading ? <Spinner /> : playing ? <PauseIcon /> : <PlayIcon />}
        </span>
      </button>
    </span>
  );
}

// ─── Icons (shared with the bar) ────────────────────────────────────────────

export function PlayIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M4.2 2.3v11.4a.6.6 0 0 0 .92.5l8.9-5.7a.6.6 0 0 0 0-1L5.12 1.8a.6.6 0 0 0-.92.5Z" />
    </svg>
  );
}

export function PauseIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <rect x="3.2" y="2" width="3.4" height="12" rx="0.6" />
      <rect x="9.4" y="2" width="3.4" height="12" rx="0.6" />
    </svg>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <svg
      className="player-spinner"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M8 1.8a6.2 6.2 0 1 1-6.2 6.2" />
    </svg>
  );
}
