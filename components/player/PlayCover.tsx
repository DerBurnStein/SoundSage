// SoundSage — play buttons
//
// Everything on the site that starts music goes through usePlay(), which
// knows the two ways a thing can be played:
//
//   • a position in a list of tracks — pressing play starts that track and
//     queues the rest of the list after it;
//   • a whole collection (an artist, an album, a playlist), whose tracks are
//     fetched when play is pressed.
//
// <PlayCover> is the commonest use: a cover (or artist portrait) that
// doubles as a play button, used in the ranked lists and the play stream.
// It gets its tracks from a surrounding <TrackQueue>, or from `collection`.
// The Listen page's cards and buttons (components/listen) use usePlay()
// directly.
//
// All client components, so the server-rendered lists can use them without
// becoming client components themselves.

'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { Artwork } from '../primitives';
import { usePlayer, type PlaySource, type PlayerTrack } from './PlayerProvider';

// ─── Queues declared by lists ───────────────────────────────────────────────

interface QueueValue {
  tracks: PlayerTrack[];
  source: PlaySource | null;
  collectionKey: string | null;
}

const QueueContext = createContext<QueueValue | null>(null);

interface TrackQueueProps {
  tracks: PlayerTrack[];
  /** Named in the player as "Playing from …". */
  source?: PlaySource | null;
  /** Set when the list *is* a collection (a playlist's page), so cards for it elsewhere light up. */
  collectionKey?: string | null;
  children: React.ReactNode;
}

/** Declares the tracks of a list, in order, for the <PlayCover>s inside it. */
export function TrackQueue({ tracks, source = null, collectionKey = null, children }: TrackQueueProps) {
  return (
    <QueueContext.Provider value={{ tracks, source, collectionKey }}>{children}</QueueContext.Provider>
  );
}

export function useTrackQueue(): QueueValue | null {
  return useContext(QueueContext);
}

// ─── What can be played ─────────────────────────────────────────────────────

export type Collection =
  /** The listener's own most-played tracks by an artist / from an album. */
  | { kind: 'artist' | 'album'; id: string; name: string }
  /** An album's running order, for records the listener hasn't played. */
  | { kind: 'spotify-album'; id: string; name: string }
  /** One of their playlists (or 'liked'), from the top. */
  | { kind: 'playlist'; id: string; name: string };

export type PlayTarget =
  | { tracks: PlayerTrack[]; index: number; source?: PlaySource | null; collectionKey?: string | null }
  | { collection: Collection };

export const collectionKeyOf = (c: Collection): string => `${c.kind}:${c.id}`;

function collectionRequest(c: Collection): { url: string; source: PlaySource } {
  const id = encodeURIComponent(c.id);
  switch (c.kind) {
    case 'playlist':
      return {
        url: `/api/listen/playlists/${id}?offset=0`,
        source: { label: c.name, href: `/playlists/${id}` },
      };
    case 'spotify-album':
      return { url: `/api/listen/album?id=${id}`, source: { label: c.name } };
    default:
      return { url: `/api/player/queue?${c.kind}=${id}`, source: { label: c.name } };
  }
}

const FAILURES: Record<string, string> = {
  needs_permission: 'Spotify hasn’t been asked to share this yet.',
  forbidden: 'Spotify only shares playlists you made yourself.',
  reconnect: 'Reconnect Spotify to play this.',
  rate_limited: 'Too many requests — give it a moment.',
};

interface PlayState {
  /** This is what's loaded in the player (playing or paused). */
  active: boolean;
  playing: boolean;
  loading: boolean;
  /** One line when pressing play came to nothing; clears itself. */
  problem: string | null;
  /** "Play …" / "Pause …" for the button's label. */
  label: string;
  press: () => void;
}

/**
 * The state and click handler for a play button. `what` names the thing for
 * the button's label ("OK Computer by Radiohead").
 */
export function usePlay(target: PlayTarget | null, what: string): PlayState {
  const player = usePlayer();
  const [fetching, setFetching] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!problem) return;
    const id = setTimeout(() => setProblem(null), 5000);
    return () => clearTimeout(id);
  }, [problem]);

  const collection = target && 'collection' in target ? target.collection : null;
  const list = target && 'tracks' in target ? target : null;
  const track = list ? list.tracks[list.index] : undefined;
  const key = collection ? collectionKeyOf(collection) : null;

  const active =
    player.open &&
    (key ? player.collectionKey === key : track ? player.track?.id === track.id : false);
  const playing = active && player.status === 'playing';
  const loading = fetching || (active && player.status === 'loading');

  async function press() {
    if (active) {
      player.toggle();
      return;
    }
    if (list && track) {
      player.playQueue(list.tracks, list.index, list.collectionKey ?? null, list.source ?? null);
      return;
    }
    if (!collection || fetching) return;
    // The tracks arrive after a round trip, by which time the browser no
    // longer counts this as "inside the click" — so unlock audio now.
    player.prime();
    setFetching(true);
    setProblem(null);
    const { url, source } = collectionRequest(collection);
    try {
      const r = await fetch(url, { cache: 'no-store' });
      const body = (await r.json().catch(() => null)) as { tracks?: PlayerTrack[]; error?: string } | null;
      if (r.ok && body?.tracks && body.tracks.length > 0) {
        player.playQueue(body.tracks, 0, key, source);
      } else if (r.ok) {
        setProblem('Nothing here can be played.');
      } else {
        setProblem(FAILURES[body?.error ?? ''] ?? 'Couldn’t load that just now.');
      }
    } catch {
      setProblem('Couldn’t reach the server.');
    } finally {
      setFetching(false);
    }
  }

  return {
    active,
    playing,
    loading,
    problem,
    label: playing ? `Pause ${what}` : `Play ${what}`,
    press: () => void press(),
  };
}

// ─── Covers that play ───────────────────────────────────────────────────────

interface PlayCoverProps {
  src:       string | null | undefined;
  size:      number;
  round?:    boolean;
  fallback?: string;
  /** Position in the surrounding <TrackQueue>. */
  index?:    number;
  /** Or: a whole artist / album / playlist. `name` is used for the button's label. */
  collection?: Collection;
}

export function PlayCover({ src, size, round, fallback, index, collection }: PlayCoverProps) {
  const queue = useTrackQueue();
  const track = index != null && queue ? queue.tracks[index] : undefined;

  const target: PlayTarget | null = collection
    ? { collection }
    : track && queue
      ? { tracks: queue.tracks, index: index!, source: queue.source, collectionKey: queue.collectionKey }
      : null;
  const what = track ? `${track.name} by ${track.artist}` : (collection?.name ?? '');
  const play = usePlay(target, what);

  const art = <Artwork src={src} size={size} round={round} fallback={fallback} />;
  // Nothing to play (a list with no queue declared): just the picture.
  if (!target) return art;

  return (
    <span
      className="play-cover"
      data-active={play.active ? 'true' : undefined}
      data-round={round ? 'true' : undefined}
    >
      {art}
      <button
        type="button"
        className="play-cover-btn"
        onClick={play.press}
        aria-label={play.label}
        title={play.problem ?? play.label}
        aria-pressed={play.playing}
      >
        <span className="play-cover-glyph" aria-hidden="true">
          {play.loading ? <Spinner /> : play.playing ? <PauseIcon /> : <PlayIcon />}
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
