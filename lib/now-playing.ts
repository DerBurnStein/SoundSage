// SoundSage — what is playing on the listener's Spotify account
//
// Spotify can be asked what an account is playing right now, on whatever
// device it is playing: a phone, a speaker, the desktop app, or this site's
// own player. The masthead's now-playing card and the player bar both show
// it, and track changes seen there are written to the almanac straight away.
//
// This file is the part with no network and no React in it: the shape the
// browser is sent, how one of Spotify's answers becomes that shape, how the
// position is worked out between answers, when a play counts as finished,
// and which of "playing here" and "playing elsewhere" the player shows.

import type { PlaySource } from './playback';

/** Spotify's DJ plays from a "playlist" the Web API will name but not open. */
export const SPOTIFY_DJ_URI = 'spotify:playlist:37i9dQZF1EYkqdzj48dyYq';

// ─── What the browser is sent ───────────────────────────────────────────────

export interface NowPlayingTrack {
  id: string;
  name: string;
  artists: { id: string; name: string }[];
  album: { name: string; imageUrl: string | null };
  durationMs: number;
}

/** The device Spotify is playing on, when it says. */
export interface NowPlayingDevice {
  id: string | null;
  name: string;
  /** Spotify's word for it: "Computer", "Smartphone", "Speaker", "TV", … */
  type: string;
}

/** What the track is being played from. */
export interface NowPlayingContext {
  kind: 'playlist' | 'album' | 'artist' | 'liked' | 'dj' | 'other';
  /** The playlist's, album's or artist's Spotify id, where it has one. */
  id: string | null;
}

export interface NowPlayingResponse {
  /** A track is sounding right now. */
  playing: boolean;
  /** Present whenever Spotify has a track loaded, sounding or paused. */
  track?: NowPlayingTrack;
  progressMs?: number;
  /** The track is loaded but paused. `playing` is false. */
  paused?: boolean;
  device?: NowPlayingDevice | null;
  context?: NowPlayingContext | null;
  /** Spotify's DJ is speaking between songs: sound, but not a track. */
  djTalking?: boolean;
  /** Spotify couldn't be asked just now (busy, rate limited): keep showing the last answer. */
  unknown?: boolean;
}

// ─── Reading Spotify's answer ───────────────────────────────────────────────

/** The parts of "currently playing" / "playback state" that are used here. */
export interface SpotifyPlayback {
  is_playing?: boolean;
  progress_ms?: number | null;
  currently_playing_type?: string;
  item?: {
    id?: string | null;
    name?: string;
    duration_ms?: number;
    type?: string;
    artists?: { id?: string | null; name?: string }[];
    album?: { name?: string; images?: { url: string }[] };
  } | null;
  device?: { id?: string | null; name?: string; type?: string } | null;
  context?: { type?: string; uri?: string } | null;
}

function contextOf(context: SpotifyPlayback['context']): NowPlayingContext | null {
  const uri = context?.uri;
  if (!uri) return null;
  if (uri === SPOTIFY_DJ_URI) return { kind: 'dj', id: null };
  const parts = uri.split(':');
  const last = parts[parts.length - 1] ?? '';
  const type = context?.type ?? parts[1] ?? '';
  // Liked Songs is "spotify:user:<name>:collection".
  if (type === 'collection' || last === 'collection') return { kind: 'liked', id: null };
  if (type === 'playlist' || type === 'album' || type === 'artist') return { kind: type, id: last || null };
  return { kind: 'other', id: null };
}

function deviceOf(device: SpotifyPlayback['device']): NowPlayingDevice | null {
  if (!device || !device.name) return null;
  return { id: device.id ?? null, name: device.name, type: device.type ?? '' };
}

/**
 * One of Spotify's answers, as the page wants it. Only music counts:
 * podcasts, adverts and local files come out as "nothing playing".
 */
export function fromSpotify(data: SpotifyPlayback | null | undefined): NowPlayingResponse {
  if (!data) return { playing: false };
  const context = contextOf(data.context);
  const item = data.item;

  if (!item) {
    // Between songs the DJ's voice plays, which Spotify reports as playing
    // with no track at all.
    if (data.is_playing && context?.kind === 'dj') {
      return { playing: false, djTalking: true, context, device: deviceOf(data.device) };
    }
    return { playing: false };
  }
  if (item.type === 'episode' || data.currently_playing_type === 'episode') return { playing: false };
  if (!item.id || !item.name) return { playing: false };

  const track: NowPlayingTrack = {
    id: item.id,
    name: item.name,
    artists: (item.artists ?? [])
      .filter((a) => !!a.name)
      .map((a) => ({ id: a.id ?? '', name: a.name! })),
    album: { name: item.album?.name ?? '', imageUrl: item.album?.images?.[0]?.url ?? null },
    durationMs: item.duration_ms ?? 0,
  };
  const playing = data.is_playing === true;
  return {
    playing,
    ...(playing ? {} : { paused: true }),
    track,
    progressMs: Math.max(0, data.progress_ms ?? 0),
    device: deviceOf(data.device),
    context,
  };
}

// ─── Between answers ────────────────────────────────────────────────────────

/** One reading of where playback was. */
export interface PlaybackSample {
  progressMs: number;
  durationMs: number;
  playing: boolean;
  /** When the reading arrived, in epoch milliseconds. */
  at: number;
  /** How old it already was when it arrived (the trip from Spotify to here). */
  lagMs: number;
}

/** Where playback has got to by `now`, going by the last reading. */
export function positionAt(sample: PlaybackSample, now: number): number {
  const since = sample.playing ? Math.max(0, now - sample.at) + sample.lagMs : 0;
  const limit = sample.durationMs > 0 ? sample.durationMs : Infinity;
  return Math.max(0, Math.min(sample.progressMs + since, limit));
}

// ─── When a play has finished ───────────────────────────────────────────────

/** The track being followed, and how far it had got when last looked at. */
export interface SeenPlay {
  track: NowPlayingTrack;
  progressMs: number;
  /** When it was last seen actually sounding (epoch ms); 0 if it never was. */
  lastSoundingAt: number;
}

/**
 * Follows the feed from one answer to the next and says when a play has
 * ended: the track changed, or playback stopped altogether. A pause is not
 * an ending — the same track resumed is the same play — and an answer that
 * says "couldn't ask" changes nothing.
 */
export function followPlay(
  seen: SeenPlay | null,
  now: NowPlayingResponse,
  at: number
): { seen: SeenPlay | null; finished: SeenPlay | null } {
  if (now.unknown) return { seen, finished: null };
  const track = now.track && (now.playing || now.paused) ? now.track : null;

  if (!track) return { seen: null, finished: seen };

  if (seen && seen.track.id === track.id) {
    return {
      seen: {
        track,
        progressMs: now.progressMs ?? seen.progressMs,
        lastSoundingAt: now.playing ? at : seen.lastSoundingAt,
      },
      finished: null,
    };
  }
  return {
    seen: { track, progressMs: now.progressMs ?? 0, lastSoundingAt: now.playing ? at : 0 },
    finished: seen,
  };
}

/** Whether a finished play is one this page actually witnessed, and so may record. */
export function worthRecording(play: SeenPlay | null): play is SeenPlay {
  // Seen sounding at least once: a track that was only ever seen paused was
  // played before this page was looking, and the regular sync has it.
  return !!play && play.lastSoundingAt > 0;
}

// ─── Here, or elsewhere ─────────────────────────────────────────────────────

/**
 * After playback stops in this page, Spotify can go on reporting it as
 * playing for a moment. Only an answer that arrived this long after the stop
 * is taken to mean something is playing on another device.
 */
export const SETTLE_MS = 3000;

export type PlayerView = 'here' | 'elsewhere' | null;

export interface ViewInput {
  /** This page's player has a queue loaded (playing or not). */
  hereOpen: boolean;
  /** This page's player is playing, or about to. */
  hereBusy: boolean;
  /** When playback in this page last stopped (epoch ms); 0 if it never played. */
  hereStoppedAt: number;
  /** The listener has asked to stay with this page's queue. */
  keepHere: boolean;
  /** What Spotify reports from the account, when it has a track loaded. */
  elsewhere: {
    playing: boolean;
    /** When that report arrived (epoch ms). */
    at: number;
    /** It is this page's own Spotify player that is being reported. */
    own: boolean;
  } | null;
  /** The listener has dismissed the view of what plays elsewhere. */
  elsewhereHidden: boolean;
  /** What was showing until now. */
  was: PlayerView;
}

/**
 * Which player the bar shows. Whatever is audible in this page wins; failing
 * that, what the account is playing on another device; failing that,
 * whichever was showing, paused.
 */
export function pickView(input: ViewInput): PlayerView {
  if (input.hereBusy) return 'here';
  const other = input.elsewhere && !input.elsewhere.own && !input.elsewhereHidden ? input.elsewhere : null;
  // "Stay with my queue" only means something while there is a queue.
  const staying = input.keepHere && input.hereOpen;
  if (other && !staying) {
    const settled = other.at - input.hereStoppedAt > SETTLE_MS;
    if (other.playing && settled) return 'elsewhere';
    if (input.was === 'elsewhere') return 'elsewhere';
  }
  return input.hereOpen ? 'here' : null;
}

// ─── Saying where ───────────────────────────────────────────────────────────

export type DeviceKind = 'phone' | 'computer' | 'speaker' | 'tv' | 'car' | 'other';

/** Spotify's device types, sorted into the few the page draws differently. */
export function deviceKind(type: string | null | undefined): DeviceKind {
  switch ((type ?? '').toLowerCase()) {
    case 'smartphone':
    case 'tablet':
      return 'phone';
    case 'computer':
      return 'computer';
    case 'speaker':
    case 'avr':
    case 'castaudio':
    case 'audiodongle':
      return 'speaker';
    case 'tv':
    case 'stb':
    case 'castvideo':
    case 'gameconsole':
      return 'tv';
    case 'automobile':
      return 'car';
    default:
      return 'other';
  }
}

/**
 * The line that says where the music is: "Playing here", "Paused on Kitchen
 * speaker", "Playing on another device".
 */
export function whereLabel(
  where: 'here' | 'elsewhere',
  sounding: boolean,
  device: Pick<NowPlayingDevice, 'name'> | null | undefined
): string {
  const verb = sounding ? 'Playing' : 'Paused';
  if (where === 'here') return `${verb} here`;
  return device?.name ? `${verb} on ${device.name}` : `${verb} on another device`;
}

/**
 * What a track playing elsewhere is being played from, in words — and a
 * page of this site that shows the same thing, where there is one.
 * `playlistNames` are the listener's own playlists, by id.
 */
export function contextSource(
  context: NowPlayingContext | null | undefined,
  track: Pick<NowPlayingTrack, 'album' | 'artists'>,
  playlistNames: ReadonlyMap<string, string> = new Map()
): PlaySource | null {
  if (!context) return null;
  switch (context.kind) {
    case 'dj':
      return { label: 'Spotify DJ' };
    case 'liked':
      return { label: 'Liked Songs', href: '/playlists/liked' };
    case 'playlist': {
      const name = context.id ? playlistNames.get(context.id) : undefined;
      return name ? { label: name, href: `/playlists/${context.id}` } : { label: 'a playlist' };
    }
    case 'album':
      return track.album.name ? { label: track.album.name } : null;
    case 'artist':
      return track.artists[0]?.name ? { label: track.artists[0].name } : null;
    default:
      return null;
  }
}
