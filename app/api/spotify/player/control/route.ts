import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/session';
import { overLimit } from '@/lib/rate-limit';
import { ensureFreshAccess } from '@/lib/spotify-tokens';
import { hasPlaybackScopes } from '@/lib/playback';
import logger from '@/lib/logger';

export const dynamic = 'force-dynamic';

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['pause', 'resume', 'next', 'previous']) }),
  z.object({ action: z.literal('seek'), positionMs: z.number().int().min(0).max(86_400_000) }),
  /** Move what is playing onto this page's player (its Spotify device id). */
  z.object({ action: z.literal('transfer'), deviceId: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/) }),
]);

type Command = z.infer<typeof Body>;

function request(command: Command): { method: 'PUT' | 'POST'; path: string; body?: string } {
  switch (command.action) {
    case 'pause':
      return { method: 'PUT', path: '/me/player/pause' };
    case 'resume':
      return { method: 'PUT', path: '/me/player/play' };
    case 'next':
      return { method: 'POST', path: '/me/player/next' };
    case 'previous':
      return { method: 'POST', path: '/me/player/previous' };
    case 'seek':
      return { method: 'PUT', path: `/me/player/seek?position_ms=${command.positionMs}` };
    case 'transfer':
      return {
        method: 'PUT',
        path: '/me/player',
        body: JSON.stringify({ device_ids: [command.deviceId], play: true }),
      };
  }
}

/**
 * POST /api/spotify/player/control
 * The transport buttons, for music that is playing on another of the
 * listener's devices: pause, resume, skip, seek, or bring it to this page.
 * Each is one Web API call against whichever device is active. Needs the
 * same permission as in-page playback (and, like it, Spotify Premium).
 *
 *   body { action: 'pause' | 'resume' | 'next' | 'previous' }
 *      | { action: 'seek', positionMs }
 *      | { action: 'transfer', deviceId }
 *   200  { ok: true }
 * Failures come back as { error: <code> }:
 *   playback_not_enabled · premium_required · no_device · not_allowed ·
 *   reconnect · rate_limited · spotify_error
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth();
  if (error) return error;

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  if (await overLimit(req, session, 'control', 90)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '10' } });
  }

  let access: { accessToken: string; scopes: string };
  try {
    access = await ensureFreshAccess(session.userId);
  } catch {
    return NextResponse.json({ error: 'reconnect' }, { status: 409 });
  }
  if (!hasPlaybackScopes(access.scopes)) {
    return NextResponse.json({ error: 'playback_not_enabled' }, { status: 403 });
  }

  const { method, path, body } = request(parsed.data);
  let res: Response;
  try {
    res = await fetch(`https://api.spotify.com/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${access.accessToken}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    return NextResponse.json({ error: 'spotify_error' }, { status: 502 });
  }
  if (res.ok) return NextResponse.json({ ok: true });

  const detail = (await res.json().catch(() => null)) as {
    error?: { reason?: string; message?: string };
  } | null;
  const reason = detail?.error?.reason ?? '';
  const message = detail?.error?.message ?? '';
  logger.warn(
    { userId: session.userId, action: parsed.data.action, status: res.status, reason, message },
    'Spotify refused a playback command'
  );

  if (res.status === 401) return NextResponse.json({ error: 'reconnect' }, { status: 409 });
  if (res.status === 429) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  if (res.status === 404) return NextResponse.json({ error: 'no_device' }, { status: 409 });
  if (res.status === 403) {
    // 403 covers both "this account can't" (no Premium) and "this device
    // won't, right now" (a speaker that doesn't take skips, an advert).
    const premium = reason === 'PREMIUM_REQUIRED' || /premium/i.test(message);
    return NextResponse.json({ error: premium ? 'premium_required' : 'not_allowed' }, { status: 403 });
  }
  return NextResponse.json({ error: 'spotify_error' }, { status: 502 });
}
