// SoundSage — Synthetic history endpoint
//
// Triggered when the user picks "Use synthetic data" in onboarding (or
// re-runs from Settings). Synchronously generates a plausible play log so
// every chart is populated immediately. Marked source='synthetic' and
// replaced wholesale when ESH or Last.FM data arrives.

import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { generateSyntheticHistory } from '@/lib/synthetic-history';
import { db } from '@/lib/db';
import { invalidatePrefix } from '@/lib/cache';
import logger from '@/lib/logger';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(): Promise<NextResponse> {
  const { session, error } = await requireAuth();
  if (error) return error;

  const { userId } = session;

  // An estimate is a stand-in for history we don't have. Once the real
  // history has been imported, generating one would mix guesses into it.
  const imported = await db.listeningEvent.findFirst({
    where: { userId, source: { in: ['extended_history', 'lastfm_import'] } },
    select: { id: true },
  });
  if (imported) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Your real listening history is already imported, so there is nothing to estimate.',
      },
      { status: 409 }
    );
  }

  try {
    const result = await generateSyntheticHistory(userId);

    await db.user
      .update({
        where: { id: userId },
        data: {
          onboardingCompletedAt: new Date(),
          onboardingChoice: 'synthetic',
        },
      })
      .catch((err) =>
        logger.warn({ userId, err: String(err) }, 'synthetic: onboarding flag failed')
      );

    await invalidatePrefix(`stats:${userId}:`);

    logger.info({ userId, result }, 'synthetic: generation complete');
    return NextResponse.json({
      ok: true,
      totalPlaysGenerated: result.totalPlaysGenerated,
      byRange: result.byRange,
    });
  } catch (err) {
    logger.error({ userId, err: String(err) }, 'synthetic: generation failed');
    // The detail is in the log; the person asking gets something they can act on.
    const needsReconnect = /reconnect|revoked|No Spotify account/i.test(String(err));
    return NextResponse.json(
      {
        ok: false,
        error: needsReconnect
          ? 'Spotify needs to be reconnected before an estimate can be built.'
          : 'The estimate couldn’t be built just now. Try again in a minute.',
      },
      { status: needsReconnect ? 409 : 500 }
    );
  }
}
