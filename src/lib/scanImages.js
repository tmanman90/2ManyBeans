// The limit is on the encoded request. Leave room for the prompt, headers,
// and JSON around the ASCII data URLs. Never drop an original to add detail.
const IMAGE_BUDGET = 4_200_000;
export const SCAN_EDGE = 1600;

// Find simple printed frames (a light outline on a dark box, or a solid
// colored sticker). A miss only affects the optional extra view. Analyze
// a thumbnail so flood fill memory does not scale with camera resolution.
function labelRect(ctx, w, h) {
  const step = Math.max(1, Math.ceil(Math.max(w, h) / 640));
  const width = Math.floor(w / step);
  const height = Math.floor(h / step);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(width * height);
  const queue = new Int32Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * w + x) * step * 4;
      const min = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]);
      const max = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]);
      mask[y * width + x] = min > 165 ? 1 : max - min > 110 ? 2 : 0;
    }
  }
  let best;
  for (let start = 0; start < mask.length; start++) {
    const type = mask[start];
    if (!type) continue;
    queue[0] = start;
    mask[start] = 0;
    let left = width, right = 0, top = height, bottom = 0, length = 1;
    for (let head = 0; head < length; head++) {
      const pos = queue[head];
      const x = pos % width, y = Math.floor(pos / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      for (const next of [pos - width, pos + width, x ? pos - 1 : -1, x + 1 < width ? pos + 1 : -1]) {
        if (mask[next] === type) {
          mask[next] = 0;
          queue[length++] = next;
        }
      }
    }
    const dx = right - left + 1, dy = bottom - top + 1;
    const area = dx * dy;
    if (area < mask.length * 0.01 || area > mask.length * 0.55 || Math.min(dx, dy) < 14) continue;
    if (type === 2 && length / area < 0.72) continue;
    // Score how much of each of the four sides is present. This excludes
    // long bright edges and large irregular areas in the background.
    let sides = 0;
    for (let j = 0; j < length; j++) {
      const x = queue[j] % width, y = Math.floor(queue[j] / width);
      if (x - left < dx * 0.08 || right - x < dx * 0.08 || y - top < dy * 0.08 || bottom - y < dy * 0.08) sides++;
    }
    if (sides < 1.5 * (dx + dy) || (type === 1 && sides < 0.7 * length)) continue;
    // Prefer an outlined stamp over a larger colored logo.
    const score = type === 1 ? mask.length + area : area;
    if (best && best.score >= score) continue;
    const pad = Math.ceil(Math.min(dx, dy) * 0.1);
    best = {
      score,
      x: Math.max(0, left - pad) * step,
      y: Math.max(0, top - pad) * step,
      w: (Math.min(width, right + pad + 1) - Math.max(0, left - pad)) * step,
      h: (Math.min(height, bottom + pad + 1) - Math.max(0, top - pad)) * step,
    };
  }
  return best;
}


async function contrastView(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const scale = Math.min(1, SCAN_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
  const w = Math.round(image.naturalWidth * scale);
  const h = Math.round(image.naturalHeight * scale);
  if (Math.min(w, h) < 120) return null;

  const canvas = document.createElement('canvas');
  const blur = document.createElement('canvas');
  try {
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, w, h);
    const rect = labelRect(ctx, w, h);
    if (rect) {
      const detail = ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
      const values = detail.data;
      const histogram = new Uint32Array(256);
      for (let i = 0; i < values.length; i += 4) histogram[values[i + 1]]++;
      let median = 0, count = 0;
      while (median < 255 && (count += histogram[median]) < values.length / 8) median++;
      // Green retains dark blue handwriting and contrasting inks on red.
      for (let i = 0; i < values.length; i += 4) {
        const delta = values[i + 1] - median;
        values[i] = values[i + 1] = values[i + 2] = 128 + 4 * delta / (1 + Math.abs(delta) / 38);
      }
      canvas.width = rect.w;
      canvas.height = rect.h;
      ctx.putImageData(detail, 0, 0);
      return canvas.toDataURL('image/jpeg', 0.92);
    }
    const original = ctx.getImageData(0, 0, w, h);
    // Estimate local brightness at low resolution so a shadow on one end
    // of a box doesn't wash out a dark-on-dark stamp on the other end.
    blur.width = Math.ceil(w / 24);
    blur.height = Math.ceil(h / 24);
    blur.getContext('2d').drawImage(canvas, 0, 0, blur.width, blur.height);
    ctx.drawImage(blur, 0, 0, w, h);
    const background = ctx.getImageData(0, 0, w, h).data;
    const pixels = original.data;
    for (let i = 0; i < pixels.length; i += 4) {
      const light = (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) / 4;
      const local = (background[i] + 2 * background[i + 1] + background[i + 2]) / 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = 115 + 4 * (light - local) + 0.25 * (light - 100);
    }
    ctx.putImageData(original, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.84);
  } finally {
    canvas.width = canvas.height = blur.width = blur.height = 0;
  }
}

export async function scanImageParts(photos) {
  const urls = photos.map(p => `data:${p.mediaType || 'image/jpeg'};base64,${p.base64}`);
  let remaining = IMAGE_BUDGET - urls.reduce((sum, url) => sum + url.length, 0);
  if (remaining < 0) throw new Error('These photos are too large together. Try a closer crop of each label.');
  const parts = [];
  const append = (text, url) => parts.push({ type: 'text', text },
    { type: 'image_url', image_url: { url, detail: 'high' } });
  urls.forEach((url, index) => append(`Original photo index ${index}`, url));
  // Decode sequentially. Older webviews may lack decode() or canvas memory.
  for (const [index, url] of urls.entries()) {
    if (remaining < 40000 || typeof Image === 'undefined') break;
    const extra = await contrastView(url).catch(() => null);
    if (extra && extra.length <= remaining) {
      append(`Contrast view of original ${index}. Same photo, use only to read faint text.`, extra);
      remaining -= extra.length;
    }
  }
  return parts;
}
