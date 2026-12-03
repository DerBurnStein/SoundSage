import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { enrichLibrary } from '@/lib/enrichment';
import logger from '@/lib/logger';

export const maxDuration = 60;

/**
 * Runs one enrichment batch (genres, portraits, artwork) for the current
 * user. Idempotent — call again while `remaining` is above zero. The app
 * does this on its own; the endpoint is kept for debugging.
 */
export async function POST(): Promise<NextResponse> {
  const { session, error } = await requireAuth();
  if (error) return error;

  try {
    const result = await enrichLibrary({ userId: session.userId, budgetMs: 25_000 });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    logger.error({ userId: session.userId, err: String(err) }, 'Manual enrichment failed');
    return NextResponse.json({ ok: false, error: 'enrichment failed' }, { status: 500 });
  }
}
