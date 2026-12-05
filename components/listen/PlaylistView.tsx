// SoundSage — one playlist
// The playlist's sleeve, name and length, Play and Shuffle, then its tracks.
// The first hundred tracks arrive with the page; the rest are fetched fifty
// at a time as the listener scrolls towards them — or all at once when they
// press Shuffle, so that a shuffle draws on the whole playlist rather than
// whichever part of it happens to be on screen.

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Caps, Mono, SpotifyLink, cleanAlbumName, pad2 } from '../primitives';
import { formatClock, formatDuration, shuffled } from '@/lib/playback';
import type { LibraryTrack, PlaylistSummary, TrackPage } from '@/lib/library-map';
import { usePlayer } from '../player/PlayerProvider';
import { PauseIcon, PlayCover, PlayIcon, TrackQueue } from '../player/PlayCover';
import { CoverArt } from './Cards';

/**
 * "Nov 3, 2026". Fixed locale and UTC so the server and every browser write
 * the same text — this list is rendered on both.
 */
function addedOn(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

const LOAD_FAILURES: Record<string, string> = {
  reconnect: 'Spotify is no longer accepting this connection — reconnect to load the rest.',
  rate_limited: 'Spotify asked us to slow down. Try again in a minute.',
};

export function PlaylistView({ summary, initial }: { summary: PlaylistSummary; initial: TrackPage }) {
  const player = usePlayer();
  const [tracks, setTracks] = useState<LibraryTrack[]>(initial.tracks);
  const [next, setNext] = useState<number | null>(initial.next);
  const [skipped, setSkipped] = useState(initial.skipped);
  const [loading, setLoading] = useState(false);
  const [gathering, setGathering] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // One fetch at a time: scrolling and Shuffle both want the next page.
  const busyRef = useRef(false);

  const liked = summary.kind === 'liked';
  const key = `playlist:${summary.id}`;
  const source = { label: summary.name, href: `/playlists/${summary.id}` };
  const total = Math.max(initial.total, tracks.length);

  /** One more page, or a sentence saying why not. */
  const fetchPage = useCallback(
    async (offset: number): Promise<TrackPage | string> => {
      try {
        const r = await fetch(`/api/listen/playlists/${encodeURIComponent(summary.id)}?offset=${offset}`, {
          cache: 'no-store',
        });
        const body = (await r.json().catch(() => null)) as (TrackPage & { error?: string }) | null;
        if (!r.ok || !body) return LOAD_FAILURES[body?.error ?? ''] ?? 'Couldn’t load more tracks just now.';
        return body;
      } catch {
        return 'Couldn’t reach the server.';
      }
    },
    [summary.id]
  );

  const loadMore = useCallback(async () => {
    if (next == null || busyRef.current) return;
    busyRef.current = true;
    setLoading(true);
    setProblem(null);
    const page = await fetchPage(next);
    if (typeof page === 'string') {
      setProblem(page);
    } else {
      setTracks((have) => [...have, ...page.tracks]);
      setSkipped((n) => n + page.skipped);
      setNext(page.next);
    }
    setLoading(false);
    busyRef.current = false;
  }, [next, fetchPage]);

  // Fetch the next page as the end of the list comes into view. The button
  // below does the same for anyone whose browser lacks the observer, and
  // after a failure (when fetching again automatically would just loop).
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || next == null || problem || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { rootMargin: '600px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [next, problem, loadMore]);

  const active = player.open && player.collectionKey === key;
  const playing = active && player.status === 'playing';
  const allLoaded = next == null;
  const runtime = tracks.reduce((ms, t) => ms + (t.durationMs ?? 0), 0);
  const remaining = total - tracks.length - skipped;

  function play() {
    if (active) return player.toggle();
    player.playQueue(tracks, 0, key, source);
  }
  /** Shuffles the whole playlist, fetching whatever of it hasn't been loaded yet. */
  async function shuffle() {
    let all = tracks;
    if (next != null && !busyRef.current) {
      // The pages take a moment, by which time the browser no longer counts
      // this as "inside the click" — so unlock audio now.
      player.prime();
      busyRef.current = true;
      setGathering(true);
      let from: number | null = next;
      let extraSkipped = 0;
      // A ceiling, so a playlist of many thousands can't hold the button hostage.
      for (let pages = 0; from != null && pages < 40; pages++) {
        const page = await fetchPage(from);
        if (typeof page === 'string') break; // shuffle what we have
        all = [...all, ...page.tracks];
        extraSkipped += page.skipped;
        from = page.next;
      }
      setTracks(all);
      setSkipped((n) => n + extraSkipped);
      setNext(from);
      setGathering(false);
      busyRef.current = false;
    }
    player.playQueue(shuffled(all), 0, key, { ...source, label: `${summary.name}, shuffled` });
  }

  return (
    <>
      <section className="playlist-head">
        <div className="playlist-head-inner">
          <div className="playlist-cover">
            <CoverArt imageUrl={summary.imageUrl} mosaic={summary.mosaic} liked={liked} fallback="集" />
          </div>
          <div className="playlist-head-text">
            <Link href="/playlists" className="quiet-link playlist-back">
              ← All playlists
            </Link>
            <Caps>{liked ? 'Your library' : 'Playlist'}</Caps>
            <h1 className="playlist-title">{summary.name}</h1>
            {summary.description && <p className="playlist-description">{summary.description}</p>}
            <p className="playlist-meta">
              {summary.owner && !liked && <>by {summary.owner} · </>}
              {total.toLocaleString('en-US')} {total === 1 ? 'track' : 'tracks'}
              {allLoaded && runtime > 0 && <> · {formatDuration(runtime)}</>}
            </p>
            <div className="playlist-actions">
              <button type="button" className="button-primary" onClick={play} disabled={tracks.length === 0}>
                {playing ? <PauseIcon size={13} /> : <PlayIcon size={13} />}
                {playing ? 'Pause' : active ? 'Resume' : 'Play'}
              </button>
              <button
                type="button"
                className="button-secondary"
                onClick={() => void shuffle()}
                disabled={tracks.length < 2 || gathering}
              >
                {gathering ? 'Gathering the playlist…' : 'Shuffle'}
              </button>
              {summary.spotifyUrl && (
                <a href={summary.spotifyUrl} target="_blank" rel="noopener noreferrer" className="shelf-link">
                  Open in Spotify ↗
                </a>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="playlist-body">
        <div className="playlist-body-inner">
          {tracks.length === 0 ? (
            <p className="listen-note" style={{ padding: '32px 0' }}>
              {skipped > 0
                ? 'Nothing in this playlist can be played here — it holds only local files or podcast episodes.'
                : 'This playlist is empty.'}
            </p>
          ) : (
            <TrackQueue tracks={tracks} source={source} collectionKey={key}>
              <ol className="track-table">
                {tracks.map((t, i) => (
                  <li
                    // The same track can be in a playlist twice.
                    key={`${t.id}:${i}`}
                    className="list-row play-row track-row"
                    data-active={player.open && player.track?.id === t.id ? 'true' : undefined}
                  >
                    <Mono className="track-row-num">{pad2(i + 1)}</Mono>
                    <PlayCover index={i} src={t.imageUrl} size={40} fallback="曲" />
                    <div className="track-row-main">
                      <div className="track-row-title">
                        <SpotifyLink kind="track" id={t.id} label={t.name}>
                          {t.name}
                        </SpotifyLink>
                      </div>
                      <div className="track-row-artist">{t.artist}</div>
                    </div>
                    <div className="track-row-album">{t.album ? cleanAlbumName(t.album) : ''}</div>
                    <Mono className="track-row-added">{addedOn(t.addedAt)}</Mono>
                    <Mono className="track-row-time">{t.durationMs ? formatClock(t.durationMs) : ''}</Mono>
                  </li>
                ))}
              </ol>
            </TrackQueue>
          )}

          {next != null && (
            <div ref={sentinelRef} className="playlist-more">
              {problem && (
                <p className="listen-note" role="alert">
                  {problem}
                </p>
              )}
              <button type="button" className="button-secondary" onClick={() => void loadMore()} disabled={loading}>
                {loading ? 'Loading…' : remaining > 0 ? `Load more · ${remaining.toLocaleString('en-US')} to go` : 'Load more'}
              </button>
            </div>
          )}
          {skipped > 0 && tracks.length > 0 && (
            <p className="listen-note playlist-skipped">
              {skipped === 1 ? 'One entry isn’t shown' : `${skipped} entries aren’t shown`} — local files and podcast
              episodes can’t be played here.
            </p>
          )}
        </div>
      </section>
    </>
  );
}
