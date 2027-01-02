import sharp from 'sharp';
import { clamp, mix, quantile, sample } from './pixels.js';

// Fit each side of the package, skipping corners. Paired slopes and medians
// tolerate creases, rounded bases and the occasional clip on the top seam.
function fitSide(alpha, stride, { left, top, width, height }, horizontal, far) {
  const distances = [];
  const length = horizontal ? width : height;
  const step = (horizontal ? 1 : stride) * (far ? -1 : 1);
  const start = far ? length - 1 : 0;
  for (let n = 5; n <= 35; n++) {
    const x = left + (horizontal ? start : Math.round(n / 40 * (width - 1)));
    const y = top + (horizontal ? Math.round(n / 40 * (height - 1)) : start);
    let j = 0;
    while (j < length && alpha[y * stride + x + step * j] < 160) j++;
    distances.push((far ? length - j : j) / length);
  }
  const slopes = distances.slice(0, 15).map((p, i) => (distances[i + 15] - p) * 40 / 15);
  const slope = quantile(slopes);
  const offsets = distances.map((value, i) => value - slope * ((i + 5) / 40 - .5));
  const center = quantile(offsets);
  const error = quantile(offsets.map(p => Math.abs(p - center)), .8);
  return { slope, center, error };
}

function perspective(alpha, stride, box) {
  const side = (horizontal, far) => fitSide(alpha, stride, box, horizontal, far);
  const left = side(true, false), right = side(true, true);
  const span = right.center - left.center;
  if (span < .65 || [left, right].some(s => s.error > .032 || Math.abs(s.slope) > .32)) return null;
  const top = side(false, false), bottom = side(false, true);
  const parallel = Math.abs(top.slope - bottom.slope) < .045 && bottom.error < .02;
  const tilt = parallel ? (top.slope + bottom.slope) / 2 : top.slope;
  return {
    skew: clamp((left.slope + right.slope) / 2, -.12, .12),
    tilt: top.error < .018 ? clamp(tilt, -.07, .07) : 0,
    taper: clamp((right.slope - left.slope) / span, -.31, .16),
  };
}

// Meter the subject alone. Neutral areas estimate the ambient colour cast.
// Smooth the horizontal illumination so one-sided glare doesn't wash out
// the far side of a jar. No text recognition, font rendering or inpainting.
function lighting(data, stride, box, alpha) {
  const white = [[], [], []], highlights = [];
  const bands = Array.from({ length: 12 }, () => []);
  for (let y = 0; y < 80; y++) {
    for (let x = 0; x < 60; x++) {
      const i = (box.top + Math.floor(y * box.height / 80)) * stride + box.left + Math.floor(x * box.width / 60);
      if (alpha[i] < 245) continue;
      const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
      const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
      highlights.push(hi);
      if (lo > 55 && hi - lo < 95) bands[Math.floor(x / 5)].push(.27 * r + .55 * g + .18 * b);
      if (lo < 100 || hi - lo > 48) continue;
      for (let k = 0; k < 3; k++) white[k].push(data[i * 3 + k]);
    }
  }
  if (highlights.length < 400) return null;
  const exposure = clamp(238 / quantile(highlights, .93), .95, 1.29);
  const gains = white.map(group => group.length > 150
    ? clamp(237 / quantile(group, .76), exposure * .945, exposure * 1.035)
    : clamp(exposure, .96, 1.12));
  const levels = bands.map(group => group.length > 12 ? quantile(group, .87) : null);
  const middle = levels.slice(2, 10).filter(Boolean);
  const key = quantile(middle, .75);
  const lift = levels.map(v => v && middle.length >= 7 ? clamp(key / v, .9, 1.52) : 1);
  const smooth = i => (lift[i - 1] + lift[i] * 2 + lift[i + 1]) / 4;
  const light = Float32Array.from({ length: 512 }, (_, x) => {
    const u = x / 512;
    const p = clamp(u * 12 - .5, 1, 9.99), j = Math.floor(p);
    const fill = mix(smooth(j), smooth(j + 1), p - j);
    const softbox = 1 - .06 * (u - .5) + .025 * Math.exp(-33 * (u - .245) ** 2) - .097 * (2 * u - 1) ** 4;
    return (1 + .68 * (fill - 1)) * softbox;
  });
  return { gains, light };
}

function tone(rgb, i, lamp, gains) {
  const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
  const average = (r + 2 * g + b) / 4;
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  const contrast = 1.045 + .075 * Math.min(1, chroma / 150);
  for (let c = 0; c < 3; c++) {
    const value = rgb[i + c];
    const level = (value + (value - average) * .1) * gains[c] * lamp;
    const linear = (level - 111) * contrast + 112;
    // Compress highlights gradually so detail on white paper survives.
    const out = linear > 216 ? 216 + (linear - 216) / (1 + (linear - 216) / 61) : linear;
    rgb[i + c] = Math.round(clamp(out, 3, 255));
  }
}

export async function studioPhotograph(data, raw, box, alpha) {
  const geometry = perspective(alpha, raw.width, box);
  if (!geometry) return null;
  const lamps = lighting(data, raw.width, box, alpha);
  if (!lamps) return null;
  const { width: w, height: h, top, left } = box;
  const { skew, tilt, taper } = geometry;
  const scale = Math.min(1, 1800 / Math.max(w, h));
  // Allow space for the rectified corners before trimming back to content.
  const width = Math.ceil(w * scale * (1.12 + Math.abs(skew) + Math.abs(taper) / 2));
  const height = Math.ceil(h * scale * (1.12 + Math.abs(tilt)));
  const pixels = Buffer.alloc(width * height * 4);
  let x0 = width, x1 = 0, y0 = height, y1 = 0;
  for (let y = 0; y < height; y++) {
    const v = (y + .5 - height / 2) / (h * scale);
    // The projected top and bottom must remain at 0 and 1 for either
    // direction of taper. Ease the correction on bags with flexible sides.
    const depth = (v + .5) * (1 - taper * .35) / (1 - taper * .7 * v);
    for (let x = 0; x < width; x++) {
      const u = (x + .5 - width / 2) / (w * scale);
      const fy = depth + tilt * u;
      const fx = .5 + u * (1 + taper * (fy - .5)) + skew * (fy - .5);
      if (fx <= 0 || fy <= 0 || fx >= 1 || fy >= 1) continue;
      const sx = left + (w - 1) * fx, sy = top + (h - 1) * fy;
      const a = Math.floor(sy) * raw.width + Math.floor(sx), b = a + raw.width;
      const dx = sx - Math.floor(sx), dy = sy - Math.floor(sy);
      const opacity = mix(mix(alpha[a], alpha[a + 1], dx), mix(alpha[b], alpha[b + 1], dx), dy);
      if (opacity <= 115) continue;
      const i = (y * width + x) * 4;
      sample(data, raw.width, sx, sy, pixels, i);
      tone(pixels, i, lamps.light[Math.floor(fx * 512)] - .031 * v, lamps.gains);
      pixels[i + 3] = Math.min(255, Math.round((opacity - 115) * 2));
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  if (!x0 || !y0 || x1 >= width - 1 || y1 >= height - 1 || x1 <= x0 || y1 <= y0) return null;
  return sharp(pixels, { raw: { width, height, channels: 4 } })
    .extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 })
    .sharpen({ sigma: 1, m1: .58, m2: 1.1 }).raw().toBuffer({ resolveWithObject: true });
}
