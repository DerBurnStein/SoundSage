// SoundSage — Footer
// The colophon: where the data comes from, the fine print, and a way out
// of the page other than the back button. Server-rendered and static.

import Link from 'next/link';

const linkStyle: React.CSSProperties = {
  color: 'var(--ink)',
  textDecoration: 'none',
  borderBottom: '1px solid var(--rule)',
  paddingBottom: 1,
};

export function Footer() {
  const year = new Date().getFullYear();
  return (
    <footer
      className="site-footer"
      style={{
        borderTop: '1px solid var(--rule)',
        background: 'var(--paper-2)',
        padding: '36px 28px 44px',
      }}
    >
      <div
        className="site-footer-grid"
        style={{
          maxWidth: 1380,
          margin: '0 auto',
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 1fr)',
          gap: 40,
          alignItems: 'start',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span
              aria-hidden="true"
              style={{
                width: 34,
                height: 34,
                background: 'var(--seal)',
                color: 'var(--paper)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontFamily: 'var(--font-mincho)',
                fontWeight: 700,
                fontSize: 19,
                borderRadius: 3,
                transform: 'rotate(-3deg)',
                boxShadow: 'inset 0 0 0 1.5px var(--paper)',
                lineHeight: 1,
                flexShrink: 0,
              }}
            >
              聴
            </span>
            <span
              style={{
                fontFamily: 'var(--font-mincho)',
                fontWeight: 700,
                fontSize: 22,
                letterSpacing: '-0.02em',
                color: 'var(--ink)',
              }}
            >
              SoundSage
            </span>
          </div>
          <p
            style={{
              fontFamily: 'var(--font-mincho)',
              fontStyle: 'italic',
              fontSize: 14,
              lineHeight: 1.55,
              color: 'var(--muted)',
              marginTop: 14,
              maxWidth: '44ch',
            }}
          >
            A listening almanac. It writes down what you play and, over the
            weeks, shows you the shape of it.
          </p>
        </div>

        <nav aria-label="Footer">
          <div className="footer-heading">Pages</div>
          <ul className="footer-list">
            <li><Link href="/" style={linkStyle}>Listen</Link></li>
            <li><Link href="/overview" style={linkStyle}>Overview</Link></li>
            <li><Link href="/history" style={linkStyle}>History</Link></li>
            <li><Link href="/patterns" style={linkStyle}>Patterns</Link></li>
            <li><Link href="/tracks" style={linkStyle}>Tracks</Link></li>
            <li><Link href="/artists" style={linkStyle}>Artists</Link></li>
            <li><Link href="/sources" style={linkStyle}>Sources</Link></li>
          </ul>
        </nav>

        <div>
          <div className="footer-heading">Fine print</div>
          <ul className="footer-list">
            <li><Link href="/privacy" style={linkStyle}>Privacy</Link></li>
            <li><Link href="/terms" style={linkStyle}>Terms</Link></li>
          </ul>
        </div>
      </div>

      <div
        style={{
          maxWidth: 1380,
          margin: '28px auto 0',
          paddingTop: 16,
          borderTop: '1px dotted var(--rule)',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          gap: '8px 24px',
          fontFamily: 'var(--font-mono)',
          fontSize: 10,
          letterSpacing: '0.06em',
          color: 'var(--muted)',
          lineHeight: 1.6,
        }}
      >
        <span>
          Listening data and artwork from Spotify · genres and credits from MusicBrainz ·
          previews from Deezer and Apple · lyrics from LRCLIB · not affiliated with or
          endorsed by any of them
        </span>
        <span>© {year} SoundSage</span>
      </div>
    </footer>
  );
}
