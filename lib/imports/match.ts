// SoundSage — which catalogue track is this?
//
// A play imported from Apple Music or YouTube Music arrives as words: a
// title, usually an artist, sometimes an album or a length. To sit in the
// same charts as everything else — and to get artwork, genres and a play
// button — it has to be tied to a track in the catalogue. This is the
// judgement at the middle of that: given what the file said and what a
// catalogue search returned, which result (if any) is the same song?
//
// It errs towards "none". A play left under its own name is merely missing
// its artwork; a play filed under the wrong song is a wrong fact in
// someone's almanac. Pure functions: no database, no network.

import { normalizeName } from '../artist-ids';
import { artistMatches, titleKey } from '../preview-match';

/** What the import file said about a track. */
export interface MatchTarget {
  title: string;
  /** Empty when the file named no artist. */
  artists: string[];
  album: string | null;
  durationMs: number | null;
}

/** A catalogue track that might be it. */
export interface MatchCandidate {
  id: string;
  name: string;
  artistNames: string[];
  albumName: string | null;
  durationMs: number | null;
}

/** A different recording of the same song, when the import didn't ask for one. */
const OTHER_VERSION =
  /\b(live|remix(?:ed)?|acoustic|instrumental|karaoke|demo|sped up|slowed|nightcore|cover|tribute|8d|reverb)\b/i;

/**
 * Titles as YouTube uploads write them carry things a catalogue title
 * doesn't: "feat. Someone", "ft. Someone", "(prod. Someone)".
 */
function bareTitle(title: string): string {
  return title
    .replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i, '')
    .replace(/\s*[([](?:prod\.?|produced by)[^)\]]*[)\]]/gi, '')
    .trim();
}

/** Every artist a credit line names: "A, B & C feat. D" → A, B, C, D. */
export function creditedArtists(credit: string): string[] {
  return credit
    .split(/\s*(?:,|&|\bx\b|\band\b|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|;|\/)\s*/i)
    .map((a) => a.trim())
    .filter(Boolean);
}

/**
 * Whether a catalogue track's artists agree with what the file credited.
 * The credit as a whole may contain an artist or be contained in one
 * ("Queen & David Bowie" and Queen); failing that, one of the names in it
 * has to *be* one of the track's artists. Containment alone isn't enough
 * for the parts — "Tyler" out of "Tyler, The Creator" must not be taken for
 * Tyler Childers.
 */
function artistsAgree(candidateNames: string[], credits: string[]): boolean {
  const whole = credits.map(normalizeName).filter(Boolean);
  if (candidateNames.some((name) => artistMatches(name, whole))) return true;
  const parts = new Set(credits.flatMap(creditedArtists).map(normalizeName).filter(Boolean));
  return candidateNames.some((name) => parts.has(normalizeName(name)));
}

/**
 * Picks the candidate that is the same song by the same artist, preferring
 * the same recording. Returns null when nothing is convincingly it.
 */
export function pickCatalogueMatch(target: MatchTarget, candidates: MatchCandidate[]): MatchCandidate | null {
  const wantKey = titleKey(bareTitle(target.title));
  if (!wantKey) return null;
  const wantFull = normalizeName(target.title);
  const credits = target.artists.filter((a) => normalizeName(a));
  const firstCredit = normalizeName(credits[0] ?? '');
  const firstName = normalizeName(creditedArtists(credits[0] ?? '')[0] ?? '');
  const wantAlbum = target.album ? titleKey(target.album) : '';
  const wantsOtherVersion = OTHER_VERSION.test(target.title);

  let best: MatchCandidate | null = null;
  let bestScore = -Infinity;
  for (const c of candidates) {
    if (titleKey(bareTitle(c.name)) !== wantKey) continue;

    const albumAgrees = !!wantAlbum && !!c.albumName && titleKey(c.albumName) === wantAlbum;
    if (credits.length > 0) {
      if (!artistsAgree(c.artistNames, credits)) continue;
    } else if (!albumAgrees) {
      // No artist to go on: a title alone names a thousand songs. Only an
      // agreeing album makes it safe.
      continue;
    }

    let score = 0;
    if (normalizeName(c.name) === wantFull) score += 3;
    const lead = normalizeName(c.artistNames[0] ?? '');
    if (lead && (lead === firstCredit || lead === firstName)) score += 2;
    if (albumAgrees) score += 2;
    if (target.durationMs && c.durationMs) {
      const off = Math.abs(target.durationMs - c.durationMs);
      score += off <= 3_000 ? 4 : off <= 10_000 ? 2 : off <= 30_000 ? 0 : -3;
    }
    if (!wantsOtherVersion && OTHER_VERSION.test(c.name)) score -= 3;

    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  // A lone candidate that is the wrong length *and* a different version
  // isn't the song that was played.
  return bestScore > -4 ? best : null;
}

/** Search terms can't contain the quotes that delimit them. */
function term(text: string): string {
  return text.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The catalogue searches worth making for a track, most precise first. The
 * caller stops at the first one that yields a match, so most tracks cost
 * one search.
 */
export function catalogueQueries(target: MatchTarget): string[] {
  const title = term(bareTitle(target.title).replace(/\s*[([][^)\]]*[)\]]\s*$/g, '')) || term(target.title);
  // The credit as written: "Tyler, The Creator" is one artist, and there
  // is no telling that from "Artist A, Artist B" by looking.
  const artist = term(target.artists[0] ?? '');
  const album = term(target.album ?? '');
  if (!title) return [];
  const queries: string[] = [];
  if (artist) {
    queries.push(`track:"${title}" artist:"${artist}"`);
    // The fielded form trips on punctuation ("P!nk", "AC/DC") and on
    // titles the catalogue words differently; plain words are more forgiving.
    queries.push(`${artist.replace(/[,&]/g, ' ').replace(/\s+/g, ' ')} ${title}`);
  } else if (album) {
    queries.push(`track:"${title}" album:"${album}"`);
  }
  return queries;
}
