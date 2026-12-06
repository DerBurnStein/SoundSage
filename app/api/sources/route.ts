import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { sourcesSummary } from '@/lib/import-plays';

export const dynamic = 'force-dynamic';

/**
 * GET /api/sources
 * Where the listener's plays have come from: how many from each source and
 * over what dates, and how the identification of imported tracks is going.
 * Open to the demo.
 */
export async function GET(): Promise<NextResponse> {
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error;
  const summary = await sourcesSummary(session.userId);
  return NextResponse.json(summary, { headers: { 'Cache-Control': 'private, no-store' } });
}
