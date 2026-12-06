// SoundSage — Landing
// What a signed-out visitor sees at "/". The dashboard is the product, so
// the page leads with a real specimen of it — live figures and covers from
// the public demo listener — rather than describing charts in the abstract.
// Server-rendered; the only client pieces are the two buttons.

import { parseRange } from '@/lib/range';
import { getOverview, getTopTracks, getTopArtists } from '@/lib/page-data';
import { DEMO_USER_ID, DEMO_TIMEZONE } from '@/lib/demo/constants';
import { MotifRail } from './motif/MotifRail';
import { SignInButton } from './SignInButton';
import { Artwork, Caps, Display, Mono, cleanTrackName, fmtMs, hourLabel } from './primitives';

const SECTIONS: { kanji: string; title: string; body: string }[] = [
  {
    kanji: '一',
    title: 'A daily record',
    body: 'Every play, kept in order. Open any day of the past year and read what was on, and when. Spotify is recorded as you listen; Apple Music and YouTube Music history can be brought in too.',
  },
  {
    kanji: '二',
    title: 'The shape of your habits',
    body: 'The hours you favour, weekdays against weekends, how your genres turn with the seasons.',
  },
  {
    kanji: '三',
    title: 'A room to listen in',
    body: 'Your playlists, your charts, and suggestions drawn from what you already love — all playable on the page, with lyrics and the story of each song beside it.',
  },
  {
    kanji: '四',
    title: 'Kept on your terms',
    body: 'No ads and no resale. Download everything as a file, or delete the lot, whenever you like.',
  },
];

const STEPS: { n: string; title: string; body: string }[] = [
  { n: '01', title: 'Sign in', body: 'A Google account identifies you. Nothing is posted anywhere.' },
  { n: '02', title: 'Connect Spotify', body: 'Read-only access to what you play and to your playlists. New plays are noted every fifteen minutes.' },
  {
    n: '03',
    title: 'Fill in the past',
    body: 'Start from an instant estimate, then replace it with the real thing when Spotify sends your listening history.',
  },
];

async function loadSpecimen() {
  try {
    const range = parseRange('4w');
    const [overview, tracks, artists] = await Promise.all([
      getOverview(DEMO_USER_ID, range, DEMO_TIMEZONE),
      getTopTracks(DEMO_USER_ID, range, 4),
      getTopArtists(DEMO_USER_ID, range, 4),
    ]);
    if (overview.totalPlays === 0) return null;
    return { overview, tracks: tracks.tracks, artists: artists.artists };
  } catch {
    // The landing page must render even if the demo data can't be read.
    return null;
  }
}

export async function Landing() {
  const specimen = await loadSpecimen();

  return (
    <>
      <MotifRail tab="overview" />

      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      <section className="landing-hero">
        <div className="landing-hero-inner">
          <Caps>聴 · A listening almanac</Caps>
          <h1 className="landing-title">
            Every song you play,{' '}
            <em style={{ fontFamily: 'var(--font-mincho)' }}>written down.</em>
          </h1>
          <p className="landing-lede">
            SoundSage keeps a quiet record of your Spotify listening and sets it
            out like a printed almanac: the tide of each day, the hours you
            favour, the artists you keep returning to.
          </p>
          <div className="landing-actions">
            <SignInButton />
            {/* Plain anchor: /demo/start sets the demo cookie on the same
                response that redirects to the dashboard. */}
            <a href="/demo/start" className="button-secondary">
              Browse the demo →
            </a>
          </div>
          <p className="landing-note">
            The demo needs no account. Connecting your own Spotify may need an
            invitation while the app awaits Spotify’s approval for general use.
          </p>
        </div>
      </section>

      {/* ── Specimen: live figures from the demo listener ────────────────── */}
      {specimen && (
        <section className="landing-specimen" aria-label="A sample page from the demo">
          <div className="landing-specimen-inner">
            <div className="landing-specimen-head">
              <div>
                <Caps>Specimen — the demo listener’s last four weeks</Caps>
                <h2 className="landing-h2">
                  A page from someone’s <em>almanac</em>
                </h2>
              </div>
              <a href="/demo/start" className="quiet-link landing-specimen-link">
                Open the whole thing →
              </a>
            </div>

            <div className="landing-specimen-stats">
              {[
                { label: 'Plays', value: specimen.overview.totalPlays.toLocaleString() },
                { label: 'Listening time', value: fmtMs(specimen.overview.totalMs) },
                { label: 'Different tracks', value: specimen.overview.uniqueTracks.toLocaleString() },
                { label: 'Peak hour', value: hourLabel(specimen.overview.topHour) },
              ].map((s) => (
                <div key={s.label} className="landing-specimen-stat">
                  <Caps>{s.label}</Caps>
                  <Display size={38} weight={500} style={{ display: 'block', marginTop: 10, lineHeight: 1 }}>
                    {s.value}
                  </Display>
                </div>
              ))}
            </div>

            <div className="landing-specimen-lists">
              <div>
                <Mono style={{ fontSize: 10, color: 'var(--dim)', letterSpacing: '0.1em' }}>MOST PLAYED TRACKS</Mono>
                <ol className="landing-mini-list">
                  {specimen.tracks.map((t, i) => (
                    <li key={t.id}>
                      <Mono style={{ fontSize: 11, color: i === 0 ? 'var(--ember)' : 'var(--muted)', width: 18 }}>
                        {String(i + 1).padStart(2, '0')}
                      </Mono>
                      <Artwork src={t.album.imageUrl} size={40} fallback="曲" />
                      <span style={{ minWidth: 0, flex: 1 }}>
                        <span className="landing-mini-title">{cleanTrackName(t.name)}</span>
                        <span className="landing-mini-sub">{t.artists.map((a) => a.name).join(', ')}</span>
                      </span>
                      <Mono style={{ fontSize: 11, color: 'var(--muted)' }}>{t.plays}</Mono>
                    </li>
                  ))}
                </ol>
              </div>
              <div>
                <Mono style={{ fontSize: 10, color: 'var(--dim)', letterSpacing: '0.1em' }}>MOST PLAYED ARTISTS</Mono>
                <ol className="landing-mini-list">
                  {specimen.artists.map((a, i) => (
                    <li key={a.id}>
                      <Mono style={{ fontSize: 11, color: i === 0 ? 'var(--ember)' : 'var(--muted)', width: 18 }}>
                        {String(i + 1).padStart(2, '0')}
                      </Mono>
                      <Artwork src={a.imageUrl} size={40} round fallback={a.name.charAt(0)} />
                      <span style={{ minWidth: 0, flex: 1 }}>
                        <span className="landing-mini-title">{a.name}</span>
                        <span className="landing-mini-sub">{a.genres.slice(0, 2).join(' · ')}</span>
                      </span>
                      <Mono style={{ fontSize: 11, color: 'var(--muted)' }}>{a.plays}</Mono>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* ── What's inside ────────────────────────────────────────────────── */}
      <section className="landing-band">
        <div className="landing-band-inner">
          <Caps>What it keeps</Caps>
          <div className="landing-features">
            {SECTIONS.map((s) => (
              <div key={s.kanji} className="landing-feature">
                <span aria-hidden="true" className="landing-feature-kanji">{s.kanji}</span>
                <h3 className="landing-h3">{s.title}</h3>
                <p className="landing-body">{s.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── How it starts ────────────────────────────────────────────────── */}
      <section className="landing-band">
        <div className="landing-band-inner">
          <Caps>How it starts</Caps>
          <ol className="landing-steps">
            {STEPS.map((s) => (
              <li key={s.n} className="landing-step">
                <Mono style={{ fontSize: 11, color: 'var(--seal)', letterSpacing: '0.1em' }}>{s.n}</Mono>
                <h3 className="landing-h3" style={{ marginTop: 8 }}>{s.title}</h3>
                <p className="landing-body">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </>
  );
}
