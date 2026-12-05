import { type NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { overLimit } from '@/lib/rate-limit';
import { LIBRARY_STATUS, listingFor } from '@/lib/listen-library';

export const dynamic = 'force-dynamic';

/**
 * GET /api/listen/playlists
 * The listener's playlists, headed by Liked Songs. Open to the demo, which
 * has playlists of its own.
 *   200 { liked, playlists, playlistAccess }
 *   4xx/5xx { error: <LibraryFailure> }
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error;
  if (await overLimit(req, session, 'listen', 90)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '30' } });
  }

  const listing = await listingFor(session);
  if (!listing.ok) {
    return NextResponse.json({ error: listing.reason }, { status: LIBRARY_STATUS[listing.reason] });
  }
  return NextResponse.json(listing.value, { headers: { 'Cache-Control': 'private, no-store' } });
}
