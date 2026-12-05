// The playlist pages belong to the Listen tab and open with its motif band,
// rendered here — outside the pages' Suspense boundary — so it stays put
// while a playlist loads.

import type { Metadata } from 'next';
import { MotifRail } from '@/components/motif/MotifRail';

export const metadata: Metadata = { title: 'Playlists' };

export default function PlaylistsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <MotifRail tab="listen" />
      {children}
    </>
  );
}
