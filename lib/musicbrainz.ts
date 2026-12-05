// SoundSage — talking to MusicBrainz politely
//
// MusicBrainz is free and needs no key, but asks two things of clients: say
// who you are in the User-Agent, and make at most one request a second.
// Both are honoured here, for every part of the app that uses it (artist
// genres in lib/genres, song credits in lib/credits), with the pacing held
// in Redis so it applies across server instances.

import { redis } from './redis';
import logger from './logger';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * How this app identifies itself to the open catalogues it reads. The
 * site's public URL is the contact; nothing about any individual listener
 * is ever sent — only the artist or recording being looked up.
 */
export function clientUserAgent(): string {
  const configured = process.env.NEXTAUTH_URL ?? '';
  // A contact has to be somewhere reachable. In local development the
  // configured URL is a loopback address, which is no use to anyone (and
  // MusicBrainz answers such clients "busy"), so name the public site.
  const site = !configured || /\/\/(localhost|127\.|\[::1\])/i.test(configured) ? 'https://soundsage.dev' : configured;
  return `SoundSage/1.0 ( ${site} )`;
}

const SLOT_KEY = 'musicbrainz:slot';
const SPACING_MS = 1100;

// MusicBrainz answers 503 in bursts when it is busy or thinks a client is
// too eager. Hammering it with retries only prolongs that, so after two
// refusals in a row we stop asking for a while; callers are told the
// service is unavailable and try again later.
const COOLDOWN_KEY = 'musicbrainz:cooldown';
const COOLDOWN_SECONDS = 90;
let consecutiveFailures = 0;
let localCooldownUntil = 0;

async function coolingDown(): Promise<boolean> {
  if (Date.now() < localCooldownUntil) return true;
  try {
    return (await redis.exists(COOLDOWN_KEY)) === 1;
  } catch {
    return false;
  }
}

async function noteResult(ok: boolean): Promise<void> {
  if (ok) {
    consecutiveFailures = 0;
    return;
  }
  consecutiveFailures++;
  if (consecutiveFailures >= 2) {
    consecutiveFailures = 0;
    localCooldownUntil = Date.now() + COOLDOWN_SECONDS * 1000;
    await redis.set(COOLDOWN_KEY, '1', 'EX', COOLDOWN_SECONDS).catch(() => undefined);
    logger.info('musicbrainz: refusing requests — cooling down');
  }
}

/** Wait for this process's turn; one MusicBrainz request per ~second overall. */
async function acquireSlot(): Promise<void> {
  for (let i = 0; i < 40; i++) {
    try {
      const ok = await redis.set(SLOT_KEY, '1', 'PX', SPACING_MS, 'NX');
      if (ok === 'OK') return;
    } catch {
      // Redis unavailable — fall back to a plain local delay.
      await sleep(SPACING_MS);
      return;
    }
    await sleep(150);
  }
}

export type MusicBrainzResult<T> =
  | { ok: true; data: T }
  /** `not_found` is an answer; `unavailable` means "ask again later". */
  | { ok: false; reason: 'not_found' | 'unavailable' };

/**
 * GET a MusicBrainz web-service path (everything after /ws/2). Never throws.
 *
 * `attempts` is how many times to ask before giving up. Background work
 * (genre enrichment) uses the default and simply comes back later; a lookup
 * someone is waiting on can afford to be more persistent, since a "busy"
 * answer usually clears within a second or two.
 */
export async function musicBrainzGet<T>(path: string, attempts = 2): Promise<MusicBrainzResult<T>> {
  if (await coolingDown()) return { ok: false, reason: 'unavailable' };

  for (let attempt = 0; attempt < attempts; attempt++) {
    await acquireSlot();
    let res: Response;
    try {
      res = await fetch(`https://musicbrainz.org/ws/2${path}`, {
        headers: { 'User-Agent': clientUserAgent(), Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      continue;
    }
    // 503 is MusicBrainz's "busy" / rate-limit answer; back off and try
    // again, for as long as it asks (usually a second) but never for long.
    if (res.status === 503 || res.status === 429) {
      const asked = Number(res.headers.get('retry-after'));
      await sleep(Number.isFinite(asked) && asked > 0 ? Math.min(asked * 1000 + 400, 2200) : 2200);
      continue;
    }
    if (res.status === 404) {
      await noteResult(true);
      return { ok: false, reason: 'not_found' };
    }
    if (!res.ok) break;

    const data = (await res.json().catch(() => null)) as T | null;
    if (!data) break;
    await noteResult(true);
    return { ok: true, data };
  }
  await noteResult(false);
  return { ok: false, reason: 'unavailable' };
}
