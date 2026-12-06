// SoundSage — provisional ids for imported tracks
//
// The id a play is filed under until its track has been identified in the
// catalogue (see lib/import-plays.ts for the whole story). Kept apart from
// the database code so it can be tested on its own.

import { createHash } from 'crypto';
import { normalizeName } from '../artist-ids';
import type { ImportService, ImportedPlay } from './types';

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** Every alias an import can mint starts with one of these. */
export const ALIAS_PREFIXES = ['yt:', 'am:'] as const;

/** SQL that is true for provisional track ids, for a column expression like `t.id`. */
export const isAliasSql = (column: string) =>
  `(${ALIAS_PREFIXES.map((p) => `${column} LIKE '${p}%'`).join(' OR ')})`;

/**
 * The provisional id a play is filed under until its track is identified.
 * The same track from the same service always gets the same alias.
 */
export function aliasFor(service: ImportService, play: Pick<ImportedPlay, 'title' | 'artist' | 'album' | 'ref'>): string {
  if (service === 'youtube_music' && play.ref && VIDEO_ID_RE.test(play.ref)) return `yt:${play.ref}`;
  const words = [play.artist ?? '', play.title, play.album ?? ''].map(normalizeName).join('\u0000');
  const digest = createHash('sha1').update(words).digest('hex').slice(0, 24);
  return `${service === 'youtube_music' ? 'yt' : 'am'}:${service === 'youtube_music' ? 'h' : ''}${digest}`;
}
