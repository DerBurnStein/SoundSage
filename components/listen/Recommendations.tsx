// SoundSage — suggestion shelves
// "What else to listen to", in two batches: shelves worked out from the
// listener's own almanac arrive first; shelves that need the catalogues
// (unplayed records, neighbouring artists) follow a moment later the first
// time each day. See lib/recommendations.ts for how each is chosen.

'use client';

import { useQuery } from '@tanstack/react-query';
import type { RecShelf } from '@/lib/recommend-core';
import { AlbumCard, TrackCards } from './Cards';
import { Shelf, ShelfSkeleton } from './Shelf';

function useShelves(part: 'history' | 'discover') {
  return useQuery<RecShelf[]>({
    queryKey: ['listen-recs', part],
    queryFn: async () => {
      const r = await fetch(`/api/listen/recommendations?part=${part}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      return ((await r.json()) as { shelves: RecShelf[] }).shelves;
    },
    // The server rotates these by the day (and the hour); no need to ask
    // again while someone browses.
    staleTime: 10 * 60_000,
    retry: false,
  });
}

function ShelfOf({ shelf }: { shelf: RecShelf }) {
  return (
    <Shelf kicker={shelf.kicker} title={shelf.title} blurb={shelf.blurb}>
      {shelf.kind === 'tracks' ? (
        <TrackCards tracks={shelf.tracks} source={{ label: shelf.title }} />
      ) : (
        shelf.albums.map((a) => <AlbumCard key={a.id} album={a} />)
      )}
    </Shelf>
  );
}

export function Recommendations() {
  const history = useShelves('history');
  const discover = useShelves('discover');

  // One shelf from the almanac, then the new things, then the rest of the
  // almanac's. The new things get their place in the page from the start
  // (as a placeholder while they load), so their arrival doesn't shove
  // shelves that someone is already reading down the page.
  const [first, ...rest] = history.data ?? [];
  const fresh = discover.data ?? [];

  const settled = !history.isLoading && !discover.isLoading;
  const nothing = settled && !first && fresh.length === 0;
  return (
    <>
      {history.isLoading && <ShelfSkeleton kicker="From your almanac" title="Looking through your almanac…" />}
      {first && <ShelfOf shelf={first} />}
      {discover.isLoading ? (
        <ShelfSkeleton kicker="New to you" title="Asking around for things you haven’t heard…" />
      ) : (
        fresh.map((shelf) => <ShelfOf key={shelf.id} shelf={shelf} />)
      )}
      {rest.map((shelf) => (
        <ShelfOf key={shelf.id} shelf={shelf} />
      ))}
      {nothing && (
        <section className="shelf">
          <div className="shelf-inner">
            <p className="listen-note">
              Suggestions appear here once there is a little history to go on — a few weeks of plays is plenty.
            </p>
          </div>
        </section>
      )}
    </>
  );
}
