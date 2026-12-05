// SoundSage — the top of the Listen page
// A greeting and two ways to have music on within one click: carry on from
// the last things played, or shuffle the favourites.

'use client';

import { Caps, Display, sizedImage } from '../primitives';
import { shuffled, type PlayerTrack } from '@/lib/playback';
import { usePlayer } from '../player/PlayerProvider';
import { PlayIcon } from '../player/PlayCover';

interface ListenHeroProps {
  /** Most recent first, no track twice. */
  recent: PlayerTrack[];
  /** The listener's most-played tracks of late. */
  favourites: PlayerTrack[];
}

export function ListenHero({ recent, favourites }: ListenHeroProps) {
  const player = usePlayer();

  // Three different sleeves from the latest plays, fanned like records
  // pulled halfway off a shelf.
  const sleeves: string[] = [];
  for (const t of recent) {
    if (t.imageUrl && !sleeves.includes(t.imageUrl)) sleeves.push(t.imageUrl);
    if (sleeves.length === 3) break;
  }

  const empty = recent.length === 0 && favourites.length === 0;

  return (
    <section className="listen-hero">
      <div className="listen-hero-inner">
        <div className="listen-hero-text">
          <Caps>聴 · The listening room</Caps>
          <h1 className="listen-hero-title">
            <Display size="clamp(34px, 4.6vw, 60px)" weight={500} style={{ lineHeight: 1.04 }}>
              What shall we <em style={{ fontFamily: 'var(--font-mincho)' }}>put on</em>?
            </Display>
          </h1>
          <p className="listen-hero-sub">
            {empty
              ? 'Your playlists are below. Once a few plays are in your almanac, suggestions will join them.'
              : 'Your playlists, old favourites, and a few things you haven’t heard yet.'}
          </p>
          {!empty && (
            <div className="listen-hero-actions">
              {recent.length > 0 && (
                <button
                  type="button"
                  className="button-primary"
                  onClick={() => player.playQueue(recent, 0, null, { label: 'Recently played' })}
                >
                  <PlayIcon size={13} />
                  Pick up where you left off
                </button>
              )}
              {favourites.length > 1 && (
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() =>
                    player.playQueue(shuffled(favourites), 0, null, { label: 'Your favourites, shuffled' })
                  }
                >
                  Shuffle your favourites
                </button>
              )}
            </div>
          )}
        </div>

        {sleeves.length === 3 && (
          <div className="listen-hero-sleeves" aria-hidden="true">
            {sleeves.map((src, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={src} src={sizedImage(src, 150) ?? src} alt="" data-n={i} loading="eager" decoding="async" />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
