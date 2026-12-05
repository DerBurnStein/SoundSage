import { type NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { overLimit } from '@/lib/rate-limit';
import { LIBRARY_STATUS } from '@/lib/listen-library';
import { getAlbumTracks } from '@/lib/spotify-library';
import { isSpotifyId } from '@/lib/playback';

export const dynamic = 'force-dynamic';

/**
 * GET /api/listen/album?id=<spotify album id>
 * An album's tracks in running order — what pressing play on a suggested
 * album queues. (Albums the listener has already played are queued from
 * their own history instead; see /api/player/queue.) Open to the demo.
 *   200 { tracks: PlayerTrack[] }
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error;

  const id = new URL(req.url).searchParams.get('id');
  if (!isSpotifyId(id)) return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  if (await overLimit(req, session, 'listen', 90)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '30' } });
  }

  const album = await getAlbumTracks(id);
  if (!album.ok) {
    return NextResponse.json({ error: album.reason }, { status: LIBRARY_STATUS[album.reason] });
  }
  return NextResponse.json({ tracks: album.value }, { headers: { 'Cache-Control': 'private, no-store' } });
}
