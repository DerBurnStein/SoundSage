// SoundSage — following what the listener's Spotify is playing: reading
// Spotify's answer, keeping time between answers, knowing when a play has
// ended, and deciding whether the bar shows this page or another device.
import { describe, it, expect } from 'vitest';
import {
  SETTLE_MS,
  SPOTIFY_DJ_URI,
  contextSource,
  deviceKind,
  followPlay,
  fromSpotify,
  pickView,
  positionAt,
  whereLabel,
  worthRecording,
  type NowPlayingResponse,
  type NowPlayingTrack,
  type SeenPlay,
  type SpotifyPlayback,
  type ViewInput,
} from '@/lib/now-playing';
import { PLAYBACK_SCOPES, hasDeviceScope, hasPlaybackScopes } from '@/lib/playback';

const item = (over: Partial<NonNullable<SpotifyPlayback['item']>> = {}): NonNullable<SpotifyPlayback['item']> => ({
  id: '4uLU6hMCjMI75M1A2tKUQC',
  name: 'Paranoid Android',
  duration_ms: 387_000,
  type: 'track',
  artists: [{ id: '4Z8W4fKeB5YxbusRsdQVPb', name: 'Radiohead' }],
  album: { name: 'OK Computer', images: [{ url: 'https://i.scdn.co/image/big' }, { url: 'https://i.scdn.co/image/small' }] },
  ...over,
});

// ─── Reading Spotify's answer ───────────────────────────────────────────────

describe('fromSpotify', () => {
  it('reads a track that is playing, with its device and what it is playing from', () => {
    const out = fromSpotify({
      is_playing: true,
      progress_ms: 61_500,
      currently_playing_type: 'track',
      item: item(),
      device: { id: 'abc123', name: 'Kitchen speaker', type: 'Speaker' },
      context: { type: 'playlist', uri: 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M' },
    });
    expect(out.playing).toBe(true);
    expect(out.paused).toBeUndefined();
    expect(out.progressMs).toBe(61_500);
    expect(out.track).toEqual({
      id: '4uLU6hMCjMI75M1A2tKUQC',
      name: 'Paranoid Android',
      artists: [{ id: '4Z8W4fKeB5YxbusRsdQVPb', name: 'Radiohead' }],
      album: { name: 'OK Computer', imageUrl: 'https://i.scdn.co/image/big' },
      durationMs: 387_000,
    });
    expect(out.device).toEqual({ id: 'abc123', name: 'Kitchen speaker', type: 'Speaker' });
    expect(out.context).toEqual({ kind: 'playlist', id: '37i9dQZF1DXcBWIGoYBM5M' });
  });

  it('keeps a paused track, marked as paused rather than playing', () => {
    const out = fromSpotify({ is_playing: false, progress_ms: 90_000, item: item() });
    expect(out.playing).toBe(false);
    expect(out.paused).toBe(true);
    expect(out.track?.name).toBe('Paranoid Android');
    expect(out.progressMs).toBe(90_000);
  });

  it('copes with an answer that says nothing about the device or the context', () => {
    // "Currently playing", the endpoint used without the device permission.
    const out = fromSpotify({ is_playing: true, progress_ms: 5, item: item() });
    expect(out.device).toBeNull();
    expect(out.context).toBeNull();
  });

  it('says nothing is playing when there is no answer or no item', () => {
    expect(fromSpotify(null)).toEqual({ playing: false });
    expect(fromSpotify({})).toEqual({ playing: false });
    expect(fromSpotify({ is_playing: true, item: null })).toEqual({ playing: false });
  });

  it('leaves out podcasts and local files', () => {
    expect(fromSpotify({ is_playing: true, item: item({ type: 'episode' }) })).toEqual({ playing: false });
    expect(fromSpotify({ is_playing: true, currently_playing_type: 'episode', item: item() })).toEqual({ playing: false });
    expect(fromSpotify({ is_playing: true, item: item({ id: null }) })).toEqual({ playing: false });
  });

  it('recognises the DJ talking between songs: sound, but no track', () => {
    const out = fromSpotify({
      is_playing: true,
      progress_ms: 2581,
      currently_playing_type: 'track',
      item: null,
      context: { type: 'playlist', uri: SPOTIFY_DJ_URI },
    });
    expect(out.playing).toBe(false);
    expect(out.djTalking).toBe(true);
    expect(out.context).toEqual({ kind: 'dj', id: null });
  });

  it('names the DJ as what a song is playing from', () => {
    const out = fromSpotify({ is_playing: true, item: item(), context: { type: 'playlist', uri: SPOTIFY_DJ_URI } });
    expect(out.playing).toBe(true);
    expect(out.context).toEqual({ kind: 'dj', id: null });
  });

  it('sorts the other contexts: albums, artists, Liked Songs, anything else', () => {
    const from = (type: string, uri: string) => fromSpotify({ is_playing: true, item: item(), context: { type, uri } }).context;
    expect(from('album', 'spotify:album:6dVIqQ8qmQ5GBnJ9shOYGE')).toEqual({ kind: 'album', id: '6dVIqQ8qmQ5GBnJ9shOYGE' });
    expect(from('artist', 'spotify:artist:4Z8W4fKeB5YxbusRsdQVPb')).toEqual({ kind: 'artist', id: '4Z8W4fKeB5YxbusRsdQVPb' });
    expect(from('collection', 'spotify:user:someone:collection')).toEqual({ kind: 'liked', id: null });
    expect(from('show', 'spotify:show:5CfCWKI5pZ28U0uOzXkDHe')).toEqual({ kind: 'other', id: null });
  });

  it('drops artists with no name and tolerates missing artwork', () => {
    const out = fromSpotify({
      is_playing: true,
      item: item({ artists: [{ id: 'a', name: 'Low' }, { id: 'b' }], album: { name: 'Hey What' } }),
    });
    expect(out.track?.artists).toEqual([{ id: 'a', name: 'Low' }]);
    expect(out.track?.album.imageUrl).toBeNull();
  });
});

// ─── Between answers ────────────────────────────────────────────────────────

describe('positionAt', () => {
  const sample = { progressMs: 60_000, durationMs: 200_000, playing: true, at: 1_000_000, lagMs: 150 };

  it('moves on with the clock while playing, allowing for the answer’s age', () => {
    expect(positionAt(sample, 1_000_000)).toBe(60_150);
    expect(positionAt(sample, 1_004_000)).toBe(64_150);
  });

  it('stands still while paused', () => {
    expect(positionAt({ ...sample, playing: false }, 1_050_000)).toBe(60_000);
  });

  it('stops at the end of the track', () => {
    expect(positionAt(sample, 1_000_000 + 500_000)).toBe(200_000);
  });

  it('never runs backwards if the clock does', () => {
    expect(positionAt(sample, 999_000)).toBe(60_150);
  });

  it('is not capped when the length isn’t known', () => {
    expect(positionAt({ ...sample, durationMs: 0 }, 1_300_000)).toBe(360_150);
  });
});

// ─── When a play has finished ───────────────────────────────────────────────

const track = (id: string, name = id): NowPlayingTrack => ({
  id,
  name,
  artists: [{ id: 'artist', name: 'Artist' }],
  album: { name: 'Album', imageUrl: null },
  durationMs: 180_000,
});
const playing = (id: string, progressMs: number): NowPlayingResponse => ({ playing: true, track: track(id), progressMs });
const paused = (id: string, progressMs: number): NowPlayingResponse => ({
  playing: false,
  paused: true,
  track: track(id),
  progressMs,
});

/** Runs a sequence of answers through followPlay, five seconds apart, collecting what finished. */
function follow(answers: NowPlayingResponse[], start = 1_000_000) {
  let seen: SeenPlay | null = null;
  const finished: SeenPlay[] = [];
  answers.forEach((answer, i) => {
    const step = followPlay(seen, answer, start + i * 5000);
    seen = step.seen;
    if (step.finished) finished.push(step.finished);
  });
  return { seen: seen as SeenPlay | null, finished };
}

describe('followPlay', () => {
  it('finishes nothing while one track plays on', () => {
    const { seen, finished } = follow([playing('A', 1000), playing('A', 6000), playing('A', 11_000)]);
    expect(finished).toEqual([]);
    expect(seen?.progressMs).toBe(11_000);
    expect(seen?.lastSoundingAt).toBe(1_010_000);
  });

  it('finishes a track when the next one starts, with how far it had got', () => {
    const { seen, finished } = follow([playing('A', 170_000), playing('A', 175_000), playing('B', 800)]);
    expect(finished).toHaveLength(1);
    expect(finished[0]!.track.id).toBe('A');
    expect(finished[0]!.progressMs).toBe(175_000);
    expect(finished[0]!.lastSoundingAt).toBe(1_005_000);
    expect(seen?.track.id).toBe('B');
  });

  it('finishes a track when playback stops altogether', () => {
    const { seen, finished } = follow([playing('A', 60_000), { playing: false }]);
    expect(finished.map((f) => f.track.id)).toEqual(['A']);
    expect(seen).toBeNull();
  });

  it('does not treat a pause as the end of a play', () => {
    const { seen, finished } = follow([playing('A', 40_000), paused('A', 45_000), paused('A', 45_000)]);
    expect(finished).toEqual([]);
    expect(seen?.progressMs).toBe(45_000);
    // Last heard at the first answer, not when it was merely seen paused.
    expect(seen?.lastSoundingAt).toBe(1_000_000);
  });

  it('counts a track that was paused and resumed once, not twice', () => {
    const { finished } = follow([
      playing('A', 40_000),
      paused('A', 45_000),
      playing('A', 46_000),
      playing('A', 175_000),
      playing('B', 500),
    ]);
    expect(finished.map((f) => f.track.id)).toEqual(['A']);
    expect(finished[0]!.progressMs).toBe(175_000);
  });

  it('dates a play that ended on a pause to when it was last heard', () => {
    const { finished } = follow([playing('A', 50_000), paused('A', 52_000), paused('A', 52_000), playing('B', 100)]);
    expect(finished[0]!.lastSoundingAt).toBe(1_000_000);
    expect(worthRecording(finished[0]!)).toBe(true);
  });

  it('does not record a track it only ever saw paused', () => {
    const { finished } = follow([paused('A', 90_000), playing('B', 100)]);
    expect(finished).toHaveLength(1);
    expect(worthRecording(finished[0]!)).toBe(false);
    expect(worthRecording(null)).toBe(false);
  });

  it('changes nothing when Spotify could not be asked', () => {
    const { seen, finished } = follow([playing('A', 60_000), { playing: false, unknown: true }, playing('A', 70_000)]);
    expect(finished).toEqual([]);
    expect(seen?.progressMs).toBe(70_000);
  });

  it('ends the song before when the DJ starts talking', () => {
    const { finished } = follow([playing('A', 178_000), { playing: false, djTalking: true }, playing('B', 300)]);
    expect(finished.map((f) => f.track.id)).toEqual(['A']);
  });
});

// ─── Here, or elsewhere ─────────────────────────────────────────────────────

describe('pickView', () => {
  const NOW = 2_000_000;
  const base: ViewInput = {
    hereOpen: false,
    hereBusy: false,
    hereStoppedAt: 0,
    keepHere: false,
    elsewhere: null,
    elsewhereHidden: false,
    was: null,
  };
  const other = (over: Partial<NonNullable<ViewInput['elsewhere']>> = {}) => ({ playing: true, at: NOW, own: false, ...over });

  it('shows nothing when nothing is loaded anywhere', () => {
    expect(pickView(base)).toBeNull();
  });

  it('shows this page’s player when that is all there is', () => {
    expect(pickView({ ...base, hereOpen: true })).toBe('here');
    expect(pickView({ ...base, hereOpen: true, hereBusy: true })).toBe('here');
  });

  it('follows another device when nothing is playing here', () => {
    expect(pickView({ ...base, elsewhere: other() })).toBe('elsewhere');
    // The complaint this exists to fix: a paused track here, music elsewhere.
    expect(pickView({ ...base, hereOpen: true, was: 'here', elsewhere: other() })).toBe('elsewhere');
  });

  it('lets whatever is audible in this page win', () => {
    expect(pickView({ ...base, hereOpen: true, hereBusy: true, elsewhere: other(), was: 'elsewhere' })).toBe('here');
  });

  it('waits for Spotify to catch up after playback stops here', () => {
    const stopped = { ...base, hereOpen: true, was: 'here' as const, hereStoppedAt: NOW - 500 };
    // An answer from before the stop, or just after it, may be an echo of this page's own playback.
    expect(pickView({ ...stopped, elsewhere: other({ at: NOW - 2000 }) })).toBe('here');
    expect(pickView({ ...stopped, elsewhere: other({ at: NOW }) })).toBe('here');
    // Still playing once things have settled: it really is somewhere else.
    expect(pickView({ ...stopped, elsewhere: other({ at: NOW - 500 + SETTLE_MS + 1 }) })).toBe('elsewhere');
  });

  it('never mistakes this page’s own Spotify player for another device', () => {
    expect(pickView({ ...base, hereOpen: true, elsewhere: other({ own: true }) })).toBe('here');
    expect(pickView({ ...base, elsewhere: other({ own: true }), was: 'elsewhere' })).toBeNull();
  });

  it('stays away once the listener has dismissed the other device', () => {
    expect(pickView({ ...base, elsewhere: other(), elsewhereHidden: true })).toBeNull();
    expect(pickView({ ...base, hereOpen: true, elsewhere: other(), elsewhereHidden: true, was: 'elsewhere' })).toBe('here');
  });

  it('stays with this page’s queue when asked to', () => {
    expect(pickView({ ...base, hereOpen: true, keepHere: true, elsewhere: other(), was: 'here' })).toBe('here');
    // Asked from the other device's view: "your queue" has to actually go back.
    expect(pickView({ ...base, hereOpen: true, keepHere: true, elsewhere: other(), was: 'elsewhere' })).toBe('here');
  });

  it('ignores "stay with my queue" once there is no queue to stay with', () => {
    expect(pickView({ ...base, keepHere: true, elsewhere: other() })).toBe('elsewhere');
  });

  it('keeps showing the other device while it is merely paused', () => {
    expect(pickView({ ...base, elsewhere: other({ playing: false }), was: 'elsewhere' })).toBe('elsewhere');
    expect(pickView({ ...base, hereOpen: true, elsewhere: other({ playing: false }), was: 'elsewhere' })).toBe('elsewhere');
  });

  it('does not open for a device that was paused all along', () => {
    expect(pickView({ ...base, elsewhere: other({ playing: false }) })).toBeNull();
    expect(pickView({ ...base, hereOpen: true, elsewhere: other({ playing: false }), was: 'here' })).toBe('here');
  });

  it('goes back to this page’s queue, or away, when the other device has nothing on', () => {
    expect(pickView({ ...base, hereOpen: true, was: 'elsewhere' })).toBe('here');
    expect(pickView({ ...base, was: 'elsewhere' })).toBeNull();
  });
});

// ─── Saying where ───────────────────────────────────────────────────────────

describe('whereLabel', () => {
  it('says here or names the device', () => {
    expect(whereLabel('here', true, null)).toBe('Playing here');
    expect(whereLabel('here', false, null)).toBe('Paused here');
    expect(whereLabel('elsewhere', true, { name: 'Kitchen speaker' })).toBe('Playing on Kitchen speaker');
    expect(whereLabel('elsewhere', false, { name: 'Pixel 9' })).toBe('Paused on Pixel 9');
  });

  it('says "another device" when Spotify doesn’t name it', () => {
    expect(whereLabel('elsewhere', true, null)).toBe('Playing on another device');
    expect(whereLabel('elsewhere', true, { name: '' })).toBe('Playing on another device');
  });
});

describe('deviceKind', () => {
  it('sorts Spotify’s device types into a handful of pictures', () => {
    expect(deviceKind('Smartphone')).toBe('phone');
    expect(deviceKind('Tablet')).toBe('phone');
    expect(deviceKind('Computer')).toBe('computer');
    expect(deviceKind('Speaker')).toBe('speaker');
    expect(deviceKind('CastAudio')).toBe('speaker');
    expect(deviceKind('TV')).toBe('tv');
    expect(deviceKind('GameConsole')).toBe('tv');
    expect(deviceKind('Automobile')).toBe('car');
  });

  it('falls back for anything unknown or missing', () => {
    expect(deviceKind('Toaster')).toBe('other');
    expect(deviceKind('')).toBe('other');
    expect(deviceKind(null)).toBe('other');
  });
});

describe('contextSource', () => {
  const t = track('A');
  const mine = new Map([['pl1', 'Sunday papers']]);

  it('names the DJ and Liked Songs', () => {
    expect(contextSource({ kind: 'dj', id: null }, t)).toEqual({ label: 'Spotify DJ' });
    expect(contextSource({ kind: 'liked', id: null }, t)).toEqual({ label: 'Liked Songs', href: '/playlists/liked' });
  });

  it('names a playlist the listener made, and links to it', () => {
    expect(contextSource({ kind: 'playlist', id: 'pl1' }, t, mine)).toEqual({ label: 'Sunday papers', href: '/playlists/pl1' });
  });

  it('calls a playlist it can’t name just that', () => {
    expect(contextSource({ kind: 'playlist', id: 'someone-elses' }, t, mine)).toEqual({ label: 'a playlist' });
    expect(contextSource({ kind: 'playlist', id: 'pl1' }, t)).toEqual({ label: 'a playlist' });
  });

  it('uses the track’s own album or artist for those contexts', () => {
    expect(contextSource({ kind: 'album', id: 'x' }, t)).toEqual({ label: 'Album' });
    expect(contextSource({ kind: 'artist', id: 'x' }, t)).toEqual({ label: 'Artist' });
  });

  it('says nothing when there is nothing to say', () => {
    expect(contextSource(null, t)).toBeNull();
    expect(contextSource({ kind: 'other', id: null }, t)).toBeNull();
    expect(contextSource({ kind: 'album', id: 'x' }, { ...t, album: { name: '', imageUrl: null } })).toBeNull();
  });
});

// ─── Permissions ────────────────────────────────────────────────────────────

describe('the permission that names the device', () => {
  it('is asked for along with playback', () => {
    expect(hasDeviceScope(PLAYBACK_SCOPES.join(' '))).toBe(true);
  });

  it('is not needed for playback itself: connections made before it still play', () => {
    const earlier = 'user-read-recently-played streaming user-read-private user-modify-playback-state';
    expect(hasPlaybackScopes(earlier)).toBe(true);
    expect(hasDeviceScope(earlier)).toBe(false);
  });

  it('is absent from a plain connection', () => {
    expect(hasDeviceScope('user-read-recently-played user-read-currently-playing')).toBe(false);
    expect(hasDeviceScope(null)).toBe(false);
  });
});
