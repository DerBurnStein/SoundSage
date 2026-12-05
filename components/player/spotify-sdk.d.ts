// Minimal typings for Spotify's Web Playback SDK (https://sdk.scdn.co/spotify-player.js).
// Only what the in-page player uses; the SDK ships no types of its own.

export interface SpotifySdkTrack {
  id: string | null;
  uri: string;
  name: string;
  duration_ms: number;
  album?: { name?: string; images?: { url: string }[] };
  artists?: { name: string }[];
  /** Present when Spotify swapped in an equivalent recording for the one requested. */
  linked_from?: { id: string | null; uri: string | null };
}

export interface SpotifySdkState {
  paused: boolean;
  loading?: boolean;
  /** Position in the current track, in ms, as of `timestamp`. */
  position: number;
  duration: number;
  track_window: {
    current_track: SpotifySdkTrack | null;
    previous_tracks: SpotifySdkTrack[];
    next_tracks: SpotifySdkTrack[];
  };
}

export interface SpotifySdkPlayer {
  connect(): Promise<boolean>;
  disconnect(): void;
  addListener(event: 'ready' | 'not_ready', cb: (e: { device_id: string }) => void): boolean;
  addListener(
    event:
      | 'initialization_error'
      | 'authentication_error'
      | 'account_error'
      | 'playback_error',
    cb: (e: { message: string }) => void
  ): boolean;
  addListener(event: 'autoplay_failed', cb: () => void): boolean;
  addListener(event: 'player_state_changed', cb: (state: SpotifySdkState | null) => void): boolean;
  setVolume(volume: number): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  togglePlay(): Promise<void>;
  seek(positionMs: number): Promise<void>;
  previousTrack(): Promise<void>;
  nextTrack(): Promise<void>;
  /** Must be called inside a tap on mobile browsers so audio is allowed to start. */
  activateElement?(): Promise<void>;
}

declare global {
  interface Window {
    Spotify?: {
      Player: new (options: {
        name: string;
        getOAuthToken: (cb: (token: string) => void) => void;
        volume?: number;
      }) => SpotifySdkPlayer;
    };
    onSpotifyWebPlaybackSDKReady?: () => void;
  }
}
