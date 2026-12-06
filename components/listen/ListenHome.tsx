// SoundSage — Listen (the home page for anyone signed in)
//
// The page for putting music on: a greeting with two one-click starts, the
// Sage's programme, the last things played, the listener's playlists,
// suggestions, and what has been on repeat. Everything here plays in the page (see components/player).
//
// Server component. What comes from the almanac's own tables is fetched here
// so the page arrives with something on it; playlists (Spotify) and
// suggestions (Spotify + Deezer, slower) are fetched by the browser and fill
// in their shelves when they arrive.

import Link from 'next/link';
import { parseRange } from '@/lib/range';
import { getRecentHistory, getTopTracks } from '@/lib/page-data';
import type { PlayerTrack } from '@/lib/playback';
import type { TopTrack } from '@/types';
import { MotifRail } from '@/components/motif/MotifRail';
import { cleanTrackName } from '@/components/primitives';
import { ListenHero } from './ListenHero';
import { PlaylistShelf } from './Playlists';
import { ProgrammeSection } from './Programme';
import { Recommendations } from './Recommendations';
import { Shelf } from './Shelf';
import { TrackCards } from './Cards';

function fromChart(t: TopTrack): PlayerTrack {
  return {
    id: t.id,
    name: cleanTrackName(t.name),
    artist: t.artists.length > 0 ? t.artists.map((a) => a.name).join(', ') : 'Unknown artist',
    album: t.album.name || null,
    imageUrl: t.album.imageUrl,
  };
}

export async function ListenHome({ userId }: { userId: string }) {
  const [recentPlays, month, halfYear] = await Promise.all([
    getRecentHistory(userId, null, 60),
    getTopTracks(userId, parseRange('4w'), 14),
    getTopTracks(userId, parseRange('6m'), 50),
  ]);

  // The latest plays, each track once, newest first.
  const seen = new Set<string>();
  const recent: PlayerTrack[] = [];
  for (const e of recentPlays.events) {
    if (seen.has(e.track.id) || e.track.name === 'Unknown track') continue;
    seen.add(e.track.id);
    recent.push({
      id: e.track.id,
      name: cleanTrackName(e.track.name),
      artist: e.track.artists.length > 0 ? e.track.artists.map((a) => a.name).join(', ') : 'Unknown artist',
      album: e.track.album.name || null,
      imageUrl: e.track.album.imageUrl,
      durationMs: e.track.durationMs > 0 ? e.track.durationMs : null,
    });
    if (recent.length === 14) break;
  }

  const onRepeat = month.tracks.map(fromChart);
  const favourites = halfYear.tracks.map(fromChart);

  return (
    <>
      <MotifRail tab="listen" />
      <ListenHero recent={recent} favourites={favourites.length > 1 ? favourites : onRepeat} />

      {/* The site's own DJ: sets drawn from the almanac, with a word on each. */}
      <ProgrammeSection />

      {recent.length > 0 && (
        <Shelf
          kicker="Lately"
          title="Jump back in"
          action={
            <Link href="/history" className="shelf-link">
              Full history →
            </Link>
          }
        >
          <TrackCards tracks={recent} source={{ label: 'Recently played', href: '/history' }} />
        </Shelf>
      )}

      <PlaylistShelf />

      <Recommendations />

      {onRepeat.length > 0 && (
        <Shelf
          kicker="Last four weeks"
          title="On repeat"
          action={
            <Link href="/tracks?view=4w" className="shelf-link">
              Full chart →
            </Link>
          }
        >
          <TrackCards tracks={onRepeat} source={{ label: 'On repeat', href: '/tracks?view=4w' }} />
        </Shelf>
      )}
    </>
  );
}
