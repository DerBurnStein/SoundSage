// SoundSage — 404
// A page that isn't in the almanac. Keeps the house style and offers the
// two places a lost visitor most likely wants.

import Link from 'next/link';
import type { Metadata } from 'next';
import { Caps, Display } from '@/components/primitives';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <section
      style={{
        padding: '96px 28px 120px',
        textAlign: 'center',
        borderBottom: '1px solid var(--rule)',
      }}
    >
      <div style={{ maxWidth: 560, margin: '0 auto' }}>
        <div
          aria-hidden="true"
          style={{
            fontFamily: 'var(--font-mincho)',
            fontWeight: 500,
            fontSize: 64,
            color: 'var(--seal)',
            lineHeight: 1,
            marginBottom: 28,
          }}
        >
          迷
        </div>
        <Caps>404 — a missing page</Caps>
        <Display
          size="clamp(30px, 4.6vw, 44px)"
          weight={500}
          style={{ display: 'block', marginTop: 16, lineHeight: 1.1 }}
        >
          This leaf isn’t in the <em style={{ fontFamily: 'var(--font-mincho)' }}>almanac</em>.
        </Display>
        <p
          style={{
            fontFamily: 'var(--font-mincho)',
            fontStyle: 'italic',
            fontSize: 17,
            lineHeight: 1.5,
            color: 'var(--muted)',
            marginTop: 16,
          }}
        >
          The address may be mistyped, or the page may have moved.
        </p>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: 12,
            marginTop: 28,
          }}
        >
          <Link href="/" className="button-primary">
            Back to the overview
          </Link>
          <Link href="/history" className="button-secondary">
            Open the history
          </Link>
        </div>
      </div>
    </section>
  );
}
