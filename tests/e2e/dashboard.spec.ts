// Dashboard smoke suite. Runs against the public demo account, so it needs
// Postgres + Redis up (docker compose) but no Google or Spotify login —
// the demo's history is generated on first visit.
//
//   npm run test:e2e
//
// The base URL defaults to 127.0.0.1 rather than localhost because the
// demo entry redirects to NEXTAUTH_URL, and a cookie set for one host
// isn't sent to the other.

import { test, expect, type Page } from '@playwright/test';

const base = process.env.E2E_BASE_URL || 'http://127.0.0.1:3000';

async function enterDemo(page: Page) {
  await page.context().addCookies([{ name: 'soundsage_demo', value: '1', url: base }]);
}

test.describe('signed out', () => {
  test('landing page explains itself and offers both ways in', async ({ page }) => {
    await page.goto(`${base}/`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Every song you play');
    await expect(page.getByRole('button', { name: /sign in with google/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /browse the demo/i })).toBeVisible();
    // No dashboard range picker for someone with no dashboard.
    await expect(page.getByRole('group', { name: 'Time range' })).toHaveCount(0);
  });

  test('dashboard tabs ask for sign-in instead of erroring', async ({ page }) => {
    for (const path of ['/history', '/patterns', '/tracks', '/artists']) {
      const res = await page.goto(`${base}${path}`);
      expect(res?.status()).toBe(200);
      await expect(page.getByRole('button', { name: /sign in with google/i })).toBeVisible();
    }
  });

  test('personal endpoints refuse anonymous requests', async ({ request }) => {
    for (const path of ['/api/stats/overview', '/api/history/recent', '/api/account/export', '/api/enrich']) {
      expect((await request.get(`${base}${path}`)).status(), path).toBe(401);
    }
  });

  test('unknown pages get the styled 404', async ({ page }) => {
    const res = await page.goto(`${base}/no-such-page`);
    expect(res?.status()).toBe(404);
    await expect(page.getByText(/isn’t in the/i)).toBeVisible();
    await expect(page.getByRole('link', { name: /back to the overview/i })).toBeVisible();
  });

  test('the demo link opens a populated dashboard', async ({ page }) => {
    await page.goto(`${base}/`);
    await page.getByRole('link', { name: /browse the demo/i }).first().click();
    await expect(page.getByText(/demo mode/i)).toBeVisible();
    await expect(page.getByText('A — Plays this period')).toBeVisible();
  });
});

test.describe('demo dashboard', () => {
  test.beforeEach(async ({ page }) => {
    await enterDemo(page);
  });

  test('overview shows figures, artwork and a live stream', async ({ page }) => {
    await page.goto(`${base}/`);
    await expect(page.getByText('A — Plays this period')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Most played' })).toBeVisible();
    // Ranked lists carry real covers.
    const covers = page.locator('.rank-row .artwork img');
    await expect(covers.first()).toBeVisible();
    expect(await covers.count()).toBeGreaterThan(8);
    await expect(page.getByText(/recently played/i)).toBeVisible();
    await expect(page.getByText('Demo listener')).toBeVisible();
  });

  test('every tab renders its own content', async ({ page }) => {
    await page.goto(`${base}/history`);
    await expect(page.getByText(/days had music/)).toBeVisible();
    await page.goto(`${base}/patterns`);
    await expect(page.getByText(/Weekday vs weekend split/)).toBeVisible();
    await page.goto(`${base}/tracks`);
    await expect(page.getByRole('heading', { name: 'Most-played tracks' })).toBeVisible();
    await page.goto(`${base}/artists`);
    await expect(page.getByRole('heading', { name: 'Most-played artists' })).toBeVisible();
  });

  test('the range picker changes the window and keeps it in the URL', async ({ page }) => {
    await page.goto(`${base}/`);
    const picker = page.getByRole('group', { name: 'Time range' });
    await picker.getByRole('button', { name: '6 months' }).click();
    await expect(page).toHaveURL(/range=6m/);
    await expect(picker.getByRole('button', { name: '6 months' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('a calendar day opens that day’s plays, with paging', async ({ page }) => {
    await page.goto(`${base}/history`);
    const cells = page.locator('a.year-cal-cell');
    expect(await cells.count()).toBeGreaterThan(300);
    const href = await cells.first().getAttribute('href');
    expect(href).toMatch(/\/history\?day=\d{4}-\d{2}-\d{2}/);

    await page.goto(`${base}${href}`);
    await expect(page.getByText('View · A single day')).toBeVisible();
    await expect(page.getByRole('link', { name: /day before/i })).toBeVisible();
    await page.getByRole('link', { name: /day after/i }).click();
    await expect(page).toHaveURL(/day=\d{4}-\d{2}-\d{2}/);
    await expect(page.getByText('View · A single day')).toBeVisible();
  });

  test('malformed or future days fall back to the index', async ({ page }) => {
    for (const day of ['2026-02-31', 'yesterday', '2999-01-01']) {
      await page.goto(`${base}/history?day=${day}`);
      await expect(page.getByText(/days had music/)).toBeVisible();
    }
  });

  test('pattern and chart sub-views all load', async ({ page }) => {
    const views = [
      '/patterns?view=weekday-weekend',
      '/patterns?view=time-of-day',
      '/patterns?view=seasonal-genres',
      '/patterns?view=mood-clusters',
      '/tracks?view=4w',
      '/tracks?view=recent',
      '/artists?view=top50',
      '/artists?view=discovery',
      '/artists?view=genres',
      '/history?view=today',
      '/history?view=last-week',
    ];
    for (const path of views) {
      const res = await page.goto(`${base}${path}`);
      expect(res?.status(), path).toBe(200);
      await expect(page.getByRole('link', { name: /back to/i }), path).toBeVisible();
    }
  });

  test('history can be downloaded, and writes are refused', async ({ page }) => {
    const res = await page.request.get(`${base}/api/account/export`);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/csv');
    expect(res.headers()['content-disposition']).toContain('attachment');
    const firstLine = (await res.text()).replace(/^\uFEFF/, '').split('\r\n')[0];
    expect(firstLine).toBe(
      'played_at_utc,track,artists,album,ms_played,track_length_ms,source,spotify_track_id'
    );

    // The shared demo account must never be mutated by a visitor.
    for (const [method, path] of [
      ['POST', '/api/sync/trigger'],
      ['POST', '/api/import/synthetic'],
      ['POST', '/api/enrich'],
      ['DELETE', '/api/account'],
      ['DELETE', '/api/spotify/connection'],
    ] as const) {
      const r = await page.request.fetch(`${base}${path}`, { method });
      expect(r.status(), `${method} ${path}`).toBe(403);
    }
  });

  // Server and browser render the same components; anything formatted from
  // the device's clock, zone or locale comes out differently on each and
  // React reports a hydration error (the weekly chart did exactly this for
  // every evening visitor in the Americas). Browsers far from the server's
  // zone, in a locale with different number grouping, flush those out.
  for (const where of [
    { timezoneId: 'Asia/Tokyo', locale: 'de-DE' },
    { timezoneId: 'America/Los_Angeles', locale: 'en-US' },
    { timezoneId: 'Pacific/Kiritimati', locale: 'fr-FR' },
  ]) {
    test(`pages hydrate cleanly from ${where.timezoneId} (${where.locale})`, async ({ browser }) => {
      const context = await browser.newContext(where);
      await context.addCookies([{ name: 'soundsage_demo', value: '1', url: base }]);
      const page = await context.newPage();
      const problems: string[] = [];
      page.on('pageerror', (err) => problems.push(String(err).slice(0, 200)));
      page.on('console', (msg) => {
        if (msg.type() === 'error' && /hydrat|did not match|Minified React error/i.test(msg.text())) {
          problems.push(msg.text().slice(0, 200));
        }
      });
      for (const path of [
        '/?range=1y',
        '/history',
        '/patterns',
        '/tracks?view=recent',
        '/artists?view=discovery',
        '/patterns?view=mood-clusters',
      ]) {
        await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
      }
      await context.close();
      expect(problems).toEqual([]);
    });
  }

  test('nothing overflows sideways on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ['/', '/history', '/patterns', '/tracks', '/artists']) {
      await page.goto(`${base}${path}`);
      const { scroll, client } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(scroll, path).toBeLessThanOrEqual(client);
    }
  });
});
