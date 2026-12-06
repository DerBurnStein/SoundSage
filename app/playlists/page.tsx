// SoundSage — all playlists (/playlists)
// Every playlist the listener keeps on Spotify, headed by Liked Songs. The
// ones they made open here; the ones they only follow link out to Spotify,
// which doesn't share those playlists' tracks with other apps.

export const dynamic = 'force-dynamic';

import { auth } from '@/lib/auth';
import { getSpotifyConnection } from '@/lib/page-data';
import { ViewHeader } from '@/components/ViewHeader';
import { SignInPrompt, ConnectSpotifyPrompt } from '@/components/EmptyState';
import { SignInButton } from '@/components/SignInButton';
import { PlaylistGrid } from '@/components/listen/Playlists';

export default async function PlaylistsPage() {
  const session = await auth();
  if (!session) return <SignInPrompt action={<SignInButton />} />;

  const conn = await getSpotifyConnection(session.userId);
  if (!conn.connected) return <ConnectSpotifyPrompt spotifyOnly />;

  return (
    <>
      <ViewHeader
        backHref="/"
        backLabel="Back to Listen"
        kicker="Your library"
        title="Playlists"
        subtitle="Press play on a cover, or open a playlist to see what is in it."
      />
      <PlaylistGrid />
    </>
  );
}
