// SoundSage — TimezoneSync
// Tells the server which timezone this browser is in so days, weeks and
// hours on the dashboard match the listener's own clock. Runs once per
// browser session per (user, zone); if the stored zone changes, the page
// data is re-fetched so the charts redraw in local time.

'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';

const STORAGE_KEY = 'soundsage:tz-reported';

export function TimezoneSync() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const userId = session?.userId;
  const isDemo = session?.demo === true;

  useEffect(() => {
    if (status !== 'authenticated' || !userId || isDemo) return;

    let timezone: string;
    try {
      timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return;
    }
    if (!timezone) return;

    const marker = `${userId}:${timezone}`;
    try {
      if (sessionStorage.getItem(STORAGE_KEY) === marker) return;
    } catch {
      // storage blocked — fall through and report every load; it's cheap
    }

    let cancelled = false;
    fetch('/api/account/timezone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timezone }),
    })
      .then((r) => (r.ok ? (r.json() as Promise<{ changed?: boolean }>) : null))
      .then((body) => {
        if (cancelled || !body) return;
        try {
          sessionStorage.setItem(STORAGE_KEY, marker);
        } catch {}
        if (body.changed) router.refresh();
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [status, userId, isDemo, router]);

  return null;
}
