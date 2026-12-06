// SoundSage — history imports from other services: shared shapes
//
// Apple Music lets a listener download their own listening history as a
// file (so does YouTube Music, whose import is switched off for now — see
// OFFERED_IMPORTS). Those files are read in the listener's browser
// (lib/imports/*, components/sources) and only the plays themselves are sent
// to the server, in batches of this shape. Nothing here touches the database
// or the network, so it is safe to import anywhere.

/** A service whose history the importer knows how to read. */
export type ImportService = 'apple_music' | 'youtube_music';

export const IMPORT_SERVICES: readonly ImportService[] = ['apple_music', 'youtube_music'];

/**
 * The services an import is currently offered for. SoundSage supports
 * Spotify and Apple Music; YouTube Music is built and tested but switched
 * off, and listed in TODO.md. Its reader, its `yt:` aliases and its source
 * label all stay, so that history imported while it was offered keeps
 * working (it is still labelled, matched and removable) and so that turning
 * it back on is this one line.
 */
export const OFFERED_IMPORTS: readonly ImportService[] = ['apple_music'];

export const isOffered = (service: ImportService): boolean => OFFERED_IMPORTS.includes(service);

/** One play, as an export file describes it. */
export interface ImportedPlay {
  title: string;
  /** Null when the file doesn't say (some of Apple's files leave the artist out). */
  artist: string | null;
  album: string | null;
  /** When the play started, ISO 8601 in UTC. */
  playedAt: string;
  /** How long it was listened to, when the file records that. */
  msPlayed: number | null;
  /** The track's full length, when the file records that. */
  durationMs: number | null;
  /** The service's own id for the track, when the file carries one (a YouTube video id). */
  ref: string | null;
}

/** What a parser made of a file: how much it read, kept and left out, and why. */
export interface ImportSummary {
  /** Rows or entries read. */
  read: number;
  /** Plays kept. */
  plays: number;
  /** Counts of what was left out, by reason, for telling the listener. */
  skipped: Record<string, number>;
}

/** The `source` recorded on a listening event for each import. */
export const IMPORT_SOURCE: Record<ImportService, string> = {
  apple_music: 'apple_music_export',
  youtube_music: 'youtube_music_takeout',
};

export const SERVICE_NAME: Record<ImportService, string> = {
  apple_music: 'Apple Music',
  youtube_music: 'YouTube Music',
};

/** The service a recorded `source` belongs to, for the ones that aren't Spotify. */
export function serviceOfSource(source: string | null | undefined): string | undefined {
  for (const service of IMPORT_SERVICES) {
    if (IMPORT_SOURCE[service] === source) return SERVICE_NAME[service];
  }
  return undefined;
}

/** Spotify's own floor for "that counts as a play", used for the other services too. */
export const MIN_PLAY_MS = 30_000;

/** Most plays accepted in one request to the import route. */
export const IMPORT_BATCH_SIZE = 1000;
