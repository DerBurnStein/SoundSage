import { type NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { getRecentHistory } from '@/lib/page-data';
import type { RecentHistoryResponse } from '@/types';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
// A window bounded by `since` (the "today" view) may ask for the whole of it.
const MAX_LIMIT_BOUNDED = 500;

export async function GET(req: NextRequest): Promise<NextResponse<RecentHistoryResponse>> {
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error as NextResponse<RecentHistoryResponse>;

  const params = req.nextUrl.searchParams;
  const cursorParam = params.get('cursor');
  const sinceParam = params.get('since');
  const since = sinceParam ? new Date(sinceParam) : null;
  if (since && isNaN(since.getTime())) {
    return NextResponse.json({ events: [], nextCursor: null }, { status: 400 });
  }

  const limitParam = parseInt(params.get('limit') ?? '', 10);
  const limit = Math.min(
    Number.isFinite(limitParam) && limitParam > 0 ? limitParam : DEFAULT_LIMIT,
    since ? MAX_LIMIT_BOUNDED : MAX_LIMIT
  );

  const cursor = cursorParam ? new Date(cursorParam) : null;
  if (cursorParam && (!cursor || isNaN(cursor.getTime()))) {
    return NextResponse.json({ events: [], nextCursor: null }, { status: 400 });
  }

  return NextResponse.json(await getRecentHistory(session.userId, cursor, limit, since));
}
