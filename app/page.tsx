// SoundSage — home
// Three different pages live at "/", depending on who is asking:
//   • a visitor with no session — the landing page;
//   • signed in but not connected to Spotify — the prompt to connect;
//   • everyone else, including the demo — the Listen page.
// The almanac's overview, which used to be here, is at /overview.

import type { Metadata } from 'next';
import { auth } from '@/lib/auth';
import { getSpotifyConnection } from '@/lib/page-data';
import { Landing } from '@/components/Landing';
import { MotifRail } from '@/components/motif/MotifRail';
import { ConnectSpotifyPrompt } from '@/components/EmptyState';
import { ListenHome } from '@/components/listen/ListenHome';

// Rendered on every request: what this page is depends on the session and
// the demo cookie, neither of which a cached copy could know about.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  // The landing page keeps the site's default title; the Listen page names itself.
  return (await auth()) ? { title: 'Listen' } : {};
}

export default async function HomePage() {
  const session = await auth();
  if (!session) return <Landing />;

  const conn = await getSpotifyConnection(session.userId);
  if (!conn.connected) {
    return (
      <>
        <MotifRail tab="listen" />
        <ConnectSpotifyPrompt />
      </>
    );
  }

  return <ListenHome userId={session.userId} />;
}
