// SoundSage — the Listen page and Now Playing panel: the pure parts.
// Mapping Spotify's library responses, parsing and matching lyrics, choosing
// suggestions, reading credits, and finding a sleeve's colour.
import { describe, it, expect } from 'vitest';
import {
  formatDuration,
  hasLibraryScope,
  hasPlaylistScopes,
  seededRandom,
  shuffled,
} from '@/lib/playback';
import {
  pageFromEntries,
  plainDescription,
  playlistFromSpotify,
  trackFromSpotify,
  tracksFromAlbum,
  type SpTrack,
} from '@/lib/library-map';
import {
  activeLineIndex,
  parseLrc,
  pickLyrics,
  plainToLines,
  type LyricsCandidate,
} from '@/lib/lyrics-parse';
import {
  daypart,
  hourName,
  longAgo,
  rotate,
  spreadByArtist,
  tracksBy,
  unheardAlbums,
  yearOf,
  type CandidateAlbum,
} from '@/lib/recommend-core';
import { copyrightLine, creditsFromRecording, pickRecording } from '@/lib/credits-parse';
import { tintFromPixels, tintVariables } from '@/lib/artwork-tint';
import { namesFromListenBrainz } from '@/lib/similar-artists';
import { demoPlaylistSummary, demoPlaylistTracks, demoPlaylists } from '@/lib/demo/playlists';
import catalog from '@/lib/demo/catalog.json';

const id = (n: number) => n.toString().padStart(22, '0');

const spTrack = (n: number, over: Partial<SpTrack> = {}): SpTrack => ({
  id: id(n),
  name: `Song ${n}`,
  type: 'track',
  duration_ms: 200_000 + n,
  artists: [{ id: id(900 + n), name: `Artist ${n}` }],
  album: {
    id: id(500 + n),
    name: `Album ${n}`,
    images: [
      { url: 'https://i.scdn.co/image/small', width: 64 },
      { url: 'https://i.scdn.co/image/large', width: 640 },
    ],
  },
  ...over,
});

// ─── Permissions and small helpers ──────────────────────────────────────────

describe('playlist and library permissions', () => {
  it('recognises a connection that may read playlists', () => {
    expect(hasPlaylistScopes('user-top-read playlist-read-private playlist-read-collaborative')).toBe(true);
    expect(hasPlaylistScopes('user-top-read user-library-read')).toBe(false);
    // the collaborative scope alone doesn't open the listener's own playlists
    expect(hasPlaylistScopes('playlist-read-collaborative')).toBe(false);
    expect(hasPlaylistScopes(null)).toBe(false);
  });

  it('recognises a connection that may read Liked Songs', () => {
    expect(hasLibraryScope('user-library-read user-top-read')).toBe(true);
    expect(hasLibraryScope('user-library-modify')).toBe(false);
    expect(hasLibraryScope(undefined)).toBe(false);
  });
});

describe('shuffled / seededRandom', () => {
  const items = Array.from({ length: 40 }, (_, i) => i);

  it('returns every item exactly once and leaves the original alone', () => {
    const out = shuffled(items);
    expect(out).toHaveLength(items.length);
    expect([...out].sort((a, b) => a - b)).toEqual(items);
    expect(items[0]).toBe(0);
    expect(items[39]).toBe(39);
  });

  it('gives the same order for the same seed, and a different one for another', () => {
    const a = shuffled(items, seededRandom('user:2026-12-05'));
    const b = shuffled(items, seededRandom('user:2026-12-05'));
    const c = shuffled(items, seededRandom('user:2026-12-06'));
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a).not.toEqual(items);
  });

  it('draws numbers in [0, 1)', () => {
    const random = seededRandom('x');
    for (let i = 0; i < 500; i++) {
      const n = random();
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
    }
  });
});

describe('formatDuration', () => {
  it('writes minutes, then hours and minutes', () => {
    expect(formatDuration(0)).toBe('0 min');
    expect(formatDuration(47 * 60_000)).toBe('47 min');
    expect(formatDuration(60 * 60_000)).toBe('1 h');
    expect(formatDuration(227 * 60_000)).toBe('3 h 47 min');
    expect(formatDuration(NaN)).toBe('0 min');
  });
});

// ─── Spotify library mapping ────────────────────────────────────────────────

describe('trackFromSpotify', () => {
  it('keeps what the catalogue stores, with the largest artwork', () => {
    expect(trackFromSpotify(spTrack(1))).toEqual({
      id: id(1),
      name: 'Song 1',
      artistNames: ['Artist 1'],
      artistIds: [id(901)],
      albumName: 'Album 1',
      albumId: id(501),
      imageUrl: 'https://i.scdn.co/image/large',
      durationMs: 200_001,
    });
  });

  it('refuses what cannot be played here', () => {
    expect(trackFromSpotify(null)).toBeNull();
    expect(trackFromSpotify(spTrack(1, { type: 'episode' }))).toBeNull();
    // the older, track-shaped way Spotify describes a podcast episode
    expect(trackFromSpotify(spTrack(1, { episode: true }))).toBeNull();
    expect(trackFromSpotify(spTrack(1, { is_local: true }))).toBeNull();
    expect(trackFromSpotify(spTrack(1, { id: null }))).toBeNull();
    expect(trackFromSpotify(spTrack(1, { id: 'spotify:local:x' }))).toBeNull();
  });

  it('keeps artist names and ids in step when an id is missing', () => {
    const t = trackFromSpotify(
      spTrack(1, { artists: [{ id: id(7), name: 'Known' }, { id: null, name: 'Nameless Id' }] })
    )!;
    expect(t.artistNames).toEqual(['Known', 'Nameless Id']);
    expect(t.artistIds).toEqual([id(7), '']);
  });
});

describe('playlistFromSpotify', () => {
  const base = {
    id: id(42),
    name: '  Late drives ',
    description: 'For the &quot;long way&quot; home &amp; <a href="x">back</a>',
    images: [{ url: 'https://mosaic.scdn.co/640/abc', width: 640 }],
    owner: { id: 'me', display_name: 'Me' },
    external_urls: { spotify: 'https://open.spotify.com/playlist/x' },
  };

  it('reads the track count under either of Spotify’s names for it', () => {
    expect(playlistFromSpotify({ ...base, items: { total: 31 } }, 'me')?.trackCount).toBe(31);
    expect(playlistFromSpotify({ ...base, tracks: { total: 12 } }, 'me')?.trackCount).toBe(12);
    // the current name wins when both are present
    expect(playlistFromSpotify({ ...base, items: { total: 31 }, tracks: { total: 12 } }, 'me')?.trackCount).toBe(31);
    expect(playlistFromSpotify(base, 'me')?.trackCount).toBeNull();
  });

  it('tidies the name and the HTML-escaped description', () => {
    const p = playlistFromSpotify(base, 'me')!;
    expect(p.name).toBe('Late drives');
    expect(p.description).toBe('For the "long way" home & back');
    expect(p.imageUrl).toBe('https://mosaic.scdn.co/640/abc');
    expect(p.kind).toBe('playlist');
  });

  it('can only open playlists the listener made or co-edits', () => {
    expect(playlistFromSpotify(base, 'me')?.openable).toBe(true);
    expect(playlistFromSpotify(base, 'someone-else')?.openable).toBe(false);
    expect(playlistFromSpotify({ ...base, collaborative: true }, 'someone-else')?.openable).toBe(true);
    expect(playlistFromSpotify(base, null)?.openable).toBe(false);
  });

  it('skips entries Spotify sends as null or without a usable id', () => {
    expect(playlistFromSpotify(null, 'me')).toBeNull();
    expect(playlistFromSpotify({ ...base, id: 'not-an-id' }, 'me')).toBeNull();
  });

  it('names a nameless playlist', () => {
    expect(playlistFromSpotify({ ...base, name: '' }, 'me')?.name).toBe('Untitled playlist');
  });

  it('only ever links to Spotify', () => {
    expect(playlistFromSpotify(base, 'me')?.spotifyUrl).toBe('https://open.spotify.com/playlist/x');
    const odd = playlistFromSpotify({ ...base, external_urls: { spotify: 'javascript:alert(1)' } }, 'me');
    expect(odd?.spotifyUrl).toBe(`https://open.spotify.com/playlist/${id(42)}`);
    const none = playlistFromSpotify({ ...base, external_urls: null }, 'me');
    expect(none?.spotifyUrl).toBe(`https://open.spotify.com/playlist/${id(42)}`);
  });
});

describe('plainDescription', () => {
  it('returns null for nothing', () => {
    expect(plainDescription('')).toBeNull();
    expect(plainDescription('   ')).toBeNull();
    expect(plainDescription(null)).toBeNull();
  });
});

describe('pageFromEntries', () => {
  it('reads the track under the current key (`item`) and the old one (`track`)', () => {
    const current = pageFromEntries(
      { items: [{ added_at: '2026-11-03T10:00:00Z', item: spTrack(1) }], total: 1, offset: 0 },
      0
    );
    const old = pageFromEntries(
      { items: [{ added_at: '2026-11-03T10:00:00Z', track: spTrack(1) }], total: 1, offset: 0 },
      0
    );
    expect(current.page.tracks).toHaveLength(1);
    expect(old.page.tracks).toEqual(current.page.tracks);
    expect(current.page.tracks[0]).toMatchObject({
      id: id(1),
      name: 'Song 1',
      artist: 'Artist 1',
      addedAt: '2026-11-03T10:00:00Z',
    });
    expect(current.writes[0]?.id).toBe(id(1));
  });

  it('counts what it had to leave out', () => {
    const { page } = pageFromEntries(
      {
        items: [
          { item: spTrack(1) },
          { is_local: true, item: spTrack(2, { id: null }) },
          { item: spTrack(3, { type: 'episode' }) },
          { item: null },
          null,
          { item: spTrack(4) },
        ],
        total: 6,
        offset: 0,
      },
      0
    );
    expect(page.tracks.map((t) => t.id)).toEqual([id(1), id(4)]);
    expect(page.skipped).toBe(4);
    expect(page.next).toBeNull();
  });

  it('says where the next page starts, and stops at the end', () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({ item: spTrack(i + 1) }));
    expect(pageFromEntries({ items: fifty, total: 120, offset: 0 }, 0).page.next).toBe(50);
    expect(pageFromEntries({ items: fifty, total: 120, offset: 50 }, 50).page.next).toBe(100);
    expect(pageFromEntries({ items: fifty.slice(0, 20), total: 120, offset: 100 }, 100).page.next).toBeNull();
    // An empty page ends the paging even when the total claims there is more.
    expect(pageFromEntries({ items: [], total: 120, offset: 100 }, 100).page.next).toBeNull();
  });

  it('copes with a response that has no paging fields at all', () => {
    const { page } = pageFromEntries({ items: [{ item: spTrack(1) }] }, 30);
    expect(page.total).toBe(31);
    expect(page.next).toBeNull();
    expect(pageFromEntries(null, 0).page).toEqual({ tracks: [], total: 0, next: null, skipped: 0 });
  });
});

describe('tracksFromAlbum', () => {
  it('gives the album’s tracks the album’s own name and artwork', () => {
    const bare = (n: number): SpTrack => ({ id: id(n), name: `Track ${n}`, duration_ms: 1000 * n, artists: [{ id: id(9), name: 'Band' }] });
    const tracks = tracksFromAlbum({
      id: id(77),
      name: 'The Record',
      images: [{ url: 'https://i.scdn.co/image/cover', width: 640 }],
      tracks: { items: [bare(1), bare(2), null] },
    });
    expect(tracks).toHaveLength(2);
    expect(tracks[0]).toMatchObject({
      id: id(1),
      albumId: id(77),
      albumName: 'The Record',
      imageUrl: 'https://i.scdn.co/image/cover',
    });
    expect(tracksFromAlbum(null)).toEqual([]);
  });
});

// ─── Lyrics ─────────────────────────────────────────────────────────────────

describe('parseLrc', () => {
  it('reads times and words, in order', () => {
    const lines = parseLrc('[00:12.50] first made-up line\n[00:05.00] an earlier line\n[01:02.07]the third');
    expect(lines).toEqual([
      { t: 5_000, text: 'an earlier line' },
      { t: 12_500, text: 'first made-up line' },
      { t: 62_070, text: 'the third' },
    ]);
  });

  it('repeats a line tagged with several times', () => {
    const lines = parseLrc('[00:10.00][00:40.00] the refrain\n[00:20.00] a verse');
    expect(lines.map((l) => [l.t, l.text])).toEqual([
      [10_000, 'the refrain'],
      [20_000, 'a verse'],
      [40_000, 'the refrain'],
    ]);
  });

  it('ignores headers, keeps pauses, and trims the ends', () => {
    const lines = parseLrc(
      ['[ar: Some Artist]', '[ti: Some Title]', '[00:01.00]', '[00:04.00] words', '[00:08.00]', '[00:09.00]', '[00:12.00] more words', '[00:20.00]'].join('\n')
    );
    // The leading pause and the trailing one go; the two in the middle become one.
    expect(lines).toEqual([
      { t: 4_000, text: 'words' },
      { t: 8_000, text: '' },
      { t: 12_000, text: 'more words' },
    ]);
  });

  it('understands whole seconds, short fractions and word-level tags', () => {
    expect(parseLrc('[00:07] a')[0]!.t).toBe(7_000);
    expect(parseLrc('[00:07.5] a')[0]!.t).toBe(7_500);
    expect(parseLrc('[00:07.250] a')[0]!.t).toBe(7_250);
    expect(parseLrc('[00:07.00] <00:07.00>one <00:07.40>two')[0]!.text).toBe('one two');
  });

  it('applies an offset tag (positive means earlier)', () => {
    expect(parseLrc('[offset:+500]\n[00:10.00] a')[0]!.t).toBe(9_500);
    expect(parseLrc('[offset:-500]\n[00:10.00] a')[0]!.t).toBe(10_500);
  });

  it('returns nothing for text with no times in it', () => {
    expect(parseLrc('just some words\nand some more')).toEqual([]);
    expect(parseLrc('')).toEqual([]);
  });
});

describe('plainToLines', () => {
  it('keeps one pause between verses', () => {
    expect(plainToLines('one\ntwo\n\n\nthree\n\n')).toEqual([
      { t: null, text: 'one' },
      { t: null, text: 'two' },
      { t: null, text: '' },
      { t: null, text: 'three' },
    ]);
  });
});

describe('activeLineIndex', () => {
  const lines = [
    { t: 5_000, text: 'a' },
    { t: 10_000, text: 'b' },
    { t: 10_000, text: 'c' },
    { t: 30_000, text: 'd' },
  ];

  it('is the last line to have started', () => {
    expect(activeLineIndex(lines, 0)).toBe(-1);
    expect(activeLineIndex(lines, 4_999)).toBe(-1);
    expect(activeLineIndex(lines, 5_000)).toBe(0);
    expect(activeLineIndex(lines, 9_999)).toBe(0);
    // two lines at the same instant: the later one is current
    expect(activeLineIndex(lines, 10_000)).toBe(2);
    expect(activeLineIndex(lines, 29_999)).toBe(2);
    expect(activeLineIndex(lines, 600_000)).toBe(3);
    expect(activeLineIndex([], 1000)).toBe(-1);
  });
});

describe('pickLyrics', () => {
  const target = { name: 'Paper Lanterns - 2019 Remaster', artists: ['The Example Band'], durationMs: 240_000 };
  const entry = (over: Partial<LyricsCandidate>): LyricsCandidate => ({
    trackName: 'Paper Lanterns',
    artistName: 'The Example Band',
    durationMs: 240_000,
    instrumental: false,
    plain: 'made-up words',
    synced: '[00:10.00] made-up words',
    ...over,
  });

  it('trusts timings only from a version of the same length', () => {
    expect(pickLyrics(target, [entry({ durationMs: 241_500 })])?.useSynced).toBe(true);
    // A live cut: right words, wrong timings.
    const live = pickLyrics(target, [entry({ durationMs: 300_000 })]);
    expect(live).not.toBeNull();
    expect(live?.useSynced).toBe(false);
  });

  it('prefers the version that matches in length', () => {
    const pick = pickLyrics(target, [
      entry({ durationMs: 198_000, plain: 'radio edit' }),
      entry({ durationMs: 240_400, plain: 'album version' }),
    ]);
    expect(pick?.candidate.plain).toBe('album version');
  });

  it('prefers timed lyrics over plain ones for the same version', () => {
    const pick = pickLyrics(target, [entry({ synced: null, plain: 'plain only' }), entry({ plain: 'has timings' })]);
    expect(pick?.candidate.plain).toBe('has timings');
    expect(pick?.useSynced).toBe(true);
  });

  it('refuses another song or another artist', () => {
    expect(pickLyrics(target, [entry({ trackName: 'Paper Planes' })])).toBeNull();
    expect(pickLyrics(target, [entry({ artistName: 'A Different Band' })])).toBeNull();
    expect(pickLyrics(target, [])).toBeNull();
  });

  it('accepts "instrumental" for the same version, not for a different cut', () => {
    const silent = { instrumental: true, plain: null, synced: null };
    expect(pickLyrics(target, [entry(silent)])?.candidate.instrumental).toBe(true);
    expect(pickLyrics(target, [entry({ ...silent, durationMs: 90_000 })])).toBeNull();
  });

  it('skips an entry with no words that isn’t marked instrumental', () => {
    expect(pickLyrics(target, [entry({ plain: '  ', synced: null })])).toBeNull();
  });
});

// ─── Suggestions ────────────────────────────────────────────────────────────

describe('hourName / daypart', () => {
  it('names hours the way a clock face does', () => {
    expect(hourName(0)).toBe('12 AM');
    expect(hourName(9)).toBe('9 AM');
    expect(hourName(12)).toBe('12 PM');
    expect(hourName(21)).toBe('9 PM');
    expect(hourName(24)).toBe('12 AM');
  });

  it('splits the day into four', () => {
    expect(daypart(7)).toBe('morning');
    expect(daypart(13)).toBe('afternoon');
    expect(daypart(19)).toBe('evening');
    expect(daypart(23)).toBe('late-night');
    expect(daypart(3)).toBe('late-night');
  });
});

describe('spreadByArtist', () => {
  it('caps each artist without reordering', () => {
    const list = [
      { artist: 'A', n: 1 },
      { artist: 'A, Guest', n: 2 },
      { artist: 'B', n: 3 },
      { artist: 'a', n: 4 },
      { artist: 'C', n: 5 },
    ];
    // "A, Guest" and "a" are the same lead artist as "A".
    expect(spreadByArtist(list, 2).map((x) => x.n)).toEqual([1, 2, 3, 5]);
    expect(spreadByArtist(list, 1).map((x) => x.n)).toEqual([1, 3, 5]);
  });
});

describe('rotate', () => {
  const ranked = Array.from({ length: 60 }, (_, i) => i);

  it('picks from the top of the list only, and holds steady for a seed', () => {
    const today = rotate(ranked, 20, 8, 'u:2026-12-05');
    expect(today).toHaveLength(8);
    expect(today.every((n) => n < 20)).toBe(true);
    expect(new Set(today).size).toBe(8);
    expect(rotate(ranked, 20, 8, 'u:2026-12-05')).toEqual(today);
    expect(rotate(ranked, 20, 8, 'u:2026-12-06')).not.toEqual(today);
  });

  it('returns what there is when the list is short', () => {
    expect(rotate([1, 2, 3], 20, 8, 's').sort()).toEqual([1, 2, 3]);
  });
});

describe('unheardAlbums', () => {
  const album = (n: number, name: string, over: Partial<CandidateAlbum> = {}): CandidateAlbum => ({
    id: id(n),
    name,
    artist: 'Band',
    imageUrl: null,
    albumType: 'album',
    releaseDate: '2010-01-01',
    totalTracks: 10,
    ...over,
  });
  const titles = (list: CandidateAlbum[]) => list.map((a) => a.name);

  it('leaves out albums already played, by id or by title', () => {
    const out = unheardAlbums(
      [album(1, 'First Light'), album(2, 'Second Wind'), album(3, 'Third Rail')],
      new Set([id(1)]),
      new Set(['second wind'])
    );
    expect(titles(out)).toEqual(['Third Rail']);
  });

  it('treats a deluxe edition or remaster of a played album as played', () => {
    const out = unheardAlbums(
      [
        album(1, 'Night Garden (Deluxe Edition)'),
        album(2, 'Night Garden Anniversary Box 2001 2021'),
        album(3, 'Night Gardening'),
      ],
      new Set(),
      new Set(['night garden'])
    );
    // "Night Gardening" is a different record that merely starts the same way.
    expect(titles(out)).toEqual(['Night Gardening']);
  });

  it('skips live sets, remix collections, singles and EPs', () => {
    const out = unheardAlbums(
      [
        album(1, 'Live at the Hall'),
        album(2, 'The Remixes'),
        album(3, 'A Single', { albumType: 'single' }),
        album(4, 'Short One', { totalTracks: 3 }),
        album(5, 'The Proper Album'),
      ],
      new Set(),
      new Set()
    );
    expect(titles(out)).toEqual(['The Proper Album']);
  });

  it('offers a record once even if the catalogue lists it twice', () => {
    const out = unheardAlbums([album(1, 'Twice'), album(2, 'Twice (Remastered)')], new Set(), new Set());
    expect(out).toHaveLength(1);
  });
});

describe('yearOf / longAgo', () => {
  it('takes the year from a date of any precision', () => {
    expect(yearOf('1997-05-28')).toBe('1997');
    expect(yearOf('2003')).toBe('2003');
    expect(yearOf(null)).toBeNull();
    expect(yearOf('soon')).toBeNull();
  });

  it('names the month, adding the year once it is over a year back', () => {
    const now = new Date('2026-12-05T12:00:00Z');
    expect(longAgo(new Date('2026-08-14T00:00:00Z'), now)).toBe('last heard in August');
    expect(longAgo(new Date('2025-12-20T00:00:00Z'), now)).toBe('last heard in December 2025');
    expect(longAgo(new Date('2025-07-02T00:00:00Z'), now)).toBe('last heard in July 2025');
  });
});

describe('tracksBy', () => {
  const t = (name: string, ...artistNames: string[]) => ({ name, artistNames });

  it('keeps only tracks led by that artist, one per song', () => {
    const results = [
      t('Lullaby', 'Low'),
      t('Lullaby - Live', 'Low'),
      t('Something', 'Lower Dens'),
      t('Guest Spot', 'Someone', 'Low'),
      t('Sunflower', 'Low'),
      t('Third', 'Low'),
    ];
    expect(tracksBy('Low', results, 2).map((x) => x.name)).toEqual(['Lullaby', 'Sunflower']);
    expect(tracksBy('LOW', results, 5).map((x) => x.name)).toEqual(['Lullaby', 'Sunflower', 'Third']);
    expect(tracksBy('', results, 2)).toEqual([]);
  });
});

describe('namesFromListenBrainz', () => {
  it('reads the ranked list, dropping the artist asked about and repeats', () => {
    const body = [{ name: 'Mitski' }, { name: 'The Seed' }, { name: 'Alvvays' }, { name: 'mitski' }, { name: '' }, {}];
    expect(namesFromListenBrainz(body, 'the seed')).toEqual(['Mitski', 'Alvvays']);
  });

  it('reads the "radio" answer, which maps each similar artist to recordings', () => {
    const body = {
      'mbid-1': [{ similar_artist_name: 'Big Thief', recording_mbid: 'r1' }],
      'mbid-2': [{ similar_artist_name: 'The Seed', recording_mbid: 'r2' }],
      'mbid-3': [],
      'mbid-4': [{ similar_artist_name: 'Snail Mail', recording_mbid: 'r4' }],
    };
    expect(namesFromListenBrainz(body, 'The Seed')).toEqual(['Big Thief', 'Snail Mail']);
  });

  it('makes nothing of an answer it doesn’t recognise', () => {
    expect(namesFromListenBrainz(null, 'x')).toEqual([]);
    expect(namesFromListenBrainz('busy', 'x')).toEqual([]);
    expect(namesFromListenBrainz([1, 'two', null], 'x')).toEqual([]);
  });
});

// ─── Credits ────────────────────────────────────────────────────────────────

describe('creditsFromRecording', () => {
  const rel = (type: string, name: string, attributes: string[] = []) => ({ type, attributes, artist: { name } });

  it('groups people the way a sleeve does', () => {
    const groups = creditsFromRecording({
      id: 'rec',
      relations: [
        rel('producer', 'Pat Producer'),
        rel('vocal', 'Sam Singer'),
        rel('instrument', 'Sam Singer', ['guitar']),
        rel('instrument', 'Dee Drummer', ['drums (drum set)']),
        rel('vocal', 'Bea Backer', ['background vocals']),
        rel('mix', 'Mo Mixer'),
        rel('engineer', 'Al Assistant', ['assistant']),
        {
          type: 'performance',
          work: { title: 'The Song', relations: [rel('composer', 'Wren Writer'), rel('lyricist', 'Sam Singer'), rel('publisher', 'A Company')] },
        },
      ],
    });
    expect(groups).toEqual([
      { role: 'Written by', people: [{ name: 'Wren Writer' }, { name: 'Sam Singer' }] },
      { role: 'Produced by', people: [{ name: 'Pat Producer' }] },
      {
        role: 'Performed by',
        people: [
          { name: 'Sam Singer', detail: 'vocals, guitar' },
          { name: 'Dee Drummer', detail: 'drums' },
          { name: 'Bea Backer', detail: 'background vocals' },
        ],
      },
      {
        role: 'Recorded and mixed by',
        people: [
          { name: 'Mo Mixer', detail: 'mixing' },
          { name: 'Al Assistant', detail: 'assistant engineer' },
        ],
      },
    ]);
  });

  it('uses the name as credited on the release when there is one', () => {
    const groups = creditsFromRecording({
      relations: [{ type: 'producer', 'target-credit': 'P. Producer', artist: { name: 'Pat Producer' } }],
    });
    expect(groups[0]?.people[0]?.name).toBe('P. Producer');
  });

  it('is empty when the catalogue holds no credits', () => {
    expect(creditsFromRecording({ id: 'rec', relations: [] })).toEqual([]);
    expect(creditsFromRecording(null)).toEqual([]);
    // relationships that aren't credits (a link to a video, say) don't count
    expect(creditsFromRecording({ relations: [{ type: 'music video' }] })).toEqual([]);
  });
});

describe('pickRecording', () => {
  it('takes the recording closest in length', () => {
    const recs = [
      { id: 'edit', length: 181_000 },
      { id: 'album', length: 299_000 },
    ];
    expect(pickRecording(recs, 299_266)?.id).toBe('album');
    expect(pickRecording(recs, null)?.id).toBe('edit');
    expect(pickRecording([], 1000)).toBeNull();
  });
});

describe('copyrightLine', () => {
  it('prefers the recording’s own (℗) line and writes it with its symbol', () => {
    expect(
      copyrightLine([
        { type: 'C', text: '1997 Some Label Ltd' },
        { type: 'P', text: '1997 Some Label Ltd' },
      ])
    ).toBe('℗ 1997 Some Label Ltd');
    expect(copyrightLine([{ type: 'C', text: '(C) 2020 Another Label' }])).toBe('© 2020 Another Label');
    expect(copyrightLine([{ type: 'P', text: '℗ 2023 Third Label' }])).toBe('℗ 2023 Third Label');
  });

  it('returns null when there is nothing to print', () => {
    expect(copyrightLine([])).toBeNull();
    expect(copyrightLine(null)).toBeNull();
    expect(copyrightLine([{ type: 'P', text: '   ' }])).toBeNull();
  });
});

// ─── Sleeve colour ──────────────────────────────────────────────────────────

describe('tintFromPixels', () => {
  const pixels = (...runs: [number, [number, number, number, number?]][]) => {
    const out: number[] = [];
    for (const [count, [r, g, b, a = 255]] of runs) {
      for (let i = 0; i < count; i++) out.push(r, g, b, a);
    }
    return out;
  };

  it('finds the colour of a plain sleeve', () => {
    const green = tintFromPixels(pixels([100, [40, 120, 60]]))!;
    expect(green.h).toBeGreaterThan(125);
    expect(green.h).toBeLessThan(140);
    expect(green.s).toBeGreaterThan(40);

    const red = tintFromPixels(pixels([100, [200, 30, 30]]))!;
    expect(red.h === 0 || red.h > 355 || red.h < 5).toBe(true);
  });

  it('picks the vivid colour over a larger area of near-grey', () => {
    // Mostly off-white paper with a band of strong blue.
    const tint = tintFromPixels(pixels([300, [236, 234, 228]], [60, [20, 60, 200]]))!;
    expect(tint.h).toBeGreaterThan(215);
    expect(tint.h).toBeLessThan(235);
    expect(tint.s).toBeGreaterThan(50);
  });

  it('does not average two colours into a third that isn’t on the sleeve', () => {
    // Red and blue in near-equal parts: the answer must be one of them, not purple.
    const tint = tintFromPixels(pixels([110, [210, 30, 30]], [100, [30, 40, 210]]))!;
    const isRed = tint.h < 15 || tint.h > 345;
    const isBlue = tint.h > 220 && tint.h < 245;
    expect(isRed || isBlue).toBe(true);
  });

  it('keeps a red that straddles the 0° / 360° seam together', () => {
    const tint = tintFromPixels(pixels([50, [220, 30, 50]], [50, [220, 50, 30]]))!;
    expect(tint.h < 12 || tint.h > 348).toBe(true);
  });

  it('stays neutral for a black-and-white sleeve', () => {
    const tint = tintFromPixels(pixels([80, [20, 20, 20]], [80, [230, 230, 230]], [2, [200, 40, 40]]))!;
    expect(tint.s).toBe(0);
  });

  it('ignores transparent pixels, and returns null when there are no others', () => {
    expect(tintFromPixels(pixels([50, [255, 0, 0, 0]]))).toBeNull();
    expect(tintFromPixels([])).toBeNull();
    const tint = tintFromPixels(pixels([50, [255, 0, 0, 0]], [50, [30, 160, 60]]))!;
    expect(tint.h).toBeGreaterThan(100);
    expect(tint.h).toBeLessThan(150);
  });
});

describe('tintVariables', () => {
  it('keeps the card dark enough for pale text, whatever the sleeve', () => {
    const neon = tintVariables({ h: 60, s: 100, l: 50 });
    expect(neon['--np-card']).toBe('hsl(60 58% 21%)');
    const pastel = tintVariables({ h: 200, s: 12, l: 80 });
    expect(pastel['--np-card']).toBe('hsl(200 24% 21%)');
  });

  it('stays grey for a grey sleeve and empty when there is no colour to use', () => {
    expect(tintVariables({ h: 0, s: 0, l: 40 })['--np-card']).toBe('hsl(0 0% 21%)');
    expect(tintVariables(null)).toEqual({});
  });
});

// ─── Demo playlists ─────────────────────────────────────────────────────────

describe('demo playlists', () => {
  const known = new Set((catalog as { tracks: { id: string }[] }).tracks.map((t) => t.id));

  it('offers Liked Songs and a handful of playlists, each with something in it', () => {
    const { liked, playlists } = demoPlaylists();
    expect(liked.id).toBe('liked');
    expect(liked.trackCount).toBeGreaterThan(50);
    expect(playlists.length).toBeGreaterThanOrEqual(5);
    for (const p of playlists) {
      expect(p.id).toMatch(/^demo-[a-z-]+$/);
      expect(p.openable).toBe(true);
      expect(p.trackCount).toBeGreaterThanOrEqual(20);
      expect(p.mosaic ?? [p.imageUrl]).not.toContain(null);
    }
    expect(new Set(playlists.map((p) => p.id)).size).toBe(playlists.length);
  });

  it('builds the same playlists every time, from tracks in the demo catalogue', () => {
    const first = demoPlaylistTracks('demo-after-hours', 0, 500, 0)!;
    const again = demoPlaylistTracks('demo-after-hours', 0, 500, 0)!;
    expect(again).toEqual(first);
    expect(first.tracks.length).toBe(first.total);
    expect(first.tracks.every((t) => known.has(t.id))).toBe(true);
    expect(new Set(first.tracks.map((t) => t.id)).size).toBe(first.tracks.length);
  });

  it('keeps any one artist from taking a playlist over', () => {
    for (const p of demoPlaylists().playlists) {
      const tracks = demoPlaylistTracks(p.id, 0, 500)!.tracks;
      const counts = new Map<string, number>();
      for (const t of tracks) counts.set(t.artist.split(', ')[0]!, (counts.get(t.artist.split(', ')[0]!) ?? 0) + 1);
      expect(Math.max(...counts.values()), p.name).toBeLessThanOrEqual(4);
    }
  });

  it('pages like Spotify does', () => {
    const total = demoPlaylistSummary('liked')!.trackCount!;
    const first = demoPlaylistTracks('liked', 0, 50)!;
    expect(first.tracks).toHaveLength(50);
    expect(first.next).toBe(50);
    const last = demoPlaylistTracks('liked', 100, 50)!;
    expect(last.tracks).toHaveLength(total - 100);
    expect(last.next).toBeNull();
    // newest first
    expect(Date.parse(first.tracks[0]!.addedAt!)).toBeGreaterThan(Date.parse(first.tracks[1]!.addedAt!));
  });

  it('knows nothing of playlists it didn’t make', () => {
    expect(demoPlaylistSummary('demo-nope')).toBeNull();
    expect(demoPlaylistTracks('37i9dQZF1DXcBWIGoYBM5M')).toBeNull();
  });
});
