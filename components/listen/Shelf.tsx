// SoundSage — Shelf
// A titled row of cards that scrolls sideways: the unit the Listen page is
// built from. On a trackpad or touch screen it just scrolls; for a mouse,
// two arrows appear when there is more than fits.

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Caps } from '../primitives';

interface ShelfProps {
  kicker: string;
  title: string;
  blurb?: string;
  /** A link or button shown beside the title ("All playlists →"). */
  action?: React.ReactNode;
  /** The cards: <li> elements. */
  children: React.ReactNode;
}

export function Shelf({ kicker, title, blurb, action, children }: ShelfProps) {
  const rowRef = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  const measure = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    const start = row.scrollLeft <= 2;
    const end = row.scrollLeft + row.clientWidth >= row.scrollWidth - 2;
    setEdges((was) => (was.start === start && was.end === end ? was : { start, end }));
  }, []);

  useEffect(() => {
    measure();
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [measure, children]);

  const page = (direction: 1 | -1) => {
    const row = rowRef.current;
    if (!row) return;
    row.scrollBy({ left: direction * Math.max(200, row.clientWidth * 0.85), behavior: 'smooth' });
  };

  const scrollable = !(edges.start && edges.end);

  return (
    <section className="shelf" aria-label={title}>
      <div className="shelf-inner">
        <div className="shelf-head">
          <div className="shelf-head-text">
            <Caps>{kicker}</Caps>
            <h2 className="shelf-title">{title}</h2>
            {blurb && <p className="shelf-blurb">{blurb}</p>}
          </div>
          <div className="shelf-tools">
            {action}
            {scrollable && (
              <span className="shelf-arrows">
                <button type="button" onClick={() => page(-1)} disabled={edges.start} aria-label={`Scroll ${title} back`}>
                  <Arrow back />
                </button>
                <button type="button" onClick={() => page(1)} disabled={edges.end} aria-label={`Scroll ${title} forward`}>
                  <Arrow />
                </button>
              </span>
            )}
          </div>
        </div>
        <ul ref={rowRef} className="shelf-row" onScroll={measure}>
          {children}
        </ul>
      </div>
    </section>
  );
}

function Arrow({ back }: { back?: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={back ? { transform: 'scaleX(-1)' } : undefined}
    >
      <path d="M5 2.5 9.5 7 5 11.5" />
    </svg>
  );
}

/** Grey stand-ins the size of real cards, shown while a shelf is loading. */
export function ShelfSkeleton({ kicker, title, count = 7 }: { kicker: string; title: string; count?: number }) {
  return (
    <section className="shelf" aria-busy="true" aria-label={title}>
      <div className="shelf-inner">
        <div className="shelf-head">
          <div className="shelf-head-text">
            <Caps>{kicker}</Caps>
            <h2 className="shelf-title">{title}</h2>
          </div>
        </div>
        <ul className="shelf-row" aria-hidden="true">
          {Array.from({ length: count }, (_, i) => (
            <li key={i} className="card card-ghost">
              <div className="card-cover" />
              <div className="card-ghost-line" style={{ width: '78%' }} />
              <div className="card-ghost-line" style={{ width: '52%' }} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
