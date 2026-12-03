// Records the browser's timezone for the signed-in user.
//
// Stats are bucketed by local day and local hour, so without this every
// account is measured in UTC: "today" rolls over mid-evening for anyone in
// the Americas and peak-hour charts sit hours off. The client reports its
// zone once per session (components/TimezoneSync.tsx).

import { NextResponse, type NextRequest } from 'next/server';
import { requireAuth } from '@/lib/session';
import { setUserTimezone } from '@/lib/timezone';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest): Promise<NextResponse> {
  // Demo sessions are accepted but ignored: the demo listener keeps its
  // own fixed timezone no matter where a visitor is.
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error;
  if (session.demo) return NextResponse.json({ changed: false });

  let body: { timezone?: unknown };
  try {
    body = (await req.json()) as { timezone?: unknown };
  } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 });
  }
  if (typeof body.timezone !== 'string' || body.timezone.length === 0) {
    return NextResponse.json({ error: 'timezone required' }, { status: 400 });
  }

  const result = await setUserTimezone(session.userId, body.timezone);
  return NextResponse.json(result);
}
