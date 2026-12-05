// Reads the dominant colour out of a cover image, in the browser.
//
// The picture is drawn very small onto an off-screen canvas and its pixels
// handed to lib/artwork-tint. That only works for images served with
// permission to be read by other sites (Spotify's image CDN grants it); for
// anything else the canvas refuses, and the panel keeps its plain colours.

'use client';

import { useEffect, useState } from 'react';
import { tintFromPixels, type Tint } from '@/lib/artwork-tint';
import { sizedImage } from '../primitives';

const SAMPLE = 28;
const remembered = new Map<string, Tint | null>();

function read(url: string): Promise<Tint | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = SAMPLE;
        canvas.height = SAMPLE;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, SAMPLE, SAMPLE);
        resolve(tintFromPixels(ctx.getImageData(0, 0, SAMPLE, SAMPLE).data));
      } catch {
        // The image came without read permission: no tint.
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * The colour of a cover, or null until it is known (and for covers that
 * can't be read). While a new cover loads, the previous colour is kept, so
 * the panel fades from one to the next instead of flashing plain between.
 */
export function useArtworkTint(src: string | null | undefined): Tint | null {
  // The smallest rendition is plenty for a colour, and is usually cached
  // already — it is the one the lists show.
  const url = sizedImage(src, 32);
  const [tint, setTint] = useState<Tint | null>(() => (url ? (remembered.get(url) ?? null) : null));

  useEffect(() => {
    if (!url) {
      setTint(null);
      return;
    }
    if (remembered.has(url)) {
      setTint(remembered.get(url) ?? null);
      return;
    }
    let current = true;
    void read(url).then((found) => {
      remembered.set(url, found);
      if (current) setTint(found);
    });
    return () => {
      current = false;
    };
  }, [url]);

  return tint;
}
