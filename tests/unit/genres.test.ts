// SoundSage — genre lookup helpers (the parts that don't touch the network)
import { describe, it, expect } from 'vitest';
import { genresFromTags, pickArtistMatch } from '@/lib/genres';
import { normalizeName, placeholderArtistId, isPlaceholderArtistId } from '@/lib/artist-ids';

describe('genresFromTags', () => {
  it('keeps only real genres, most-voted first', () => {
    const tags = [
      { name: 'british', count: 14 },
      { name: 'art rock', count: 30 },
      { name: 'alternative rock', count: 43 },
      { name: 'seen live', count: 9 },
      { name: 'Electronic', count: 14 },
      { name: 'rock', count: 19 },
    ];
    expect(genresFromTags(tags)).toEqual(['alternative rock', 'art rock', 'rock', 'electronic']);
  });

  it('drops tags nobody voted for and caps the list', () => {
    const tags = [
      { name: 'jazz', count: 0 },
      { name: 'hip hop', count: 5 },
      { name: 'jazz rap', count: 4 },
      { name: 'boom bap', count: 3 },
      { name: 'east coast hip hop', count: 2 },
      { name: 'conscious hip hop', count: 2 },
      { name: 'alternative hip hop', count: 1 },
    ];
    const out = genresFromTags(tags);
    expect(out).toHaveLength(5);
    expect(out).not.toContain('jazz');
    expect(out[0]).toBe('hip hop');
  });

  it('copes with nothing', () => {
    expect(genresFromTags(undefined)).toEqual([]);
    expect(genresFromTags([])).toEqual([]);
  });
});

describe('pickArtistMatch', () => {
  it('prefers the well-known artist among namesakes', () => {
    const hit = pickArtistMatch('Lamp', [
      { name: 'Lamp', score: 100, tags: [{ name: 'indie pop', count: 1 }] },
      { name: 'Lamp', score: 100, tags: [{ name: 'shibuya-kei', count: 6 }, { name: 'city pop', count: 4 }] },
      { name: 'Lampshade', score: 80, tags: [{ name: 'rock', count: 50 }] },
    ]);
    expect(hit?.tags?.[0]?.name).toBe('shibuya-kei');
  });

  it('ignores near misses', () => {
    expect(pickArtistMatch('Beck', [{ name: 'Jeff Beck', score: 90 }, { name: 'Becky', score: 70 }])).toBeNull();
  });

  it('matches through accents, case and aliases', () => {
    expect(pickArtistMatch('rosalia', [{ name: 'ROSALÍA', score: 100 }])?.name).toBe('ROSALÍA');
    expect(
      pickArtistMatch('Tyler the Creator', [{ name: 'Tyler, The Creator', score: 100 }])?.name
    ).toBe('Tyler, The Creator');
    expect(
      pickArtistMatch('YMO', [{ name: 'Yellow Magic Orchestra', score: 90, aliases: [{ name: 'YMO' }] }])?.name
    ).toBe('Yellow Magic Orchestra');
  });
});

describe('artist ids for imported history', () => {
  it('normalises names for comparison', () => {
    expect(normalizeName('  Björk ')).toBe('bjork');
    expect(normalizeName('Simon & Garfunkel')).toBe('simon and garfunkel');
    expect(normalizeName('AC/DC')).toBe('ac dc');
  });

  it('gives the same placeholder for the same artist however it is written', () => {
    expect(placeholderArtistId('Sigur Rós')).toBe(placeholderArtistId('sigur ros'));
    expect(placeholderArtistId('The National')).toBe('n:the-national');
  });

  it('keeps different artists apart, including ones written only in symbols', () => {
    expect(placeholderArtistId('!!!')).not.toBe(placeholderArtistId('***'));
    expect(placeholderArtistId('フィッシュマンズ')).not.toBe(placeholderArtistId('ランプ'));
  });

  it('recognises placeholders', () => {
    expect(isPlaceholderArtistId(placeholderArtistId('Anyone'))).toBe(true);
    expect(isPlaceholderArtistId('2mVVjNmdjXZZDvhgQWiakk')).toBe(false);
  });
});
