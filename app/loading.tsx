// SoundSage — Root loading state
// Rendered instantly when navigating to the home page (and any route without
// a loading state of its own) while the server fetches data, so a click is
// acknowledged at once. Shaped like the Listen page: a band, a headline, and
// a row of covers.

export default function Loading() {
  return (
    <>
      {/* Motif rail placeholder — same 96px height as the real bands so the
          layout doesn't jump when content arrives. */}
      <div
        style={{
          height: 96,
          background: 'var(--paper-2)',
          borderTop: '1px solid var(--rule)',
          borderBottom: '1px solid var(--rule)',
        }}
      />

      <section style={{ padding: '44px 28px 40px', borderBottom: '1px solid var(--rule)' }}>
        <div style={{ maxWidth: 1380, margin: '0 auto' }}>
          <Bar w={160} h={12} mb={18} />
          <Bar w="min(520px, 80%)" h={54} mb={18} />
          <Bar w="min(420px, 70%)" h={16} />
        </div>
      </section>

      {[0, 1].map((row) => (
        <section key={row} style={{ padding: '28px 28px 30px', borderBottom: '1px solid var(--rule)' }}>
          <div style={{ maxWidth: 1380, margin: '0 auto' }}>
            <Bar w={90} h={10} mb={10} />
            <Bar w={220} h={22} mb={20} />
            <div style={{ display: 'flex', gap: 18, overflow: 'hidden' }}>
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} style={{ flex: '0 0 164px' }}>
                  <Bar w={164} h={164} mb={10} />
                  <Bar w={120} h={12} mb={6} />
                  <Bar w={84} h={10} />
                </div>
              ))}
            </div>
          </div>
        </section>
      ))}
    </>
  );
}

function Bar({ w, h, mb = 0 }: { w: number | string; h: number; mb?: number }) {
  return (
    <div
      style={{
        width: typeof w === 'number' ? `${w}px` : w,
        height: h,
        background: 'var(--paper-2)',
        marginBottom: mb,
      }}
    />
  );
}
