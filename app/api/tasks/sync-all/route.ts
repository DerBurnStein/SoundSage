import { type NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { enqueueSyncTask, usesCloudTasks } from '@/lib/tasks';
import { incrementalSync } from '@/lib/sync';
import { ensureDemo } from '@/lib/demo';
import { enrichLibrary } from '@/lib/enrichment';
import logger from '@/lib/logger';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

// Leave headroom under the scheduler's attempt deadline and the service's
// request timeout so the response always gets out.
const TOTAL_BUDGET_MS = 50_000;
const SYNC_CONCURRENCY = 3;

/**
 * The 15-minute housekeeping tick (Cloud Scheduler → this route).
 *
 * In order:
 *   1. Sync every healthy Spotify account that is due.
 *   2. Bring the public demo account's history up to the present.
 *   3. Spend whatever time is left on one enrichment batch (genres,
 *      portraits, artwork) across all libraries.
 *
 * All of it happens before the response is sent. Cloud Run only gives the
 * container CPU while a request is in flight, so work left running "in the
 * background" after responding would stall until the next request arrived.
 * (When a Cloud Tasks queue is configured, step 1 enqueues one task per
 * user instead and each task is its own request.)
 *
 * "Due" means: tokens present (needsReconnect = false), failureCount < 5
 * (a manual trigger resets it), and not synced in the last 15 minutes.
 *
 * Returns 200 with a summary; 5xx only for failures worth a scheduler retry.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  // The scheduler job sends X-CloudTasks-QueueName as a static header so
  // this endpoint is reachable from infrastructure but not random traffic.
  if (process.env.NODE_ENV === 'production') {
    const queueName = req.headers.get('X-CloudTasks-QueueName');
    if (!queueName) {
      logger.warn('sync-all: rejected request missing queue header');
      return new NextResponse('Forbidden', { status: 403 });
    }
  }

  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const threshold = new Date(Date.now() - 15 * 60 * 1000);

  let accounts: { userId: string }[];
  try {
    accounts = await db.spotifyAccount.findMany({
      where: {
        needsReconnect: false,
        failureCount: { lt: 5 },
        // The demo account has no real tokens; its history is generated.
        NOT: { accessToken: 'demo:placeholder' },
        OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: threshold } }],
      },
      select: { userId: true },
      orderBy: { lastSyncAt: { sort: 'asc', nulls: 'first' } },
    });
  } catch (err) {
    logger.error({ err: String(err) }, 'sync-all: failed to enumerate accounts');
    return new NextResponse('Internal Server Error', { status: 500 });
  }

  // ── 1. Syncs ──────────────────────────────────────────────────────────────
  let ok = 0;
  let failed = 0;
  let deferred = 0;

  if (usesCloudTasks()) {
    const results = await Promise.allSettled(
      accounts.map((a) => enqueueSyncTask({ userId: a.userId }))
    );
    ok = results.filter((r) => r.status === 'fulfilled').length;
    failed = results.length - ok;
  } else {
    // Keep a share of the budget for the demo refresh and enrichment.
    const syncDeadline = deadline - 15_000;
    let cursor = 0;
    const worker = async () => {
      while (cursor < accounts.length) {
        if (Date.now() > syncDeadline) return;
        const account = accounts[cursor++]!;
        try {
          await incrementalSync(account.userId, false);
          ok++;
        } catch (err) {
          failed++;
          logger.warn({ userId: account.userId, err: String(err) }, 'sync-all: sync failed');
        }
      }
    };
    await Promise.all(Array.from({ length: SYNC_CONCURRENCY }, worker));
    // Anyone we didn't reach is oldest-first next tick.
    deferred = Math.max(0, accounts.length - ok - failed);
  }

  if (failed > 0 || deferred > 0) {
    logger.warn({ ok, failed, deferred, total: accounts.length }, 'sync-all: incomplete pass');
  }

  // ── 2. Demo ───────────────────────────────────────────────────────────────
  const demo = await ensureDemo().catch((err) => {
    logger.warn({ err: String(err) }, 'sync-all: demo refresh failed');
    return null;
  });

  // ── 3. Enrichment ─────────────────────────────────────────────────────────
  let enriched = null;
  const left = deadline - Date.now();
  if (left > 6000) {
    enriched = await enrichLibrary({ budgetMs: left - 3000 }).catch((err) => {
      logger.warn({ err: String(err) }, 'sync-all: enrichment failed');
      return null;
    });
  }

  return NextResponse.json({
    synced: ok,
    failed,
    deferred,
    total: accounts.length,
    demo: demo ? { action: demo.action, inserted: demo.inserted } : null,
    enriched: enriched ? { progress: enriched.progress, remaining: enriched.remaining } : null,
  });
}
