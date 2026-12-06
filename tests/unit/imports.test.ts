// SoundSage — importing history from Apple Music and YouTube Music: reading
// the export files, picking the plays out of them, and deciding which
// catalogue track an imported play is.
import { describe, it, expect } from 'vitest';
import { CsvReader, CsvTableReader, JsonArrayReader } from '@/lib/imports/readers';
import {
  YouTubeMusicHistory,
  looksLikeTakeoutHtml,
  songFromVideo,
  videoIdOf,
  wrapperOf,
} from '@/lib/imports/youtube-music';
import { AppleMusicHistory, appleFileKind, splitDescription } from '@/lib/imports/apple-music';
import {
  catalogueQueries,
  creditedArtists,
  pickCatalogueMatch,
  type MatchCandidate,
} from '@/lib/imports/match';
import { aliasFor, isAliasSql } from '@/lib/imports/alias';
import { IMPORT_SERVICES, OFFERED_IMPORTS, isOffered, serviceOfSource } from '@/lib/imports/types';

// ─── What is on offer ───────────────────────────────────────────────────────

describe('which imports are offered', () => {
  it('offers Apple Music and holds YouTube Music back', () => {
    expect(isOffered('apple_music')).toBe(true);
    expect(isOffered('youtube_music')).toBe(false);
  });

  it('only offers services the importer can read', () => {
    for (const service of OFFERED_IMPORTS) expect(IMPORT_SERVICES).toContain(service);
  });

  it('still names where plays came from when their service is switched off', () => {
    expect(serviceOfSource('youtube_music_takeout')).toBe('YouTube Music');
  });
});

// ─── Readers ────────────────────────────────────────────────────────────────

/** Feeds text to a reader in awkwardly sized pieces, to prove chunk boundaries don't matter. */
function inPieces(text: string, size: number, push: (chunk: string) => void) {
  for (let i = 0; i < text.length; i += size) push(text.slice(i, i + size));
}

describe('CsvReader', () => {
  const read = (text: string, size = 7) => {
    const rows: string[][] = [];
    const reader = new CsvReader((row) => rows.push(row));
    inPieces(text, size, (c) => reader.push(c));
    reader.end();
    return rows;
  };

  it('splits rows and fields', () => {
    expect(read('a,b,c\n1,2,3\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });

  it('keeps commas, quotes and line breaks that are inside quoted fields', () => {
    const text = 'title,artist\n"Hello, Goodbye","The ""Fab"" Four"\n"two\nlines",x\n';
    expect(read(text)).toEqual([
      ['title', 'artist'],
      ['Hello, Goodbye', 'The "Fab" Four'],
      ['two\nlines', 'x'],
    ]);
  });

  it('gives the same rows however the text is cut up', () => {
    const text = 'a,"b ""quoted"", with comma",c\r\n"",,"last"\r\nx,y,z';
    const whole = read(text, 10_000);
    for (const size of [1, 2, 3, 5, 11]) expect(read(text, size), `chunks of ${size}`).toEqual(whole);
    expect(whole).toEqual([
      ['a', 'b "quoted", with comma', 'c'],
      ['', '', 'last'],
      ['x', 'y', 'z'],
    ]);
  });

  it('copes with CRLF, a byte-order mark, blank lines and a missing final newline', () => {
    expect(read('﻿a,b\r\n\r\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('keeps empty trailing fields', () => {
    expect(read('a,b,\n,,\n')).toEqual([
      ['a', 'b', ''],
      ['', '', ''],
    ]);
  });
});

describe('CsvTableReader', () => {
  it('reports rows by column name, and the header first', () => {
    const rows: Record<string, string>[] = [];
    let header: string[] = [];
    const reader = new CsvTableReader(
      (row) => rows.push(row),
      (columns) => (header = columns)
    );
    reader.push('Song Name, Album Name ,Plays\nOne,First,3\nTwo,Second\n');
    reader.end();
    expect(header).toEqual(['Song Name', 'Album Name', 'Plays']);
    expect(rows).toEqual([
      { 'Song Name': 'One', 'Album Name': 'First', Plays: '3' },
      // a short row: missing cells are empty, not undefined
      { 'Song Name': 'Two', 'Album Name': 'Second', Plays: '' },
    ]);
  });
});

describe('JsonArrayReader', () => {
  const read = (text: string, size = 5) => {
    const items: unknown[] = [];
    const reader = new JsonArrayReader((item) => items.push(item));
    inPieces(text, size, (c) => reader.push(c));
    reader.end();
    return { items, reader };
  };

  it('reports each object of a top-level array', () => {
    const text = JSON.stringify([{ a: 1 }, { b: { c: [1, 2, { d: 3 }] } }, { e: 'x' }]);
    expect(read(text).items).toEqual([{ a: 1 }, { b: { c: [1, 2, { d: 3 }] } }, { e: 'x' }]);
  });

  it('is not fooled by brackets, braces and quotes inside strings', () => {
    const entries = [{ title: 'Watched {curly} [square] "quoted" \\ back' }, { title: 'a } b ] c' }];
    const text = JSON.stringify(entries, null, 2);
    for (const size of [1, 2, 3, 7, 1000]) {
      expect(read(text, size).items, `chunks of ${size}`).toEqual(entries);
    }
  });

  it('skips a malformed entry and carries on', () => {
    const { items, reader } = read('[{"a":1},{"b":oops},{"c":3}]');
    expect(items).toEqual([{ a: 1 }, { c: 3 }]);
    expect(reader.malformed).toBe(1);
  });

  it('says whether the file was an array at all', () => {
    expect(read('[{"a":1}]').reader.isArray).toBe(true);
    const other = read('{"plays":[{"a":1}]}');
    expect(other.reader.isArray).toBe(false);
    expect(other.items).toEqual([]);
    expect(read('').reader.isArray).toBe(false);
  });
});

// ─── YouTube Music ──────────────────────────────────────────────────────────

describe('videoIdOf', () => {
  it('finds the id in the URL forms Takeout uses', () => {
    expect(videoIdOf('https://music.youtube.com/watch?v=AbCdEfGhIjK')).toBe('AbCdEfGhIjK');
    expect(videoIdOf('https://www.youtube.com/watch?v=a-b_c1D2e3F&list=PL123')).toBe('a-b_c1D2e3F');
    expect(videoIdOf('https://youtu.be/AbCdEfGhIjK?t=4')).toBe('AbCdEfGhIjK');
  });

  it('returns null for anything else', () => {
    expect(videoIdOf('https://www.youtube.com/playlist?list=PL123')).toBeNull();
    expect(videoIdOf('https://music.youtube.com/watch?v=tooShort')).toBeNull();
    expect(videoIdOf(undefined)).toBeNull();
    expect(videoIdOf(42)).toBeNull();
  });
});

describe('wrapperOf', () => {
  const few = ['Alpha', 'Beta Song', 'The One', 'The Other'];
  // Sixty titles with nothing in common but what is wrapped around them.
  const many = Array.from({ length: 60 }, (_, i) => `${String.fromCharCode(65 + (i % 26))}${i} title${i % 7}`);
  const wrap = (titles: string[], prefix: string, suffix: string) => titles.map((t) => `${prefix}${t}${suffix}`);

  it('recognises the wordings it knows, even from a few plays', () => {
    expect(wrapperOf(wrap(few, 'Watched ', ''))).toEqual({ prefix: 'Watched ', suffix: '' });
    expect(wrapperOf(wrap(few, 'Vous avez regardé ', ''))).toEqual({ prefix: 'Vous avez regardé ', suffix: '' });
    expect(wrapperOf(wrap(few, '', ' angesehen'))).toEqual({ prefix: '', suffix: ' angesehen' });
  });

  it('works out an unfamiliar wording from a file with enough plays in it', () => {
    expect(wrapperOf(wrap(many, 'Katsottu video ', ''))).toEqual({ prefix: 'Katsottu video ', suffix: '' });
    expect(wrapperOf(wrap(many, '', ' を視聴しました'))).toEqual({ prefix: '', suffix: ' を視聴しました' });
  });

  it('never cuts into a word that the titles merely share', () => {
    // Every title starts "Katsottu Th…" — only the whole word before it is wrapper.
    const titles = wrap(many.map((t) => `Th${t}`), 'Katsottu ', '');
    expect(wrapperOf(titles).prefix).toBe('Katsottu ');
  });

  it('assumes nothing from a handful of plays in a wording it doesn’t know', () => {
    // These two share "Katsottu The " — but two titles prove nothing.
    expect(wrapperOf(['Katsottu The One', 'Katsottu The Other'])).toEqual({ prefix: '', suffix: '' });
    expect(wrapperOf(['The One', 'The Other'])).toEqual({ prefix: '', suffix: '' });
    expect(wrapperOf([])).toEqual({ prefix: '', suffix: '' });
  });
});

describe('songFromVideo', () => {
  it('trusts an artist’s Topic channel for both names', () => {
    expect(songFromVideo('Paper Lanterns', 'The Example Band - Topic')).toEqual({
      title: 'Paper Lanterns',
      artist: 'The Example Band',
    });
    // a dash in the title is part of the title there
    expect(songFromVideo('Part One - Reprise', 'Some Artist - Topic')).toEqual({
      title: 'Part One - Reprise',
      artist: 'Some Artist',
    });
  });

  it('reads "Artist - Title (Official Video)" from an ordinary upload', () => {
    expect(songFromVideo('The Example Band - Paper Lanterns (Official Video)', 'ExampleBandVEVO')).toEqual({
      title: 'Paper Lanterns',
      artist: 'The Example Band',
    });
    expect(songFromVideo('Some Artist – Night Drive [Official Music Video]', 'Some Label')).toEqual({
      title: 'Night Drive',
      artist: 'Some Artist',
    });
  });

  it('falls back to the channel, tidied, when the title names no artist', () => {
    expect(songFromVideo('Paper Lanterns (Official Audio)', 'ExampleBandVEVO')).toEqual({
      title: 'Paper Lanterns',
      artist: 'ExampleBand',
    });
    expect(songFromVideo('Night Drive (Lyrics)', 'Some Artist Official')).toEqual({
      title: 'Night Drive',
      artist: 'Some Artist',
    });
  });

  it('leaves a title alone when the brackets say something real', () => {
    expect(songFromVideo('Night Drive (Live at the Hall)', 'Some Artist - Topic').title).toBe('Night Drive (Live at the Hall)');
    expect(songFromVideo('Some Artist - Night Drive (Acoustic)', 'Some Artist').title).toBe('Night Drive (Acoustic)');
  });
});

describe('YouTubeMusicHistory', () => {
  const entry = (n: number, over: Record<string, unknown> = {}) => ({
    header: 'YouTube Music',
    title: `Watched Song ${n}`,
    titleUrl: `https://music.youtube.com/watch?v=${`video${n}`.padEnd(11, 'x')}`,
    subtitles: [{ name: `Artist ${n % 3} - Topic`, url: 'https://www.youtube.com/channel/UC123' }],
    time: new Date(Date.UTC(2024, 0, 1, 12, 0, n)).toISOString(),
    products: ['YouTube'],
    ...over,
  });

  it('keeps YouTube Music plays and drops everything else, saying why', () => {
    const history = new YouTubeMusicHistory();
    for (let n = 1; n <= 14; n++) history.add(entry(n));
    history.add(entry(20, { header: 'YouTube', subtitles: [{ name: 'Some Vlogger' }] })); // an ordinary video
    history.add(entry(21, { header: 'YouTube' })); // on YouTube proper, but an artist's Topic channel: music
    history.add(entry(22, { details: [{ name: 'From Google Ads' }] }));
    history.add(entry(23, { subtitles: undefined, title: 'Watched https://music.youtube.com/watch?v=gone' })); // deleted video
    history.add(entry(24, { time: 'not a date' }));
    history.add('not even an object');

    const { plays, summary } = history.finish();
    expect(plays).toHaveLength(15);
    expect(summary).toEqual({
      read: 20,
      plays: 15,
      skipped: { notMusic: 2, advert: 1, removed: 1, undated: 1 },
    });
    expect(plays[0]).toEqual({
      title: 'Song 1',
      artist: 'Artist 1',
      album: null,
      playedAt: '2024-01-01T12:00:01.000Z',
      msPlayed: null,
      durationMs: null,
      ref: 'video1xxxxx',
    });
    // oldest first
    expect(plays.map((p) => p.playedAt)).toEqual([...plays.map((p) => p.playedAt)].sort());
  });

  it('counts a play listed twice only once', () => {
    const history = new YouTubeMusicHistory();
    history.add(entry(1));
    history.add(entry(1));
    history.add(entry(2));
    const { plays, summary } = history.finish();
    expect(plays).toHaveLength(2);
    expect(summary.skipped.duplicates).toBe(1);
  });

  it('strips the wrapper in other languages too', () => {
    const history = new YouTubeMusicHistory();
    for (let n = 1; n <= 15; n++) history.add(entry(n, { title: `Vous avez regardé Chanson ${n}` }));
    expect(history.finish().plays[0]?.title).toBe('Chanson 1');
  });
});

describe('looksLikeTakeoutHtml', () => {
  it('recognises the HTML version of the history', () => {
    expect(looksLikeTakeoutHtml('<!DOCTYPE html><html><head>')).toBe(true);
    expect(looksLikeTakeoutHtml('  <html>')).toBe(true);
    expect(looksLikeTakeoutHtml('[{"header":"YouTube Music"}]')).toBe(false);
  });
});

// ─── Apple Music ────────────────────────────────────────────────────────────

describe('appleFileKind', () => {
  it('tells Apple’s history files apart by their columns', () => {
    expect(appleFileKind(['Song Name', 'Album Name', 'Event Start Timestamp', 'Play Duration Milliseconds'])).toBe('play-activity');
    // the older layout
    expect(appleFileKind(['Content Name', 'Artist Name', 'Event Start Timestamp', 'Play Duration Milliseconds'])).toBe('play-activity');
    expect(appleFileKind(['Track Description', 'Date Played', 'Hours', 'Play Count', 'Play Duration Milliseconds'])).toBe('daily-tracks');
    expect(appleFileKind(['Track Description', 'Last Event End Timestamp', 'Total plays'])).toBe('recently-played');
    expect(appleFileKind(['Title', 'Artist', 'Album'])).toBe('unknown');
  });
});

describe('splitDescription', () => {
  it('splits "Artist - Title" at the first dash', () => {
    expect(splitDescription('The Example Band - Paper Lanterns')).toEqual({ artist: 'The Example Band', title: 'Paper Lanterns' });
    expect(splitDescription('Some Artist - Part One - Reprise')).toEqual({ artist: 'Some Artist', title: 'Part One - Reprise' });
  });

  it('gives up on text that isn’t in that form', () => {
    expect(splitDescription('Just A Title')).toBeNull();
    expect(splitDescription(' - Title')).toBeNull();
    expect(splitDescription('')).toBeNull();
  });
});

describe('AppleMusicHistory — Play Activity', () => {
  const COLUMNS = [
    'Song Name', 'Album Name', 'Artist Name', 'Event Start Timestamp', 'Event End Timestamp',
    'Play Duration Milliseconds', 'Media Duration In Milliseconds', 'Media Type', 'Event Type', 'End Reason Type',
  ];
  const row = (over: Record<string, string>) => ({
    'Song Name': 'Paper Lanterns',
    'Album Name': 'First Light',
    'Artist Name': 'The Example Band',
    'Event Start Timestamp': '2024-03-01T18:00:00Z',
    'Event End Timestamp': '',
    'Play Duration Milliseconds': '200000',
    'Media Duration In Milliseconds': '240000',
    'Media Type': 'AUDIO',
    'Event Type': 'PLAY_END',
    'End Reason Type': 'NATURAL_END_OF_TRACK',
    ...over,
  });
  const importRows = (rows: Record<string, string>[]) => {
    const history = new AppleMusicHistory();
    expect(history.startFile(COLUMNS)).toBe('play-activity');
    rows.forEach((r) => history.addRow(r));
    return history.finish();
  };

  it('turns a row into a play', () => {
    const { plays, summary } = importRows([row({})]);
    expect(plays).toEqual([
      {
        title: 'Paper Lanterns',
        artist: 'The Example Band',
        album: 'First Light',
        playedAt: '2024-03-01T18:00:00.000Z',
        msPlayed: 200_000,
        durationMs: 240_000,
        ref: null,
      },
    ]);
    expect(summary).toEqual({ read: 1, plays: 1, skipped: {} });
  });

  it('leaves out what isn’t a play of a song, saying why', () => {
    const { plays, summary } = importRows([
      row({}),
      row({ 'Song Name': '' }),
      row({ 'Media Type': 'VIDEO' }),
      row({ 'Event Type': 'LYRIC_DISPLAY' }),
      row({ 'Play Duration Milliseconds': '0' }),
      row({ 'Event Start Timestamp': '', 'Event End Timestamp': '' }),
      // a skip: twelve seconds of a four-minute song, hours later
      row({ 'Event Start Timestamp': '2024-03-01T23:00:00Z', 'Play Duration Milliseconds': '12000' }),
    ]);
    expect(plays).toHaveLength(1);
    expect(summary.skipped).toEqual({ untitled: 1, notAudio: 1, notAPlay: 2, undated: 1, tooShort: 1 });
  });

  it('joins a paused play back together', () => {
    const { plays } = importRows([
      row({ 'Event Start Timestamp': '2024-03-01T18:00:00Z', 'Play Duration Milliseconds': '20000' }),
      // resumed three minutes later
      row({ 'Event Start Timestamp': '2024-03-01T18:03:20Z', 'Play Duration Milliseconds': '180000' }),
    ]);
    expect(plays).toHaveLength(1);
    expect(plays[0]).toMatchObject({ playedAt: '2024-03-01T18:00:00.000Z', msPlayed: 200_000 });
  });

  it('counts the same song played twice in a row as two plays', () => {
    const { plays } = importRows([
      row({ 'Event Start Timestamp': '2024-03-01T18:00:00Z', 'Play Duration Milliseconds': '240000' }),
      row({ 'Event Start Timestamp': '2024-03-01T18:04:00Z', 'Play Duration Milliseconds': '240000' }),
    ]);
    expect(plays.map((p) => p.playedAt)).toEqual(['2024-03-01T18:00:00.000Z', '2024-03-01T18:04:00.000Z']);
  });

  it('works out the start from the end when only the end is recorded', () => {
    const { plays } = importRows([
      row({ 'Event Start Timestamp': '', 'Event End Timestamp': '2024-03-01T18:03:20Z', 'Play Duration Milliseconds': '200000' }),
    ]);
    expect(plays[0]?.playedAt).toBe('2024-03-01T18:00:00.000Z');
  });

  it('doesn’t believe a play longer than the song', () => {
    // Left paused overnight: nine hours "played" of a four-minute track.
    const { plays } = importRows([row({ 'Play Duration Milliseconds': String(9 * 3_600_000) })]);
    expect(plays[0]?.msPlayed).toBe(264_000);
  });

  it('counts a short track played right through', () => {
    const { plays } = importRows([
      row({ 'Song Name': 'Interlude', 'Play Duration Milliseconds': '21000', 'Media Duration In Milliseconds': '22000' }),
    ]);
    expect(plays).toHaveLength(1);
  });

  it('reads the older column names', () => {
    const history = new AppleMusicHistory();
    history.startFile(['Content Name', 'Artist Name', 'Event Start Timestamp', 'Play Duration Milliseconds']);
    history.addRow({
      'Content Name': 'Old Song',
      'Artist Name': 'Old Artist',
      'Event Start Timestamp': '2019-06-01T09:30:00Z',
      'Play Duration Milliseconds': '185000',
    });
    expect(history.finish().plays[0]).toMatchObject({ title: 'Old Song', artist: 'Old Artist', album: null, durationMs: null });
  });
});

describe('AppleMusicHistory — Daily Tracks', () => {
  const COLUMNS = ['Track Description', 'Date Played', 'Hours', 'Play Count', 'Play Duration Milliseconds', 'Media type'];
  const daily = (over: Record<string, string>) => ({
    'Track Description': 'The Example Band - Paper Lanterns',
    'Date Played': '20240301',
    Hours: '18',
    'Play Count': '1',
    'Play Duration Milliseconds': '200000',
    'Media type': 'AUDIO',
    ...over,
  });
  const importDaily = (rows: Record<string, string>[]) => {
    const history = new AppleMusicHistory();
    expect(history.startFile(COLUMNS)).toBe('daily-tracks');
    rows.forEach((r) => history.addRow(r));
    return history.finish();
  };

  it('places each play inside one of the hours the file names', () => {
    const { plays } = importDaily([daily({ Hours: '18, 21', 'Play Count': '3', 'Play Duration Milliseconds': '600000' })]);
    expect(plays).toHaveLength(3);
    const hours = plays.map((p) => new Date(p.playedAt).getUTCHours()).sort();
    expect(hours).toEqual([18, 18, 21]);
    expect(plays.every((p) => p.playedAt.startsWith('2024-03-01T'))).toBe(true);
    expect(new Set(plays.map((p) => p.playedAt)).size).toBe(3);
    expect(plays[0]).toMatchObject({ title: 'Paper Lanterns', artist: 'The Example Band', msPlayed: 200_000 });
  });

  it('gives the same times every time, so a second import adds nothing', () => {
    const rows = [daily({ Hours: '7, 8', 'Play Count': '4' }), daily({ 'Track Description': 'Other - Song', 'Date Played': '2024-03-02' })];
    expect(importDaily(rows).plays).toEqual(importDaily(rows).plays);
  });

  it('leaves out skips, videos and rows it can’t date', () => {
    const { plays, summary } = importDaily([
      daily({}),
      daily({ 'Play Count': '0' }),
      daily({ 'Media type': 'VIDEO' }),
      daily({ 'Date Played': 'sometime' }),
      daily({ 'Track Description': 'No Dash Here' }),
      daily({ 'Play Duration Milliseconds': '9000' }),
    ]);
    expect(plays).toHaveLength(1);
    expect(summary.skipped).toEqual({ skippedOnly: 1, notAudio: 1, undated: 1, untitled: 1, tooShort: 1 });
  });
});

describe('AppleMusicHistory — both files together', () => {
  it('takes plays from Play Activity and the missing artists from Daily Tracks', () => {
    const history = new AppleMusicHistory();
    history.startFile(['Track Description', 'Date Played', 'Hours', 'Play Count']);
    history.addRow({ 'Track Description': 'The Example Band - Paper Lanterns', 'Date Played': '20240301', Hours: '18', 'Play Count': '1' });
    history.addRow({ 'Track Description': 'First Singer - Home', 'Date Played': '20240301', Hours: '19', 'Play Count': '1' });
    history.addRow({ 'Track Description': 'Second Singer - Home', 'Date Played': '20240410', Hours: '8', 'Play Count': '5' });

    // Recent exports: no artist column at all.
    history.startFile(['Song Name', 'Album Name', 'Event Start Timestamp', 'Play Duration Milliseconds']);
    const at = (iso: string, name: string) => ({
      'Song Name': name, 'Album Name': '', 'Event Start Timestamp': iso, 'Play Duration Milliseconds': '180000',
    });
    history.addRow(at('2024-03-01T18:10:00Z', 'Paper Lanterns'));
    history.addRow(at('2024-03-01T19:20:00Z', 'Home')); // two artists have a "Home": the one played that day
    history.addRow(at('2024-07-07T10:00:00Z', 'Home')); // no day to go on: the one played most
    history.addRow(at('2024-07-07T11:00:00Z', 'Never In Daily Tracks'));

    const { plays } = history.finish();
    // Plays come from Play Activity only — Daily Tracks would count them twice.
    expect(plays.map((p) => [p.title, p.artist])).toEqual([
      ['Paper Lanterns', 'The Example Band'],
      ['Home', 'First Singer'],
      ['Home', 'Second Singer'],
      ['Never In Daily Tracks', null],
    ]);
    expect(history.filesSeen.sort()).toEqual(['daily-tracks', 'play-activity']);
  });
});

// ─── Matching to the catalogue ──────────────────────────────────────────────

describe('creditedArtists', () => {
  it('splits a credit line into the artists it names', () => {
    expect(creditedArtists('A, B & C feat. D')).toEqual(['A', 'B', 'C', 'D']);
    expect(creditedArtists('Solo Artist')).toEqual(['Solo Artist']);
    expect(creditedArtists('One x Two')).toEqual(['One', 'Two']);
    expect(creditedArtists('')).toEqual([]);
  });
});

describe('pickCatalogueMatch', () => {
  const track = (id: string, over: Partial<MatchCandidate> = {}): MatchCandidate => ({
    id,
    name: 'Paper Lanterns',
    artistNames: ['The Example Band'],
    albumName: 'First Light',
    durationMs: 240_000,
    ...over,
  });
  const target = { title: 'Paper Lanterns', artists: ['The Example Band'], album: null, durationMs: null };

  it('matches the same song by the same artist', () => {
    expect(pickCatalogueMatch(target, [track('a')])?.id).toBe('a');
    // however the catalogue dresses the title up
    expect(pickCatalogueMatch(target, [track('a', { name: 'Paper Lanterns - 2019 Remaster' })])?.id).toBe('a');
    expect(pickCatalogueMatch({ ...target, title: 'Paper Lanterns (feat. A Guest)' }, [track('a')])?.id).toBe('a');
    expect(pickCatalogueMatch({ ...target, title: 'PAPER LANTERNS' }, [track('a')])?.id).toBe('a');
  });

  it('refuses another song, or the same title by someone else', () => {
    expect(pickCatalogueMatch(target, [track('a', { name: 'Paper Planes' })])).toBeNull();
    expect(pickCatalogueMatch(target, [track('a', { artistNames: ['A Different Band'] })])).toBeNull();
    expect(pickCatalogueMatch(target, [])).toBeNull();
    expect(pickCatalogueMatch({ ...target, title: '…' }, [track('a', { name: '…' })])).toBeNull();
  });

  it('prefers the studio recording over a live cut or a remix', () => {
    const pick = pickCatalogueMatch(target, [
      track('live', { name: 'Paper Lanterns - Live at the Hall' }),
      track('remix', { name: 'Paper Lanterns (Someone Remix)' }),
      track('studio'),
    ]);
    expect(pick?.id).toBe('studio');
  });

  it('…unless a live cut is what was played', () => {
    const pick = pickCatalogueMatch({ ...target, title: 'Paper Lanterns (Live at the Hall)' }, [
      track('studio'),
      track('live', { name: 'Paper Lanterns - Live at the Hall' }),
    ]);
    // Both are the song; neither is penalised, and the longer exact title doesn't hurt the studio one.
    expect(['studio', 'live']).toContain(pick?.id);
  });

  it('uses the length, when the file gives one, to tell versions apart', () => {
    const pick = pickCatalogueMatch({ ...target, durationMs: 198_500 }, [
      track('album', { durationMs: 240_000 }),
      track('single-edit', { durationMs: 198_000 }),
    ]);
    expect(pick?.id).toBe('single-edit');
  });

  it('uses the album, when the file gives one', () => {
    const pick = pickCatalogueMatch({ ...target, album: 'Greatest Hits' }, [
      track('original'),
      track('compilation', { albumName: 'Greatest Hits (Deluxe Edition)' }),
    ]);
    expect(pick?.id).toBe('compilation');
  });

  it('accepts a collaboration credited either way round', () => {
    const duet = { title: 'Together', artists: ['First Singer & Second Singer'], album: null, durationMs: null };
    expect(pickCatalogueMatch(duet, [track('a', { name: 'Together', artistNames: ['First Singer', 'Second Singer'] })])?.id).toBe('a');
    expect(pickCatalogueMatch(duet, [track('b', { name: 'Together', artistNames: ['Second Singer'] })])?.id).toBe('b');
  });

  it('doesn’t take part of a name for a whole artist', () => {
    // "Tyler, The Creator" splits into "Tyler" and "The Creator"; neither is Tyler Childers.
    const t = { title: 'See You Again', artists: ['Tyler, The Creator'], album: null, durationMs: null };
    expect(pickCatalogueMatch(t, [track('wrong', { name: 'See You Again', artistNames: ['Tyler Childers'] })])).toBeNull();
    expect(pickCatalogueMatch(t, [track('right', { name: 'See You Again', artistNames: ['Tyler, The Creator', 'Kali Uchis'] })])?.id).toBe('right');
    // and "Low" isn't "Lower Dens"
    const low = { title: 'Lullaby', artists: ['Low'], album: null, durationMs: null };
    expect(pickCatalogueMatch(low, [track('x', { name: 'Lullaby', artistNames: ['Lower Dens'] })])).toBeNull();
  });

  it('without an artist, only an agreeing album makes a match', () => {
    const anonymous = { title: 'Home', artists: [], album: 'First Light', durationMs: null };
    expect(pickCatalogueMatch(anonymous, [track('a', { name: 'Home' })])?.id).toBe('a');
    expect(pickCatalogueMatch(anonymous, [track('b', { name: 'Home', albumName: 'Another Record' })])).toBeNull();
    expect(pickCatalogueMatch({ ...anonymous, album: null }, [track('c', { name: 'Home' })])).toBeNull();
  });

  it('turns down a lone candidate that is a different version and the wrong length', () => {
    const t = { ...target, durationMs: 240_000 };
    expect(pickCatalogueMatch(t, [track('a', { name: 'Paper Lanterns - Karaoke Version', durationMs: 120_000 })])).toBeNull();
  });
});

describe('catalogueQueries', () => {
  it('asks precisely first, then loosely', () => {
    expect(catalogueQueries({ title: 'Paper Lanterns (feat. A Guest)', artists: ['The Example Band'], album: null, durationMs: null })).toEqual([
      'track:"Paper Lanterns" artist:"The Example Band"',
      'The Example Band Paper Lanterns',
    ]);
  });

  it('keeps a credit whole — it may be one artist with a comma in the name', () => {
    const q = catalogueQueries({ title: 'See You Again', artists: ['Tyler, The Creator'], album: null, durationMs: null });
    expect(q[0]).toBe('track:"See You Again" artist:"Tyler, The Creator"');
    expect(q[1]).toBe('Tyler The Creator See You Again');
  });

  it('falls back to the album when there is no artist, and gives up when there is neither', () => {
    expect(catalogueQueries({ title: 'Home', artists: [], album: 'First "Light"', durationMs: null })).toEqual([
      'track:"Home" album:"First Light"',
    ]);
    expect(catalogueQueries({ title: 'Home', artists: [], album: null, durationMs: null })).toEqual([]);
    expect(catalogueQueries({ title: '  ', artists: ['X'], album: null, durationMs: null })).toEqual([]);
  });
});

// ─── Provisional ids ────────────────────────────────────────────────────────

describe('aliasFor', () => {
  const play = { title: 'Paper Lanterns', artist: 'The Example Band', album: 'First Light', ref: null };

  it('uses the video id for YouTube Music', () => {
    expect(aliasFor('youtube_music', { ...play, ref: 'AbCdEfGhIjK' })).toBe('yt:AbCdEfGhIjK');
    expect(aliasFor('youtube_music', { ...play, ref: 'a-b_c1D2e3F' })).toBe('yt:a-b_c1D2e3F');
  });

  it('gives the same Apple Music track the same id however it is typed', () => {
    const a = aliasFor('apple_music', play);
    expect(a).toMatch(/^am:[0-9a-f]{24}$/);
    expect(aliasFor('apple_music', { ...play, title: 'PAPER  LANTERNS', artist: 'the example band' })).toBe(a);
    // …and a different one for a different track, artist or album
    expect(aliasFor('apple_music', { ...play, title: 'Paper Planes' })).not.toBe(a);
    expect(aliasFor('apple_music', { ...play, artist: 'Another Band' })).not.toBe(a);
    expect(aliasFor('apple_music', { ...play, album: null })).not.toBe(a);
  });

  it('never trusts a malformed video id', () => {
    const odd = aliasFor('youtube_music', { ...play, ref: "x'; DROP TABLE tracks;--" });
    expect(odd).toMatch(/^yt:h[0-9a-f]{24}$/);
  });

  it('always fits the shape the routes accept for a track id', () => {
    for (const alias of [aliasFor('apple_music', play), aliasFor('youtube_music', { ...play, ref: 'AbCdEfGhIjK' })]) {
      expect(alias).toMatch(/^[A-Za-z0-9:_-]{1,80}$/);
    }
  });
});

describe('isAliasSql', () => {
  it('matches every prefix an import can mint', () => {
    expect(isAliasSql('t.id')).toBe("(t.id LIKE 'yt:%' OR t.id LIKE 'am:%')");
  });
});

describe('serviceOfSource', () => {
  it('names the service a play was imported from, and nothing for Spotify plays', () => {
    expect(serviceOfSource('apple_music_export')).toBe('Apple Music');
    expect(serviceOfSource('youtube_music_takeout')).toBe('YouTube Music');
    expect(serviceOfSource('recently_played')).toBeUndefined();
    expect(serviceOfSource('extended_history')).toBeUndefined();
    expect(serviceOfSource(null)).toBeUndefined();
  });
});
