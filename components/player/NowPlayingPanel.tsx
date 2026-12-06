// SoundSage — Now Playing panel
//
// The column that opens beside the page while something is playing: the
// sleeve at full size, the lyrics, and what is known about the song — where
// it sits in the listener's own almanac, when it came out, who made it.
// The panel takes its colour from the sleeve (see lib/artwork-tint).
//
// On wide screens it docks to the right and the page makes room; on smaller
// ones it slides over the page and is dismissed like a sheet. Whether it is
// open is part of the player's state (PlayerProvider), so it survives moving
// between tabs.
//
// Each card fetches its own data, keyed by track, so the sleeve and title
// change the instant a track does and the cards fill in behind them.

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Artwork, SpotifyLink, fmtMs, sizedImage, spotifyUrl } from '../primitives';
import { formatClock } from '@/lib/playback';
import { tintVariables } from '@/lib/artwork-tint';
import { activeLineIndex, type LyricLine } from '@/lib/lyrics-parse';
import type { Lyrics } from '@/lib/lyrics';
import type { TrackInfo } from '@/lib/track-info';
import type { Credits, CreditGroup } from '@/lib/credits';
import {
  PANEL_DOCKED_QUERY,
  useNowShowing,
  usePlayer,
  usePlayerPosition,
  type PlayerTrack,
  type Showing,
} from './PlayerProvider';
import { PauseIcon, PlayIcon, Spinner, usePlay } from './PlayCover';
import { Scrubber, SkipIcon, CloseIcon, placeLine } from './PlayerBar';
import { useArtworkTint } from './useArtworkTint';

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as T;
}

export function NowPlayingPanel() {
  const { panelOpen, setPanelOpen } = usePlayer();
  // Whatever the bar is about: this page's player, or another device.
  const now = useNowShowing();
  const track = now?.track;
  const tint = useArtworkTint(track?.imageUrl);
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const showing = !!now && panelOpen;

  // As a sheet over the page, the panel takes the keyboard when it opens
  // and gives it back to the button that opened it when it closes. Docked
  // beside the page it is just another part of the page, and leaves focus be.
  useEffect(() => {
    if (!showing) return;
    let docked = true;
    try {
      docked = window.matchMedia(PANEL_DOCKED_QUERY).matches;
    } catch {}
    if (docked) return;
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, [showing]);

  // Escape dismisses the sheet; on a wide screen, where the panel is part
  // of the layout, only when the keyboard is actually inside it.
  useEffect(() => {
    if (!showing) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      let docked = false;
      try {
        docked = window.matchMedia(PANEL_DOCKED_QUERY).matches;
      } catch {}
      if (!docked || panelRef.current?.contains(document.activeElement)) setPanelOpen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showing, setPanelOpen]);

  // A new track starts at the top of the panel.
  const scrollRef = useRef<HTMLDivElement>(null);
  const trackId = track?.id;
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [trackId]);

  if (!showing || !now || !track) return null;

  return (
    <>
      {/* Behind the sheet on smaller screens; hidden where the panel docks. */}
      <div className="np-scrim" onClick={() => setPanelOpen(false)} aria-hidden="true" />
      <aside
        ref={panelRef}
        className="np-panel"
        aria-label="Now playing"
        data-where={now.where}
        style={tintVariables(tint) as React.CSSProperties}
      >
        <header className="np-head">
          <div className="np-head-text">
            <span className="np-kicker">Now playing</span>
            {now.source && (
              <span className="np-source">
                from{' '}
                {now.source.href ? (
                  <Link href={now.source.href} className="quiet-link">
                    {now.source.label}
                  </Link>
                ) : (
                  now.source.label
                )}
              </span>
            )}
          </div>
          <button
            ref={closeRef}
            type="button"
            className="player-btn"
            onClick={() => setPanelOpen(false)}
            aria-label="Close Now Playing"
            title="Close"
          >
            <CloseIcon />
          </button>
        </header>

        <div ref={scrollRef} className="np-scroll">
          <Sleeve now={now} />
          <PhoneTransport now={now} />
          <Details now={now} />
        </div>
      </aside>
    </>
  );
}

// ─── Sleeve and title ───────────────────────────────────────────────────────

function Sleeve({ now }: { now: Showing }) {
  const { attribution } = usePlayer();
  const { track, mode, where } = now;
  const cover = sizedImage(track.imageUrl, 340);
  return (
    <div className="np-sleeve">
      <div className="np-cover">
        {cover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={cover} alt={track.album ? `Cover of ${track.album}` : ''} width={640} height={640} />
        ) : (
          <span aria-hidden="true">曲</span>
        )}
      </div>
      <h2 className="np-title">
        <SpotifyLink kind="track" id={track.id} label={track.name}>
          {track.name}
        </SpotifyLink>
      </h2>
      <div className="np-artist">{track.artist}</div>
      {/* Where the music is coming out, then how. */}
      <div className="np-mode" data-mode={mode} data-where={where}>
        {placeLine(now)}
        {where === 'elsewhere'
          ? ' · outside SoundSage'
          : mode === 'spotify'
            ? ' · Full track · Spotify'
            : ` · 30-second preview${attribution ? ` · ${attribution.label}` : ''}`}
      </div>
      {where === 'elsewhere' && (
        <button type="button" className="np-wide-btn np-here-btn" onClick={now.bringHere}>
          <PlayIcon size={13} />
          {now.canControl ? 'Listen here instead' : 'Play it here'}
        </button>
      )}
    </div>
  );
}

/** Scrubber and transport for phones, where the docked bar has no room for them. */
function PhoneTransport({ now }: { now: Showing }) {
  const playing = now.status === 'playing';
  return (
    <div className="np-transport">
      <Scrubber />
      {/* Another device that can't be steered from here has no transport to
          offer; the sleeve's "Play it here" is the one thing to press. */}
      {now.canControl && (
        <div className="np-transport-buttons">
          <button type="button" className="player-btn" onClick={now.prev} disabled={!now.hasPrev} aria-label="Previous track">
            <SkipIcon back />
          </button>
          <button type="button" className="player-btn player-btn-main" onClick={now.toggle} aria-label={playing ? 'Pause' : 'Play'}>
            {now.status === 'loading' ? <Spinner size={18} /> : playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
          </button>
          <button type="button" className="player-btn" onClick={now.next} disabled={!now.hasNext} aria-label="Next track">
            <SkipIcon />
          </button>
        </div>
      )}
    </div>
  );
}

// ─── The cards ──────────────────────────────────────────────────────────────

function Details({ now }: { now: Showing }) {
  const { track } = now;
  const info = useQuery<TrackInfo>({
    queryKey: ['player-info', track.id],
    queryFn: () => getJson<TrackInfo>(`/api/player/info?id=${encodeURIComponent(track.id)}`),
    staleTime: 5 * 60_000,
    retry: false,
  });

  return (
    <>
      {/* The Sage's word on the set that is on, when the queue is a programme. */}
      {now.where === 'here' && <SageCard />}
      <LyricsCard trackId={track.id} now={now} />
      <AlmanacCard info={info.data} loading={info.isLoading} />
      <AboutCard info={info.data} track={track} />
      <CreditsCard trackId={track.id} info={info.data} fallbackArtist={track.artist} />
      <ArtistCard info={info.data} />
      {/* The queue is this page's own; what another device has lined up isn't known here. */}
      {now.where === 'here' && <UpNext />}
    </>
  );
}

function Card({
  kanji,
  title,
  tinted,
  action,
  children,
  label,
}: {
  kanji: string;
  title: string;
  tinted?: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
  label?: string;
}) {
  return (
    <section className="np-card" data-tinted={tinted ? 'true' : undefined} aria-label={label ?? title}>
      <div className="np-card-head">
        <h3 className="np-card-title">
          <span aria-hidden="true" className="np-card-kanji">{kanji}</span>
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

// ─── From the Sage ──────────────────────────────────────────────────────────

/**
 * While the Sage's programme plays (components/listen/Programme.tsx), the
 * introduction to the set that is on: which set it is, and why these songs.
 * It is the nearest thing here to a DJ speaking between records.
 */
function SageCard() {
  const { source, index } = usePlayer();
  const sets = source?.sets;
  if (!sets || sets.length === 0) return null;
  const at = sets.findIndex((s) => index >= s.from && index < s.from + s.count);
  const set = at >= 0 ? sets[at] : undefined;
  if (!set) return null;
  return (
    <Card kanji="番" title="From the Sage">
      <p className="np-sage-set">
        Set {at + 1} of {sets.length} · {set.title}
      </p>
      <p className="np-sage-note">{set.note}</p>
    </Card>
  );
}

// ─── Lyrics ─────────────────────────────────────────────────────────────────

function LyricsCard({ trackId, now }: { trackId: string; now: Showing }) {
  const { mode } = now;
  const [expanded, setExpanded] = useState(false);
  const { data, isLoading, isError } = useQuery<Lyrics>({
    queryKey: ['player-lyrics', trackId],
    queryFn: () => getJson<Lyrics>(`/api/player/lyrics?id=${encodeURIComponent(trackId)}`),
    staleTime: 60 * 60_000,
    retry: false,
  });
  // Each track starts with the short view.
  useEffect(() => setExpanded(false), [trackId]);

  const found = data?.state === 'found' && data.lines.length > 0;
  // Timings describe the whole track; a 30-second clip starts somewhere in
  // the middle of it, so there is nothing to follow along to.
  const following = found && data!.synced && mode === 'spotify';

  return (
    <Card
      kanji="詞"
      title="Lyrics"
      tinted
      action={
        found && data!.lines.length > 5 ? (
          <button type="button" className="np-card-action" onClick={() => setExpanded((e) => !e)} aria-expanded={expanded}>
            {expanded ? 'Show less' : 'Show all'}
          </button>
        ) : undefined
      }
    >
      {isLoading ? (
        <div className="np-lyrics-wait" aria-hidden="true">
          <span style={{ width: '82%' }} />
          <span style={{ width: '64%' }} />
          <span style={{ width: '74%' }} />
        </div>
      ) : found ? (
        <>
          {following ? (
            <FollowingLyrics lines={data!.lines} expanded={expanded} onSeek={now.canControl ? now.seek : null} />
          ) : (
            <StillLyrics lines={data!.lines} expanded={expanded} />
          )}
          <p className="np-card-foot">
            {data!.synced && !following && <>Follows along line by line when a track plays in full. </>}
            Lyrics from{' '}
            <a href="https://lrclib.net" target="_blank" rel="noopener noreferrer">
              LRCLIB
            </a>
          </p>
        </>
      ) : (
        <p className="np-card-empty">
          {data?.state === 'instrumental'
            ? 'An instrumental — no words to this one.'
            : isError
              ? 'Couldn’t look up the lyrics just now.'
              : 'No lyrics on file for this one.'}
        </p>
      )}
    </Card>
  );
}

/** Words without timings: the opening lines, or all of them. */
function StillLyrics({ lines, expanded }: { lines: LyricLine[]; expanded: boolean }) {
  const shown = expanded ? lines : lines.slice(0, 5);
  return (
    <div className="np-lyrics" data-expanded={expanded ? 'true' : undefined} data-still="true">
      {shown.map((line, i) => (
        <p key={i} className="np-line" data-gap={line.text ? undefined : 'true'}>
          {line.text || '·'}
        </p>
      ))}
    </div>
  );
}

/**
 * Watches the playback position and reports which line is being sung. Kept
 * apart from the lines themselves: the position ticks four times a second,
 * but the lines only need drawing again when the current one changes.
 */
function LineClock({ lines, onLine }: { lines: LyricLine[]; onLine: (index: number) => void }) {
  const position = usePlayerPosition();
  // A hair early reads as "in time"; exactly on the beat reads as late.
  const index = activeLineIndex(lines, position + 250);
  useEffect(() => onLine(index), [index, onLine]);
  return null;
}

/**
 * Timed lyrics that keep pace with the track. Click a line to jump to it —
 * where jumping is possible: music on another device that can't be steered
 * from here (`onSeek` null) is only followed.
 */
function FollowingLyrics({
  lines,
  expanded,
  onSeek,
}: {
  lines: LyricLine[];
  expanded: boolean;
  onSeek: ((ms: number) => void) | null;
}) {
  const [active, setActive] = useState(-1);
  const boxRef = useRef<HTMLDivElement>(null);
  const lastScrollByHand = useRef(0);

  // In the full view, keep the current line in the middle — unless the
  // listener has just scrolled away to read ahead.
  useEffect(() => {
    if (!expanded) return;
    const box = boxRef.current;
    if (!box || active < 0) return;
    if (Date.now() - lastScrollByHand.current < 4000) return;
    const line = box.children[active] as HTMLElement | undefined;
    if (!line) return;
    box.scrollTo({ top: line.offsetTop - box.clientHeight / 2 + line.clientHeight / 2, behavior: 'smooth' });
  }, [active, expanded]);

  const clock = <LineClock lines={lines} onLine={setActive} />;

  if (!expanded) {
    // The short view: the line being sung and the two after it.
    const from = Math.max(0, active);
    const view = lines.slice(from, from + 3);
    return (
      <>
        {clock}
        <div className="np-lyrics" data-following="true">
          {view.map((line, i) => (
            <p
              key={from + i}
              className="np-line"
              data-state={active >= 0 && i === 0 ? 'now' : 'next'}
              data-gap={line.text ? undefined : 'true'}
            >
              {line.text || '♪'}
            </p>
          ))}
        </div>
      </>
    );
  }

  return (
    <>
      {clock}
      <div
        ref={boxRef}
        className="np-lyrics"
        data-expanded="true"
        data-following="true"
        onWheel={() => (lastScrollByHand.current = Date.now())}
        onTouchMove={() => (lastScrollByHand.current = Date.now())}
      >
        {lines.map((line, i) => (
          <p
            key={i}
            className="np-line"
            data-state={i === active ? 'now' : i < active ? 'past' : 'next'}
            data-gap={line.text ? undefined : 'true'}
          >
            {!line.text ? (
              '♪'
            ) : onSeek ? (
              <button
                type="button"
                className="np-line-btn"
                onClick={() => line.t != null && onSeek(line.t)}
                title={`Jump to ${formatClock(line.t ?? 0)}`}
              >
                {line.text}
              </button>
            ) : (
              line.text
            )}
          </p>
        ))}
      </div>
    </>
  );
}

// ─── In your almanac ────────────────────────────────────────────────────────

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function monthName(key: string): string {
  const [y, m] = key.split('-').map(Number);
  if (!y || !m) return key;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function AlmanacCard({ info, loading }: { info: TrackInfo | undefined; loading: boolean }) {
  const you = info?.you;
  return (
    <Card kanji="暦" title="In your almanac">
      {loading || !info ? (
        loading ? <Wait rows={3} /> : <p className="np-card-empty">Couldn’t look this one up just now.</p>
      ) : !you || you.plays === 0 ? (
        <p className="np-card-empty">Not in your almanac yet — it hasn’t come up in your listening history.</p>
      ) : (
        <>
          <div className="np-figures">
            <div>
              <span className="np-figure">{you.plays.toLocaleString()}</span>
              <span className="np-figure-label">{you.plays === 1 ? 'play' : 'plays'}</span>
            </div>
            {you.rank != null && (
              <div>
                <span className="np-figure">№ {you.rank.toLocaleString()}</span>
                <span className="np-figure-label">among your tracks</span>
              </div>
            )}
          </div>
          <dl className="np-facts">
            {you.firstPlayedAt && <Fact term="First heard">{day(you.firstPlayedAt)}</Fact>}
            {you.lastPlayedAt && <Fact term="Last heard">{day(you.lastPlayedAt)}</Fact>}
            {you.peak && you.plays > 2 && (
              <Fact term="Busiest month">
                {monthName(you.peak.month)} · {you.peak.plays} {you.peak.plays === 1 ? 'play' : 'plays'}
              </Fact>
            )}
            {you.totalMs >= 60_000 && <Fact term="Time spent">{fmtMs(you.totalMs)}</Fact>}
          </dl>
        </>
      )}
    </Card>
  );
}

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="np-fact">
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Wait({ rows }: { rows: number }) {
  return (
    <div className="np-wait" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} style={{ width: `${88 - i * 14}%` }} />
      ))}
    </div>
  );
}

// ─── About the song ─────────────────────────────────────────────────────────

/** "2 October 2000", "October 2000" or "2000", as precisely as Spotify knows it. */
function releaseDate(date: string, precision: string | null): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!y) return date;
  if (precision === 'year' || !m) return String(y);
  const at = new Date(Date.UTC(y, m - 1, d || 1));
  return at.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    ...(precision === 'day' && d ? { day: 'numeric' } : {}),
    timeZone: 'UTC',
  });
}

const ALBUM_TYPE: Record<string, string> = { album: 'Album', single: 'Single', compilation: 'Compilation' };

function AboutCard({ info, track }: { info: TrackInfo | undefined; track: PlayerTrack }) {
  const release = info?.release;
  const album = info?.track.album.name ?? track.album;
  const length = info?.track.durationMs ?? track.durationMs;
  const genres = info?.artist?.genres ?? [];
  if (!album && !release && !length) return null;
  return (
    <Card kanji="盤" title="About the song">
      <dl className="np-facts">
        {album && (
          <Fact term={ALBUM_TYPE[release?.albumType ?? ''] ?? 'Album'}>
            <SpotifyLink kind="album" id={info?.track.album.id} label={album}>
              {album}
            </SpotifyLink>
          </Fact>
        )}
        {release?.date && <Fact term="Released">{releaseDate(release.date, release.precision)}</Fact>}
        {release?.trackNumber && release.totalTracks && release.totalTracks > 1 && (
          <Fact term="Track">
            {release.trackNumber} of {release.totalTracks}
          </Fact>
        )}
        {length ? <Fact term="Length">{formatClock(length)}</Fact> : null}
        {genres.length > 0 && <Fact term="Genre">{genres.slice(0, 3).join(' · ')}</Fact>}
        {release?.explicit && <Fact term="Lyrics">Explicit</Fact>}
      </dl>
      {release?.copyright && <p className="np-card-foot">{release.copyright}</p>}
    </Card>
  );
}

// ─── Credits ────────────────────────────────────────────────────────────────

function CreditsCard({
  trackId,
  info,
  fallbackArtist,
}: {
  trackId: string;
  info: TrackInfo | undefined;
  fallbackArtist: string;
}) {
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [trackId]);
  // Credits cost their source two unhurried requests per new track, so
  // they aren't asked for until a track has been on for a moment — someone
  // skipping through a list shouldn't set off a lookup per skip.
  const settled = useSettled(trackId, 1500);
  const { data, isPending } = useQuery<Credits>({
    queryKey: ['player-credits', trackId],
    queryFn: () => getJson<Credits>(`/api/player/credits?id=${encodeURIComponent(trackId)}`),
    enabled: settled === trackId,
    staleTime: 60 * 60_000,
    retry: false,
    // The source is often briefly busy; ask once more a little later.
    refetchInterval: (query) =>
      query.state.data?.state === 'unavailable' && query.state.dataUpdateCount < 2 ? 20_000 : false,
  });

  const groups = useMemo<CreditGroup[]>(() => {
    const artists = info?.track.artists.map((a) => a.name) ?? fallbackArtist.split(', ');
    const main: CreditGroup = { role: artists.length === 1 ? 'Artist' : 'Artists', people: artists.map((name) => ({ name })) };
    return [main, ...(data?.state === 'found' ? data.groups : [])];
  }, [info, fallbackArtist, data]);

  const total = groups.reduce((n, g) => n + g.people.length, 0);
  const long = total > 9;
  const shown = long && !all ? trimGroups(groups, 8) : groups;

  return (
    <Card
      kanji="匠"
      title="Credits"
      action={
        long ? (
          <button type="button" className="np-card-action" onClick={() => setAll((v) => !v)} aria-expanded={all}>
            {all ? 'Show less' : 'Show all'}
          </button>
        ) : undefined
      }
    >
      <div className="np-credits">
        {shown.map((group) => (
          <div key={group.role} className="np-credit-group">
            <div className="np-credit-role">{group.role}</div>
            <ul>
              {group.people.map((p) => (
                <li key={p.name}>
                  {p.name}
                  {p.detail && <span className="np-credit-detail"> · {p.detail}</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {isPending ? (
        <p className="np-card-foot">Looking up who made it…</p>
      ) : data?.state === 'found' && data.url ? (
        <p className="np-card-foot">
          Credits from{' '}
          <a href={data.url} target="_blank" rel="noopener noreferrer">
            MusicBrainz
          </a>
        </p>
      ) : null}
    </Card>
  );
}

/** `value`, once it has stopped changing for `ms`; null until then. */
function useSettled<T>(value: T, ms: number): T | null {
  const [settled, setSettled] = useState<T | null>(null);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}

/** The first `limit` people across the groups, keeping the groups' order. */
function trimGroups(groups: CreditGroup[], limit: number): CreditGroup[] {
  const out: CreditGroup[] = [];
  let left = limit;
  for (const g of groups) {
    if (left <= 0) break;
    out.push({ role: g.role, people: g.people.slice(0, left) });
    left -= g.people.length;
  }
  return out;
}

// ─── The artist ─────────────────────────────────────────────────────────────

function ArtistCard({ info }: { info: TrackInfo | undefined }) {
  const artist = info?.artist;
  const play = usePlay(
    artist && artist.plays > 0 ? { collection: { kind: 'artist', id: artist.id, name: artist.name } } : null,
    artist ? `your favourites by ${artist.name}` : ''
  );
  if (!artist) return null;
  const href = spotifyUrl('artist', artist.id);
  return (
    <Card kanji="師" title="About the artist">
      <div className="np-artist-row">
        <Artwork src={artist.imageUrl} size={64} round fallback={artist.name.charAt(0).toUpperCase() || '師'} />
        <div className="np-artist-text">
          <div className="np-artist-name">
            {href ? (
              <a href={href} target="_blank" rel="noopener noreferrer" className="quiet-link" title={`Open ${artist.name} on Spotify`}>
                {artist.name}
              </a>
            ) : (
              artist.name
            )}
          </div>
          {artist.genres.length > 0 && <div className="np-artist-genres">{artist.genres.slice(0, 3).join(' · ')}</div>}
          <div className="np-artist-stat">
            {artist.plays > 0
              ? `${artist.plays.toLocaleString()} ${artist.plays === 1 ? 'play' : 'plays'} · ${artist.tracksHeard.toLocaleString()} ${artist.tracksHeard === 1 ? 'track' : 'tracks'} in your almanac`
              : 'New to your almanac'}
          </div>
        </div>
      </div>
      {artist.plays > 0 && (
        <button type="button" className="np-wide-btn" onClick={play.press} aria-label={play.label}>
          {play.loading ? <Spinner size={13} /> : play.playing ? <PauseIcon size={13} /> : <PlayIcon size={13} />}
          {play.active ? (play.playing ? 'Playing your favourites' : 'Paused') : 'Play your favourites'}
        </button>
      )}
    </Card>
  );
}

// ─── Next up ────────────────────────────────────────────────────────────────

function UpNext() {
  const { queue, index, jumpTo } = usePlayer();
  const coming = queue.slice(index + 1, index + 6);
  if (coming.length === 0) return null;
  const more = queue.length - (index + 1) - coming.length;
  return (
    <Card kanji="次" title="Next up">
      <ol className="np-next">
        {coming.map((t, i) => (
          <li key={`${t.id}:${index + 1 + i}`}>
            <button type="button" className="np-next-row" onClick={() => jumpTo(index + 1 + i)} title={`Play ${t.name}`}>
              <Artwork src={t.imageUrl} size={36} fallback="曲" />
              <span className="np-next-text">
                <span className="np-next-title">{t.name}</span>
                <span className="np-next-artist">{t.artist}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
      {more > 0 && (
        <p className="np-card-foot">
          and {more.toLocaleString()} more
        </p>
      )}
    </Card>
  );
}
