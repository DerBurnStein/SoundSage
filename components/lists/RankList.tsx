// SoundSage — RankList
// Ranked list used for Top Tracks and Top Artists: rank numeral, artwork,
// name and byline, a proportional play bar, and the count.

import Link from 'next/link';
import {
  Caps, Mono, Display, SpotifyLink,
  pad2, fmtMs, cleanTrackName, cleanAlbumName,
} from '../primitives';
import { PlayCover, TrackQueue } from '../player/PlayCover';
import type { PlayerTrack } from '@/lib/playback';
import type { TopTrack, TopArtist } from '../../types';
import type { TopAlbum } from '@/lib/page-data';

/** A charted track as the player wants it. */
function toPlayerTrack(it: TopTrack): PlayerTrack {
  return {
    id: it.id,
    name: cleanTrackName(it.name),
    artist: it.artists.length > 0 ? it.artists.map((a) => a.name).join(', ') : 'Unknown artist',
    album: it.album.name || null,
    imageUrl: it.album.imageUrl,
  };
}

// ─────────────────────────────────────────────────────
// Track list
// ─────────────────────────────────────────────────────
interface TrackListProps {
  title:    string;
  kicker:   string;
  items:    TopTrack[];
  /** Link for "See full chart →". Omit on the full chart itself. */
  seeAllHref?: string;
  /** What the right-hand date column means, for lists ordered by time. */
  dateLabel?:  string;
  /** The listener's timezone, so those dates are days on their calendar. */
  timeZone?:   string;
}
export function TrackRankList({ title, kicker, items, seeAllHref, dateLabel, timeZone }: TrackListProps) {
  if (!items.length) {
    return (
      <RankListEmpty
        kicker={kicker}
        title={title}
        message="No tracks for this window yet."
      />
    );
  }
  const max = Math.max(...items.map(i => i.plays), 1);
  return (
    <RankListShell title={title} kicker={kicker} seeAllHref={seeAllHref}>
     {/* Pressing play on a row starts it and queues the rest of the chart. */}
     <TrackQueue tracks={items.map(toPlayerTrack)} source={{ label: title }}>
      {items.map((it, i) => (
        // Key by rank index, not track id. The row represents "rank N" — its
        // bar should settle to whatever proportion currently belongs at that
        // rank. Keying by id couples the bar to its track, which makes the
        // bar "follow" a track as it changes position when ranks reshuffle.
        <RankRow
          key={i}
          rank={i}
          plays={it.plays}
          max={max}
          art={<PlayCover index={i} src={it.album.imageUrl} size={48} fallback="曲" />}
          detail={
            dateLabel
              ? `${dateLabel} ${shortDate(it.lastPlayedAt, timeZone)}`
              : it.totalMs > 0
                ? fmtMs(it.totalMs)
                : undefined
          }
        >
          <div className="rank-row-title">
            <SpotifyLink kind="track" id={it.id} label={cleanTrackName(it.name)}>
              {cleanTrackName(it.name)}
            </SpotifyLink>
          </div>
          <div className="rank-row-byline">
            by{' '}
            <em style={{ fontFamily: 'var(--font-mincho)', fontSize: 13 }}>
              {it.artists.length > 0 ? it.artists.map(a => a.name).join(', ') : 'Unknown artist'}
            </em>
            {it.album.name && (
              <>
                {' · '}
                <Mono style={{ fontSize: 11 }}>{cleanAlbumName(it.album.name)}</Mono>
              </>
            )}
          </div>
        </RankRow>
      ))}
     </TrackQueue>
    </RankListShell>
  );
}

// ─────────────────────────────────────────────────────
// Artist list
// ─────────────────────────────────────────────────────
interface ArtistListProps {
  title:    string;
  kicker:   string;
  items:    TopArtist[];
  seeAllHref?: string;
}
export function ArtistRankList({ title, kicker, items, seeAllHref }: ArtistListProps) {
  if (!items.length) {
    return (
      <RankListEmpty
        kicker={kicker}
        title={title}
        message="No artists for this window yet."
      />
    );
  }
  const max = Math.max(...items.map(i => i.plays), 1);
  return (
    <RankListShell title={title} kicker={kicker} seeAllHref={seeAllHref}>
      {items.map((it, i) => {
        const genres = it.genres.slice(0, 2).join(' · ');
        return (
          <RankRow
            key={i}
            rank={i}
            plays={it.plays}
            max={max}
            art={
              // Plays the listener's own most-played tracks by this artist.
              <PlayCover
                collection={{ kind: 'artist', id: it.id, name: it.name }}
                src={it.imageUrl}
                size={48}
                round
                fallback={it.name.charAt(0).toUpperCase() || '師'}
              />
            }
            detail={`${it.uniqueTracks.toLocaleString()} ${it.uniqueTracks === 1 ? 'track' : 'tracks'}`}
          >
            <div className="rank-row-title">
              <SpotifyLink kind="artist" id={it.id} label={it.name}>
                {it.name}
              </SpotifyLink>
            </div>
            <div className="rank-row-byline">
              {genres && <>{genres}{' · '}</>}
              <Mono style={{ fontSize: 11 }}>{(it.share * 100).toFixed(1)}% of plays</Mono>
            </div>
          </RankRow>
        );
      })}
    </RankListShell>
  );
}

// ─────────────────────────────────────────────────────
// Album list
// ─────────────────────────────────────────────────────
interface AlbumListProps {
  title:    string;
  kicker:   string;
  items:    TopAlbum[];
}
export function AlbumRankList({ title, kicker, items }: AlbumListProps) {
  // Unlike tracks and artists, albums can legitimately be absent (a
  // listener who only plays singles), so the section simply steps aside.
  if (!items.length) return null;
  const max = Math.max(...items.map(i => i.plays), 1);
  return (
    <RankListShell title={title} kicker={kicker}>
      {items.map((it, i) => (
        <RankRow
          key={i}
          rank={i}
          plays={it.plays}
          max={max}
          art={
            <PlayCover
              collection={{ kind: 'album', id: it.id, name: `${cleanAlbumName(it.name)} by ${it.artist}` }}
              src={it.imageUrl}
              size={48}
              fallback="盤"
            />
          }
          detail={it.totalMs > 0 ? fmtMs(it.totalMs) : undefined}
        >
          <div className="rank-row-title">
            <SpotifyLink kind="album" id={it.id} label={cleanAlbumName(it.name)}>
              {cleanAlbumName(it.name)}
            </SpotifyLink>
          </div>
          <div className="rank-row-byline">
            by <em style={{ fontFamily: 'var(--font-mincho)', fontSize: 13 }}>{it.artist}</em>
            {' · '}
            <Mono style={{ fontSize: 11 }}>
              {it.uniqueTracks} {it.uniqueTracks === 1 ? 'track' : 'tracks'} played
            </Mono>
          </div>
        </RankRow>
      ))}
    </RankListShell>
  );
}

// ─────────────────────────────────────────────────────
// Shared shell + row
// ─────────────────────────────────────────────────────
function RankListShell({ title, kicker, seeAllHref, children }: {
  title:       string;
  kicker:      string;
  seeAllHref?: string;
  children:    React.ReactNode;
}) {
  return (
    <section style={{ padding: '24px 28px', borderBottom: '1px solid var(--rule)' }}>
      <div style={{ maxWidth: 1380, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 16, marginBottom: 16 }}>
          <div style={{ minWidth: 0 }}>
            <Caps>{kicker}</Caps>
            <h3 style={{ fontFamily: 'var(--font-serif)', fontWeight: 400, fontSize: 22, marginTop: 6, letterSpacing: '-0.01em' }}>
              {title}
            </h3>
          </div>
          {seeAllHref && (
            <Link href={seeAllHref} style={{
              fontFamily: 'var(--font-sans)', fontSize: 11, color: 'var(--ink)',
              borderBottom: '1px solid var(--ink)', paddingBottom: 1,
              textDecoration: 'none', fontWeight: 500, whiteSpace: 'nowrap',
            }}>See full chart →</Link>
          )}
        </div>
        <ol style={{ listStyle: 'none' }}>{children}</ol>
      </div>
    </section>
  );
}

function RankRow({ rank, plays, max, art, detail, children }: {
  rank:     number;
  plays:    number;
  max:      number;
  art:      React.ReactNode;
  /** Small mono line under the play count. */
  detail?:  string;
  children: React.ReactNode;
}) {
  const pct = Math.max(0, Math.min(100, (plays / max) * 100));
  return (
    <li className="list-row rank-row">
      <Display size={28} weight={400} className="rank-row-num" style={{ color: rank === 0 ? 'var(--ember)' : 'var(--accent)', lineHeight: 1 }}>
        {pad2(rank + 1)}
      </Display>
      {art}
      <div style={{ minWidth: 0 }}>
        {children}
        {/* Relative play bar */}
        <div aria-hidden="true" style={{ marginTop: 8, height: 2, background: 'var(--paper-3)', position: 'relative' }}>
          <div style={{ position: 'absolute', left: 0, top: 0, height: 2, width: `${pct}%`, background: rank === 0 ? 'var(--ember)' : 'var(--accent)', transition: 'width 500ms cubic-bezier(0.22, 1, 0.36, 1)' }} />
        </div>
      </div>
      <div style={{ textAlign: 'right', minWidth: 72 }}>
        <Mono style={{ fontSize: 16, color: 'var(--ink)', fontWeight: 500 }}>{plays.toLocaleString()}</Mono>
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 9, color: 'var(--dim)', letterSpacing: '0.05em', marginTop: 2, whiteSpace: 'nowrap' }}>
          {plays === 1 ? 'PLAY' : 'PLAYS'}
          {detail && <span className="rank-row-detail"> · {detail.toUpperCase()}</span>}
        </div>
      </div>
    </li>
  );
}

/** "Nov 3" on the listener's calendar (the server's own zone is UTC). */
function shortDate(iso: string, timeZone?: string): string {
  const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  try {
    return new Date(iso).toLocaleDateString('en-US', { ...options, timeZone });
  } catch {
    return new Date(iso).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
  }
}

function RankListEmpty({
  kicker, title, message,
}: {
  kicker:  string;
  title:   string;
  message: string;
}) {
  return (
    <section style={{ padding: '24px 28px', borderBottom: '1px solid var(--rule)' }}>
      <div style={{ maxWidth: 1380, margin: '0 auto' }}>
        <div style={{ marginBottom: 16 }}>
          <Caps>{kicker}</Caps>
          <h3
            style={{
              fontFamily: 'var(--font-serif)',
              fontWeight: 400,
              fontSize: 22,
              marginTop: 6,
              letterSpacing: '-0.01em',
            }}
          >
            {title}
          </h3>
        </div>
        <div
          style={{
            padding: '40px 24px',
            textAlign: 'center',
            border: '1px dashed var(--rule)',
          }}
        >
          <p
            style={{
              fontFamily: 'var(--font-mincho)',
              fontStyle: 'italic',
              fontSize: 16,
              color: 'var(--muted)',
              lineHeight: 1.55,
            }}
          >
            {message}
          </p>
        </div>
      </div>
    </section>
  );
}
