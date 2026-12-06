// SoundSage — in-page player (engine + state)
//
// Lets a listener press play on anything in the almanac and hear it without
// leaving the page. Lives in the root layout, so music keeps going while they
// move between tabs.
//
// There are two ways a track gets played:
//
//   • 'spotify' — the whole track, through Spotify's Web Playback SDK. The
//     page becomes a Spotify device called "SoundSage". Needs a Premium
//     account and the listener's say-so (extra permissions on the Spotify
//     connection, see lib/playback.ts). Because it is real Spotify playback,
//     these plays land in the almanac like any others.
//   • 'preview' — a 30-second clip in an ordinary <audio> element. Works for
//     everyone, including the demo. Previews are not recorded as plays.
//
// The player picks 'spotify' whenever it is available and falls back to
// previews — quietly and with a one-line explanation — whenever it isn't.
//
// Music doesn't only play here, though. The listener's Spotify may be playing
// on a phone or a speaker while this page sits open, and the bar follows
// that as well: it shows what is on and how far in, says which device it is
// on, and — for a listener who has allowed in-page playback — pauses, skips
// and seeks it, or brings it to this page. What Spotify reports comes from
// useSpotifyNow; lib/now-playing.ts decides which of "here" and "elsewhere"
// is showing.
//
// This file holds the engine and exposes it through context, in two parts:
//
//   • usePlayer()     — this page's own player: what is queued, how to play
//     something, whether the Now Playing panel is open. The play buttons all
//     over the site use this, and it never changes because of another device.
//   • useNowShowing() — what the bar is about right now, which is either
//     this page's player or the other device, with transport controls that
//     do the right thing for whichever it is. PlayerBar, NowPlayingPanel and
//     the masthead's card (through useAudible) draw from this.

'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useSession } from 'next-auth/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isSpotifyId, playbackWindow, type PlaySource, type PlayerTrack } from '@/lib/playback';
import {
  SETTLE_MS,
  contextSource,
  pickView,
  positionAt,
  type NowPlayingDevice,
  type NowPlayingResponse,
  type PlaybackSample,
  type PlayerView,
} from '@/lib/now-playing';
import { cleanAlbumName, cleanTrackName } from '../primitives';
import { useSpotifyNow } from './useSpotifyNow';
import type { SpotifySdkPlayer, SpotifySdkState } from './spotify-sdk';

export type { PlayerTrack, PlaySource };
export type PlayerStatus = 'idle' | 'loading' | 'playing' | 'paused';
export type PlayerMode = 'preview' | 'spotify';
export type PlayerEngine = 'spotify' | 'preview';
/** Where full-track playback stands for this visitor. */
export type FullPlayback =
  | 'unavailable' // signed out, the demo, or Spotify not connected
  | 'offer'       // connected, but hasn't been asked for playback permission
  | 'on';         // permission granted

export interface PlayerAttribution {
  label: string;
  href: string | null;
}

interface PlayerContextValue {
  /** Whether the docked bar is showing. */
  open: boolean;
  track: PlayerTrack | null;
  status: PlayerStatus;
  mode: PlayerMode;
  durationMs: number;
  /** One line for the listener: why something didn't play, what happened instead. */
  notice: string | null;
  /** Where a preview clip came from. */
  attribution: PlayerAttribution | null;
  volume: number;
  hasPrev: boolean;
  hasNext: boolean;
  /** Identifies the artist / album whose tracks are queued, if that's how play was pressed. */
  collectionKey: string | null;
  /** Everything queued, in order, and where in it playback is. */
  queue: PlayerTrack[];
  index: number;
  /** Where the queue came from ("Liked Songs", "Most played"), when known. */
  source: PlaySource | null;
  /** Whether the Now Playing panel is showing alongside the page. */
  panelOpen: boolean;
  fullPlayback: FullPlayback;
  /** Why full playback isn't being used even though it's on (e.g. no Premium). */
  blocked: 'premium' | 'unsupported' | null;
  /** The listener's preference when full playback is on. */
  engine: PlayerEngine;
  /** Bumps whenever the position jumps (seek, track change) so clocks re-read it. */
  positionEpoch: number;

  /** Call synchronously inside the click that will lead to playback. */
  prime: () => void;
  playQueue: (
    tracks: PlayerTrack[],
    index: number,
    collectionKey?: string | null,
    source?: PlaySource | null
  ) => void;
  /** Jump to a position in the current queue. */
  jumpTo: (index: number) => void;
  /** Show or hide the Now Playing panel. */
  setPanelOpen: (open: boolean) => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (ms: number) => void;
  setVolume: (v: number) => void;
  setEngine: (e: PlayerEngine) => void;
  dismissNotice: () => void;
  close: () => void;
  /** Current position in ms. Cheap; meant to be polled by the progress UI. */
  getPosition: () => number;
  /** Sends the listener to Spotify to approve full-track playback. */
  enableFullPlayback: () => Promise<void>;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('usePlayer must be used inside <PlayerProvider>');
  return ctx;
}

// ─── What the bar is showing ────────────────────────────────────────────────

/** Where the music is coming out: this page, or another of the listener's devices. */
export type Where = 'here' | 'elsewhere';

/**
 * The thing the bar and the panel are about: this page's own player, or what
 * the listener's Spotify is playing on another device. One shape for both,
 * so the components that draw it only ask "where" when the wording differs.
 */
export interface Showing {
  where: Where;
  track: PlayerTrack;
  status: PlayerStatus;
  /** Elsewhere is always whole tracks on Spotify. */
  mode: PlayerMode;
  durationMs: number;
  hasPrev: boolean;
  hasNext: boolean;
  /**
   * The transport buttons do something. Always so here; elsewhere it takes
   * the same permission as in-page playback.
   */
  canControl: boolean;
  /** The other device, when Spotify says which it is. */
  device: NowPlayingDevice | null;
  /** Elsewhere: Spotify would name the device if asked for one more permission. */
  canNameDevice: boolean;
  /** What it is playing from ("Liked Songs", "Spotify DJ"), when known. */
  source: PlaySource | null;
  /** Spotify's DJ is speaking between songs. */
  djTalking: boolean;
  /** Elsewhere, with a queue of this page's own waiting behind it. */
  hasOwnQueue: boolean;
  /** Bumps whenever the position jumps or is re-read, so clocks look again. */
  positionEpoch: number;
  getPosition: () => number;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (ms: number) => void;
  /** Elsewhere: play it in this page instead. Call from inside a click. */
  bringHere: () => void;
  /** Elsewhere: go back to this page's own queue. */
  backToQueue: () => void;
  /** Here: stop and put the player away. Elsewhere: stop showing it. */
  close: () => void;
}

const ShowingContext = createContext<Showing | null>(null);

/** What the bar is showing, or null when there is no bar. */
export function useNowShowing(): Showing | null {
  return useContext(ShowingContext);
}

/**
 * What can actually be heard right now, for the masthead's card. Unlike
 * Showing it is never a paused track, and it doesn't go away when the
 * listener closes the bar.
 */
export interface Audible {
  where: Where;
  track: PlayerTrack;
  mode: PlayerMode;
  durationMs: number;
  device: NowPlayingDevice | null;
  djTalking: boolean;
  positionEpoch: number;
  getPosition: () => number;
}

interface AudibleValue {
  audible: Audible | null;
  /** Bring the bar (if it was dismissed) and the Now Playing panel into view. */
  reveal: () => void;
}

const AudibleContext = createContext<AudibleValue>({ audible: null, reveal: () => undefined });

export function useAudible(): AudibleValue {
  return useContext(AudibleContext);
}

const nothing = () => undefined;

/** What to tell the listener when another device wouldn't take a command. */
const CONTROL_FAILURES: Record<string, string> = {
  playback_not_enabled: 'Controlling another device needs full-track playback turned on.',
  premium_required: 'Controlling playback from here needs Spotify Premium.',
  no_device: 'Spotify has nothing playing to control just now.',
  not_allowed: 'That device didn’t accept the command.',
  reconnect: 'Reconnect Spotify to control playback from here.',
  rate_limited: 'Spotify asked us to slow down — try again in a few seconds.',
};

/** A command just sent to another device, shown at once rather than at the next poll. */
interface Nudge {
  playing: boolean;
  progressMs: number;
  /** When it was sent (epoch ms). An answer from Spotify newer than this replaces it. */
  at: number;
  /** A skip: wait for the track to change from this one… */
  skippingFrom?: string;
  /** …but not for longer than this. */
  until?: number;
}

// ─── Small helpers ──────────────────────────────────────────────────────────

const VOLUME_KEY = 'soundsage:player-volume';
const ENGINE_KEY = 'soundsage:player-engine';
const PANEL_KEY = 'soundsage:now-playing';
/** From this width up the panel sits beside the page; below it, it covers the page. */
export const PANEL_DOCKED_QUERY = '(min-width: 1366px)';

function panelDocks(): boolean {
  try {
    return window.matchMedia(PANEL_DOCKED_QUERY).matches;
  } catch {
    return false;
  }
}
const SDK_URL = 'https://sdk.scdn.co/spotify-player.js';

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // private mode, storage full — the setting just won't persist
  }
}

/**
 * A twentieth of a second of silence as a WAV data URI. Safari only lets a
 * page start audio from inside a tap; playing this in the tap "unlocks" the
 * audio element so the real clip — which arrives a moment later, after a
 * network round trip — is allowed to start.
 */
let silence: string | null = null;
function silentClip(): string {
  if (silence) return silence;
  const samples = 400; // 8 kHz, 8-bit mono
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  ascii(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  ascii(36, 'data');
  view.setUint32(40, samples, true);
  bytes.fill(128, 44); // 8-bit PCM silence is the midpoint
  let binary = '';
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  silence = `data:audio/wav;base64,${window.btoa(binary)}`;
  return silence;
}

let sdkLoading: Promise<void> | null = null;
function loadSpotifySdk(): Promise<void> {
  if (window.Spotify) return Promise.resolve();
  if (!sdkLoading) {
    sdkLoading = new Promise<void>((resolve, reject) => {
      window.onSpotifyWebPlaybackSDKReady = () => resolve();
      const script = document.createElement('script');
      script.src = SDK_URL;
      script.async = true;
      script.onerror = () => {
        sdkLoading = null;
        script.remove();
        reject(Object.assign(new Error('Spotify player failed to load'), { code: 'load' }));
      };
      document.head.appendChild(script);
    });
  }
  return sdkLoading;
}

const SOURCE_LABEL: Record<string, string> = { deezer: 'Deezer', itunes: 'Apple Music' };

type SpotifyFailure = 'premium' | 'unsupported' | 'auth' | 'load' | 'timeout' | 'device' | 'other';

function failure(code: SpotifyFailure, message?: string): Error & { code: SpotifyFailure } {
  return Object.assign(new Error(message ?? code), { code });
}

// ─── Provider ───────────────────────────────────────────────────────────────

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const { data: session, status: authStatus } = useSession();
  const isDemo = session?.demo === true;

  // Shares its cache entry with the now-playing feed.
  const { data: conn } = useQuery<{ connected: boolean; playback?: boolean; devices?: boolean }>({
    queryKey: ['spotify-connection'],
    queryFn: async () => {
      const r = await fetch('/api/spotify/connection');
      if (!r.ok) return { connected: false };
      return (await r.json()) as { connected: boolean; playback?: boolean; devices?: boolean };
    },
    enabled: authStatus === 'authenticated',
    staleTime: 5 * 60 * 1000,
  });

  const fullPlayback: FullPlayback =
    authStatus !== 'authenticated' || isDemo || !conn?.connected
      ? 'unavailable'
      : conn.playback
        ? 'on'
        : 'offer';

  const [open, setOpen] = useState(false);
  const [track, setTrackState] = useState<PlayerTrack | null>(null);
  const [status, setStatus] = useState<PlayerStatus>('idle');
  const [mode, setModeState] = useState<PlayerMode>('preview');
  const [durationMs, setDurationMs] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [attribution, setAttribution] = useState<PlayerAttribution | null>(null);
  const [volume, setVolumeState] = useState(0.8);
  const [edges, setEdges] = useState({ hasPrev: false, hasNext: false });
  const [collectionKey, setCollectionKey] = useState<string | null>(null);
  const [queue, setQueueState] = useState<PlayerTrack[]>([]);
  const [index, setIndexState] = useState(0);
  const [source, setSource] = useState<PlaySource | null>(null);
  const [panelOpen, setPanelOpenState] = useState(false);
  const [blocked, setBlockedState] = useState<'premium' | 'unsupported' | null>(null);
  const [engine, setEngineState] = useState<PlayerEngine>('spotify');
  const [positionEpoch, setPositionEpoch] = useState(0);
  // Another device: a command just sent to it, and the listener's two
  // standing choices — "stay with my own queue" and "stop showing me that".
  const [nudge, setNudge] = useState<Nudge | null>(null);
  const [keepHere, setKeepHere] = useState(false);
  const [elsewhereHidden, setElsewhereHidden] = useState(false);

  // The engine runs from event handlers and async continuations, which must
  // see current values rather than the ones captured at render — so the
  // working state lives in refs, mirrored into React state for display.
  const queueRef = useRef<PlayerTrack[]>([]);
  const indexRef = useRef(0);
  const requestRef = useRef(0); // bumps on every start/stop; stale async work checks it
  // The listener's standing choice about the panel: 'closed' once they have
  // dismissed it, so it doesn't spring back open on the next track.
  const panelPrefRef = useRef<'open' | 'closed' | null>(null);
  const modeRef = useRef<PlayerMode>('preview');
  const openRef = useRef(false);
  const volumeRef = useRef(0.8);
  const engineRef = useRef<PlayerEngine>('spotify');
  const blockedRef = useRef<'premium' | 'unsupported' | null>(null);
  const fullPlaybackRef = useRef<FullPlayback>('unavailable');
  fullPlaybackRef.current = fullPlayback;

  // Preview engine
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const clipLoadedRef = useRef(false); // true while <audio> holds a real clip (not the unlock blip)
  const primedRef = useRef<Promise<unknown> | null>(null);
  const missesRef = useRef(0); // consecutive tracks that couldn't be played
  const retriedRef = useRef(false); // already re-requested this track's clip once
  const directionRef = useRef<1 | -1>(1);

  // Spotify engine
  const spotifyRef = useRef<{ player: SpotifySdkPlayer; ready: Promise<void> } | null>(null);
  const deviceIdRef = useRef<string | null>(null);
  const deviceActiveRef = useRef(false); // true while Spotify is playing through this page
  const clockRef = useRef({ base: 0, at: 0, running: false, duration: 0 });
  const startTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Another device (see "What is playing elsewhere", further down)
  const sampleRef = useRef<PlaybackSample | null>(null); // where the other device has got to
  const elsewhereTrackRef = useRef<PlayerTrack | null>(null);
  const elsewhereSourceRef = useRef<PlaySource | null>(null);
  const lastHeardRef = useRef<NowPlayingResponse | null>(null);
  const hereStoppedAtRef = useRef(0); // when playback in this page last stopped
  const wasBusyRef = useRef(false);
  const viewRef = useRef<PlayerView>(null);
  const goneSinceRef = useRef<number | null>(null);

  const setMode = useCallback((m: PlayerMode) => {
    modeRef.current = m;
    setModeState(m);
  }, []);

  const setTrack = useCallback((next: PlayerTrack | null) => {
    setTrackState((prev) => (prev && next && prev.id === next.id ? prev : next));
  }, []);

  const jumped = useCallback(() => setPositionEpoch((n) => n + 1), []);

  /** Moves the "where are we in the queue" marker, for the engine and the display alike. */
  const moveTo = useCallback((i: number) => {
    indexRef.current = i;
    setIndexState(i);
  }, []);

  // Stored preferences. Read after mount so server and first client render agree.
  useEffect(() => {
    const v = Number(readStored(VOLUME_KEY));
    if (readStored(VOLUME_KEY) !== null && Number.isFinite(v) && v >= 0 && v <= 1) {
      volumeRef.current = v;
      setVolumeState(v);
    }
    if (readStored(ENGINE_KEY) === 'preview') {
      engineRef.current = 'preview';
      setEngineState('preview');
    }
    const panel = readStored(PANEL_KEY);
    if (panel === 'open' || panel === 'closed') panelPrefRef.current = panel;
  }, []);

  // ── Engine functions ──────────────────────────────────────────────────────
  // Declared as refs-to-functions so they can call each other freely without
  // a web of useCallback dependencies; each reads only refs and stable setters.

  const startRef = useRef<(index: number) => void>(() => undefined);
  const startPreviewRef = useRef<(index: number, fresh?: boolean) => Promise<void>>(async () => undefined);
  const stepRef = useRef<(dir: 1 | -1, auto?: boolean) => void>(() => undefined);

  const clearStartTimer = () => {
    if (startTimerRef.current) clearTimeout(startTimerRef.current);
    startTimerRef.current = null;
  };

  const syncEdges = () => {
    const i = indexRef.current;
    setEdges({ hasPrev: true, hasNext: i < queueRef.current.length - 1 });
  };

  // ── Preview engine ────────────────────────────────────────────────────────

  const getAudio = useCallback((): HTMLAudioElement => {
    if (audioRef.current) return audioRef.current;
    const audio = new Audio();
    audio.preload = 'auto';
    audio.volume = volumeRef.current;
    const live = () => clipLoadedRef.current && modeRef.current === 'preview';

    audio.addEventListener('playing', () => {
      if (!live()) return;
      missesRef.current = 0;
      setStatus('playing');
    });
    audio.addEventListener('pause', () => {
      if (!live() || audio.ended) return;
      setStatus('paused');
    });
    audio.addEventListener('waiting', () => {
      if (live() && !audio.paused) setStatus('loading');
    });
    audio.addEventListener('durationchange', () => {
      if (live() && Number.isFinite(audio.duration)) setDurationMs(audio.duration * 1000);
    });
    audio.addEventListener('ended', () => {
      // `ended` is false again as soon as a new clip starts loading, which
      // filters out a late event from the clip (or unlock blip) before it.
      if (!live() || !audio.ended) return;
      stepRef.current(1, true);
    });
    audio.addEventListener('error', () => {
      if (!live()) return;
      // Most often a signed URL that lapsed early: ask once for a new one.
      if (!retriedRef.current) {
        retriedRef.current = true;
        void startPreviewRef.current(indexRef.current, true);
        return;
      }
      previewFailed(`Couldn’t play the preview of “${queueRef.current[indexRef.current]?.name ?? 'this track'}”.`);
    });
    audioRef.current = audio;
    return audio;
    // previewFailed is a stable function declaration below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** A track had no playable clip: move on, but not forever. */
  function previewFailed(message: string) {
    const dir = directionRef.current;
    const nextIndex = indexRef.current + dir;
    const canMoveOn =
      missesRef.current < 2 && nextIndex >= 0 && nextIndex < queueRef.current.length;
    missesRef.current += 1;
    clipLoadedRef.current = false;
    if (canMoveOn) {
      setNotice(`${message} Skipped to the next track.`);
      startRef.current(nextIndex);
    } else {
      setNotice(message);
      setStatus('idle');
    }
  }

  startPreviewRef.current = async (index: number, fresh = false) => {
    const queue = queueRef.current;
    const target = queue[index];
    if (!target) return;
    const request = ++requestRef.current;
    clearStartTimer();
    if (!fresh) retriedRef.current = false;

    // Hand over from Spotify if it was playing.
    if (modeRef.current === 'spotify') spotifyRef.current?.player.pause().catch(() => undefined);
    setMode('preview');
    moveTo(index);
    setTrack(target);
    setStatus('loading');
    setAttribution(null);
    setDurationMs(30_000);
    syncEdges();
    jumped();

    const audio = getAudio();
    // Silence the clip that was playing straight away — but leave the unlock
    // blip alone if that's what the element holds; cutting it short could
    // undo the unlock.
    if (clipLoadedRef.current) audio.pause();
    clipLoadedRef.current = false;

    let res: Response;
    try {
      // Let the unlock blip get going first so its events can't be mistaken
      // for the clip's.
      await primedRef.current;
      res = await fetch(
        `/api/player/preview?id=${encodeURIComponent(target.id)}${fresh ? '&fresh=1' : ''}`,
        { cache: 'no-store' }
      );
    } catch {
      if (request !== requestRef.current) return;
      setNotice('Couldn’t reach the server — check your connection and try again.');
      setStatus('idle');
      return;
    }
    if (request !== requestRef.current) return;

    if (res.status === 404) {
      previewFailed(`No preview is available for “${target.name}”.`);
      return;
    }
    if (res.status === 401) {
      setNotice('Sign in to play music here.');
      setStatus('idle');
      return;
    }
    if (!res.ok) {
      setNotice(
        res.status === 429
          ? 'That’s a lot of skipping — give it a few seconds.'
          : 'Couldn’t load the preview. Try again in a moment.'
      );
      setStatus('idle');
      return;
    }

    const clip = (await res.json()) as { url: string; source: string; link: string | null };
    if (request !== requestRef.current) return;

    setAttribution({ label: SOURCE_LABEL[clip.source] ?? clip.source, href: clip.link });
    audio.src = clip.url;
    audio.volume = volumeRef.current;
    clipLoadedRef.current = true;
    try {
      await audio.play();
    } catch (err) {
      if (request !== requestRef.current) return;
      // The browser refused to start audio without a tap. Leave the clip
      // loaded so the bar's play button (a tap) starts it.
      if ((err as { name?: string })?.name === 'NotAllowedError') {
        setStatus('paused');
        setNotice('Your browser held playback back — press play to start.');
      }
      // Anything else surfaces through the element's own error event.
      return;
    }

    // Look up the next track's clip while this one plays, so skipping
    // forward is immediate.
    const upcoming = queue[index + 1];
    if (upcoming) {
      void fetch(`/api/player/preview?id=${encodeURIComponent(upcoming.id)}`, { cache: 'no-store' }).catch(
        () => undefined
      );
    }
  };

  // ── Spotify engine ────────────────────────────────────────────────────────

  /** Stops trying Spotify (for this visit, when the cause won't fix itself) and plays a preview instead. */
  const fallBackToPreview = (index: number, why: SpotifyFailure) => {
    const sticky = why === 'premium' || why === 'unsupported';
    if (sticky) {
      blockedRef.current = why;
      setBlockedState(why);
    }
    if (why === 'premium' || why === 'unsupported' || why === 'auth') {
      // The device is no use to us; don't leave it listed in Spotify.
      spotifyRef.current?.player.disconnect();
      spotifyRef.current = null;
    }
    const reason =
      why === 'premium'
        ? 'Playing whole tracks here needs Spotify Premium, so this is a 30-second preview.'
        : why === 'unsupported'
          ? 'This browser can’t run Spotify’s player, so this is a 30-second preview.'
          : why === 'auth'
            ? 'Spotify wouldn’t authorise playback just now, so this is a 30-second preview.'
            : 'Couldn’t reach Spotify’s player, so this is a 30-second preview.';
    setNotice(reason);
    void startPreviewRef.current(index);
  };

  const onSpotifyState = (state: SpotifySdkState | null) => {
    deviceActiveRef.current = state !== null;
    if (!state) {
      // Playback moved to another device, or the session ended.
      if (modeRef.current === 'spotify' && openRef.current) {
        clockRef.current.running = false;
        setStatus((s) => (s === 'loading' ? s : 'paused'));
      }
      return;
    }
    // Ignore our own paused device while a preview is in charge; but if the
    // listener starts something on "SoundSage" from another Spotify app, follow it.
    if (modeRef.current !== 'spotify') {
      if (state.paused || !openRef.current) return;
      audioRef.current?.pause();
      clipLoadedRef.current = false;
      setMode('spotify');
      setAttribution(null);
    }
    clearStartTimer();

    const current = state.track_window.current_track;
    if (current) {
      const ids = [current.id, current.linked_from?.id].filter(Boolean) as string[];
      const queue = queueRef.current;
      // Prefer the nearest matching position — a track can be in a list twice.
      let at = -1;
      queue.forEach((t, i) => {
        if (!ids.includes(t.id)) return;
        if (at < 0 || Math.abs(i - indexRef.current) < Math.abs(at - indexRef.current)) at = i;
      });
      if (at >= 0) {
        moveTo(at);
        setTrack(queue[at]!);
      } else {
        setTrack({
          id: current.id ?? current.uri,
          name: current.name,
          artist: (current.artists ?? []).map((a) => a.name).join(', '),
          album: current.album?.name ?? null,
          imageUrl: current.album?.images?.[0]?.url ?? null,
          durationMs: current.duration_ms,
        });
      }
    }

    const running = !state.paused && !state.loading;
    clockRef.current = {
      base: state.position,
      at: performance.now(),
      running,
      duration: state.duration,
    };
    setDurationMs(state.duration);
    setStatus(state.loading ? 'loading' : state.paused ? 'paused' : 'playing');
    setEdges({ hasPrev: true, hasNext: state.track_window.next_tracks.length > 0 });
    jumped();
  };

  /** Brings this page online as a Spotify device and resolves with its id. */
  const spotifyDevice = async (): Promise<string> => {
    const online = async (): Promise<string> => {
      await spotifyRef.current!.ready;
      if (!deviceIdRef.current) throw failure('device');
      return deviceIdRef.current;
    };
    if (spotifyRef.current) return online();
    await loadSpotifySdk();
    if (spotifyRef.current) return online();
    if (!window.Spotify) throw failure('load');

    const player = new window.Spotify.Player({
      name: 'SoundSage',
      volume: volumeRef.current,
      getOAuthToken: (cb) => {
        fetch('/api/spotify/player-token', { cache: 'no-store' })
          .then((r) => (r.ok ? (r.json() as Promise<{ accessToken: string }>) : Promise.reject(r)))
          .then((body) => cb(body.accessToken))
          .catch(() => cb('')); // an empty token makes the SDK report authentication_error
      },
    });

    const ready = new Promise<void>((resolve, reject) => {
      // Fires again, possibly with a new id, each time the SDK reconnects.
      player.addListener('ready', ({ device_id }) => {
        deviceIdRef.current = device_id;
        resolve();
      });
      player.addListener('initialization_error', ({ message }) => reject(failure('unsupported', message)));
      player.addListener('authentication_error', ({ message }) => reject(failure('auth', message)));
      player.addListener('account_error', ({ message }) => reject(failure('premium', message)));
      // Coming online normally takes a second or two.
      setTimeout(() => reject(failure('timeout')), 10_000);
    });
    // Nothing may be awaiting `ready` when it rejects later on.
    ready.catch(() => undefined);

    // After start-up, the same errors mean playback has stopped working.
    player.addListener('account_error', () => {
      if (modeRef.current === 'spotify' && openRef.current) fallBackToPreview(indexRef.current, 'premium');
    });
    player.addListener('playback_error', ({ message }) => {
      if (modeRef.current !== 'spotify' || !openRef.current) return;
      setNotice(`Spotify couldn’t play that track${message ? ` (${message})` : ''}.`);
    });
    player.addListener('autoplay_failed', () => {
      if (modeRef.current !== 'spotify') return;
      setStatus('paused');
      setNotice('Your browser held playback back — press play to start.');
    });
    player.addListener('not_ready', () => {
      // Lost the connection to Spotify. The SDK reconnects by itself and
      // fires `ready` again; until then there is no device to play on.
      deviceIdRef.current = null;
      deviceActiveRef.current = false;
      clockRef.current.running = false;
    });
    player.addListener('player_state_changed', onSpotifyState);

    spotifyRef.current = { player, ready };
    const connected = await player.connect();
    if (!connected) {
      spotifyRef.current = null;
      throw failure('other', 'connect() returned false');
    }
    return online();
  };

  const startSpotify = async (index: number) => {
    const queue = queueRef.current;
    const target = queue[index];
    if (!target) return;
    const request = ++requestRef.current;
    clearStartTimer();

    audioRef.current?.pause();
    clipLoadedRef.current = false;
    setMode('spotify');
    moveTo(index);
    setTrack(target);
    setStatus('loading');
    setAttribution(null);
    setDurationMs(target.durationMs ?? 0);
    clockRef.current = { base: 0, at: performance.now(), running: false, duration: target.durationMs ?? 0 };
    syncEdges();
    jumped();

    const slice = playbackWindow(queue.map((t) => t.id), index);
    if (!slice) {
      void startPreviewRef.current(index);
      return;
    }

    let res: Response;
    try {
      const deviceId = await spotifyDevice();
      if (request !== requestRef.current) return;
      res = await fetch('/api/spotify/player/play', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, trackIds: slice.ids, index: slice.index }),
      });
    } catch (err) {
      if (request !== requestRef.current) return;
      const code = (err as { code?: SpotifyFailure })?.code ?? 'other';
      if (code !== 'premium' && code !== 'unsupported' && code !== 'auth') {
        // Worth a clean attempt next time.
        spotifyRef.current?.player.disconnect();
        spotifyRef.current = null;
      }
      fallBackToPreview(index, code);
      return;
    }
    if (request !== requestRef.current) return;

    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (request !== requestRef.current) return;
      const code = body?.error;
      if (code === 'premium_required') return fallBackToPreview(index, 'premium');
      if (code === 'playback_not_enabled' || code === 'reconnect') return fallBackToPreview(index, 'auth');
      if (code === 'device_not_found') {
        spotifyRef.current?.player.disconnect();
        spotifyRef.current = null;
        return fallBackToPreview(index, 'device');
      }
      setStatus('paused');
      setNotice(
        code === 'rate_limited'
          ? 'Spotify asked us to slow down — try again in a few seconds.'
          : 'Spotify didn’t start the track. Press play to try again.'
      );
      return;
    }

    // Spotify accepted; the SDK reports the track starting through
    // player_state_changed. If that never comes, don't spin forever.
    startTimerRef.current = setTimeout(() => {
      if (request !== requestRef.current || modeRef.current !== 'spotify') return;
      setStatus((s) => (s === 'loading' ? 'paused' : s));
      setNotice((n) => n ?? 'Spotify is taking its time — press play to try again.');
    }, 10_000);
  };

  // ── Shared controls ───────────────────────────────────────────────────────

  startRef.current = (index: number) => {
    const target = queueRef.current[index];
    if (!target) return;
    const useSpotify =
      fullPlaybackRef.current === 'on' &&
      engineRef.current === 'spotify' &&
      !blockedRef.current &&
      isSpotifyId(target.id);
    if (useSpotify) void startSpotify(index);
    else void startPreviewRef.current(index);
  };

  stepRef.current = (dir: 1 | -1, auto = false) => {
    directionRef.current = dir;
    if (!auto) missesRef.current = 0;

    if (modeRef.current === 'spotify' && spotifyRef.current) {
      const { player } = spotifyRef.current;
      void (dir > 0 ? player.nextTrack() : player.previousTrack()).catch(() => undefined);
      return;
    }

    const audio = audioRef.current;
    const nextIndex = indexRef.current + dir;
    if (dir < 0 && audio && clipLoadedRef.current && (audio.currentTime > 3 || nextIndex < 0)) {
      // "Previous" a few seconds in means "from the top", as everywhere else.
      audio.currentTime = 0;
      jumped();
      if (audio.paused) void audio.play().catch(() => undefined);
      return;
    }
    if (nextIndex < 0) return;
    if (nextIndex >= queueRef.current.length) {
      // End of the list: rest on the last track, rewound.
      if (auto && audio) {
        audio.currentTime = 0;
        setStatus('paused');
        jumped();
      }
      return;
    }
    startRef.current(nextIndex);
  };

  const prime = useCallback(() => {
    // Safari / iOS: audio may only start from inside a tap. Play a blip of
    // silence now so the clip that arrives after the lookup is allowed to.
    if (!primedRef.current) {
      const audio = getAudio();
      try {
        audio.src = silentClip();
        primedRef.current = audio.play().catch(() => undefined);
      } catch {
        primedRef.current = Promise.resolve();
      }
    }
    // Same idea for Spotify's player on mobile browsers.
    void spotifyRef.current?.player.activateElement?.().catch(() => undefined);
  }, [getAudio]);

  const playQueue = useCallback(
    (
      tracks: PlayerTrack[],
      index: number,
      key: string | null = null,
      from: PlaySource | null = null
    ) => {
      if (tracks.length === 0) return;
      prime();
      // The first play of a visit brings the Now Playing panel with it,
      // where there is room beside the page — unless the listener has
      // closed it before.
      if (!openRef.current && panelPrefRef.current !== 'closed' && panelDocks()) {
        setPanelOpenState(true);
      }
      queueRef.current = tracks;
      setQueueState(tracks);
      setSource(from);
      missesRef.current = 0;
      directionRef.current = 1;
      openRef.current = true;
      setOpen(true);
      setNotice(null);
      setCollectionKey(key);
      startRef.current(Math.max(0, Math.min(index, tracks.length - 1)));
    },
    [prime]
  );

  const jumpTo = useCallback(
    (to: number) => {
      if (!openRef.current || to < 0 || to >= queueRef.current.length) return;
      prime();
      missesRef.current = 0;
      directionRef.current = 1;
      setNotice(null);
      startRef.current(to);
    },
    [prime]
  );

  const setPanelOpen = useCallback((next: boolean) => {
    setPanelOpenState(next);
    // Only a choice made where the panel docks is a standing preference;
    // closing the full-screen sheet on a phone just means "done looking".
    if (panelDocks()) {
      panelPrefRef.current = next ? 'open' : 'closed';
      writeStored(PANEL_KEY, panelPrefRef.current);
    }
  }, []);

  const toggle = useCallback(() => {
    if (!openRef.current) return;
    if (modeRef.current === 'spotify') {
      const player = spotifyRef.current?.player;
      // No live device (first press failed, or playback moved elsewhere): start again.
      if (!player || status === 'idle' || !deviceActiveRef.current) {
        prime();
        startRef.current(indexRef.current);
        return;
      }
      void player.activateElement?.().catch(() => undefined);
      void player.togglePlay().catch(() => undefined);
      return;
    }
    const audio = audioRef.current;
    if (!audio || !clipLoadedRef.current) {
      prime();
      missesRef.current = 0;
      startRef.current(indexRef.current);
      return;
    }
    if (audio.paused) {
      setNotice(null);
      void audio.play().catch(() => undefined);
    } else {
      audio.pause();
    }
  }, [prime, status]);

  const next = useCallback(() => stepRef.current(1), []);
  const prev = useCallback(() => stepRef.current(-1), []);

  const getPosition = useCallback((): number => {
    if (modeRef.current === 'spotify') {
      const c = clockRef.current;
      const elapsed = c.running ? performance.now() - c.at : 0;
      return Math.max(0, Math.min(c.base + elapsed, c.duration || Infinity));
    }
    const audio = audioRef.current;
    return audio && clipLoadedRef.current ? audio.currentTime * 1000 : 0;
  }, []);

  const seek = useCallback(
    (ms: number) => {
      const to = Math.max(0, ms);
      if (modeRef.current === 'spotify') {
        const c = clockRef.current;
        clockRef.current = { ...c, base: Math.min(to, c.duration || to), at: performance.now() };
        void spotifyRef.current?.player.seek(Math.round(to)).catch(() => undefined);
      } else if (audioRef.current && clipLoadedRef.current) {
        audioRef.current.currentTime = to / 1000;
      }
      jumped();
    },
    [jumped]
  );

  const setVolume = useCallback((v: number) => {
    const level = Math.max(0, Math.min(1, v));
    volumeRef.current = level;
    setVolumeState(level);
    writeStored(VOLUME_KEY, String(level));
    if (audioRef.current) audioRef.current.volume = level;
    void spotifyRef.current?.player.setVolume(level).catch(() => undefined);
  }, []);

  const setEngine = useCallback((e: PlayerEngine) => {
    engineRef.current = e;
    setEngineState(e);
    writeStored(ENGINE_KEY, e);
  }, []);

  const shutDown = useCallback(() => {
    requestRef.current += 1;
    clearStartTimer();
    const audio = audioRef.current;
    if (audio) {
      clipLoadedRef.current = false;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      // The element is as good as new, so it needs unlocking again.
      primedRef.current = null;
    }
    const spotify = spotifyRef.current;
    if (spotify) {
      // Pause first so music doesn't carry on in the hidden frame, then
      // take the "SoundSage" device out of the listener's Spotify.
      void spotify.player.pause().catch(() => undefined);
      spotify.player.disconnect();
      spotifyRef.current = null;
    }
    deviceIdRef.current = null;
    deviceActiveRef.current = false;
    clockRef.current.running = false;
  }, []);

  const close = useCallback(() => {
    shutDown();
    // Closing the player means "put it away" — so if another device is
    // playing, don't answer by springing back up to show that instead.
    if (sampleRef.current?.playing) setElsewhereHidden(true);
    // "Stay with my queue" has nothing left to stay with.
    setKeepHere(false);
    openRef.current = false;
    queueRef.current = [];
    setQueueState([]);
    moveTo(0);
    setSource(null);
    setPanelOpenState(false);
    setOpen(false);
    setTrackState(null);
    setStatus('idle');
    setNotice(null);
    setAttribution(null);
    setCollectionKey(null);
    setDurationMs(0);
  }, [shutDown, moveTo]);

  // The panel docks beside the page only on a wide window. If the window
  // is narrowed past that point the panel would turn into a sheet covering
  // the page nobody asked to have covered — so it steps aside, and comes
  // back when there is room again (if the listener had wanted it open).
  useEffect(() => {
    let query: MediaQueryList;
    try {
      query = window.matchMedia(PANEL_DOCKED_QUERY);
    } catch {
      return;
    }
    const onChange = (e: MediaQueryListEvent) => {
      if (!e.matches) setPanelOpenState(false);
      else if (viewRef.current !== null && panelPrefRef.current === 'open') setPanelOpenState(true);
    };
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, []);

  const dismissNotice = useCallback(() => setNotice(null), []);

  const enableFullPlayback = useCallback(async () => {
    try {
      const r = await fetch('/api/spotify/connect/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playback: true }),
      });
      const body = r.ok ? ((await r.json()) as { url?: string }) : null;
      if (body?.url) {
        window.location.href = body.url;
        return;
      }
    } catch {
      // fall through
    }
    setNotice('Couldn’t start the hand-off to Spotify. Try again in a moment.');
  }, []);

  // ── What is playing elsewhere ─────────────────────────────────────────────
  // The listener's Spotify may be playing on another device entirely. The
  // feed says what and (permission allowing) where; from that and from this
  // page's own state, pickView decides what the bar is about.

  const queryClient = useQueryClient();
  const feed = useSpotifyNow();
  const refreshFeed = feed.refresh;

  // The answer to go by: the latest one with a track in it. Spotify's DJ
  // talks between songs and reports that as "playing, no track" — the song
  // before stays up for those few seconds instead of the bar blinking out.
  let heard: NowPlayingResponse | null = null;
  let djTalking = false;
  if (feed.now) {
    if (feed.now.track && (feed.now.playing || feed.now.paused)) {
      heard = feed.now;
      lastHeardRef.current = feed.now;
    } else if (feed.now.djTalking && lastHeardRef.current) {
      heard = lastHeardRef.current;
      djTalking = true;
    } else {
      lastHeardRef.current = null;
    }
  }
  const heardTrack = heard?.track ?? null;
  const heardDevice = heard?.device ?? null;

  // A command sent from here shows at once; Spotify's next answer replaces
  // it. (A skip waits a little longer, for the track to actually change.)
  const nudged =
    nudge &&
    heardTrack &&
    (nudge.at > feed.at || (nudge.skippingFrom === heardTrack.id && Date.now() < (nudge.until ?? 0)))
      ? nudge
      : null;
  const skipping = !!nudged?.skippingFrom;
  const elsewherePlaying = !djTalking && (nudged ? nudged.playing : heard?.playing === true);

  const sample: PlaybackSample | null = heardTrack
    ? nudged
      ? {
          progressMs: nudged.progressMs,
          durationMs: heardTrack.durationMs,
          playing: nudged.playing && !skipping,
          at: nudged.at,
          lagMs: 0,
        }
      : {
          progressMs: djTalking ? heardTrack.durationMs : (heard?.progressMs ?? 0),
          durationMs: heardTrack.durationMs,
          playing: elsewherePlaying,
          at: feed.at,
          lagMs: feed.lagMs,
        }
    : null;
  sampleRef.current = sample;
  const elsewhereEpoch = feed.at + (nudged ? nudged.at : 0);

  const elsewhereTrack = useMemo<PlayerTrack | null>(
    () =>
      heardTrack
        ? {
            id: heardTrack.id,
            name: cleanTrackName(heardTrack.name),
            artist:
              heardTrack.artists.length > 0 ? heardTrack.artists.map((a) => a.name).join(', ') : 'Unknown artist',
            album: heardTrack.album.name ? cleanAlbumName(heardTrack.album.name) : null,
            imageUrl: heardTrack.album.imageUrl,
            durationMs: heardTrack.durationMs,
          }
        : null,
    [heardTrack]
  );
  elsewhereTrackRef.current = elsewhereTrack;

  const heardContext = heard?.context ?? null;
  const elsewhereSource = useMemo<PlaySource | null>(() => {
    if (!heardTrack) return null;
    // A playlist playing elsewhere is named when it is one of the listener's
    // own, which the Listen page has usually already fetched.
    const listing = queryClient.getQueryData<{ playlists?: { id: string; name: string }[] }>(['listen-playlists']);
    const names = new Map((listing?.playlists ?? []).map((p) => [p.id, p.name] as const));
    return contextSource(heardContext, heardTrack, names);
  }, [heardContext, heardTrack, queryClient]);
  elsewhereSourceRef.current = elsewhereSource;

  // Is the "other device" in fact this page? Certain when Spotify names the
  // device; when it doesn't, timing settles it (see SETTLE_MS).
  const own =
    !!heardDevice &&
    ((!!heardDevice.id && heardDevice.id === deviceIdRef.current) ||
      (heardDevice.name === 'SoundSage' && deviceActiveRef.current));

  const hereBusy = open && (status === 'playing' || status === 'loading');
  if (wasBusyRef.current && !hereBusy) hereStoppedAtRef.current = Date.now();
  wasBusyRef.current = hereBusy;

  const view = pickView({
    hereOpen: open && !!track,
    hereBusy,
    hereStoppedAt: hereStoppedAtRef.current,
    keepHere,
    elsewhere: elsewhereTrack ? { playing: elsewherePlaying || djTalking, at: feed.at, own } : null,
    elsewhereHidden,
    was: viewRef.current,
  });
  viewRef.current = view;

  // Playback here just stopped: once Spotify has had time to notice, ask
  // whether the music carried on somewhere else.
  useEffect(() => {
    if (!hereBusy && hereStoppedAtRef.current > 0) refreshFeed(SETTLE_MS + 400);
  }, [hereBusy, refreshFeed]);

  // Playing something here ends an earlier "stay with my queue" — except in
  // the demo, whose other device is simulated and never stops: there, once a
  // visitor has played something, the bar stays theirs.
  useEffect(() => {
    if (hereBusy) setKeepHere(isDemo);
  }, [hereBusy, isDemo]);

  // "Stop showing me that" lasts as long as that spell of listening does:
  // when the other device has had nothing on for a minute, it is forgotten.
  useEffect(() => {
    if (!feed.now || heard) {
      goneSinceRef.current = null;
      return;
    }
    goneSinceRef.current ??= Date.now();
    if (elsewhereHidden && Date.now() - goneSinceRef.current > 60_000) setElsewhereHidden(false);
  }, [feed.now, feed.at, heard, elsewhereHidden]);

  // The panel comes along with the bar for a listener who keeps it open.
  useEffect(() => {
    if (view === 'elsewhere' && panelPrefRef.current === 'open' && panelDocks()) setPanelOpenState(true);
  }, [view]);

  // Pausing, skipping and seeking another device take Spotify Premium, like
  // playing here does — but not a browser that can run Spotify's player.
  const canControlElsewhere = fullPlayback === 'on' && blocked !== 'premium';

  const command = useCallback(
    async (body: Record<string, unknown>): Promise<boolean> => {
      try {
        const r = await fetch('/api/spotify/player/control', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (r.ok) return true;
        const code = ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? '';
        if (code === 'premium_required') {
          blockedRef.current = 'premium';
          setBlockedState('premium');
        }
        setNotice(CONTROL_FAILURES[code] ?? 'Spotify didn’t take that. Try again in a moment.');
      } catch {
        setNotice('Couldn’t reach the server — check your connection and try again.');
      }
      // Put the display back to whatever Spotify says is true.
      setNudge(null);
      refreshFeed();
      return false;
    },
    [refreshFeed]
  );

  const toggleElsewhere = useCallback(() => {
    const s = sampleRef.current;
    if (!s) return;
    const at = Date.now();
    const resume = !s.playing;
    setNotice(null);
    setNudge({ playing: resume, progressMs: positionAt(s, at), at });
    void command({ action: resume ? 'resume' : 'pause' }).then((ok) => {
      if (ok) refreshFeed(1200);
    });
  }, [command, refreshFeed]);

  const skipElsewhere = useCallback(
    (dir: 1 | -1) => {
      if (!sampleRef.current) return;
      const at = Date.now();
      setNotice(null);
      setNudge(
        dir > 0
          ? { playing: true, progressMs: 0, at, skippingFrom: lastHeardRef.current?.track?.id, until: at + 4000 }
          : // "Previous" may only rewind this track, so there is no change to wait for.
            { playing: true, progressMs: 0, at }
      );
      void command({ action: dir > 0 ? 'next' : 'previous' }).then((ok) => {
        if (!ok) return;
        refreshFeed(700);
        refreshFeed(2200);
      });
    },
    [command, refreshFeed]
  );
  const nextElsewhere = useCallback(() => skipElsewhere(1), [skipElsewhere]);
  const prevElsewhere = useCallback(() => skipElsewhere(-1), [skipElsewhere]);

  const seekElsewhere = useCallback(
    (ms: number) => {
      const s = sampleRef.current;
      if (!s) return;
      const to = Math.max(0, Math.min(Math.round(ms), s.durationMs > 0 ? s.durationMs : Math.round(ms)));
      setNudge({ playing: s.playing, progressMs: to, at: Date.now() });
      void command({ action: 'seek', positionMs: to }).then((ok) => {
        if (ok) refreshFeed(1200);
      });
    },
    [command, refreshFeed]
  );

  const getElsewherePosition = useCallback(
    (): number => (sampleRef.current ? positionAt(sampleRef.current, Date.now()) : 0),
    []
  );

  /**
   * Plays here what is playing elsewhere. With full-track playback the music
   * itself moves — Spotify hands the session, queue and all, to this page's
   * player. Without it, the same track starts here as a preview.
   */
  const bringHere = useCallback(() => {
    const target = elsewhereTrackRef.current;
    if (!target) return;
    const from = elsewhereSourceRef.current;
    const whole =
      fullPlaybackRef.current === 'on' && engineRef.current === 'spotify' && !blockedRef.current;
    if (!whole) {
      playQueue([target], 0, null, from);
      return;
    }

    prime();
    const s = sampleRef.current;
    const request = ++requestRef.current;
    clearStartTimer();
    audioRef.current?.pause();
    clipLoadedRef.current = false;
    queueRef.current = [target];
    setQueueState([target]);
    moveTo(0);
    setSource(from);
    setCollectionKey(null);
    missesRef.current = 0;
    directionRef.current = 1;
    openRef.current = true;
    setOpen(true);
    setMode('spotify');
    setTrack(target);
    setStatus('loading');
    setNotice(null);
    setAttribution(null);
    setDurationMs(target.durationMs ?? 0);
    clockRef.current = {
      base: s ? positionAt(s, Date.now()) : 0,
      at: performance.now(),
      running: false,
      duration: target.durationMs ?? 0,
    };
    setEdges({ hasPrev: true, hasNext: false });
    jumped();

    void (async () => {
      try {
        const deviceId = await spotifyDevice();
        if (request !== requestRef.current) return;
        const r = await fetch('/api/spotify/player/control', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'transfer', deviceId }),
        });
        if (request !== requestRef.current) return;
        if (!r.ok) {
          const code = ((await r.json().catch(() => null)) as { error?: string } | null)?.error;
          throw failure(
            code === 'premium_required'
              ? 'premium'
              : code === 'reconnect' || code === 'playback_not_enabled'
                ? 'auth'
                : 'other'
          );
        }
      } catch (err) {
        if (request !== requestRef.current) return;
        const code = (err as { code?: SpotifyFailure })?.code ?? 'other';
        if (code !== 'premium' && code !== 'unsupported' && code !== 'auth') {
          // Worth a clean attempt next time.
          spotifyRef.current?.player.disconnect();
          spotifyRef.current = null;
        }
        fallBackToPreview(0, code);
        return;
      }
      // Spotify accepted; the music arriving is reported by the SDK through
      // player_state_changed. If that never comes, don't spin forever.
      startTimerRef.current = setTimeout(() => {
        if (request !== requestRef.current || modeRef.current !== 'spotify') return;
        setStatus((st) => (st === 'loading' ? 'paused' : st));
        setNotice((n) => n ?? 'Spotify is taking its time — press play to try again.');
      }, 10_000);
    })();
    // spotifyDevice, fallBackToPreview and clearStartTimer read only refs and
    // stable setters, so the copies captured here never go stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playQueue, prime, moveTo, setMode, setTrack, jumped]);

  const backToQueue = useCallback(() => setKeepHere(true), []);
  const hideElsewhere = useCallback(() => {
    setElsewhereHidden(true);
    setPanelOpenState(false);
  }, []);
  // The masthead's card shows what is audible; pressing it means "show me
  // that" — which undoes both ways the listener may have set it aside.
  const reveal = useCallback(() => {
    setElsewhereHidden(false);
    setKeepHere(false);
    setPanelOpen(true);
  }, [setPanelOpen]);

  const elsewhereStatus: PlayerStatus = skipping ? 'loading' : elsewherePlaying || djTalking ? 'playing' : 'paused';
  const canNameDevice = fullPlayback === 'on' && conn?.devices === false && !heardDevice;
  const hasOwnQueue = open && !!track;

  const showing = useMemo<Showing | null>(() => {
    if (view === 'here' && track) {
      return {
        where: 'here',
        track,
        status,
        mode,
        durationMs,
        hasPrev: edges.hasPrev,
        hasNext: edges.hasNext,
        canControl: true,
        device: null,
        canNameDevice: false,
        source,
        djTalking: false,
        hasOwnQueue: false,
        positionEpoch,
        getPosition,
        toggle,
        next,
        prev,
        seek,
        bringHere: nothing,
        backToQueue: nothing,
        close,
      };
    }
    if (view === 'elsewhere' && elsewhereTrack) {
      return {
        where: 'elsewhere',
        track: elsewhereTrack,
        status: elsewhereStatus,
        mode: 'spotify',
        durationMs: elsewhereTrack.durationMs ?? 0,
        hasPrev: true,
        hasNext: true,
        canControl: canControlElsewhere,
        device: heardDevice,
        canNameDevice,
        source: elsewhereSource,
        djTalking,
        hasOwnQueue,
        positionEpoch: elsewhereEpoch,
        getPosition: getElsewherePosition,
        toggle: toggleElsewhere,
        next: nextElsewhere,
        prev: prevElsewhere,
        seek: seekElsewhere,
        bringHere,
        backToQueue,
        close: hideElsewhere,
      };
    }
    return null;
  }, [
    view, track, status, mode, durationMs, edges, source, positionEpoch, getPosition, toggle, next, prev, seek, close,
    elsewhereTrack, elsewhereStatus, canControlElsewhere, heardDevice, canNameDevice, elsewhereSource, djTalking,
    hasOwnQueue, elsewhereEpoch, getElsewherePosition, toggleElsewhere, nextElsewhere, prevElsewhere, seekElsewhere,
    bringHere, backToQueue, hideElsewhere,
  ]);

  // What can be heard right now, for the masthead: this page's player while
  // it plays; otherwise another device, once it is clear that the report
  // isn't an echo of something that has just stopped here.
  const settled = feed.at - hereStoppedAtRef.current > SETTLE_MS;
  const audibleElsewhere = !hereBusy && !!elsewhereTrack && !own && settled && (elsewherePlaying || djTalking);
  const audible = useMemo<AudibleValue>(() => {
    if (hereBusy && track) {
      return {
        audible: { where: 'here', track, mode, durationMs, device: null, djTalking: false, positionEpoch, getPosition },
        reveal,
      };
    }
    if (audibleElsewhere && elsewhereTrack) {
      return {
        audible: {
          where: 'elsewhere',
          track: elsewhereTrack,
          mode: 'spotify',
          durationMs: elsewhereTrack.durationMs ?? 0,
          device: heardDevice,
          djTalking,
          positionEpoch: elsewhereEpoch,
          getPosition: getElsewherePosition,
        },
        reveal,
      };
    }
    return { audible: null, reveal };
  }, [
    hereBusy, track, mode, durationMs, positionEpoch, getPosition, reveal, audibleElsewhere, elsewhereTrack,
    heardDevice, djTalking, elsewhereEpoch, getElsewherePosition,
  ]);

  // Stop the music if the provider ever unmounts (sign-out reloads the page,
  // so in practice this is hot-reload hygiene).
  useEffect(() => shutDown, [shutDown]);

  // Signing out or leaving the demo ends the session the queue belongs to.
  useEffect(() => {
    if (authStatus === 'unauthenticated' && openRef.current) close();
  }, [authStatus, close]);

  // How the focused element came to be focused: by a click / tap, or by the
  // keyboard. (The browser's own :focus-visible can't answer this — it flips
  // to "keyboard" the moment any key is pressed, including the Space we are
  // trying to interpret.)
  const focusedByPointerRef = useRef(false);
  useEffect(() => {
    let lastPointerAt = -Infinity;
    const onPointer = () => {
      lastPointerAt = performance.now();
    };
    const onFocus = () => {
      focusedByPointerRef.current = performance.now() - lastPointerAt < 600;
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('focusin', onFocus, true);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('focusin', onFocus, true);
    };
  }, []);

  // Space bar plays / pauses while the player is up — unless Space already
  // means something where the listener is: typing in a field, or on a
  // control they reached with the keyboard. A button that only has focus
  // because it was just clicked doesn't count; without that exception,
  // pressing Space after clicking "next" would skip again instead of pausing.
  // It acts on whatever the bar is showing; for another device that the
  // listener can't control from here, Space is left alone.
  const spaceToggle =
    view === 'here' ? toggle : view === 'elsewhere' && canControlElsewhere ? toggleElsewhere : null;
  useEffect(() => {
    if (!spaceToggle) return;
    function claims(e: KeyboardEvent): boolean {
      if (e.code !== 'Space' || e.ctrlKey || e.metaKey || e.altKey) return false;
      const el = e.target as HTMLElement | null;
      if (!el || typeof el.closest !== 'function') return true;
      if (el.closest('input, textarea, select, [contenteditable], [role="dialog"]')) return false;
      const control = el.closest('button, a, summary, [role="button"], [tabindex]');
      return !control || focusedByPointerRef.current;
    }
    function onKeyDown(e: KeyboardEvent) {
      if (!claims(e)) return;
      e.preventDefault();
      if (!e.repeat) spaceToggle!();
    }
    // Buttons act on Space when the key comes back up, so that has to be
    // swallowed too or the clicked button would fire as well.
    function onKeyUp(e: KeyboardEvent) {
      if (claims(e)) e.preventDefault();
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [spaceToggle]);

  // Lock-screen / media-key integration for previews. (Spotify's player
  // registers its own.)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (!open || mode !== 'preview' || !track) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.name,
        artist: track.artist,
        album: track.album ?? undefined,
        artwork: track.imageUrl ? [{ src: track.imageUrl }] : undefined,
      });
      navigator.mediaSession.setActionHandler('play', () => toggle());
      navigator.mediaSession.setActionHandler('pause', () => toggle());
      navigator.mediaSession.setActionHandler('nexttrack', () => stepRef.current(1));
      navigator.mediaSession.setActionHandler('previoustrack', () => stepRef.current(-1));
    } catch {
      // Older browsers implement only part of the API.
    }
  }, [open, mode, track, toggle]);

  // Tell the stylesheet the bar is up, so the page leaves room for it — and
  // likewise the panel, which takes a column of its own on wide screens.
  const barUp = showing !== null;
  useEffect(() => {
    document.documentElement.dataset.player = barUp ? 'on' : 'off';
    document.documentElement.dataset.panel = barUp && panelOpen ? 'on' : 'off';
  }, [barUp, panelOpen]);

  const value = useMemo<PlayerContextValue>(
    () => ({
      open,
      track,
      status,
      mode,
      durationMs,
      notice,
      attribution,
      volume,
      hasPrev: edges.hasPrev,
      hasNext: edges.hasNext,
      collectionKey,
      queue,
      index,
      source,
      panelOpen,
      fullPlayback,
      blocked,
      engine,
      positionEpoch,
      prime,
      playQueue,
      jumpTo,
      setPanelOpen,
      toggle,
      next,
      prev,
      seek,
      setVolume,
      setEngine,
      dismissNotice,
      close,
      getPosition,
      enableFullPlayback,
    }),
    [
      open, track, status, mode, durationMs, notice, attribution, volume, edges,
      collectionKey, queue, index, source, panelOpen, fullPlayback, blocked, engine, positionEpoch,
      prime, playQueue, jumpTo, setPanelOpen, toggle, next, prev, seek, setVolume, setEngine,
      dismissNotice, close, getPosition, enableFullPlayback,
    ]
  );

  return (
    <PlayerContext.Provider value={value}>
      <ShowingContext.Provider value={showing}>
        <AudibleContext.Provider value={audible}>{children}</AudibleContext.Provider>
      </ShowingContext.Provider>
    </PlayerContext.Provider>
  );
}

/**
 * The position, in ms, of whatever the bar is showing — this page's player
 * or another device — refreshed a few times a second while it plays.
 */
export function usePlayerPosition(): number {
  return usePositionOf(useNowShowing());
}

/** The same for anything that can say where it has got to. */
export function usePositionOf(
  target: { getPosition: () => number; positionEpoch: number; status?: PlayerStatus } | null
): number {
  const [position, setPosition] = useState(0);
  const getPosition = target?.getPosition;
  const epoch = target?.positionEpoch;
  // Something with no status of its own (what is audible) is always moving.
  const moving = !!target && (target.status ?? 'playing') === 'playing';
  useEffect(() => {
    if (!getPosition) {
      setPosition(0);
      return;
    }
    setPosition(getPosition());
    if (!moving) return;
    const id = setInterval(() => setPosition(getPosition()), 250);
    return () => clearInterval(id);
  }, [getPosition, moving, epoch]);
  return position;
}
