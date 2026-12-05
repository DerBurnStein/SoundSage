// A small per-listener request ceiling for the player's and Listen page's
// lookup routes. They are cheap for a person clicking around and expensive
// for a script, since most of them fan out to someone else's API.

import type { NextRequest } from 'next/server';
import { redis } from './redis';

interface Who {
  userId: string;
  demo?: boolean;
}

/**
 * Counts this request against `bucket` and reports whether the caller has
 * gone over `perMinute`. Everyone in the demo shares one account, so demo
 * visitors are counted by address instead. If Redis is unreachable the
 * request is let through — the limiter must never be what breaks a page.
 */
export async function overLimit(
  req: NextRequest,
  who: Who,
  bucket: string,
  perMinute: number
): Promise<boolean> {
  const id = who.demo
    ? `demo:${(req.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || 'unknown'}`
    : who.userId;
  const key = `rate:${bucket}:${id}`;
  try {
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 60);
    return count > perMinute;
  } catch {
    return false;
  }
}
