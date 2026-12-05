import { type NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { overLimit } from '@/lib/rate-limit';
import { resolveUserTimezone } from '@/lib/timezone';
import { TRACK_ID_RE } from '@/lib/catalog-read';
import { getTrackInfo } from '@/lib/track-info';

export const dynamic = 'force-dynamic';

/**
 * GET /api/player/info?id=<trackId>
 * What the Now Playing panel shows about a track: its release details, the
 * listener's own history with it, and its artist. Open to the demo.
 *   200 TrackInfo        404 { error: 'unknown_track' }
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error;

  const id = new URL(req.url).searchParams.get('id') ?? '';
  if (!TRACK_ID_RE.test(id)) return NextResponse.json({ error: 'bad_id' }, { status: 400 });
  if (await overLimit(req, session, 'panel', 120)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '30' } });
  }

  const tz = await resolveUserTimezone(session.userId, null);
  const info = await getTrackInfo(session.userId, id, tz);
  if (!info) return NextResponse.json({ error: 'unknown_track' }, { status: 404 });
  return NextResponse.json(info, { headers: { 'Cache-Control': 'private, no-store' } });
}
