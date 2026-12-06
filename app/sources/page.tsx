// SoundSage — Sources (/sources)
// Where a listener's plays come from and how to bring more in: connect
// Spotify, or import Apple Music and YouTube Music history from a file.
// Someone who uses neither Spotify nor this page has nothing to look at, so
// the "nothing here yet" prompts across the site point here.

export const dynamic = 'force-dynamic';

import type { Metadata } from 'next';
import { auth } from '@/lib/auth';
import { ViewHeader } from '@/components/ViewHeader';
import { SignInPrompt } from '@/components/EmptyState';
import { SignInButton } from '@/components/SignInButton';
import { SourcesManager } from '@/components/sources/SourcesManager';

export const metadata: Metadata = { title: 'Sources' };

export default async function SourcesPage() {
  const session = await auth();
  if (!session) return <SignInPrompt action={<SignInButton />} />;

  return (
    <>
      <ViewHeader
        backHref="/"
        backLabel="Back to Listen"
        kicker="Sources"
        title="Where your listening comes from"
        subtitle="Spotify is written down as you play. Apple Music and YouTube Music can be brought in from the history those services will send you."
      />
      <SourcesManager />
    </>
  );
}
