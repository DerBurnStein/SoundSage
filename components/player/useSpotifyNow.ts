// SoundSage — the feed of what the listener's Spotify account is playing
//
// One poll of /api/spotify/currently-playing, shared by everything that
// shows it: the masthead's card, the player bar and the Now Playing panel
// (all through PlayerProvider, which is the only caller). It answers "what
// is on, and where" every few seconds while music plays and less often once
// it has been quiet for a while; the position in between is worked out from
// the clock (lib/now-playing.ts).
//
// It also does the job that used to live in the masthead card: when the
// track changes, the one that just ended is written to the almanac at once.
// Spotify's own "recently played" trails by anything up to a couple of
// minutes; this closes the gap, at no cost beyond the polling already here.

'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useSession } from 'next-auth/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { followPlay, worthRecording, type NowPlayingResponse, type SeenPlay } from '@/lib/now-playing';

// Poll cadences:
//   • FAST while music is playing (or recently was)
//   • SLOW after IDLE_THRESHOLD of nothing playing — saves API quota when
//     the listener has stopped but left the tab open. It returns to FAST as
//     soon as something plays or the window regains focus.
const POLL_FAST = 5_000;
const POLL_SLOW = 30_000;
const IDLE_THRESHOLD = 2 * 60 * 1000;
/** A last answer older than this, with Spotify still not answering, is no longer worth showing. */
const TRUST_FOR = 45_000;

type Answer = NowPlayingResponse & { lagMs: number };

export interface SpotifyNow {
  /** The latest answer, or null when there is none worth trusting. */
  now: NowPlayingResponse | null;
  /** When it arrived (epoch ms). */
  at: number;
  /** How old it already was on arrival, roughly. */
  lagMs: number;
  /** Ask again — now, or after a pause that lets Spotify catch up with a command. */
  refresh: (afterMs?: number) => void;
}

export function useSpotifyNow(): SpotifyNow {
  const { status } = useSession();
  const queryClient = useQueryClient();

  // Cheap connection check so there is no polling once Spotify has been
  // disconnected. A single DB lookup, allowed to go stale for minutes — the
  // only thing that flips it is a connect or disconnect, both of which
  // reload the page. Shares its cache entry with the player.
  const { data: conn } = useQuery<{ connected: boolean }>({
    queryKey: ['spotify-connection'],
    queryFn: async () => {
      const r = await fetch('/api/spotify/connection');
      if (!r.ok) return { connected: false };
      return (await r.json()) as { connected: boolean };
    },
    enabled: status === 'authenticated',
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: true,
  });
  const connected = conn?.connected ?? false;

  // The last time the listener was actively listening, for backing off
  // after IDLE_THRESHOLD of silence. Starts at "now" so a freshly loaded
  // page always polls FAST to begin with.
  const lastActiveAtRef = useRef<number>(Date.now());

  const query = useQuery<Answer>({
    queryKey: ['now-playing'],
    queryFn: async () => {
      const started = performance.now();
      const r = await fetch('/api/spotify/currently-playing', { cache: 'no-store' });
      if (!r.ok) return { playing: false, lagMs: 0 };
      const body = (await r.json()) as NowPlayingResponse;
      // "Couldn't ask Spotify" is a failed fetch as far as the cache is
      // concerned: the last real answer stays in place.
      if (body.unknown) throw new Error('spotify unavailable');
      // The answer was read off Spotify some way into the round trip.
      return { ...body, lagMs: Math.min(500, (performance.now() - started) / 2) };
    },
    enabled: status === 'authenticated' && connected,
    refetchInterval: (q) => {
      const d = q.state.data;
      if (d?.playing) return POLL_FAST;
      const idleMs = Date.now() - lastActiveAtRef.current;
      return idleMs > IDLE_THRESHOLD ? POLL_SLOW : POLL_FAST;
    },
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 5_000,
    retry: false,
  });
  const { data, dataUpdatedAt, isError, errorUpdatedAt } = query;

  // Reading errorUpdatedAt subscribes this hook to failed polls, so the
  // staleness check below is re-run while Spotify stays unreachable.
  const stale = isError && Math.max(Date.now(), errorUpdatedAt) - dataUpdatedAt > TRUST_FOR;
  const now = data && !stale ? data : null;

  useEffect(() => {
    if (data?.playing) lastActiveAtRef.current = Date.now();
  }, [data?.playing, dataUpdatedAt]);

  // ── Finished plays ────────────────────────────────────────────────────────
  const seenRef = useRef<SeenPlay | null>(null);
  useEffect(() => {
    if (!data) return;
    const { seen, finished } = followPlay(seenRef.current, data, dataUpdatedAt);
    seenRef.current = seen;
    if (!worthRecording(finished)) return;
    fetch('/api/listening/promote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        track: {
          id: finished.track.id,
          name: finished.track.name,
          artists: finished.track.artists.map((a) => ({ id: a.id, name: a.name })),
          album: { name: finished.track.album.name, imageUrl: finished.track.album.imageUrl },
          durationMs: finished.track.durationMs,
        },
        // The server applies Spotify's own thirty-second floor, so a quick
        // skip isn't recorded.
        msPlayed: finished.progressMs,
        endedAt: finished.lastSoundingAt,
      }),
    })
      .then(() => {
        // The recently-played list has a new entry.
        void queryClient.invalidateQueries({ queryKey: ['recent-history'] });
      })
      .catch(() => undefined); // a network blip; the regular sync will have it
  }, [data, dataUpdatedAt, queryClient]);

  // ── Asking again ──────────────────────────────────────────────────────────
  const timersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  const refresh = useCallback(
    (afterMs = 0) => {
      const ask = () => void queryClient.invalidateQueries({ queryKey: ['now-playing'] });
      if (afterMs <= 0) return ask();
      const id = setTimeout(() => {
        timersRef.current.delete(id);
        ask();
      }, afterMs);
      timersRef.current.add(id);
    },
    [queryClient]
  );
  useEffect(() => {
    const timers = timersRef.current;
    return () => timers.forEach((id) => clearTimeout(id));
  }, []);

  // Coming back to the tab: show fresh state at once, and poll FAST again
  // for a while however long the tab sat idle.
  useEffect(() => {
    if (status !== 'authenticated') return;
    function onFocus() {
      lastActiveAtRef.current = Date.now();
      void queryClient.invalidateQueries({ queryKey: ['now-playing'] });
    }
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [status, queryClient]);

  // A track that is about to end: look again just after it does, so the next
  // one shows up within a second rather than at the next poll.
  const trackId = data?.track?.id;
  const playing = data?.playing === true;
  const endsIn = playing && data?.track ? data.track.durationMs - (data.progressMs ?? 0) : null;
  useEffect(() => {
    if (endsIn == null || endsIn <= 0 || endsIn > POLL_FAST) return;
    const id = setTimeout(
      () => void queryClient.invalidateQueries({ queryKey: ['now-playing'] }),
      endsIn + 900
    );
    return () => clearTimeout(id);
    // One timer per reading of a given track.
  }, [trackId, endsIn, queryClient]);

  return { now, at: dataUpdatedAt, lagMs: data?.lagMs ?? 0, refresh };
}
