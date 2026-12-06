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

// The player needs a clip to play. These stand in for the preview lookup with
// a few seconds of silence, so the suites below don't depend on Deezer being
// reachable (or on what it has in stock).

/** A silent WAV as a data: URI — playable under the page's media-src policy. */
function silentClip(seconds: number): string {
  const samples = Math.round(8000 * seconds);
  const wav = Buffer.alloc(44 + samples, 128);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + samples, 4);
  wav.write('WAVEfmt ', 8, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(samples, 40);
  return `data:audio/wav;base64,${wav.toString('base64')}`;
}

async function stubClips(page: Page, seconds: number, missing: (id: string) => boolean = () => false) {
  await page.route('**/api/player/preview*', async (route) => {
    const id = new URL(route.request().url()).searchParams.get('id') ?? '';
    if (missing(id)) {
      await route.fulfill({ status: 404, json: { error: 'no_preview' } });
      return;
    }
    await route.fulfill({
      json: { url: silentClip(seconds), source: 'deezer', link: 'https://www.deezer.com/track/1', expiresAt: null },
    });
  });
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
    for (const path of ['/overview', '/history', '/patterns', '/tracks', '/artists', '/playlists', '/playlists/liked', '/sources']) {
      const res = await page.goto(`${base}${path}`);
      expect(res?.status()).toBe(200);
      await expect(page.getByRole('button', { name: /sign in with google/i })).toBeVisible();
    }
  });

  test('personal endpoints refuse anonymous requests', async ({ request }) => {
    for (const path of [
      '/api/stats/overview',
      '/api/history/recent',
      '/api/account/export',
      '/api/enrich',
      '/api/player/preview?id=4u7EnebtmKWzUH433cf5Qv',
      '/api/player/queue?artist=4Z8W4fKeB5YxbusRsdQVPb',
      '/api/spotify/player-token',
      '/api/listen/playlists',
      '/api/listen/playlists/liked',
      '/api/listen/recommendations?part=history',
      '/api/listen/album?id=6dVIqQ8qmQ5GBnJ9shOYGE',
      '/api/player/lyrics?id=4u7EnebtmKWzUH433cf5Qv',
      '/api/player/info?id=4u7EnebtmKWzUH433cf5Qv',
      '/api/player/credits?id=4u7EnebtmKWzUH433cf5Qv',
      '/api/sources',
    ]) {
      expect((await request.get(`${base}${path}`)).status(), path).toBe(401);
    }
  });

  test('unknown pages get the styled 404', async ({ page }) => {
    const res = await page.goto(`${base}/no-such-page`);
    expect(res?.status()).toBe(404);
    await expect(page.getByText(/isn’t in the/i)).toBeVisible();
    await expect(page.getByRole('link', { name: /back to the start/i })).toBeVisible();
  });

  test('the demo link opens a populated dashboard', async ({ page }) => {
    await page.goto(`${base}/`);
    await page.getByRole('link', { name: /browse the demo/i }).first().click();
    await expect(page.getByText(/demo mode/i)).toBeVisible();
    // Home, for anyone with a session, is the Listen page.
    await expect(page.getByRole('heading', { level: 1 })).toContainText('What shall we put on');
    await expect(page.getByRole('region', { name: 'Jump back in' })).toBeVisible();
  });
});

test.describe('demo dashboard', () => {
  test.beforeEach(async ({ page }) => {
    await enterDemo(page);
  });

  test('overview shows figures, artwork and a live stream', async ({ page }) => {
    await page.goto(`${base}/overview`);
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
    await page.goto(`${base}/overview`);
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
      // The Listen page's second batch of suggestions asks outside catalogues;
      // it has no bearing on hydration, so keep it out of the wait.
      await page.route('**/api/listen/recommendations?part=discover', (route) =>
        route.fulfill({ json: { shelves: [] } })
      );
      for (const path of [
        '/',
        '/playlists/demo-after-hours',
        '/overview?range=1y',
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
    for (const path of ['/', '/overview', '/history', '/patterns', '/tracks', '/artists', '/playlists', '/playlists/liked', '/sources']) {
      await page.goto(`${base}${path}`);
      const { scroll, client } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(scroll, path).toBeLessThanOrEqual(client);
    }
  });
});

// The in-page player, in the form everyone gets: 30-second previews. The
// clip lookup is stubbed with a couple of seconds of silence so the suite
// doesn't depend on Deezer being reachable (or on what it has in stock);
// one test at the end goes through the real lookup.
test.describe('player (demo)', () => {
  test.beforeEach(async ({ page }) => {
    await enterDemo(page);
  });

  test('pressing play on a track opens the player and plays it', async ({ page }) => {
    await stubClips(page, 20);
    await page.goto(`${base}/tracks`);
    const rows = page.locator('.rank-row');
    const firstTitle = (await rows.first().locator('.rank-row-title').innerText()).trim();
    const secondTitle = (await rows.nth(1).locator('.rank-row-title').innerText()).trim();

    // No player until something is played.
    await expect(page.getByRole('region', { name: 'Player' })).toHaveCount(0);

    await rows.first().getByRole('button', { name: /^Play / }).click();
    const bar = page.getByRole('region', { name: 'Player' });
    await expect(bar.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(bar.locator('.player-title')).toHaveText(firstTitle);
    await expect(bar.locator('.player-mode')).toContainText(/30-second preview/i);
    await expect(bar.getByRole('link', { name: /via Deezer/i })).toBeVisible();
    // The demo can't be offered Spotify playback.
    await expect(bar.getByRole('button', { name: /hear it in full/i })).toHaveCount(0);
    // The row that is playing says so, and the masthead follows along.
    await expect(rows.first().getByRole('button', { name: /^Pause / })).toBeVisible();
    await expect(page.locator('.masthead-now-playing')).toContainText('Previewing');

    // It really is advancing.
    await expect(bar.locator('.player-time').first()).not.toHaveText('0:00', { timeout: 5_000 });

    // Next moves through the list that was on screen.
    await bar.getByRole('button', { name: 'Next track' }).click();
    await expect(bar.locator('.player-title')).toHaveText(secondTitle);
    await expect(bar.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });

    // Space pauses — even though "next" still has focus from the click.
    await page.keyboard.press('Space');
    await expect(bar.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
    await expect(bar.locator('.player-title')).toHaveText(secondTitle);

    // It survives moving to another tab…
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: /Artists/ }).click();
    await expect(page).toHaveURL(/\/artists/);
    await expect(bar.locator('.player-title')).toHaveText(secondTitle);

    // …and closing it puts the page back as it was.
    await bar.getByRole('button', { name: 'Close player' }).click();
    await expect(page.getByRole('region', { name: 'Player' })).toHaveCount(0);
  });

  test('a clip that ends hands over to the next track', async ({ page }) => {
    await stubClips(page, 1.5);
    await page.goto(`${base}/tracks`);
    const rows = page.locator('.rank-row');
    const secondTitle = (await rows.nth(1).locator('.rank-row-title').innerText()).trim();
    await rows.first().getByRole('button', { name: /^Play / }).click();
    const bar = page.getByRole('region', { name: 'Player' });
    await expect(bar.locator('.player-title')).toHaveText(secondTitle, { timeout: 10_000 });
  });

  test('a track with no clip is skipped, with a word of explanation', async ({ page }) => {
    await page.goto(`${base}/tracks`);
    const rows = page.locator('.rank-row');
    const firstTitle = (await rows.first().locator('.rank-row-title').innerText()).trim();
    const secondTitle = (await rows.nth(1).locator('.rank-row-title').innerText()).trim();
    // Only the first clip requested is missing.
    let asked = 0;
    await stubClips(page, 20, () => asked++ === 0);
    await rows.first().getByRole('button', { name: /^Play / }).click();
    const bar = page.getByRole('region', { name: 'Player' });
    await expect(bar.locator('.player-title')).toHaveText(secondTitle, { timeout: 10_000 });
    await expect(bar.getByRole('status')).toContainText(`No preview is available for “${firstTitle}”`);
  });

  test('artists and albums play the listener’s own favourites from them', async ({ page }) => {
    await stubClips(page, 20);
    await page.goto(`${base}/artists`);
    const row = page.locator('.rank-row').first();
    const artist = (await row.locator('.rank-row-title').innerText()).trim();
    await row.getByRole('button', { name: `Play ${artist}` }).click();
    const bar = page.getByRole('region', { name: 'Player' });
    await expect(bar.locator('.player-artist')).toContainText(artist, { timeout: 10_000 });
    await expect(row.locator('.play-cover')).toHaveAttribute('data-active', 'true');

    await page.goto(`${base}/tracks`);
    const album = page.getByRole('button', { name: /^Play .+ by .+/ }).last();
    await album.scrollIntoViewIfNeeded();
    await album.click();
    await expect(page.getByRole('region', { name: 'Player' }).getByRole('button', { name: 'Pause', exact: true })).toBeVisible({
      timeout: 10_000,
    });
  });

  test('the player fits a phone', async ({ page }) => {
    await stubClips(page, 20);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/overview`);
    await page.locator('.rank-row').first().getByRole('button', { name: /^Play / }).click();
    const bar = page.getByRole('region', { name: 'Player' });
    await expect(bar.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });
    const { scroll, client, pad, height } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
      pad: parseFloat(getComputedStyle(document.body).paddingBottom),
      height: document.querySelector('.player-bar')!.getBoundingClientRect().height,
    }));
    expect(scroll).toBeLessThanOrEqual(client);
    // The page makes room for the bar, so the footer can scroll clear of it.
    expect(pad).toBeGreaterThanOrEqual(Math.floor(height));
  });

  test('the routes behind it: open for previews, closed for Spotify playback', async ({ page }) => {
    const top = await (await page.request.get(`${base}/api/tracks/top?range=4w&limit=3`)).json();
    const artists = await (await page.request.get(`${base}/api/artists/top?range=4w&limit=1`)).json();

    // The real lookup. Whether a given track has a clip is Deezer's business;
    // what must hold is the shape of each answer.
    const res = await page.request.get(`${base}/api/player/preview?id=${top.tracks[0].id}`);
    expect([200, 404]).toContain(res.status());
    if (res.status() === 200) {
      const clip = await res.json();
      expect(clip.url).toMatch(/^https:\/\//);
      expect(['deezer', 'itunes']).toContain(clip.source);
    } else {
      expect((await res.json()).error).toBe('no_preview');
    }
    expect((await page.request.get(`${base}/api/player/preview?id=${encodeURIComponent('../x y')}`)).status()).toBe(400);
    expect((await page.request.get(`${base}/api/player/preview?id=0000000000000000000000`)).status()).toBe(404);

    const queue = await page.request.get(`${base}/api/player/queue?artist=${artists.artists[0].id}`);
    expect(queue.status()).toBe(200);
    const { tracks } = await queue.json();
    expect(tracks.length).toBeGreaterThan(0);
    expect(tracks[0].artist).toContain(artists.artists[0].name);
    expect((await page.request.get(`${base}/api/player/queue`)).status()).toBe(400);

    // The shared demo account has no Spotify behind it: no token, no playback.
    expect((await page.request.get(`${base}/api/spotify/player-token`)).status()).toBe(403);
    const play = await page.request.post(`${base}/api/spotify/player/play`, {
      data: { deviceId: 'abcdefgh12345678', trackIds: [top.tracks[0].id], index: 0 },
    });
    expect(play.status()).toBe(403);
    const upgrade = await page.request.post(`${base}/api/spotify/connect/start`, { data: { playback: true } });
    expect(upgrade.status()).toBe(403);
  });
});

// The Listen page, playlists and the Now Playing panel, as the demo sees
// them. The demo's playlists are generated, so nothing here needs Spotify.
// The second batch of suggestions (which asks Deezer and Spotify's
// catalogue) and the panel's lyrics and credits (LRCLIB, MusicBrainz) are
// stubbed, so the suite doesn't depend on those being reachable; the last
// test calls the real routes and checks only the shape of what comes back.
test.describe('listen (demo)', () => {
  const WIDE = { width: 1440, height: 900 }; // wide enough for the panel to dock

  const LYRICS = {
    state: 'found',
    synced: false,
    lines: ['first made-up line', 'second made-up line', 'third', 'fourth', 'fifth', 'sixth', 'the very last line'].map(
      (text) => ({ t: null, text })
    ),
  };
  const CREDITS = {
    state: 'found',
    url: 'https://musicbrainz.org/recording/00000000-0000-0000-0000-000000000000',
    groups: [
      { role: 'Written by', people: [{ name: 'Wren Writer' }] },
      { role: 'Produced by', people: [{ name: 'Pat Producer' }] },
    ],
  };

  async function stubOutside(page: Page) {
    await page.route('**/api/listen/recommendations?part=discover', (route) =>
      route.fulfill({
        json: {
          shelves: [
            {
              id: 'unheard',
              kind: 'albums',
              kicker: 'From artists you love',
              title: 'Records you haven’t played',
              albums: [
                { id: '6dVIqQ8qmQ5GBnJ9shOYGE', name: 'A Stubbed Album', artist: 'Stub Artist', imageUrl: null, reason: '1997 · never played', source: 'spotify' },
              ],
            },
          ],
        },
      })
    );
    await page.route('**/api/player/lyrics*', (route) => route.fulfill({ json: LYRICS }));
    await page.route('**/api/player/credits*', (route) => route.fulfill({ json: CREDITS }));
  }

  test.beforeEach(async ({ page }) => {
    await enterDemo(page);
    await stubOutside(page);
    await stubClips(page, 20);
  });

  test('home is the Listen page: greeting, recent plays, playlists, suggestions', async ({ page }) => {
    await page.goto(`${base}/`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('What shall we put on');
    await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: /Listen/ })).toHaveAttribute(
      'aria-current',
      'page'
    );
    // The almanac's overview is one tab along.
    await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: /Overview/ })).toHaveAttribute(
      'href',
      '/overview'
    );
    // No range to pick on a page that isn't about a period.
    await expect(page.getByRole('group', { name: 'Time range' }).getByRole('button').first()).toBeDisabled();

    const recent = page.getByRole('region', { name: 'Jump back in' });
    await expect(recent.locator('.card').first()).toBeVisible();
    expect(await recent.locator('.card img').count()).toBeGreaterThan(4);

    const playlists = page.getByRole('region', { name: 'Your playlists' });
    await expect(playlists.getByRole('link', { name: 'Liked Songs' })).toBeVisible();
    await expect(playlists.getByRole('link', { name: 'After hours' })).toBeVisible();
    await expect(playlists.getByRole('link', { name: /^All \d+ →$/ })).toHaveAttribute('href', '/playlists');

    // Suggestions from the demo's own history, then the (stubbed) catalogue ones.
    await expect(page.getByRole('region', { name: 'Back in rotation?' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('region', { name: 'Records you haven’t played' }).getByText('A Stubbed Album')).toBeVisible();
    await expect(page.getByRole('region', { name: 'On repeat' })).toBeVisible();
  });

  test('a card plays its shelf, and the panel opens beside the page', async ({ page }) => {
    await page.setViewportSize(WIDE);
    await page.goto(`${base}/`);
    const shelf = page.getByRole('region', { name: 'Jump back in' });
    const cards = shelf.locator('.card');
    const firstTitle = (await cards.first().locator('.card-title').innerText()).trim();
    const secondTitle = (await cards.nth(1).locator('.card-title').innerText()).trim();

    await expect(page.getByRole('complementary', { name: 'Now playing' })).toHaveCount(0);
    await cards.first().hover();
    await cards.first().getByRole('button', { name: /^Play / }).click();

    const bar = page.getByRole('region', { name: 'Player' });
    await expect(bar.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(bar.locator('.player-title')).toHaveText(firstTitle);
    await expect(cards.first()).toHaveAttribute('data-active', 'true');

    // First play of a visit, on a wide screen: the panel comes with it,
    // and the page gives up a column rather than being covered.
    const panel = page.getByRole('complementary', { name: 'Now playing' });
    await expect(panel).toBeVisible();
    await expect(panel.locator('.np-title')).toHaveText(firstTitle);
    await expect(panel.locator('.np-head')).toContainText('from Recently played');
    const { pad, width, overflow } = await page.evaluate(() => ({
      pad: parseFloat(getComputedStyle(document.body).paddingRight),
      width: document.querySelector('.np-panel')!.getBoundingClientRect().width,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(pad).toBeGreaterThan(300);
    expect(Math.round(pad)).toBe(Math.round(width));
    expect(overflow).toBeLessThanOrEqual(0);

    // "Next" walks the shelf; the panel follows.
    await bar.getByRole('button', { name: 'Next track' }).click();
    await expect(bar.locator('.player-title')).toHaveText(secondTitle);
    await expect(panel.locator('.np-title')).toHaveText(secondTitle);
  });

  test('the panel shows lyrics, the listener’s history with the song, and credits', async ({ page }) => {
    await page.setViewportSize(WIDE);
    await page.goto(`${base}/tracks`);
    const rows = page.locator('.rank-row');
    const secondTitle = (await rows.nth(1).locator('.rank-row-title').innerText()).trim();
    await rows.first().getByRole('button', { name: /^Play / }).click();
    const panel = page.getByRole('complementary', { name: 'Now playing' });
    await expect(panel).toBeVisible({ timeout: 10_000 });
    await expect(panel.locator('.np-head')).toContainText('from Most-played tracks');

    // Lyrics: the opening lines, then all of them.
    const lyrics = panel.getByRole('region', { name: 'Lyrics' });
    await expect(lyrics.getByText('first made-up line')).toBeVisible();
    await expect(lyrics.getByText('the very last line')).toHaveCount(0);
    await lyrics.getByRole('button', { name: 'Show all' }).click();
    await expect(lyrics.getByText('the very last line')).toBeVisible();
    await expect(lyrics.getByRole('link', { name: 'LRCLIB' })).toBeVisible();

    // The almanac's own numbers for the demo's most-played track.
    const almanac = panel.getByRole('region', { name: 'In your almanac' });
    await expect(almanac.getByText(/^plays?$/)).toBeVisible({ timeout: 15_000 });
    await expect(almanac.getByText('First heard')).toBeVisible();
    await expect(almanac.getByText(/among your tracks/)).toBeVisible();

    const credits = panel.getByRole('region', { name: 'Credits' });
    await expect(credits.getByText('Wren Writer')).toBeVisible();
    await expect(credits.getByText('Pat Producer')).toBeVisible();
    await expect(credits.getByRole('link', { name: 'MusicBrainz' })).toBeVisible();

    // "Next up" lists the queue; choosing from it jumps there.
    const next = panel.getByRole('region', { name: 'Next up' });
    await expect(next.getByRole('button').first()).toContainText(secondTitle);
    await next.getByRole('button').first().click();
    await expect(panel.locator('.np-title')).toHaveText(secondTitle);

    // Closing it hands the column back — and it stays closed for the next track.
    await panel.getByRole('button', { name: 'Close Now Playing' }).click();
    await expect(panel).toHaveCount(0);
    expect(await page.evaluate(() => parseFloat(getComputedStyle(document.body).paddingRight))).toBe(0);
    const bar = page.getByRole('region', { name: 'Player' });
    await bar.getByRole('button', { name: 'Next track' }).click();
    await expect(bar.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(panel).toHaveCount(0);
    // The bar's button brings it back.
    const toggle = bar.getByRole('button', { name: 'Now Playing panel' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect(panel).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });

  test('on a phone the panel is a sheet over the page', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/tracks`);
    await page.locator('.rank-row').first().getByRole('button', { name: /^Play / }).click();
    const bar = page.getByRole('region', { name: 'Player' });
    await expect(bar.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });

    // It doesn't open by itself where it would cover the page.
    const panel = page.getByRole('complementary', { name: 'Now playing' });
    await expect(panel).toHaveCount(0);
    await bar.getByRole('button', { name: 'Now Playing panel' }).click();
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(Math.round(box!.width)).toBe(390);
    // The scrubber and "previous", which the phone's bar has no room for, live here.
    await expect(panel.getByRole('slider', { name: 'Position in track' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Previous track' })).toBeVisible();
    expect(await page.evaluate(() => parseFloat(getComputedStyle(document.body).paddingRight))).toBe(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    ).toBeLessThanOrEqual(0);

    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    // Music carries on.
    await expect(bar.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  });

  test('playlists: the list, one playlist, play and shuffle', async ({ page }) => {
    await page.goto(`${base}/playlists`);
    await expect(page.getByRole('heading', { name: 'Playlists' })).toBeVisible();
    await expect(page.locator('.card-grid .card')).toHaveCount(7); // Liked Songs + six playlists
    await page.getByRole('link', { name: 'After hours' }).click();
    await expect(page).toHaveURL(/\/playlists\/demo-after-hours$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('After hours');

    const rows = page.locator('.track-row');
    await expect(rows).toHaveCount(42);
    const firstTitle = (await rows.first().locator('.track-row-title').innerText()).trim();

    await page.getByRole('button', { name: 'Play', exact: true }).click();
    const bar = page.getByRole('region', { name: 'Player' });
    await expect(bar.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(bar.locator('.player-title')).toHaveText(firstTitle);
    await expect(rows.first()).toHaveAttribute('data-active', 'true');
    // The page's own button now pauses.
    await expect(page.locator('.playlist-actions').getByRole('button', { name: 'Pause' })).toBeVisible();

    await page.locator('.playlist-actions').getByRole('button', { name: 'Shuffle' }).click();
    await expect(bar.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });
    // Whatever came up first, it is from this playlist.
    const nowPlaying = (await bar.locator('.player-title').innerText()).trim();
    expect(await rows.locator('.track-row-title').allInnerTexts()).toContain(nowPlaying);

    // Its card elsewhere knows it is the one playing.
    await page.getByRole('link', { name: /All playlists/ }).click();
    await expect(page.getByRole('button', { name: 'Pause After hours' })).toBeVisible();
  });

  test('a long playlist loads the rest as it is scrolled', async ({ page }) => {
    await page.goto(`${base}/playlists/liked`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Liked Songs');
    const rows = page.locator('.track-row');
    // A hundred arrive with the page; the last twenty follow.
    expect(await rows.count()).toBeGreaterThanOrEqual(100);
    await page.locator('.playlist-more').scrollIntoViewIfNeeded();
    await expect(rows).toHaveCount(120, { timeout: 10_000 });
    await expect(page.locator('.playlist-more')).toHaveCount(0);
    await expect(page.locator('.playlist-meta')).toContainText('120 tracks');
  });

  test('a playlist’s card plays it from the top', async ({ page }) => {
    await page.goto(`${base}/`);
    const shelf = page.getByRole('region', { name: 'Your playlists' });
    const card = shelf.locator('.card').filter({ hasText: 'Morning pages' });
    await card.hover();
    await card.getByRole('button', { name: 'Play Morning pages' }).click();
    const bar = page.getByRole('region', { name: 'Player' });
    await expect(bar.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(card).toHaveAttribute('data-active', 'true');
    await expect(card.getByRole('button', { name: 'Pause Morning pages' })).toBeVisible();
  });

  test('the routes behind it', async ({ page }) => {
    // Unstubbed: these go to the real handlers.
    await page.unroute('**/api/listen/recommendations?part=discover');
    await page.unroute('**/api/player/lyrics*');
    await page.unroute('**/api/player/credits*');
    const get = (path: string) => page.request.get(`${base}${path}`);

    const listing = await (await get('/api/listen/playlists')).json();
    expect(listing.playlistAccess).toBe(true);
    expect(listing.liked.id).toBe('liked');
    expect(listing.playlists.length).toBeGreaterThanOrEqual(5);

    const first = await (await get('/api/listen/playlists/demo-after-hours?offset=0')).json();
    expect(first.total).toBe(42);
    expect(first.tracks[0]).toMatchObject({ id: expect.any(String), name: expect.any(String), artist: expect.any(String) });
    expect(first.next).toBeNull();
    expect((await get('/api/listen/playlists/liked?offset=50')).status()).toBe(200);
    expect((await get('/api/listen/playlists/demo-no-such-list')).status()).toBe(404);
    expect((await get('/api/listen/playlists/demo-after-hours?offset=-1')).status()).toBe(400);
    expect((await get(`/api/listen/playlists/${encodeURIComponent('bad id!')}`)).status()).toBe(400);
    // A playlist that doesn't exist gets the styled "not found" page. (Not
    // checked by status: the page streams, so the headers have gone out by
    // the time the lookup comes back empty.)
    await page.goto(`${base}/playlists/demo-no-such-list`);
    await expect(page.getByText(/isn’t in the/i)).toBeVisible();

    const history = await get('/api/listen/recommendations?part=history');
    expect(history.status()).toBe(200);
    const { shelves } = await history.json();
    expect(Array.isArray(shelves)).toBe(true);
    for (const shelf of shelves) {
      expect(['tracks', 'albums']).toContain(shelf.kind);
      expect((shelf.tracks ?? shelf.albums).length).toBeGreaterThan(0);
    }
    expect((await get('/api/listen/recommendations?part=everything')).status()).toBe(400);
    expect((await get('/api/listen/album?id=nope')).status()).toBe(400);

    // The panel's lookups. What the outside catalogues hold is their
    // business; what must hold is the shape of each answer.
    const top = await (await get('/api/tracks/top?range=4w&limit=1')).json();
    const trackId = top.tracks[0].id;
    const info = await (await get(`/api/player/info?id=${trackId}`)).json();
    expect(info.track.id).toBe(trackId);
    expect(info.you.plays).toBeGreaterThan(0);
    expect(info.you.rank).toBeGreaterThanOrEqual(1);
    expect(info.artist.name).toBeTruthy();

    const lyrics = await (await get(`/api/player/lyrics?id=${trackId}`)).json();
    expect(['found', 'instrumental', 'none']).toContain(lyrics.state);
    expect(Array.isArray(lyrics.lines)).toBe(true);

    for (const path of ['/api/player/info', '/api/player/lyrics', '/api/player/credits']) {
      expect((await get(`${path}?id=${encodeURIComponent('../x y')}`)).status(), path).toBe(400);
    }
    expect((await get('/api/player/info?id=import:no-such-track')).status()).toBe(404);

    // The demo has no Spotify connection to add permissions to.
    const ask = await page.request.post(`${base}/api/spotify/connect/start`, { data: { playlists: true } });
    expect(ask.status()).toBe(403);
  });
});

// Other services. Importing needs an account of one's own, so what the demo
// can show is the page itself and that the doors are shut where they should
// be; the importers' reading and matching are covered by the unit tests.
test.describe('sources (demo)', () => {
  test.beforeEach(async ({ page }) => {
    await enterDemo(page);
  });

  test('the Sources page lists each service and how to bring its history in', async ({ page }) => {
    await page.goto(`${base}/sources`);
    await expect(page.getByRole('heading', { name: 'Where your listening comes from' })).toBeVisible();

    const spotify = page.getByRole('region', { name: 'Spotify' });
    await expect(spotify).toContainText(/generated for the demo/i);

    for (const name of ['Apple Music', 'YouTube Music']) {
      const card = page.getByRole('region', { name });
      await expect(card.getByRole('heading', { name })).toBeVisible();
      // The demo is everyone's; nobody imports into it.
      await expect(card).toContainText('Sign in with an account of your own');
      await expect(card.locator('input[type=file]')).toHaveCount(0);
    }

    // It is reachable from the footer on any page.
    await page.goto(`${base}/tracks`);
    await page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'Sources' }).click();
    await expect(page).toHaveURL(/\/sources$/);
  });

  test('the routes behind it: readable by the demo, never writable', async ({ page }) => {
    const summary = await (await page.request.get(`${base}/api/sources`)).json();
    expect(Object.keys(summary.bySource).length).toBeGreaterThan(0);
    expect(summary.awaitingMatch).toBe(0);

    const play = { title: 'A Song', artist: 'An Artist', album: null, playedAt: '2024-01-01T00:00:00Z', msPlayed: null, durationMs: null, ref: null };
    const add = await page.request.post(`${base}/api/import/plays`, { data: { service: 'apple_music', plays: [play] } });
    expect(add.status()).toBe(403);
    const remove = await page.request.delete(`${base}/api/import/plays?service=youtube_music`);
    expect(remove.status()).toBe(403);
  });
});

test.describe('sources (signed out)', () => {
  test('imports are refused without a session', async ({ request }) => {
    const add = await request.post(`${base}/api/import/plays`, { data: { service: 'apple_music', plays: [] } });
    expect(add.status()).toBe(401);
    expect((await request.delete(`${base}/api/import/plays?service=apple_music`)).status()).toBe(401);
  });
});
