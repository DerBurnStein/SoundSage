import { db } from './db';
import { invalidatePrefix } from './cache';

const VALID_TZ_CACHE = new Map<string, boolean>();

/**
 * Returns true if the IANA tz string is recognized by the runtime's Intl
 * implementation. Cached per-process.
 */
export function isValidTimezone(tz: string): boolean {
  const cached = VALID_TZ_CACHE.get(tz);
  if (cached !== undefined) return cached;
  let ok: boolean;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    ok = tz.length <= 64;
  } catch {
    ok = false;
  }
  VALID_TZ_CACHE.set(tz, ok);
  return ok;
}

/**
 * The timezone a user's days, weeks and hours are measured in. Falls back
 * to UTC for accounts whose browser hasn't reported one yet.
 *
 * `clientTz` is accepted for API routes that receive `?tz=`; a valid value
 * that differs from the stored one is saved (see `setUserTimezone`).
 */
export async function resolveUserTimezone(
  userId: string,
  clientTz?: string | null
): Promise<string> {
  if (clientTz && isValidTimezone(clientTz)) {
    const { timezone } = await setUserTimezone(userId, clientTz);
    return timezone;
  }
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { timezone: true },
  });
  return user?.timezone ?? 'UTC';
}

/**
 * Records the timezone the user's browser is in. Every "today", "this
 * week" and hour-of-day figure is computed in it, so a change drops the
 * user's cached stats.
 */
export async function setUserTimezone(
  userId: string,
  tz: string
): Promise<{ timezone: string; changed: boolean }> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { timezone: true },
  });
  const stored = user?.timezone ?? 'UTC';
  if (!user || !isValidTimezone(tz) || tz === stored) {
    return { timezone: stored, changed: false };
  }
  await db.user.update({ where: { id: userId }, data: { timezone: tz } });
  await invalidatePrefix(`stats:${userId}:`);
  return { timezone: tz, changed: true };
}
