// SoundSage — matching preview clips to tracks
//
// The pure half of lib/previews.ts: given the track we want and a catalogue's
// search results, decide which result (if any) is the same song. Kept free of
// database and network imports so it can be unit-tested on its own.

import { normalizeName } from './artist-ids';
import { cleanTrackName } from '@/components/primitives';

/** What we are looking for. */
export interface PreviewTarget {
  name: string;
  artists: string[];
  durationMs: number | null;
}

/** One search result from a catalogue, reduced to what matching needs. */
export interface PreviewCandidate {
  title: string;
  artist: string;
  durationMs: number | null;
  previewUrl: string;
  link: string | null;
  /** The catalogue's own id for the track, when it has a stable one. */
  ref?: string;
}

/** A title reduced to its bare name: no "(feat. …)", "- 2011 Remaster", case or punctuation. */
export function titleKey(name: string): string {
  return normalizeName(cleanTrackName(name));
}

/**
 * Whether a catalogue credit names one of the wanted artists. `wanted` must
 * already be normalised (see normalizeName).
 */
export function artistMatches(candidate: string, wanted: string[]): boolean {
  if (wanted.length === 0) return true;
  const c = ` ${normalizeName(candidate)} `;
  if (c.trim() === '') return false;
  // Whole-word containment either way, so "Queen" matches "Queen & David
  // Bowie" (and the reverse) but "Low" doesn't match "Lower Dens".
  return wanted.some((w) => {
    const padded = ` ${w} `;
    return c.includes(padded) || padded.includes(c);
  });
}

/**
 * Picks the candidate that is the same song by the same artist, preferring
 * the same version (matching length and full title). Returns null when
 * nothing is convincingly the right track — a wrong clip is worse than none.
 */
export function pickPreview(
  target: PreviewTarget,
  candidates: PreviewCandidate[]
): PreviewCandidate | null {
  const wantKey = titleKey(target.name);
  if (!wantKey) return null;
  const wantFull = normalizeName(target.name);
  const wantArtists = target.artists.map(normalizeName).filter(Boolean);

  let best: PreviewCandidate | null = null;
  let bestScore = -Infinity;
  for (const c of candidates) {
    if (!c.previewUrl) continue;
    if (titleKey(c.title) !== wantKey) continue;
    if (!artistMatches(c.artist, wantArtists)) continue;

    let score = 0;
    if (normalizeName(c.title) === wantFull) score += 3;
    if (wantArtists[0] && normalizeName(c.artist) === wantArtists[0]) score += 2;
    if (target.durationMs && c.durationMs) {
      const off = Math.abs(target.durationMs - c.durationMs);
      score += off <= 3_000 ? 4 : off <= 10_000 ? 2 : off <= 30_000 ? 0 : -3;
    }
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

/** Expiry of a signed clip URL (Deezer's carry `exp=<unix seconds>`), in ms, or null. */
export function previewExpiry(url: string): number | null {
  const m = /[=~&?]exp=(\d{9,11})(?:\D|$)/.exec(url);
  if (!m) return null;
  const seconds = Number(m[1]);
  return Number.isFinite(seconds) ? seconds * 1000 : null;
}
