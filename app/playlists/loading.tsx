// Shown while a playlist (or the list of them) is fetched from Spotify.

export default function PlaylistsLoading() {
  const bar = (w: number | string, h: number, mb = 0) => (
    <div style={{ width: w, height: h, background: 'var(--paper-2)', marginBottom: mb }} />
  );
  return (
    <>
      <section style={{ padding: '32px 28px', borderBottom: '1px solid var(--rule)' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex', gap: 28, alignItems: 'flex-end' }}>
          <div style={{ width: 180, height: 180, background: 'var(--paper-2)', flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            {bar(90, 10, 14)}
            {bar('min(420px, 80%)', 40, 14)}
            {bar('min(260px, 60%)', 14)}
          </div>
        </div>
      </section>
      <section style={{ padding: '12px 28px 40px' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto' }}>
          {Array.from({ length: 9 }, (_, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '10px 0', borderBottom: '1px solid var(--paper-3)' }}>
              <div style={{ width: 40, height: 40, background: 'var(--paper-2)', flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                {bar(`${52 - (i % 4) * 7}%`, 13, 7)}
                {bar(`${30 - (i % 3) * 5}%`, 10)}
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
