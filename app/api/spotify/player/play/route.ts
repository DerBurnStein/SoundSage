import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/session';
import { db } from '@/lib/db';
import { ensureFreshToken } from '@/lib/spotify-tokens';
import { hasPlaybackScopes } from '@/lib/playback';
import logger from '@/lib/logger';

export const dynamic = 'force-dynamic';

const Body = z.object({
  /** The id Spotify gave this page's player when it came online. */
  deviceId: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/),
  /** Tracks to queue, in order. */
  trackIds: z.array(z.string().regex(/^[A-Za-z0-9]{22}$/)).min(1).max(100),
  /** Which of them to start on. */
  index: z.number().int().min(0).max(99),
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * POST /api/spotify/player/play
 * Starts a list of tracks on this page's Spotify player. The player itself
 * (Spotify's Web Playback SDK) lives in the browser; starting playback is a
 * Web API call, made here so the token handling stays in one place.
 *
 * Failures come back as { error: <code> } so the player can react:
 *   playback_not_enabled · premium_required · device_not_found ·
 *   reconnect · rate_limited · spotify_error
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth();
  if (error) return error;

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success || parsed.data.index >= parsed.data.trackIds.length) {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }
  const { deviceId, trackIds, index } = parsed.data;

  const account = await db.spotifyAccount.findUnique({
    where: { userId: session.userId },
    select: { scopes: true },
  });
  if (!account || !hasPlaybackScopes(account.scopes)) {
    return NextResponse.json({ error: 'playback_not_enabled' }, { status: 403 });
  }

  let token: string;
  try {
    token = await ensureFreshToken(session.userId);
  } catch {
    return NextResponse.json({ error: 'reconnect' }, { status: 409 });
  }

  const url = `https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(deviceId)}`;
  const body = JSON.stringify({
    uris: trackIds.map((id) => `spotify:track:${id}`),
    offset: { position: index },
    position_ms: 0,
  });

  // A player that has only just come online can take a moment to appear on
  // Spotify's side; a 404 in that window is worth a couple of short retries.
  for (let attempt = 0; attempt < 3; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body,
        cache: 'no-store',
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      return NextResponse.json({ error: 'spotify_error' }, { status: 502 });
    }

    if (res.ok) return NextResponse.json({ ok: true });

    if (res.status === 404 && attempt < 2) {
      await sleep(700);
      continue;
    }

    const detail = (await res.json().catch(() => null)) as {
      error?: { reason?: string; message?: string };
    } | null;
    const reason = detail?.error?.reason ?? '';
    logger.warn(
      { userId: session.userId, status: res.status, reason, message: detail?.error?.message },
      'Spotify refused to start playback'
    );

    if (res.status === 404) return NextResponse.json({ error: 'device_not_found' }, { status: 409 });
    if (res.status === 401) return NextResponse.json({ error: 'reconnect' }, { status: 409 });
    if (res.status === 429) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
    if (res.status === 403) {
      // Spotify answers 403 both for free accounts and for a handful of
      // transient restrictions; only the former should turn the feature off.
      const premium = reason === 'PREMIUM_REQUIRED' || /premium/i.test(detail?.error?.message ?? '');
      return NextResponse.json(
        { error: premium ? 'premium_required' : 'spotify_error' },
        { status: premium ? 403 : 502 }
      );
    }
    return NextResponse.json({ error: 'spotify_error' }, { status: 502 });
  }
  return NextResponse.json({ error: 'device_not_found' }, { status: 409 });
}
