// SoundSage — export formatting and outbound links
import { describe, it, expect } from 'vitest';
import { csvCell, csvRow } from '@/lib/csv';
import { sizedImage, spotifyUrl } from '@/components/primitives';

describe('csvCell', () => {
  it('leaves plain text and numbers alone', () => {
    expect(csvCell('Kid A')).toBe('Kid A');
    expect(csvCell(215000)).toBe('215000');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  it('quotes commas, quotes and line breaks', () => {
    expect(csvCell('Tyler, The Creator')).toBe('"Tyler, The Creator"');
    expect(csvCell('The "Real" One')).toBe('"The ""Real"" One"');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
  });

  it('defuses values a spreadsheet would run as a formula', () => {
    expect(csvCell('=HYPERLINK("http://x","y")')).toBe(`"'=HYPERLINK(""http://x"",""y"")"`);
    expect(csvCell('+44')).toBe("'+44");
    expect(csvCell('-')).toBe("'-");
    expect(csvCell('@home')).toBe("'@home");
  });

  it('builds CRLF-terminated rows', () => {
    expect(csvRow(['a', 1, null, 'b,c'])).toBe('a,1,,"b,c"\r\n');
  });
});

describe('sizedImage', () => {
  const cover = 'https://i.scdn.co/image/ab67616d0000b273ff26b0000000000000000000';
  const portrait = 'https://i.scdn.co/image/ab6761610000e5eb1234567890abcdef12345678';

  it('asks for a small cover for a thumbnail and a large one for a hero', () => {
    expect(sizedImage(cover, 32)).toContain('ab67616d00004851');
    expect(sizedImage(cover, 48)).toContain('ab67616d00001e02');
    expect(sizedImage(cover, 320)).toBe(cover);
  });

  it('does the same for artist portraits', () => {
    expect(sizedImage(portrait, 48)).toContain('ab6761610000f178');
    expect(sizedImage(portrait, 120)).toContain('ab67616100005174');
  });

  it('passes through anything it does not recognise', () => {
    expect(sizedImage('https://example.com/a.jpg', 48)).toBe('https://example.com/a.jpg');
    expect(sizedImage(null, 48)).toBeNull();
    expect(sizedImage('', 48)).toBeNull();
  });
});

describe('spotifyUrl', () => {
  it('links real Spotify ids', () => {
    expect(spotifyUrl('track', '24ntSW3QVJzR79lHAAOTaY')).toBe(
      'https://open.spotify.com/track/24ntSW3QVJzR79lHAAOTaY'
    );
  });

  it('refuses placeholder and malformed ids', () => {
    expect(spotifyUrl('artist', 'n:the-national')).toBeNull();
    expect(spotifyUrl('track', 'seed_track_abc')).toBeNull();
    expect(spotifyUrl('track', '../../etc/passwd')).toBeNull();
    expect(spotifyUrl('artist', '')).toBeNull();
    expect(spotifyUrl('artist', null)).toBeNull();
  });
});
