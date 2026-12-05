import { Suspense } from 'react';
import type { Metadata, Viewport } from 'next';
import {
  Inter,
  JetBrains_Mono,
  Noto_Serif_JP,
  Shippori_Mincho,
} from 'next/font/google';
// Force the root layout dynamic so its `await auth()` re-runs on every
// request rather than being statically generated. Without this, Next.js
// can render the layout once at build/first-request and reuse the
// cached output even after the demo cookie is set, which leaves the
// demo banner missing on visitors who set the cookie post-build.
export const dynamic = 'force-dynamic';

import { ThemeProvider } from '@/components/ThemeProvider';
import { Masthead } from '@/components/Masthead';
import { DemoBanner } from '@/components/DemoBanner';
import { Footer } from '@/components/Footer';
import { ConnectNotice } from '@/components/ConnectNotice';
import { TimezoneSync } from '@/components/TimezoneSync';
import { EnrichmentRunner } from '@/components/EnrichmentRunner';
import { PlayerProvider } from '@/components/player/PlayerProvider';
import { PlayerBar } from '@/components/player/PlayerBar';
import { NowPlayingPanel } from '@/components/player/NowPlayingPanel';
import { auth } from '@/lib/auth';
import { resolveUserTimezone } from '@/lib/timezone';
import { almanacEdition } from '@/lib/almanac';
import { Providers } from './providers';
import '@/globals.css';

// Self-hosted by next/font — no request to Google at page load, and the
// CSS variables below are the only font definitions the stylesheet uses.
// (globals.css used to @import the same families from Google Fonts as
// well, so every visitor downloaded the type twice and waited on a
// render-blocking stylesheet from another origin.)
const inter = Inter({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });
const notoJp = Noto_Serif_JP({
  subsets: ['latin'],
  weight: ['400', '500', '700'],
  variable: '--font-serif',
  display: 'swap',
});
const mincho = Shippori_Mincho({
  subsets: ['latin'],
  weight: ['400', '500', '700'],
  variable: '--font-mincho',
  display: 'swap',
});

const SITE_URL = process.env.NEXTAUTH_URL ?? 'https://soundsage.dev';
const DESCRIPTION =
  'A personal listening almanac for Spotify: your plays, patterns and favourites, kept day by day and set like a printed page.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'SoundSage — a listening almanac',
    template: '%s · SoundSage',
  },
  description: DESCRIPTION,
  applicationName: 'SoundSage',
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    siteName: 'SoundSage',
    title: 'SoundSage — a listening almanac',
    description: DESCRIPTION,
    url: '/',
    images: [{ url: '/og.png', width: 1200, height: 630, alt: 'SoundSage — a listening almanac' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'SoundSage — a listening almanac',
    description: DESCRIPTION,
    images: ['/og.png'],
  },
  icons: {
    // Vermilion seal with the kanji 聴 ("listen") — the same mark as the
    // masthead hanko. SVG for browsers, PNG for iOS home screens (which
    // ignore SVG icons).
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/icon-192.png', type: 'image/png', sizes: '192x192' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
    shortcut: '/favicon.svg',
  },
  manifest: '/manifest.webmanifest',
};

// Without a viewport tag, mobile browsers render at a synthetic 980px
// width and zoom out instead of triggering the responsive CSS.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f0e8d6' },
    { media: '(prefers-color-scheme: dark)', color: '#14120e' },
  ],
};

// Runs before first paint. Sets the same data-* attributes ThemeProvider
// manages, from the same localStorage keys, so the page never flashes the
// default palette before settling on the visitor's theme or the current
// tab's colours. Keep in step with components/ThemeProvider.tsx — including
// what the home page is: the Listen page for someone signed in (S=1), the
// landing page otherwise.
const prePaint = (signedIn: boolean) => `(function(){var S=${signedIn ? 1 : 0};try{var d=document.documentElement,g=function(k){try{return localStorage.getItem(k)}catch(e){return null}},q=function(m){try{return matchMedia(m).matches}catch(e){return false}};var t=g('soundsage:theme');if(t!=='paper'&&t!=='midnight')t=q('(prefers-color-scheme: dark)')?'midnight':'paper';var n=g('soundsage:density');if(['compact','regular','roomy'].indexOf(n)<0)n='regular';var a=g('soundsage:accent');if(['ink','ember','seal','moss'].indexOf(a)<0)a='ink';var m=g('soundsage:reduce-motion');var r=m==='1'||(m===null&&q('(prefers-reduced-motion: reduce)'));var s=location.pathname.split('/')[1]||'';d.dataset.theme=t;d.dataset.density=n;d.dataset.accent=a;d.dataset.reduceMotion=r?'true':'false';d.dataset.tab=s===''?(S?'listen':'overview'):s==='playlists'?'listen':['history','patterns','tracks','artists'].indexOf(s)>=0?s:'overview'}catch(e){}})()`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Resolved once here so the DemoBanner, the client session and the
  // masthead's date all agree. Pages that need the session call auth()
  // again; the lookup is cached per request.
  const session = await auth();
  const isDemo = session?.demo === true;

  // The masthead date follows the reader's own calendar when we know
  // their timezone, so it doesn't tick over to tomorrow at 6pm in Chicago.
  const tz = session ? await resolveUserTimezone(session.userId, null).catch(() => 'UTC') : 'UTC';
  const now = new Date();
  const today = now.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: tz,
  });

  return (
    <html
      lang="en"
      className={`${inter.variable} ${mono.variable} ${notoJp.variable} ${mincho.variable}`}
      // The pre-paint script adds data-* attributes before React hydrates.
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: prePaint(!!session) }} />
      </head>
      <body>
        <a href="#content" className="skip-link">
          Skip to content
        </a>
        <Providers session={session}>
          <ThemeProvider signedIn={!!session}>
           {/* The player wraps the whole page so it keeps playing across tabs. */}
           <PlayerProvider>
            {isDemo && <DemoBanner />}
            <Masthead today={today} edition={almanacEdition(now, tz)} localizeDate={!session} />
            <Suspense fallback={null}>
              <ConnectNotice />
            </Suspense>
            <main id="content">{children}</main>
            <Footer />
            <TimezoneSync />
            <EnrichmentRunner />
            <NowPlayingPanel />
            <PlayerBar />
           </PlayerProvider>
          </ThemeProvider>
        </Providers>
      </body>
    </html>
  );
}
