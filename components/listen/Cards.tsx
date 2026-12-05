// SoundSage — cards for the Listen page
// A cover with a play button laid over it, a title and a line or two
// beneath. Three kinds: a track (plays it and the rest of its shelf), an
// album and a playlist (fetch their tracks when play is pressed).

'use client';

import Link from 'next/link';
import { SpotifyLink, sizedImage } from '../primitives';
import type { PlaySource, PlayerTrack } from '@/lib/playback';
import type { RecAlbum, RecTrack } from '@/lib/recommend-core';
import type { PlaylistSummary } from '@/lib/library-map';
import { PauseIcon, PlayIcon, Spinner, usePlay, type PlayTarget } from '../player/PlayCover';

// ─── Cover art ──────────────────────────────────────────────────────────────

interface CoverProps {
  imageUrl?: string | null;
  /** Four covers to tile instead of one image. */
  mosaic?: string[];
  /** The Liked Songs tile. */
  liked?: boolean;
  fallback?: string;
}

/** Square artwork that fills its card. */
export function CoverArt({ imageUrl, mosaic, liked, fallback = '盤' }: CoverProps) {
  if (liked) {
    return (
      <span className="cover-art cover-liked" aria-hidden="true">
        <span>好</span>
      </span>
    );
  }
  if (mosaic && mosaic.length === 4) {
    return (
      <span className="cover-art cover-mosaic" aria-hidden="true">
        {mosaic.map((src) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={src} src={sizedImage(src, 80) ?? src} alt="" loading="lazy" decoding="async" />
        ))}
      </span>
    );
  }
  const src = sizedImage(imageUrl, 150);
  return (
    <span className="cover-art">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" decoding="async" />
      ) : (
        <span aria-hidden="true">{fallback}</span>
      )}
    </span>
  );
}

// ─── The card ───────────────────────────────────────────────────────────────

interface CardProps extends CoverProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** A third, quieter line: why it is here, how long it is. */
  note?: React.ReactNode;
  /** What pressing play does; omit for a card that only links somewhere. */
  target: PlayTarget | null;
  /** Names the thing in the play button's label. */
  what: string;
}

function Card({ title, subtitle, note, target, what, ...cover }: CardProps) {
  const play = usePlay(target, what);
  return (
    <li className="card" data-active={play.active ? 'true' : undefined}>
      <div className="card-cover">
        <CoverArt {...cover} />
        {target && (
          <button
            type="button"
            className="card-play"
            onClick={play.press}
            aria-label={play.label}
            aria-pressed={play.playing}
            title={play.label}
          >
            <span className="card-play-glyph" aria-hidden="true">
              {play.loading ? <Spinner size={18} /> : play.playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
            </span>
          </button>
        )}
      </div>
      <div className="card-title">{title}</div>
      {subtitle && <div className="card-sub">{subtitle}</div>}
      {play.problem ? (
        <div className="card-note card-problem" role="status">
          {play.problem}
        </div>
      ) : (
        note && <div className="card-note">{note}</div>
      )}
    </li>
  );
}

// ─── Kinds of card ──────────────────────────────────────────────────────────

/** One track on a shelf; pressing play queues the rest of the shelf behind it. */
export function TrackCard({
  tracks,
  index,
  source,
}: {
  tracks: (PlayerTrack | RecTrack)[];
  index: number;
  source?: PlaySource | null;
}) {
  const track = tracks[index]!;
  return (
    <Card
      imageUrl={track.imageUrl}
      fallback="曲"
      title={
        <SpotifyLink kind="track" id={track.id} label={track.name}>
          {track.name}
        </SpotifyLink>
      }
      subtitle={track.artist}
      note={'reason' in track ? track.reason : undefined}
      target={{ tracks, index, source }}
      what={`${track.name} by ${track.artist}`}
    />
  );
}

/**
 * The cards for a whole shelf of tracks. Server components use this rather
 * than mapping to <TrackCard> themselves, so the list crosses to the browser
 * once instead of once per card.
 */
export function TrackCards({
  tracks,
  source,
}: {
  tracks: (PlayerTrack | RecTrack)[];
  source?: PlaySource | null;
}) {
  return (
    <>
      {tracks.map((t, i) => (
        <TrackCard key={t.id} tracks={tracks} index={i} source={source} />
      ))}
    </>
  );
}

export function AlbumCard({ album }: { album: RecAlbum }) {
  const name = `${album.name} by ${album.artist}`;
  return (
    <Card
      imageUrl={album.imageUrl}
      fallback="盤"
      title={
        <SpotifyLink kind="album" id={album.id} label={album.name}>
          {album.name}
        </SpotifyLink>
      }
      subtitle={album.artist}
      note={album.reason}
      target={{
        collection:
          album.source === 'spotify'
            ? { kind: 'spotify-album', id: album.id, name }
            : { kind: 'album', id: album.id, name },
      }}
      what={name}
    />
  );
}

const count = (n: number | null) =>
  n == null ? null : `${n.toLocaleString('en-US')} ${n === 1 ? 'track' : 'tracks'}`;

export function PlaylistCard({ playlist }: { playlist: PlaylistSummary }) {
  const liked = playlist.kind === 'liked';
  const cover = { imageUrl: playlist.imageUrl, mosaic: playlist.mosaic, liked, fallback: '集' };

  // Someone else's playlist: Spotify lists it but won't share its tracks,
  // so the card can only point at Spotify.
  if (!playlist.openable) {
    return (
      <Card
        {...cover}
        title={
          playlist.spotifyUrl ? (
            <a href={playlist.spotifyUrl} target="_blank" rel="noopener noreferrer" className="quiet-link" title={`Open ${playlist.name} on Spotify`}>
              {playlist.name} <span aria-hidden="true">↗</span>
            </a>
          ) : (
            playlist.name
          )
        }
        subtitle={playlist.owner ? `by ${playlist.owner}` : undefined}
        note="Opens in Spotify"
        target={null}
        what={playlist.name}
      />
    );
  }

  return (
    <Card
      {...cover}
      title={
        <Link href={`/playlists/${playlist.id}`} className="quiet-link">
          {playlist.name}
        </Link>
      }
      subtitle={count(playlist.trackCount) ?? (liked ? 'Saved on Spotify' : undefined)}
      target={
        playlist.trackCount === 0
          ? null
          : { collection: { kind: 'playlist', id: playlist.id, name: playlist.name } }
      }
      what={playlist.name}
    />
  );
}
