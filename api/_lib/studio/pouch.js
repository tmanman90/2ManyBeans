import { join } from 'node:path';
import sharp from 'sharp';
import { clamp, mix, quantile, sample } from './pixels.js';

// The only template is an unused, unprinted black pouch. Work in a
// fixed-size thumbnail for detection, then sample the full camera image.
const W = 256, H = 512;
const offset = (x, y) => 3 * (Math.round(y) * W + Math.round(x));
const light = (rgb, i) => (rgb[i] + rgb[i + 1] * 2 + rgb[i + 2]) / 4;
const chroma = (rgb, i) => Math.max(rgb[i], rgb[i + 1], rgb[i + 2]) - Math.min(rgb[i], rgb[i + 1], rgb[i + 2]);

function edge(get, start, end, sign) {
  let best = 0, at = null;
  for (let i = start; i <= end; i++) {
    const inside = (get(i + sign * 2) + get(i + sign * 4) + get(i + sign * 7)) / 3;
    const outside = (get(i - sign * 2) + get(i - sign * 4) + get(i - sign * 7)) / 3;
    const contrast = inside - outside;
    if (contrast > best && inside > 72 && outside < 140) {
      best = contrast;
      at = i;
    }
  }
  return best >= 42 ? at : null;
}

// Even a small date can be several thin strokes with very little total
// area. Look for repeated light/dark transitions within a line of type.
// Ignore the traced paper itself. A broad soft reflection is a single peak.
function extraPrint(rgb, { left, right, top, bottom }, inside) {
  // Ignore colour from the background just outside the package.
  const interior = (x, y) => inside(x - 5, y) && inside(x + 5, y) && inside(x, y - 5) && inside(x, y + 5);
  for (let y = 9; y < H - 15; y++) {
    const peaks = [];
    const v = clamp((y - top(.5)) / (bottom(.5) - top(.5)), 0, 1);
    const a = left(v), b = right(v);
    for (let x = 15; x < W - 15; x++) {
      const u = clamp((x - a) / (b - a), 0, 1);
      if (y >= top(u) - 3 && y <= bottom(u) + 3 && x >= a - 4 && x <= b + 4) continue;
      const i = offset(x, y), value = light(rgb, i);
      // Count small, even dark coloured badges independently of text.
      if (chroma(rgb, i) > 60 && interior(x, y) &&
          [-4, 4, -4 * W, 4 * W].every(delta => chroma(rgb, i + delta * 3) > 60)) return true;
      if (value < 85 || value < light(rgb, i - 3) || value <= light(rgb, i + 3)) continue;
      const low = step => Math.min(light(rgb, i + step), light(rgb, i + 2 * step),
        light(rgb, i + 3 * step), light(rgb, i + 4 * step));
      const contrast = value - Math.max(low(-3), low(3));
      if (contrast < 34) continue;
      while (peaks.length && x - peaks[0].x >= 31) peaks.shift();
      peaks.push({ x, contrast: Math.min(90, contrast) });
      if (peaks.reduce((sum, p) => sum + p.contrast, 0) > 335) return true;
    }
  }
  return false;
}

// Require a dark, textured heat seal, light paper with actual print, and
// plain material surrounding it. Colour or clusters of sharp strokes away
// from the sticker suggest a second label, artwork or a different package.
function plainPouch(rgb, { left, right, top, bottom }) {
  let dark = 0, bright = 0, colour = 0, area = 0;
  let paper = 0, white = 0, ink = 0, seam = 0;
  const strokes = new Uint16Array(16 * 32);
  for (let y = 18; y < 480; y++) {
    let ridge = 0;
    for (let x = 34; x < 222; x++) {
      const i = offset(x, y), luma = light(rgb, i);
      const range = chroma(rgb, i);
      if (y < top - 13 || y > bottom + 13 || x < left - 15 || x > right + 15) {
        area++;
        if (luma < 91) dark++;
        if (luma > 162) bright++;
        if (range > 68) colour++;
        if (y < top - 15) ridge += Math.min(15, Math.abs(light(rgb, i - 3 * W) - light(rgb, i + 3 * W)));
        if (luma > 115) {
          const across = Math.max(light(rgb, i - 9), light(rgb, i + 9));
          const down = Math.max(light(rgb, i - 9 * W), light(rgb, i + 9 * W));
          if (luma - Math.min(across, down) > 115 && ++strokes[(y >> 4) * 16 + (x >> 4)] > 24) return false;
        }
      } else if (x > left + 10 && x < right - 10 && y > top + 18 && y < bottom - 18) {
        paper++;
        if (luma > 124 && range < 70) white++;
        if (luma < 102) ink++;
      }
    }
    if (ridge > 188 * 5) seam++;
  }
  return seam >= 3 && dark > area * .77 && bright < area * .032 && colour < area * .01 &&
    white > paper * .78 && ink > paper * .004;
}

// Use multiple independent lines through the paper. A lone bright patch
// or the straight edge of the package itself isn't a sticker.
function locate(rgb) {
  const vertical = [], horizontal = [];
  for (let i = 0; i < 41; i++) {
    const column = y => light(rgb, offset(W * (.35 + .3 * i / 40), y));
    const row = x => light(rgb, offset(x, H * (.44 + .24 * i / 40)));
    const top = edge(column, 92, 236, 1), bottom = edge(column, 328, 471, -1);
    const left = edge(row, 36, 102, 1), right = edge(row, 154, 219, -1);
    if (top !== null && bottom !== null) vertical.push([top, bottom]);
    if (left !== null && right !== null) horizontal.push([left, right]);
  }
  if (vertical.length < 27 || horizontal.length < 27) return null;
  const [left, right] = [0, 1].map(j => quantile(horizontal.map(p => p[j])));
  const [top, bottom] = [0, 1].map(j => quantile(vertical.map(p => p[j])));
  const w = right - left, h = bottom - top;
  if (w / h < .40 || w / h > .63 || h < H * .4 || h > H * .60 ||
      w < W * .4 || w > W * .65 || Math.abs(left + right - W) > W * .18) return null;
  const paper = { left, right, top, bottom };
  return plainPouch(rgb, paper) ? paper : null;
}

// Trace the slight bow in the paper at the top and bottom. The outer two
// samples sit 35% of the sticker width either side of its centre.
function traceEnd(rgb, { left, right }, y, sign) {
  const hits = [];
  for (let j = 0; j < 39; j++) {
    const x = mix(left, right, .08 + .84 * j / 38);
    const hit = edge(i => light(rgb, offset(x, i)), y - 17, y + 17, sign);
    if (hit !== null) hits.push([j, hit]);
  }
  if (hits.length < 28) return null;
  const [a, m, b] = [0, 19, 38].map(n => quantile(hits.filter(p => Math.abs(p[0] - n) <= 6).map(p => p[1])));
  if (![a, m, b].every(Number.isFinite)) return null;
  const at = u => m + (b - a) * (u - .5) / .70 + (a + b - 2 * m) * ((u - .5) / .35) ** 2 / 2;
  if (hits.filter(([i, v]) => Math.abs(at(.08 + .84 * i / 38) - v) < 4).length < 28) return null;
  if (Math.max(Math.abs(at(0) - y), Math.abs(at(1) - y)) > 20) return null;
  return at;
}

function traceSide(rgb, x, sign, top, bottom) {
  const points = [];
  for (let i = 0; i <= 8; i++) {
    const center = mix(top, bottom, .03 + .94 * i / 8);
    const hits = [];
    for (let j = -5; j <= 5; j++) {
      const hit = edge(k => light(rgb, offset(k, center + j)), x - 24, x + 24, sign);
      if (hit !== null) hits.push(hit);
    }
    if (hits.length < 5) return null;
    const p = quantile(hits);
    if (i && Math.abs(p - points[i - 1]) > 12) return null;
    points.push(p);
  }
  return t => {
    const i = Math.min(7, Math.floor(t * 8));
    return mix(points[i], points[i + 1], t * 8 - i);
  };
}

// The sparse fit must still follow all four paper edges between its anchors.
// Reject a run of missing borders or a dark bite into the printed face.
function hasBorder(rgb, { left, right, top, bottom }, inside) {
  for (const side of [left, right, top, bottom]) {
    const vertical = side === left || side === right;
    const sign = side === left || side === top ? 1 : -1;
    let gap = 0, failures = 0;
    for (let i = 3; i <= 97; i++) {
      const t = i / 100, x = vertical ? side(t) : mix(left(t), right(t), t);
      const y = vertical ? mix(top(t), bottom(t), t) : side(t);
      // Tracing runs on the original RGB, so also require the entire
      // sampled border to fall safely inside the detected package.
      if (!inside(x, y)) return false;
      const read = d => light(rgb, vertical ? offset(x + d * sign, y) : offset(x, y + d * sign));
      const margin = (read(2) + read(3)) / 2;
      if (margin < 65 || margin - (read(-2) + read(-3)) / 2 < 14) {
        gap++;
        failures++;
        if (gap > 7 || failures > 14) return false;
      } else gap = 0;
    }
  }
  return true;
}

function mesh(rgb, inside) {
  const paper = locate(rgb);
  if (!paper) return null;
  const top = traceEnd(rgb, paper, paper.top, 1);
  const bottom = traceEnd(rgb, paper, paper.bottom, -1);
  if (!top || !bottom) return null;
  const left = traceSide(rgb, paper.left, 1, top(0), bottom(0));
  const right = traceSide(rgb, paper.right, -1, top(1), bottom(1));
  const edges = { left, right, top, bottom };
  return left && right && hasBorder(rgb, edges, inside) && !extraPrint(rgb, edges, inside) ? edges : null;
}

async function printPanel(data, raw, box, edges) {
  const width = 414, height = 748;
  const rgb = Buffer.alloc(width * height * 3);
  const paper = { raw: { width, height, channels: 3 } };
  for (let y = 0; y < height; y++) {
    const t = (y + .5) / height;
    const left = edges.left(t) + 1, right = edges.right(t) - 1;
    for (let x = 0; x < width; x++) {
      const s = (x + .5) / width;
      const u = mix(left, right, s);
      const v = mix(edges.top(s) + 1, edges.bottom(s) - 1, t);
      const sx = box.left + (u + .5) * box.width / W - .5;
      const sy = box.top + (v + .5) * box.height / H - .5;
      sample(data, raw.width, sx, sy, rgb, 3 * (y * width + x));
    }
  }
  // A low-frequency paper reference takes the colour cast out of a photo.
  // Only use it for gain. Never replace faint lettering with a prediction.
  const tint = await sharp(rgb, paper).resize(126, 168, { fit: 'fill' }).median(5).blur(5).raw().toBuffer();
  const field = await sharp(tint, { raw: { width: 126, height: 168, channels: 3 } })
    .resize(width, height, { fit: 'fill' }).raw().toBuffer();
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const lamp = 1 - .034 * x / width + .014 * Math.sin(3.5 * y / height);
      for (let k = 0; k < 3; k++, i++) {
        const f = clamp((rgb[i] + 1) / (Math.max(field[i], 48) + 1) / .984, 0, 1);
        rgb[i] = Math.round((250 - 3 * k) * lamp * f ** 1.77);
      }
    }
  }
  return sharp(rgb, paper).sharpen({ sigma: 1, m1: .5, m2: .85 }).png().toBuffer();
}

export async function studioPouch(data, raw, box, alpha) {
  if (box.width / box.height < .405 || box.width / box.height > .65 || box.width < 200) return null;
  const thumb = await sharp(data, { raw }).extract(box).resize(W, H, { fit: 'fill' }).raw().toBuffer();
  const point = (x, y) => (box.top + Math.floor(y * box.height / H)) * raw.width + box.left + Math.floor(x * box.width / W);
  const inside = (x, y) => alpha[point(x, y)] >= 245;
  const edges = mesh(thumb, inside);
  if (!edges) return null;
  const panel = await printPanel(data, raw, box, edges);
  const path = join(process.cwd(), 'api/_lib/studio/pouch.webp');
  // Finish the blank first. Sharp would otherwise apply the dark fabric
  // curve to the paper after compositing it.
  const base = await sharp(path).extract({ left: 80, top: 25, width: 750, height: 1685 })
    .resize(774, 1440, { fit: 'fill' }).linear([.88, .89, .93, 1], [-8, -8, -8, 0])
    .raw().toBuffer({ resolveWithObject: true });
  return sharp(base.data, { raw: base.info })
    .composite([{ input: panel, left: 180, top: 402 }]).raw().toBuffer({ resolveWithObject: true });
}
