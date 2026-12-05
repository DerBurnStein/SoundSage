import { type NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { overLimit } from '@/lib/rate-limit';
import { TRACK_ID_RE } from '@/lib/catalog-read';
import { resolveLyrics } from '@/lib/lyrics';

export const dynamic = 'force-dynamic';

/**
 * GET /api/player/lyrics?id=<trackId>
 * Lyrics for the Now Playing panel — timed where the lyrics database has
 * timings. Always 200 for a well-formed id; "nothing found" is an answer.
 *   200 { state: 'found' | 'instrumental' | 'none', synced, lines: [{ t, text }] }
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error;

  const id = new URL(req.url).searchParams.get('id') ?? '';
  if (!TRACK_ID_RE.test(id)) return NextResponse.json({ error: 'bad_id' }, { status: 400 });
  if (await overLimit(req, session, 'panel', 120)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '30' } });
  }

  const lyrics = await resolveLyrics(id);
  return NextResponse.json(lyrics, { headers: { 'Cache-Control': 'private, no-store' } });
}
