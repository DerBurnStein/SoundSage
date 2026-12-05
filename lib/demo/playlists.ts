// SoundSage — the demo listener's playlists
//
// The demo account has no Spotify behind it, so its playlists are put
// together from the same static catalogue its listening history is generated
// from (./catalog.json). Each one gathers a few neighbouring genres under a
// name a person might give a playlist. The selection is seeded, so every
// visitor sees the same playlists in the same order.
//
// Pure functions of the catalogue: no database, no network.

import rawCatalog from './catalog.json';
import type { Catalog, CatalogTrack } from './engine';
import { seededRandom, shuffled } from '../playback';
import type { LibraryTrack, PlaylistSummary, TrackPage } from '../library-map';
import { cleanTrackName } from '@/components/primitives';

const catalog = rawCatalog as Catalog;

interface Definition {
  id: string;
  name: string;
  description: string;
  genres: string[];
  size: number;
}

const DEFINITIONS: Definition[] = [
  {
    id: 'demo-after-hours',
    name: 'After hours',
    description: 'For when the lamps are low: ambient, downtempo and late jazz.',
    genres: ['ambient', 'downtempo', 'modern classical', 'jazz'],
    size: 42,
  },
  {
    id: 'demo-morning-pages',
    name: 'Morning pages',
    description: 'Quiet songs for the first coffee.',
    genres: ['indie folk', 'folk', 'chamber pop', 'dream pop'],
    size: 36,
  },
  {
    id: 'demo-city-lights',
    name: 'City lights',
    description: 'City pop, funk and anything else with a bassline worth following.',
    genres: ['city pop', 'j-pop', 'funk'],
    size: 40,
  },
  {
    id: 'demo-heads-down',
    name: 'Heads down',
    description: 'Mostly wordless, for getting things done.',
    genres: ['instrumental hip hop', 'electronic', 'jazz fusion'],
    size: 48,
  },
  {
    id: 'demo-sunday-soul',
    name: 'Sunday soul',
    description: 'Neo soul and R&B, unhurried.',
    genres: ['neo soul', 'r&b', 'alternative r&b'],
    size: 38,
  },
  {
    id: 'demo-loud-guitars',
    name: 'Loud guitars, soft hearts',
    description: 'Indie rock, shoegaze and jangle.',
    genres: ['indie rock', 'shoegaze', 'jangle pop', 'art rock'],
    size: 44,
  },
];

const LIKED_SIZE = 120;
const OWNER = 'Demo Visitor';
const DAY_MS = 86_400_000;

/**
 * A seeded pick of `size` tracks from `pool` in which no artist dominates:
 * at most `perArtist` tracks each, and never the same artist twice in a row
 * when that can be avoided.
 */
function pick(pool: CatalogTrack[], seed: string, size: number, perArtist: number): CatalogTrack[] {
  const order = shuffled(pool, seededRandom(seed));
  const counts = new Map<string, number>();
  const chosen: CatalogTrack[] = [];
  for (const track of order) {
    if (chosen.length >= size) break;
    const n = counts.get(track.p) ?? 0;
    if (n >= perArtist) continue;
    counts.set(track.p, n + 1);
    chosen.push(track);
  }
  // Break up back-to-back runs by the same artist.
  for (let i = 1; i < chosen.length; i++) {
    if (chosen[i]!.p !== chosen[i - 1]!.p) continue;
    const swap = chosen.findIndex(
      (t, j) => j > i && t.p !== chosen[i - 1]!.p && (j + 1 >= chosen.length || chosen[j + 1]!.p !== chosen[i]!.p)
    );
    if (swap > i) [chosen[i], chosen[swap]] = [chosen[swap]!, chosen[i]!];
  }
  return chosen;
}

let built: Map<string, CatalogTrack[]> | null = null;

function contents(): Map<string, CatalogTrack[]> {
  if (built) return built;
  built = new Map();
  for (const def of DEFINITIONS) {
    const artists = new Set(
      catalog.artists.filter((a) => a.g.some((g) => def.genres.includes(g))).map((a) => a.id)
    );
    built.set(def.id, pick(catalog.tracks.filter((t) => artists.has(t.p)), def.id, def.size, 4));
  }
  // Liked Songs leans on the artists the demo listener plays most.
  const favourites = new Set(catalog.artists.filter((a) => a.t <= 2).map((a) => a.id));
  built.set('liked', pick(catalog.tracks.filter((t) => favourites.has(t.p)), 'liked', LIKED_SIZE, 5));
  return built;
}

function toTrack(t: CatalogTrack, position: number, now: number): LibraryTrack {
  return {
    id: t.id,
    name: cleanTrackName(t.n),
    artist: t.an.join(', '),
    album: t.al,
    imageUrl: t.img,
    durationMs: t.d,
    // Newest first, a few days apart, counted back from today.
    addedAt: new Date(now - (2 + position * 3) * DAY_MS).toISOString(),
  };
}

function mosaic(tracks: CatalogTrack[]): string[] {
  const covers: string[] = [];
  for (const t of tracks) {
    if (t.img && !covers.includes(t.img)) covers.push(t.img);
    if (covers.length === 4) break;
  }
  return covers;
}

/** The demo's playlists, headed by Liked Songs. */
export function demoPlaylists(): { liked: PlaylistSummary; playlists: PlaylistSummary[] } {
  const all = contents();
  const liked = all.get('liked')!;
  return {
    liked: {
      id: 'liked',
      kind: 'liked',
      name: 'Liked Songs',
      description: 'Everything the demo listener has saved, newest first.',
      imageUrl: null,
      owner: null,
      trackCount: liked.length,
      openable: true,
      spotifyUrl: null,
    },
    playlists: DEFINITIONS.map((def) => {
      const tracks = all.get(def.id)!;
      const covers = mosaic(tracks);
      return {
        id: def.id,
        kind: 'playlist' as const,
        name: def.name,
        description: def.description,
        imageUrl: covers.length < 4 ? (covers[0] ?? null) : null,
        mosaic: covers.length === 4 ? covers : undefined,
        owner: OWNER,
        trackCount: tracks.length,
        openable: true,
        spotifyUrl: null,
      };
    }),
  };
}

export function demoPlaylistSummary(id: string): PlaylistSummary | null {
  const { liked, playlists } = demoPlaylists();
  return id === 'liked' ? liked : (playlists.find((p) => p.id === id) ?? null);
}

/** A page of a demo playlist, shaped exactly like a page from Spotify. */
export function demoPlaylistTracks(
  id: string,
  offset = 0,
  limit = 100,
  now: number = Date.now()
): TrackPage | null {
  const tracks = contents().get(id);
  if (!tracks) return null;
  const from = Math.max(0, Math.floor(offset));
  const slice = tracks.slice(from, from + limit);
  const end = from + slice.length;
  return {
    tracks: slice.map((t, i) => toTrack(t, from + i, now)),
    total: tracks.length,
    next: end < tracks.length ? end : null,
    skipped: 0,
  };
}
