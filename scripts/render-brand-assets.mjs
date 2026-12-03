// Renders the raster brand assets from HTML with the site's own typefaces:
//
//   public/og.png                1200×630  social-share card
//   public/apple-touch-icon.png   180×180  iOS home-screen icon
//   public/icon-192.png           192×192  PWA / Android icon
//   public/icon-512.png           512×512  PWA splash / maskable icon
//
// The seal's kanji needs a real mincho face to look right, and these
// formats can't embed fonts, so they are drawn once in a headless browser
// and committed. Re-run after changing the mark or the tagline:
//
//   node scripts/render-brand-assets.mjs

import { chromium } from '@playwright/test';
import path from 'node:path';

const FONTS =
  'https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@500;700&family=Noto+Serif+JP:wght@500&family=JetBrains+Mono:wght@400&display=block';

const PAPER = '#f0e8d6';
const PAPER_2 = '#e6dcc4';
const INK = '#14120e';
const SEAL = '#c1272d';
const MUTED = '#6b6450';

const base = `
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="stylesheet" href="${FONTS}">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { background: ${PAPER}; }
  </style>`;

function iconHtml(size) {
  // Full-bleed vermilion so the icon survives any platform mask; the
  // hairline frame and kanji sit inside the safe zone.
  const inset = Math.round(size * 0.11);
  return `<!doctype html><html><head>${base}<style>
    body { width: ${size}px; height: ${size}px; background: ${SEAL}; position: relative; overflow: hidden; }
    .frame { position: absolute; inset: ${inset}px; border: ${Math.max(2, Math.round(size * 0.012))}px solid rgba(240,232,214,0.55); }
    .k { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
         font-family: 'Shippori Mincho', serif; font-weight: 700; font-size: ${Math.round(size * 0.58)}px;
         color: ${PAPER}; line-height: 1; padding-bottom: ${Math.round(size * 0.03)}px; }
  </style></head><body><div class="frame"></div><div class="k">聴</div></body></html>`;
}

const ogHtml = `<!doctype html><html><head>${base}<style>
  body { width: 1200px; height: 630px; position: relative; overflow: hidden; font-family: 'Noto Serif JP', serif; color: ${INK}; }
  .strip { position: absolute; left: 0; right: 0; top: 0; height: 46px; border-bottom: 1.5px solid ${INK};
           display: flex; align-items: center; justify-content: space-between; padding: 0 56px;
           font-family: 'JetBrains Mono', monospace; font-size: 14px; letter-spacing: 0.12em; color: ${MUTED}; text-transform: uppercase; }
  .band { position: absolute; left: 0; right: 0; bottom: 0; height: 132px; background: ${PAPER_2}; border-top: 1.5px solid ${INK}; overflow: hidden; }
  .main { position: absolute; left: 56px; right: 56px; top: 108px; }
  .mark { display: flex; align-items: center; gap: 28px; }
  .seal { width: 112px; height: 112px; background: ${SEAL}; color: ${PAPER}; display: flex; align-items: center; justify-content: center;
          font-family: 'Shippori Mincho', serif; font-weight: 700; font-size: 62px; border-radius: 6px; transform: rotate(-3deg);
          box-shadow: inset 0 0 0 4px ${PAPER}; line-height: 1; }
  .name { font-family: 'Shippori Mincho', serif; font-weight: 700; font-size: 96px; letter-spacing: -0.02em; line-height: 1; }
  .kanji { font-size: 24px; color: ${SEAL}; letter-spacing: 0.5em; margin-left: 20px; }
  h1 { font-family: 'Noto Serif JP', serif; font-weight: 500; font-size: 60px; letter-spacing: -0.025em; line-height: 1.08; margin-top: 54px; max-width: 960px; }
  h1 em { font-family: 'Shippori Mincho', serif; font-style: italic; }
  p { font-family: 'Shippori Mincho', serif; font-style: italic; font-size: 27px; color: ${MUTED}; margin-top: 20px; }
</style></head><body>
  <div class="strip"><span>聴 · A listening almanac · 録</span><span>soundsage.dev</span></div>
  <div class="main">
    <div class="mark"><div class="seal">聴</div><div><span class="name">SoundSage</span><span class="kanji">音盤録</span></div></div>
    <h1>Every song you play, <em>written down.</em></h1>
    <p>Your Spotify listening, kept day by day and set like a printed page.</p>
  </div>
  <div class="band">
    <svg viewBox="0 0 1200 132" width="1200" height="132">
      <g transform="translate(70, 66)"><circle r="40" fill="none" stroke="${SEAL}" stroke-width="4" stroke-dasharray="195 40" stroke-linecap="round" transform="rotate(-30)"/></g>
      <g transform="translate(230, 38)" fill="${INK}" opacity="0.85"><path d="M 0 30 Q 0 14,18 14 Q 28 4,50 8 Q 70 0,90 10 Q 120 4,130 18 Q 150 14,154 30 Q 154 46,130 44 Q 110 50,90 44 Q 70 50,50 44 Q 28 50,18 42 Q 0 44,0 30 Z"/><path d="M 14 30 q 18 -8 36 0 t 36 0 t 36 0 t 32 0" fill="none" stroke="${PAPER}" stroke-width="1.5" opacity="0.6"/></g>
      <g transform="translate(470, 64)" fill="${INK}" opacity="0.7"><path d="M 0 24 Q 0 10,16 10 Q 24 2,44 6 Q 62 0,78 8 Q 100 4,110 16 Q 130 14,132 26 Q 132 38,110 38 Q 92 42,78 36 Q 60 42,44 36 Q 24 42,16 34 Q 0 36,0 24 Z"/><path d="M 12 24 q 16 -6 32 0 t 32 0 t 32 0 t 24 0" fill="none" stroke="${PAPER}" stroke-width="1.2" opacity="0.55"/></g>
      <g transform="translate(720, 40)" fill="${INK}" opacity="0.85"><path d="M 0 28 Q 0 12,18 12 Q 28 4,50 8 Q 70 0,90 10 Q 120 4,130 18 Q 152 14,156 30 Q 156 46,130 44 Q 110 50,90 44 Q 70 50,50 44 Q 28 50,18 42 Q 0 44,0 28 Z"/><path d="M 14 28 q 18 -8 36 0 t 36 0 t 36 0 t 32 0" fill="none" stroke="${PAPER}" stroke-width="1.5" opacity="0.6"/></g>
      <circle cx="990" cy="56" r="20" fill="${SEAL}" opacity="0.85"/>
    </svg>
  </div>
</body></html>`;

const jobs = [
  { file: 'og.png', width: 1200, height: 630, html: ogHtml },
  { file: 'apple-touch-icon.png', width: 180, height: 180, html: iconHtml(180) },
  { file: 'icon-192.png', width: 192, height: 192, html: iconHtml(192) },
  { file: 'icon-512.png', width: 512, height: 512, html: iconHtml(512) },
];

const browser = await chromium.launch();
for (const job of jobs) {
  const page = await browser.newPage({
    viewport: { width: job.width, height: job.height },
    deviceScaleFactor: 1,
  });
  await page.setContent(job.html, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join('public', job.file), type: 'png' });
  await page.close();
  console.log('wrote public/' + job.file);
}
await browser.close();
