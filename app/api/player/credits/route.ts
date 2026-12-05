import { type NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { overLimit } from '@/lib/rate-limit';
import { TRACK_ID_RE } from '@/lib/catalog-read';
import { resolveCredits } from '@/lib/credits';

export const dynamic = 'force-dynamic';
// Two paced MusicBrainz requests the first time a track is asked about.
export const maxDuration = 30;

/**
 * GET /api/player/credits?id=<trackId>
 * Who wrote, produced and played on a track, for the Now Playing panel.
 * Separate from /api/player/info because it is slow the first time and
 * often has nothing to say. Open to the demo.
 *   200 { state: 'found' | 'none' | 'unavailable', groups, url }
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error;

  const id = new URL(req.url).searchParams.get('id') ?? '';
  if (!TRACK_ID_RE.test(id)) return NextResponse.json({ error: 'bad_id' }, { status: 400 });
  // Tighter than the other panel lookups: each miss costs MusicBrainz two requests.
  if (await overLimit(req, session, 'credits', 40)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '30' } });
  }

  const credits = await resolveCredits(id);
  return NextResponse.json(credits, { headers: { 'Cache-Control': 'private, no-store' } });
}
