import { type NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { overLimit } from '@/lib/rate-limit';
import { LIBRARY_STATUS, playlistTracksFor } from '@/lib/listen-library';

export const dynamic = 'force-dynamic';

/**
 * GET /api/listen/playlists/<id>?offset=<n>
 * One page (up to fifty tracks) of a playlist, for "load more" on the
 * playlist page. `id` is a Spotify playlist id, 'liked' for Liked Songs, or
 * one of the demo's playlist ids.
 *   200 { tracks, total, next, skipped }
 */
export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
): Promise<NextResponse> {
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error;

  const id = params.id;
  const offset = Number(new URL(req.url).searchParams.get('offset') ?? '0');
  if (!/^[A-Za-z0-9-]{1,40}$/.test(id) || !Number.isInteger(offset) || offset < 0 || offset > 100_000) {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }
  if (await overLimit(req, session, 'listen', 90)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '30' } });
  }

  const page = await playlistTracksFor(session, id, offset);
  if (!page.ok) {
    return NextResponse.json({ error: page.reason }, { status: LIBRARY_STATUS[page.reason] });
  }
  return NextResponse.json(page.value, { headers: { 'Cache-Control': 'private, no-store' } });
}
