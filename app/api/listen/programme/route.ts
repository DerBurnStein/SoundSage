import { type NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { overLimit } from '@/lib/rate-limit';
import { resolveUserTimezone } from '@/lib/timezone';
import { MAX_EDITION, getProgramme } from '@/lib/programme';

export const dynamic = 'force-dynamic';

/**
 * GET /api/listen/programme?edition=<n>
 * The Sage's programme for the Listen page: a few short sets drawn from the
 * listener's own almanac, each with a line on why it is there (see
 * lib/programme.ts). `edition` 0 is the day's first; higher numbers are
 * further drafts, for "Another programme". Open to the demo.
 *   200 { programme: Programme | null }   null: not enough history yet
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error;

  const raw = new URL(req.url).searchParams.get('edition') ?? '0';
  const edition = Number(raw);
  if (!/^[0-9]{1,2}$/.test(raw) || edition > MAX_EDITION) {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }
  if (await overLimit(req, session, 'recs', 30)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '30' } });
  }

  const tz = await resolveUserTimezone(session.userId, null);
  const programme = await getProgramme(session.userId, tz, edition);
  return NextResponse.json({ programme }, { headers: { 'Cache-Control': 'private, no-store' } });
}
