import sharp from 'sharp';
import { packageMask, unclearPackage } from './packageMask.js';
import { TARGET_BG } from './productShotBg.js';

// Base64 and request framing must fit Vercel's 4.5 MB request AND response.
export const MAX_SHOT_BYTES = 3_000_000;
export const MAX_SHOT_SIDE = 2400;
const FRAME_FILL = 0.79;
const WEBP = { lossless: true, effort: 2 };

function bounds(alpha, width) {
  let left = width, right = 0, top = alpha.length, bottom = 0;
  for (let p = 0; p < alpha.length; p++) {
    if (!alpha[p]) continue;
    const x = p % width;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, p);
    bottom = p;
  }
  const y = Math.floor(top / width);
  return { left, top: y, width: right - left + 1, height: Math.floor(bottom / width) - y + 1 };
}

// Two soft ellipses behind the object. No relighting, inpainting or color
// transform touches the photographed surface.
function contactShadow(side, width, base) {
  return Buffer.from(`<svg width="${side}" height="${side}" xmlns="http://www.w3.org/2000/svg">
    <defs><radialGradient id="s">
      <stop stop-color="#261d16" stop-opacity=".55"/>
      <stop offset="1" stop-color="#261d16" stop-opacity="0"/>
    </radialGradient></defs>
    <ellipse fill="url(#s)" cx="${side / 2 + width * 0.055}" cy="${base}" rx="${width * 0.56}" ry="${side * 0.061}" opacity=".42"/>
    <ellipse fill="url(#s)" cx="${side / 2}" cy="${base - side * 0.005}" rx="${width * 0.49}" ry="${side * 0.021}"/>
  </svg>`);
}

async function render(input, transparent) {
  const { data, info } = await sharp(input, { limitInputPixels: 54_000_000 })
    .rotate().resize(4096, 4096, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: TARGET_BG }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const raw = { width: info.width, height: info.height, channels: 3 };
  const alpha = await packageMask(data, raw);
  const box = bounds(alpha, raw.width);
  if (Math.min(box.width, box.height) < 96) throw unclearPackage();

  const side = Math.min(MAX_SHOT_SIDE, Math.ceil(Math.max(box.width, box.height) / FRAME_FILL));
  // Build the four-channel crop before resizing. A deferred joinChannel
  // would otherwise attach a full-size mask to a resized package.
  const pixels = Buffer.allocUnsafe(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) {
    let p = (box.top + y) * raw.width + box.left;
    for (let x = 0, i = y * box.width * 4; x < box.width; x++, p++, i += 4) {
      pixels[i] = data[p * 3];
      pixels[i + 1] = data[p * 3 + 1];
      pixels[i + 2] = data[p * 3 + 2];
      pixels[i + 3] = alpha[p];
    }
  }
  const crop = await sharp(pixels, { raw: { width: box.width, height: box.height, channels: 4 } })
    .resize(Math.floor(side * FRAME_FILL), Math.floor(side * FRAME_FILL), {
      fit: 'inside', withoutEnlargement: true,
    }).raw().toBuffer({ resolveWithObject: true });
  const { width, height } = crop.info;
  const left = Math.round((side - width) / 2);
  const top = Math.round((side - height) / 2 - side * 0.012);
  const image = sharp({ create: {
    width: side, height: side, channels: 4, background: { ...TARGET_BG, alpha: transparent ? 0 : 1 },
  } }).composite([
    { input: contactShadow(side, width, top + height) },
    { input: crop.data, raw: { width, height, channels: 4 }, left, top },
  ]);

  // Existing iOS builds require a JPEG preview. New builds keep the original
  // print losslessly and never need the card's color-based background removal.
  const encode = pipeline => transparent
    ? pipeline.webp(WEBP).toBuffer()
    : pipeline.jpeg({ quality: 94, chromaSubsampling: '4:4:4' }).toBuffer();
  const bytes = await encode(image);
  if (bytes.length <= MAX_SHOT_BYTES) return bytes;
  const smaller = await encode(sharp(bytes).resize(Math.min(1200, Math.floor(side * 0.75))));
  if (smaller.length > MAX_SHOT_BYTES) throw Object.assign(new Error('Photo too large'), { statusCode: 413 });
  return smaller;
}

// Bound peak memory on a shared serverless worker. Other requests (original
// uploads, delete, approval) do not wait for segmentation.
let queue = Promise.resolve();
let pending = 0;
export async function createProductShot(input, { transparent = true } = {}) {
  if (pending >= 3) throw Object.assign(new Error('photo_busy'), { statusCode: 503 });
  pending++;
  const task = queue.then(() => render(input, transparent));
  // A rejected photo must not poison the next request.
  queue = task.then(() => {}, () => {});
  try {
    return await task;
  } finally {
    pending--;
  }
}
