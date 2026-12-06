// SoundSage — Privacy Policy
// Editorial static page. Spotify Extended Quota requires a public privacy
// policy describing what user data is collected, stored, and how it can
// be deleted; this is that page. Keep the language plain and accurate —
// every claim here must reflect what the app actually does.

import { LegalPage, Section } from '@/components/LegalPage';

export const metadata = {
  title: 'Privacy Policy',
};

const LAST_UPDATED = '2026-12-05';

export default function PrivacyPage() {
  return (
    <LegalPage
      kicker="Privacy"
      title="Privacy Policy"
      tagline="What we collect, why, and how to make us forget."
      lastUpdated={LAST_UPDATED}
    >
      <Section heading="Who this applies to">
        <p>
          SoundSage is a personal listening dashboard. This policy covers
          everyone who signs in. If you have not signed in, we do not have
          any data about you.
        </p>
      </Section>

      <Section heading="What we collect">
        <p>When you sign in with Google, we receive and store:</p>
        <ul>
          <li>your Google account ID, name, email address, and avatar URL,</li>
          <li>a session cookie used to keep you signed in.</li>
        </ul>
        <p>
          When you connect Spotify, you give SoundSage read-only access to
          your listening activity, your saved tracks and your playlists.
          We receive and store:
        </p>
        <ul>
          <li>your Spotify user ID and display name,</li>
          <li>your Spotify access and refresh tokens (encrypted at rest),</li>
          <li>
            every track play we read from Spotify&apos;s
            <em> recently played</em> and <em>currently playing</em> APIs —
            track ID, played-at timestamp, and minimal track metadata
            (name, artist, album, duration),
          </li>
          <li>
            your top tracks and artists as Spotify ranks them, used to fill
            the charts until enough of your own history has accumulated.
          </li>
        </ul>
        <p>
          The Listen page shows your playlists and Liked Songs. Those are
          read from Spotify when you open the page and held for a few
          minutes so it loads quickly; they are not added to your
          account&apos;s stored data. The title, artists, album and
          artwork of the tracks in them are kept in our general track
          catalogue (which records what a track is, not who has it in a
          playlist), so that they can be played and looked up.
        </p>
        <p>
          If you upload your Spotify Extended Streaming History, we store
          the plays it contains (track, artist, album, time, and how long
          each was played). The file itself is read once and not kept.
        </p>
        <p>
          If you import your Apple Music history, the file you choose is
          read by your own browser and never uploaded. Only the plays
          found in it are sent to us and stored: track, artist, album,
          time, and how long each was played where the file says. You can
          remove an import&apos;s plays at any time from the Sources page.
        </p>
        <p>
          We also store the timezone your browser reports, so that
          &ldquo;today&rdquo; and the hours on your charts match your own
          clock.
        </p>
        <p>
          We do not collect your password, your contacts, your location,
          or anything you have not explicitly granted via Google or
          Spotify&apos;s OAuth consent screens.
        </p>
      </Section>

      <Section heading="Why we collect it">
        <p>
          The dashboard you see — top tracks, top artists, listening
          patterns by hour and week, mood clusters, the recently-played
          stream — is computed entirely from the Spotify play history we
          ingest for you. None of it is sent to advertisers, brokers, or
          third-party analytics. We do not build profiles for resale and
          we do not run experiments on you.
        </p>
      </Section>

      <Section heading="Where it lives">
        <p>
          Your data is stored in a managed PostgreSQL database and a
          managed Redis cache, both hosted in the United States. Backups
          are taken daily and retained for thirty days.
        </p>
        <p>
          Spotify access tokens are encrypted with AES-256-GCM before
          they are written to the database. The encryption key lives in a
          separate Secret Manager vault — a database-only compromise does
          not yield decryptable tokens.
        </p>
      </Section>

      <Section heading="Who we share it with">
        <p>
          We do not sell, rent, or share your data with third parties for
          their marketing or analytics. The only places your data leaves
          our servers are:
        </p>
        <ul>
          <li>
            <strong>Spotify</strong> — to authorise your account and read
            your play history. Spotify&apos;s privacy policy applies to
            anything that crosses that boundary.
          </li>
          <li>
            <strong>Google</strong> — to authenticate your sign-in. Same
            applies.
          </li>
          <li>
            <strong>Sentry</strong> — when the app crashes, an error
            report is sent. Reports include the error message, a stack
            trace, and your user ID. They do not include your tokens or
            your play history.
          </li>
          <li>
            <strong>MusicBrainz and Deezer</strong> — to label artists
            with genres, we look artists up by name in these public music
            catalogues. Only the artist&apos;s name is sent — never
            anything that identifies you or says who was listening.
          </li>
          <li>
            <strong>Deezer and Apple (the player)</strong> — when you
            press play, we look the track up by title and artist in
            Deezer&apos;s and Apple&apos;s public catalogues to find a
            30-second preview. Again only the title and artist are sent.
            Your browser then fetches the clip directly from their
            servers, so, as with any website, they see your IP address.
            Previews are not recorded as plays.
          </li>
          <li>
            <strong>Spotify (identifying imported tracks)</strong> — a
            track imported from Apple Music arrives as a title and an
            artist. To give it artwork and file it with the
            rest of your listening, we look it up in Spotify&apos;s
            catalogue by that title and artist. Nothing about you is
            sent, and no Spotify account is needed.
          </li>
          <li>
            <strong>LRCLIB (lyrics)</strong> — the Now Playing panel
            looks lyrics up in LRCLIB, a public lyrics database, by the
            track&apos;s title, artist, album and length. Nothing else is
            sent.
          </li>
          <li>
            <strong>MusicBrainz (credits)</strong> — the panel&apos;s
            credits come from MusicBrainz, looked up by the
            recording&apos;s standard code (its ISRC).
          </li>
          <li>
            <strong>Deezer, ListenBrainz and Spotify (suggestions)</strong>{' '}
            — to suggest music, we ask Deezer or ListenBrainz which
            artists are similar to an artist you play (ListenBrainz
            identifies artists by their MusicBrainz ID, which we look up
            by name), and Spotify&apos;s catalogue for those artists&apos;
            tracks and for your favourite artists&apos; albums. Each
            request names an artist and nothing more; none of them is
            told whose listening prompted it.
          </li>
          <li>
            <strong>Spotify (full-track playback)</strong> — only if you
            turn it on. Spotify&apos;s own player then runs in this page
            and streams the music; to work, it is given a short-lived
            Spotify access token in your browser. Tracks played this way
            are ordinary Spotify plays and appear in your history like
            any others. The same permission lets the player&apos;s
            buttons pause, skip, seek or move music that is playing on
            another of your devices — only when you press them — and
            lets Spotify tell us which device that is, so the page can
            say so. The device&apos;s name is shown to you and not
            stored. You can turn all of this off again by disconnecting
            and reconnecting Spotify.
          </li>
        </ul>
      </Section>

      <Section heading="How long we keep it">
        <p>
          As long as your account exists, your play history accumulates.
          Sessions expire after thirty days of inactivity. When you
          delete your account (Settings → Delete account, type{' '}
          <em>DELETE</em> to confirm), every row tied to your user is
          cascade-deleted from the live database within seconds. Backups
          age out within thirty days.
        </p>
      </Section>

      <Section heading="Your controls">
        <ul>
          <li>
            <strong>Disconnect Spotify</strong> — Settings → Disconnect
            Spotify. Stops further sync, deletes the access tokens, but
            keeps the play history we already have so you can still see
            past charts.
          </li>
          <li>
            <strong>Delete account</strong> — Settings → Delete account.
            Cascade-deletes everything: Google identity, Spotify tokens,
            every recorded play, every session. There is no undo.
          </li>
          <li>
            <strong>Export</strong> — Settings → Download my history. A
            spreadsheet-ready file of every play we hold for you, produced
            on the spot.
          </li>
        </ul>
      </Section>

      <Section heading="Cookies">
        <p>
          We set an HTTP-only, SameSite=Lax session cookie to keep you
          signed in, plus short-lived cookies during the Google sign-in
          itself. If you open the demo, one more cookie remembers that
          you are browsing the sample data. Display preferences (theme,
          density, player volume) are kept in your browser&apos;s local
          storage and never sent to us. We do not set advertising or analytics cookies.
        </p>
      </Section>

      <Section heading="Children">
        <p>
          SoundSage is not directed at children under 13 and we do not
          knowingly collect data from them. Spotify and Google handle
          their own minimum-age gates upstream.
        </p>
      </Section>

      <Section heading="Changes">
        <p>
          If we change this policy materially, the date at the top of
          this page will move and we will surface the change in-app
          before the next time you sign in.
        </p>
      </Section>

      <Section heading="Contact">
        <p>
          Questions, deletion requests, or data exports:{' '}
          <a
            href="mailto:privacy@soundsage.app"
            style={{ color: 'var(--seal)', textDecoration: 'underline' }}
          >
            privacy@soundsage.app
          </a>
          .
        </p>
      </Section>
    </LegalPage>
  );
}
