// SoundSage — one playlist (/playlists/<id>)
// `id` is a Spotify playlist id, 'liked' for Liked Songs, or — in the demo —
// one of the demo's own playlist ids. The first hundred tracks are fetched
// here; the page loads the rest as it is scrolled.

export const dynamic = 'force-dynamic';

import { notFound } from 'next/navigation';
import { auth } from '@/lib/auth';
import { getSpotifyConnection } from '@/lib/page-data';
import { openPlaylistFor } from '@/lib/listen-library';
import type { LibraryFailure } from '@/lib/spotify-library';
import { ViewHeader } from '@/components/ViewHeader';
import { SignInPrompt, ConnectSpotifyPrompt } from '@/components/EmptyState';
import { SignInButton } from '@/components/SignInButton';
import { PlaylistView } from '@/components/listen/PlaylistView';

interface PageProps {
  params: { id: string };
}

const EXPLANATIONS: Record<Exclude<LibraryFailure, 'not_found'>, { title: string; body: string }> = {
  not_connected: {
    title: 'Spotify isn’t connected',
    body: 'Connect Spotify to open your playlists here.',
  },
  needs_permission: {
    title: 'Spotify hasn’t been asked yet',
    body: 'This connection was made before SoundSage could show playlists. Go back to your playlists and choose “Show my playlists” to add read-only access.',
  },
  reconnect: {
    title: 'Spotify needs reconnecting',
    body: 'Spotify is no longer accepting this connection. Go back to your playlists and choose “Reconnect Spotify”, then open the playlist again.',
  },
  forbidden: {
    title: 'This playlist can’t be opened here',
    body: 'Spotify only shares the tracks of playlists you made yourself or co-edit. Playlists you follow open in Spotify instead.',
  },
  rate_limited: {
    title: 'One moment',
    body: 'Spotify asked us to slow down. Give it a minute and reload.',
  },
  unavailable: {
    title: 'Couldn’t reach Spotify',
    body: 'The playlist couldn’t be fetched just now. Reload to try again.',
  },
};

export default async function PlaylistPage({ params }: PageProps) {
  const session = await auth();
  if (!session) return <SignInPrompt action={<SignInButton />} />;

  const conn = await getSpotifyConnection(session.userId);
  if (!conn.connected) return <ConnectSpotifyPrompt spotifyOnly />;

  if (!/^[A-Za-z0-9-]{1,40}$/.test(params.id)) notFound();

  const opened = await openPlaylistFor(session, params.id);
  if (!opened.ok) {
    if (opened.reason === 'not_found') notFound();
    const why = EXPLANATIONS[opened.reason];
    return (
      <ViewHeader
        backHref="/playlists"
        backLabel="All playlists"
        kicker="Playlist"
        title={why.title}
        subtitle={why.body}
      />
    );
  }

  return <PlaylistView summary={opened.value.summary} initial={opened.value.page} />;
}
