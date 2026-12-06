// SoundSage — home
// Three different pages live at "/", depending on who is asking:
//   • a visitor with no session — the landing page;
//   • signed in with nothing to listen from yet (no Spotify connection, no
//     imported history) — the prompt to connect or import;
//   • everyone else, including the demo — the Listen page.
// The almanac's overview, which used to be here, is at /overview.

import type { Metadata } from 'next';
import { auth } from '@/lib/auth';
import { hasAnyPlays } from '@/lib/import-plays';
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

  // The Listen page needs something to play from: a Spotify connection, or
  // history imported from another service (see /sources).
  const conn = await getSpotifyConnection(session.userId);
  if (!conn.connected && !(await hasAnyPlays(session.userId))) {
    return (
      <>
        <MotifRail tab="listen" />
        <ConnectSpotifyPrompt />
      </>
    );
  }

  return <ListenHome userId={session.userId} />;
}
