import { type NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { redis } from '@/lib/redis';
import { resolvePreview } from '@/lib/previews';

export const dynamic = 'force-dynamic';

// A listener skipping quickly through a list asks for a clip per track, and
// the player warms the next one, so the ceiling is generous — it exists to
// stop a script from using this as a free lookup service.
const LIMIT_PER_MINUTE = 120;

/**
 * GET /api/player/preview?id=<trackId>[&fresh=1]
 * A 30-second preview clip for a track in the catalogue. Open to the demo.
 *   200 { url, source, link, expiresAt }
 *   404 { error: 'no_preview' }   — no catalogue has a clip for this track
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const { session, error } = await requireAuth({ allowDemo: true });
  if (error) return error;

  const params = new URL(req.url).searchParams;
  const id = params.get('id') ?? '';
  if (!/^[A-Za-z0-9:_-]{1,80}$/.test(id)) {
    return NextResponse.json({ error: 'bad_id' }, { status: 400 });
  }

  // Everyone in the demo shares one account, so count them by address.
  const who = session.demo
    ? `demo:${(req.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || 'unknown'}`
    : session.userId;
  const rateKey = `player:rate:${who}`;
  try {
    const count = await redis.incr(rateKey);
    if (count === 1) await redis.expire(rateKey, 60);
    if (count > LIMIT_PER_MINUTE) {
      return NextResponse.json(
        { error: 'rate_limited' },
        { status: 429, headers: { 'Retry-After': '30' } }
      );
    }
  } catch {
    // Redis hiccup — don't hold up playback over the limiter.
  }

  const preview = await resolvePreview(id, { fresh: params.get('fresh') === '1' });
  if (!preview) {
    return NextResponse.json({ error: 'no_preview' }, { status: 404 });
  }
  return NextResponse.json(preview, { headers: { 'Cache-Control': 'private, no-store' } });
}
