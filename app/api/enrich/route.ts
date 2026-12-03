// One enrichment batch for the signed-in user's library.
//
// The browser calls this in a loop (components/EnrichmentRunner.tsx) while
// `remaining` is above zero and batches keep making progress. Each call
// does roughly twenty seconds of genre / portrait / artwork lookups and
// returns; see lib/enrichment.ts for why the work is cut up this way.

import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { enrichLibrary, enrichmentRemaining } from '@/lib/enrichment';
import { redis } from '@/lib/redis';
import logger from '@/lib/logger';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/** How much is waiting — cheap, used to decide whether to start the loop. */
export async function GET(): Promise<NextResponse> {
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error;
  if (session.demo) return NextResponse.json({ remaining: 0 });
  const remaining = await enrichmentRemaining(session.userId).catch(() => 0);
  return NextResponse.json({ remaining });
}

export async function POST(): Promise<NextResponse> {
  const { session, error } = await requireAuth();
  if (error) return error;
  const { userId } = session;

  // One batch at a time per user — a second tab shouldn't double the load
  // on the lookup services.
  const lockKey = `enrich:lock:${userId}`;
  let locked = true;
  try {
    locked = (await redis.set(lockKey, '1', 'EX', 45, 'NX')) === 'OK';
  } catch {
    locked = true;
  }
  if (!locked) {
    return NextResponse.json({ busy: true, progress: 0, remaining: 1 }, { status: 202 });
  }

  try {
    const result = await enrichLibrary({ userId, budgetMs: 20_000 });
    return NextResponse.json(result);
  } catch (err) {
    logger.error({ userId, err: String(err) }, 'enrich: batch failed');
    return NextResponse.json({ error: 'enrichment failed' }, { status: 500 });
  } finally {
    await redis.del(lockKey).catch(() => undefined);
  }
}
