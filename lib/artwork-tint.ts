// SoundSage — a colour from a record sleeve
//
// The Now Playing panel takes its colour from the artwork of whatever is on:
// a green sleeve gives a green panel. This finds that colour — the hue that
// carries the most *colour* in the picture, which is not the same as the
// average (averaging a red-and-blue sleeve gives a muddy purple that appears
// nowhere on it).
//
// Pure arithmetic on pixel values; the browser-side reading of the image
// lives in components/player/useArtworkTint.ts.

export interface Tint {
  /** Hue, 0–359. */
  h: number;
  /** Saturation, 0–100. Zero for a black-and-white sleeve. */
  s: number;
  /** Lightness of the colourful part of the picture, 0–100. */
  l: number;
}

const BUCKETS = 24; // 15° of hue each

/**
 * The dominant colour of an image, from its RGBA pixel data (as returned by
 * canvas `getImageData`). Returns null for an empty or fully transparent
 * image.
 */
export function tintFromPixels(data: ArrayLike<number>): Tint | null {
  const weight = new Float64Array(BUCKETS);
  const sumX = new Float64Array(BUCKETS);
  const sumY = new Float64Array(BUCKETS);
  const sumS = new Float64Array(BUCKETS);
  const sumL = new Float64Array(BUCKETS);
  let seen = 0;
  let lightTotal = 0;
  let colourful = 0;

  for (let i = 0; i + 3 < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < 128) continue;
    const r = (data[i] ?? 0) / 255;
    const g = (data[i + 1] ?? 0) / 255;
    const b = (data[i + 2] ?? 0) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const chroma = max - min;
    seen += 1;
    lightTotal += l;

    // Near-greys, and pixels so dark or bright their hue is noise, don't vote.
    if (chroma < 0.1 || l < 0.08 || l > 0.94) continue;
    const s = chroma / (1 - Math.abs(2 * l - 1));
    let h: number;
    if (max === r) h = ((g - b) / chroma + 6) % 6;
    else if (max === g) h = (b - r) / chroma + 2;
    else h = (r - g) / chroma + 4;
    const degrees = h * 60;

    // Vivid pixels count for more than muted ones.
    const w = chroma * chroma;
    const bucket = Math.min(BUCKETS - 1, Math.floor(degrees / (360 / BUCKETS)));
    const radians = (degrees * Math.PI) / 180;
    weight[bucket]! += w;
    sumX[bucket]! += Math.cos(radians) * w;
    sumY[bucket]! += Math.sin(radians) * w;
    sumS[bucket]! += Math.min(1, s) * w;
    sumL[bucket]! += l * w;
    colourful += 1;
  }

  if (seen === 0) return null;
  const averageLight = Math.round((lightTotal / seen) * 100);
  // A sleeve that is black-and-white all but for a speck: stay neutral.
  if (colourful / seen < 0.04) return { h: 0, s: 0, l: averageLight };

  let best = 0;
  for (let i = 1; i < BUCKETS; i++) if (weight[i]! > weight[best]!) best = i;

  // Blend the winning slice with its neighbours so a colour that straddles
  // a boundary isn't split in two and outvoted.
  let w = 0;
  let x = 0;
  let y = 0;
  let s = 0;
  let l = 0;
  for (const offset of [-1, 0, 1]) {
    const i = (best + offset + BUCKETS) % BUCKETS;
    w += weight[i]!;
    x += sumX[i]!;
    y += sumY[i]!;
    s += sumS[i]!;
    l += sumL[i]!;
  }
  if (w === 0) return { h: 0, s: 0, l: averageLight };

  const hue = (Math.atan2(y, x) * 180) / Math.PI;
  return {
    h: Math.round((hue + 360) % 360) % 360,
    s: Math.round((s / w) * 100),
    l: Math.round((l / w) * 100),
  };
}

/**
 * CSS custom properties for a panel themed after `tint`. The card colour is
 * kept dark and moderately saturated whatever the sleeve, so pale text on it
 * is always readable — a neon-yellow sleeve becomes a deep olive card.
 */
export function tintVariables(tint: Tint | null): Record<string, string> {
  if (!tint) return {};
  const grey = tint.s < 8;
  const s = grey ? Math.min(tint.s, 6) : Math.max(24, Math.min(tint.s, 58));
  const h = tint.h;
  return {
    '--np-card': `hsl(${h} ${s}% 21%)`,
    '--np-card-2': `hsl(${h} ${s}% 27%)`,
    '--np-on-card': `hsl(${h} ${grey ? 0 : 30}% 95%)`,
    '--np-on-card-dim': `hsl(${h} ${grey ? 0 : 24}% 82% / 0.72)`,
    '--np-wash': `hsl(${h} ${s}% 46% / ${grey ? 0.1 : 0.24})`,
    '--np-accent': `hsl(${h} ${s}% 40%)`,
  };
}
