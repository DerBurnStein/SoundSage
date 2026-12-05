// SoundSage — the listener's playlists
// The shelf on the Listen page and the full grid on /playlists. Both read
// the same cached request; both show Liked Songs first.
//
// Three situations need words rather than cards:
//   • the connection predates playlists — offer to add the permission;
//   • Spotify no longer honours the connection — say to reconnect;
//   • Spotify couldn't be reached — say so, and offer another go.

'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Caps } from '../primitives';
import type { PlaylistSummary } from '@/lib/library-map';
import { PlaylistCard } from './Cards';
import { Shelf, ShelfSkeleton } from './Shelf';

interface Listing {
  liked: PlaylistSummary | null;
  playlists: PlaylistSummary[];
  playlistAccess: boolean;
}

class ListingError extends Error {
  constructor(public reason: string) {
    super(reason);
  }
}

function usePlaylists() {
  return useQuery<Listing, ListingError>({
    queryKey: ['listen-playlists'],
    queryFn: async () => {
      const r = await fetch('/api/listen/playlists', { cache: 'no-store' });
      const body = (await r.json().catch(() => null)) as (Listing & { error?: string }) | null;
      if (!r.ok || !body) throw new ListingError(body?.error ?? 'unavailable');
      return body;
    },
    staleTime: 2 * 60_000,
    retry: false,
  });
}

const SHELF_LIMIT = 14;

/** A row of the listener's playlists for the Listen page. */
export function PlaylistShelf() {
  const { data, error, isLoading, refetch, isFetching } = usePlaylists();

  if (isLoading) return <ShelfSkeleton kicker="Your library" title="Your playlists" />;
  if (error || !data) {
    return (
      <Notice kicker="Your library" title="Your playlists">
        <Problem reason={error?.reason ?? 'unavailable'} onRetry={() => void refetch()} retrying={isFetching} />
      </Notice>
    );
  }

  const all = [...(data.liked ? [data.liked] : []), ...data.playlists];
  if (all.length === 0 && data.playlistAccess) {
    return (
      <Notice kicker="Your library" title="Your playlists">
        <p className="listen-note">You haven’t made any playlists on Spotify yet. When you do, they’ll appear here.</p>
      </Notice>
    );
  }

  return (
    <>
      {all.length > 0 && (
        <Shelf
          kicker="Your library"
          title="Your playlists"
          action={
            data.playlists.length > 0 ? (
              <Link href="/playlists" className="shelf-link">
                All {data.playlists.length + (data.liked ? 1 : 0)} →
              </Link>
            ) : undefined
          }
        >
          {all.slice(0, SHELF_LIMIT).map((p) => (
            <PlaylistCard key={p.id} playlist={p} />
          ))}
        </Shelf>
      )}
      {!data.playlistAccess && (
        <Notice kicker="Your library" title={all.length > 0 ? 'Bring in the rest' : 'Your playlists'}>
          <AccessPrompt />
        </Notice>
      )}
    </>
  );
}

/** Every playlist, as a grid. */
export function PlaylistGrid() {
  const { data, error, isLoading, refetch, isFetching } = usePlaylists();

  if (isLoading) {
    return (
      <div className="listen-band">
        <ul className="card-grid" aria-hidden="true">
          {Array.from({ length: 12 }, (_, i) => (
            <li key={i} className="card card-ghost">
              <div className="card-cover" />
              <div className="card-ghost-line" style={{ width: '78%' }} />
              <div className="card-ghost-line" style={{ width: '52%' }} />
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="listen-band">
        <Problem reason={error?.reason ?? 'unavailable'} onRetry={() => void refetch()} retrying={isFetching} />
      </div>
    );
  }

  const mine = [...(data.liked ? [data.liked] : []), ...data.playlists.filter((p) => p.openable)];
  const followed = data.playlists.filter((p) => !p.openable);
  return (
    <>
      {!data.playlistAccess && (
        <div className="listen-band">
          <AccessPrompt />
        </div>
      )}
      {mine.length > 0 && (
        <div className="listen-band">
          <ul className="card-grid">
            {mine.map((p) => (
              <PlaylistCard key={p.id} playlist={p} />
            ))}
          </ul>
        </div>
      )}
      {mine.length === 0 && data.playlistAccess && (
        <div className="listen-band">
          <p className="listen-note">You haven’t made any playlists on Spotify yet. When you do, they’ll appear here.</p>
        </div>
      )}
      {followed.length > 0 && (
        <div className="listen-band">
          <Caps>Made by others</Caps>
          <p className="listen-note" style={{ margin: '8px 0 18px' }}>
            Playlists you follow. Spotify only shares the tracks of playlists you made yourself, so these open in Spotify.
          </p>
          <ul className="card-grid">
            {followed.map((p) => (
              <PlaylistCard key={p.id} playlist={p} />
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

// ─── Words in place of cards ────────────────────────────────────────────────

function Notice({ kicker, title, children }: { kicker: string; title: string; children: React.ReactNode }) {
  return (
    <section className="shelf" aria-label={title}>
      <div className="shelf-inner">
        <div className="shelf-head">
          <div className="shelf-head-text">
            <Caps>{kicker}</Caps>
            <h2 className="shelf-title">{title}</h2>
          </div>
        </div>
        {children}
      </div>
    </section>
  );
}

/**
 * Sends the listener to Spotify to approve (or re-approve) the connection.
 * Playlists are part of every connect, so the same hand-off serves both
 * "add playlists to an old connection" and "this connection has lapsed".
 */
function useSpotifyHandOff() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function go() {
    setBusy(true);
    setFailed(false);
    try {
      const r = await fetch('/api/spotify/connect/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playlists: true }),
      });
      const body = r.ok ? ((await r.json()) as { url?: string }) : null;
      if (body?.url) {
        window.location.href = body.url;
        return;
      }
    } catch {
      // fall through
    }
    setBusy(false);
    setFailed(true);
  }

  return { busy, failed, go: () => void go() };
}

/** Asks Spotify for playlist access, for connections made before it was needed. */
function AccessPrompt() {
  const { busy, failed, go: allow } = useSpotifyHandOff();

  return (
    <div className="listen-prompt">
      <div>
        <p className="listen-prompt-title">Your playlists can live here too.</p>
        <p className="listen-note">
          SoundSage was connected before it could show playlists, so Spotify hasn’t been asked to share them. Saying
          yes adds read-only access to your playlists; nothing else about the connection changes.
        </p>
        {failed && (
          <p className="listen-note" role="alert" style={{ color: 'var(--ember)', marginTop: 8 }}>
            Couldn’t start the hand-off to Spotify. Try again in a moment.
          </p>
        )}
      </div>
      <button type="button" className="button-primary" onClick={allow} disabled={busy}>
        {busy ? 'Opening Spotify…' : 'Show my playlists'}
      </button>
    </div>
  );
}

const PROBLEMS: Record<string, string> = {
  reconnect: 'Spotify is no longer accepting this connection — access may have been removed on Spotify’s side. Reconnect and your playlists will be back.',
  not_connected: 'Connect Spotify to see your playlists here.',
  forbidden: 'Spotify refused to share your playlists with this account.',
  rate_limited: 'That was a lot of requests in a short time. Give it a minute.',
  needs_permission: 'Spotify hasn’t been asked to share your playlists yet.',
};

function Problem({ reason, onRetry, retrying }: { reason: string; onRetry: () => void; retrying: boolean }) {
  const handOff = useSpotifyHandOff();
  if (reason === 'needs_permission') return <AccessPrompt />;
  const canRetry = !(reason in PROBLEMS) || reason === 'rate_limited';
  const canReconnect = reason === 'reconnect' || reason === 'not_connected';
  return (
    <div className="listen-prompt">
      <div>
        <p className="listen-note" role="status">
          {PROBLEMS[reason] ?? 'Couldn’t reach Spotify for your playlists just now.'}
        </p>
        {handOff.failed && (
          <p className="listen-note" role="alert" style={{ color: 'var(--ember)', marginTop: 8 }}>
            Couldn’t start the hand-off to Spotify. Try again in a moment.
          </p>
        )}
      </div>
      {canRetry && (
        <button type="button" className="button-secondary" onClick={onRetry} disabled={retrying}>
          {retrying ? 'Trying…' : 'Try again'}
        </button>
      )}
      {canReconnect && (
        <button type="button" className="button-primary" onClick={handOff.go} disabled={handOff.busy}>
          {handOff.busy ? 'Opening Spotify…' : reason === 'reconnect' ? 'Reconnect Spotify' : 'Connect Spotify'}
        </button>
      )}
    </div>
  );
}
