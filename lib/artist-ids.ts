// Artist ids for artists known only by name.
//
// History imports name each play's artist but carry no Spotify artist id.
// Rather than leave those tracks with no artist at all (which empties the
// artist charts), the import files them under a placeholder id derived
// from the name. Enrichment later swaps placeholders for real ids.

/** Prefix that marks an id as a name-derived placeholder. */
export const PLACEHOLDER_ARTIST_PREFIX = 'n:';

/** Lowercase, strip accents and punctuation — for comparing artist names. */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Stable placeholder id for an artist name; the same name always maps to the same id. */
export function placeholderArtistId(name: string): string {
  const slug = normalizeName(name).replace(/ /g, '-').slice(0, 120);
  // A name made only of punctuation would normalise to nothing; fall back
  // to the raw text so distinct artists don't collapse into one id.
  return PLACEHOLDER_ARTIST_PREFIX + (slug || name.trim().toLowerCase().slice(0, 120) || 'unknown');
}

export function isPlaceholderArtistId(id: string): boolean {
  return id.startsWith(PLACEHOLDER_ARTIST_PREFIX);
}
