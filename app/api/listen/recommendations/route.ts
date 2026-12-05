import { type NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { overLimit } from '@/lib/rate-limit';
import { resolveUserTimezone } from '@/lib/timezone';
import { getDiscoverShelves, getHistoryShelves } from '@/lib/recommendations';

export const dynamic = 'force-dynamic';
// The first "discover" request of the day asks two catalogues about several
// artists; give it room.
export const maxDuration = 30;

/**
 * GET /api/listen/recommendations?part=history|discover
 * Shelves of suggestions for the Listen page. Two parts, so the quick one
 * (from the listener's own almanac) isn't held up by the slow one (from the
 * catalogues). Open to the demo.
 *   200 { shelves: RecShelf[] }
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error;

  const part = new URL(req.url).searchParams.get('part');
  if (part !== 'history' && part !== 'discover') {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }
  if (await overLimit(req, session, 'recs', 30)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '30' } });
  }

  const tz = await resolveUserTimezone(session.userId, null);
  const shelves =
    part === 'history'
      ? await getHistoryShelves(session.userId, tz)
      : await getDiscoverShelves(session.userId, tz);
  return NextResponse.json({ shelves }, { headers: { 'Cache-Control': 'private, no-store' } });
}
