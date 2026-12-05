// SoundSage — in-page player: queue windowing, scopes, and preview matching
import { describe, it, expect } from 'vitest';
import { formatClock, hasPlaybackScopes, isSpotifyId, playbackWindow } from '@/lib/playback';
import { pickPreview, previewExpiry, titleKey, type PreviewCandidate } from '@/lib/preview-match';

const id = (n: number) => n.toString().padStart(22, '0');

describe('hasPlaybackScopes', () => {
  it('needs both the SDK scope and the scope that starts playback', () => {
    expect(hasPlaybackScopes('user-read-email streaming user-modify-playback-state')).toBe(true);
    expect(hasPlaybackScopes('user-read-email streaming')).toBe(false);
    expect(hasPlaybackScopes('user-modify-playback-state')).toBe(false);
  });

  it('treats a plain read-only connection, or none, as no playback', () => {
    expect(hasPlaybackScopes('user-read-recently-played user-read-currently-playing user-top-read')).toBe(false);
    expect(hasPlaybackScopes('')).toBe(false);
    expect(hasPlaybackScopes(null)).toBe(false);
    expect(hasPlaybackScopes(undefined)).toBe(false);
  });

  it('is not fooled by a scope that merely contains the word', () => {
    expect(hasPlaybackScopes('not-streaming user-modify-playback-state-x')).toBe(false);
  });
});

describe('isSpotifyId', () => {
  it('accepts 22-character base-62 ids only', () => {
    expect(isSpotifyId('4u7EnebtmKWzUH433cf5Qv')).toBe(true);
    expect(isSpotifyId('n:some-artist')).toBe(false);
    expect(isSpotifyId('4u7EnebtmKWzUH433cf5Q')).toBe(false);
    expect(isSpotifyId('')).toBe(false);
    expect(isSpotifyId(null)).toBe(false);
  });
});

describe('playbackWindow', () => {
  it('passes a short list through and keeps the starting position', () => {
    const ids = [id(1), id(2), id(3)];
    expect(playbackWindow(ids, 1)).toEqual({ ids, index: 1 });
  });

  it('drops ids Spotify cannot play and re-counts the position', () => {
    const ids = [id(1), 'import:abc', id(2), 'import:def', id(3)];
    expect(playbackWindow(ids, 2)).toEqual({ ids: [id(1), id(2), id(3)], index: 1 });
    expect(playbackWindow(ids, 4)).toEqual({ ids: [id(1), id(2), id(3)], index: 2 });
  });

  it('returns null when the chosen track itself is not a Spotify track', () => {
    expect(playbackWindow([id(1), 'import:abc'], 1)).toBeNull();
    expect(playbackWindow([], 0)).toBeNull();
  });

  it('windows a long list around the chosen track, never exceeding the cap', () => {
    const ids = Array.from({ length: 500 }, (_, i) => id(i));

    const middle = playbackWindow(ids, 250, 100)!;
    expect(middle.ids).toHaveLength(100);
    expect(middle.ids[middle.index]).toBe(id(250));
    // some of what came before, most of what comes after
    expect(middle.index).toBe(20);

    const first = playbackWindow(ids, 0, 100)!;
    expect(first.index).toBe(0);
    expect(first.ids[0]).toBe(id(0));

    const last = playbackWindow(ids, 499, 100)!;
    expect(last.ids).toHaveLength(100);
    expect(last.ids[last.index]).toBe(id(499));
    expect(last.index).toBe(99);
  });
});

describe('formatClock', () => {
  it('writes minutes and zero-padded seconds', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(29_999)).toBe('0:29');
    expect(formatClock(187_000)).toBe('3:07');
    expect(formatClock(3_600_000)).toBe('60:00');
  });

  it('never shows a negative or nonsense time', () => {
    expect(formatClock(-5)).toBe('0:00');
    expect(formatClock(NaN)).toBe('0:00');
    expect(formatClock(Infinity)).toBe('0:00');
  });
});

describe('titleKey', () => {
  it('reduces different renderings of a title to the same key', () => {
    expect(titleKey('Bohemian Rhapsody - Remastered 2011')).toBe('bohemian rhapsody');
    expect(titleKey('Bohemian Rhapsody (Remastered 2011)')).toBe('bohemian rhapsody');
    expect(titleKey('BOHEMIAN RHAPSODY')).toBe('bohemian rhapsody');
    expect(titleKey('Déjà Vu')).toBe('deja vu');
  });
});

describe('pickPreview', () => {
  const clip = (over: Partial<PreviewCandidate>): PreviewCandidate => ({
    title: 'Bohemian Rhapsody',
    artist: 'Queen',
    durationMs: 354_000,
    previewUrl: 'https://cdn.example/clip.mp3',
    link: null,
    ...over,
  });
  const target = { name: 'Bohemian Rhapsody - Remastered 2011', artists: ['Queen'], durationMs: 354_320 };

  it('matches the same song by the same artist despite version suffixes', () => {
    const hit = pickPreview(target, [clip({ title: 'Bohemian Rhapsody (Remastered 2011)', ref: 'a' })]);
    expect(hit?.ref).toBe('a');
  });

  it('prefers the version whose length matches over a live cut', () => {
    const hit = pickPreview(target, [
      clip({ title: 'Bohemian Rhapsody (Live Aid)', durationMs: 148_000, ref: 'live' }),
      clip({ title: 'Bohemian Rhapsody', durationMs: 354_000, ref: 'studio' }),
    ]);
    expect(hit?.ref).toBe('studio');
  });

  it('skips results with no clip, however well they match', () => {
    const hit = pickPreview(target, [
      clip({ previewUrl: '', ref: 'silent' }),
      clip({ durationMs: 300_000, ref: 'has-clip' }),
    ]);
    expect(hit?.ref).toBe('has-clip');
  });

  it('refuses a different song or a different artist', () => {
    expect(pickPreview(target, [clip({ title: 'Somebody to Love' })])).toBeNull();
    expect(pickPreview(target, [clip({ artist: 'Panic! At The Disco' })])).toBeNull();
    expect(pickPreview(target, [])).toBeNull();
  });

  it('accepts a collaboration credit that contains the artist as a whole word', () => {
    const duet = { name: 'Under Pressure', artists: ['Queen', 'David Bowie'], durationMs: 248_000 };
    expect(pickPreview(duet, [clip({ title: 'Under Pressure', artist: 'Queen & David Bowie' })])).not.toBeNull();
    // …but not an unrelated artist whose name merely starts the same way
    const low = { name: 'Lullaby', artists: ['Low'], durationMs: null };
    expect(pickPreview(low, [clip({ title: 'Lullaby', artist: 'Lower Dens' })])).toBeNull();
  });

  it('matches any credited artist, not just the first', () => {
    const feature = { name: 'Song', artists: ['Main Artist', 'Guest'], durationMs: null };
    expect(pickPreview(feature, [clip({ title: 'Song', artist: 'Guest' })])).not.toBeNull();
  });

  it('gives up on a title that normalises to nothing', () => {
    expect(pickPreview({ name: '…', artists: ['X'], durationMs: null }, [clip({ title: '…', artist: 'X' })])).toBeNull();
  });
});

describe('previewExpiry', () => {
  it('reads the expiry out of a signed Deezer clip URL', () => {
    const url =
      'https://cdnt-preview.dzcdn.net/api/1/1/5/f/9/0/abc.mp3?hdnea=exp=1796454957~acl=/api/1/1/5/f/9/0/abc.mp3*~data=user_id=0,application_id=42~hmac=d958';
    expect(previewExpiry(url)).toBe(1796454957 * 1000);
  });

  it('returns null for URLs that do not expire', () => {
    expect(previewExpiry('https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/x/mzaf_975.plus.aac.p.m4a')).toBeNull();
    expect(previewExpiry('https://cdn.example/clip.mp3?index=12')).toBeNull();
  });
});
