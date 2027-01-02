// Server only. No network access or image synthesis. Predict an outline from
// a thumbnail. The model never supplies color pixels for the final image.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

const SIDE = 320;
const AREA = SIDE * SIDE;
// A loose threshold also picks up cast shadows and nearby objects.
const FOREGROUND = 0.7;
let session;

async function loadModel() {
  const ort = await import('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  const model = await readFile(join(process.cwd(), 'api/_lib/models/u2netp.onnx'));
  const net = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
  return { net, Tensor: ort.Tensor };
}

export function unclearPackage() {
  return Object.assign(new Error('photo_not_isolated'), { statusCode: 422 });
}

// Walk a four-connected region. Prevent wrapping around at either side.
function flood(start, queue, visit) {
  let end = 0;
  const add = i => { if (visit(i)) queue[end++] = i; };
  add(start);
  for (let head = 0; head < end; head++) {
    const p = queue[head];
    if (p % SIDE) add(p - 1);
    if (p % SIDE < SIDE - 1) add(p + 1);
    if (p >= SIDE) add(p - SIDE);
    if (p + SIDE < AREA) add(p + SIDE);
  }
  return end;
}

// Only accept one dominant, complete subject. Low-confidence holes inside
// it are part of the photo too (especially white labels on dark bags).
export function packageOutline(scores) {
  const queue = new Int32Array(AREA);
  const regions = new Int32Array(AREA);
  let id = 0, best = 0, largest = 0, second = 0;
  const mark = i => {
    if (regions[i] || !(scores[i] >= FOREGROUND)) return false;
    regions[i] = id;
    return true;
  };
  for (let i = 0; i < AREA; i++) {
    if (regions[i] || !(scores[i] >= FOREGROUND)) continue;
    id++;
    const count = flood(i, queue, mark);
    if (count > largest) {
      second = largest;
      largest = count;
      best = id;
    } else second = Math.max(count, second);
  }
  if (largest < AREA * 0.045 || largest > AREA * 0.91 || second > largest * 0.2) throw unclearPackage();

  const exterior = i => {
    if (regions[i] === best || regions[i] === -1) return false;
    regions[i] = -1;
    return true;
  };
  let edge = 0, bottom = 0, confident = 0;
  for (let i = 0; i < SIDE; i++) {
    for (const p of [i, i * SIDE, (i + 1) * SIDE - 1, AREA - SIDE + i]) {
      if (regions[p] === best) {
        if (p >= AREA - SIDE) bottom++;
        else edge++;
      } else flood(p, queue, exterior);
    }
  }
  if (edge > SIDE * 0.04 || bottom > SIDE * 0.4) throw unclearPackage();

  const mask = Buffer.alloc(AREA);
  let x0 = SIDE, x1 = 0, y0 = SIDE, y1 = 0;
  for (let p = 0; p < AREA; p++) {
    if (regions[p] === -1) continue;
    if (scores[p] >= 0.9) confident++;
    const x = p % SIDE, y = Math.floor(p / SIDE);
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
    const boundary = (x > 0 && regions[p - 1] === -1) || (x < SIDE - 1 && regions[p + 1] === -1) ||
      (y > 0 && regions[p - SIDE] === -1) || (y < SIDE - 1 && regions[p + SIDE] === -1);
    mask[p] = boundary ? Math.round(scores[p] * 255) : 255;
  }
  const boxArea = (x1 - x0 + 1) * (y1 - y0 + 1);
  if (confident < largest * 0.55 || largest < boxArea * 0.45) throw unclearPackage();
  return mask;
}

export async function packageMask(data, raw) {
  const rgb = await sharp(data, { raw }).resize(SIDE, SIDE, { fit: 'fill' }).raw().toBuffer();
  const input = new Float32Array(3 * AREA);
  // Lift shadows on the detection thumbnail only. On dark backgrounds a
  // black box can otherwise disappear, leaving only a white shipping label.
  const dark = rgb.reduce((sum, v) => sum + v, 0) / rgb.length < 76 &&
    rgb.reduce((count, v) => count + (v < 30), 0) > rgb.length * 0.1;
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < AREA; i++) {
      const value = rgb[i * 3 + c] / 255;
      input[c * AREA + i] = ((dark ? Math.sqrt(value) : value) - mean[c]) / std[c];
    }
  }
  session ??= loadModel().catch(err => { session = null; throw err; });
  const { net, Tensor } = await session;
  const output = net.outputNames[0];
  const result = await net.run({ [net.inputNames[0]]: new Tensor('float32', input, [1, 3, SIDE, SIDE]) }, [output]);
  const mask = packageOutline(result[output].data);

  // Smooth only the perimeter. The interior stays completely opaque.
  const shape = { width: SIDE, height: SIDE, channels: 1 };
  const smooth = await sharp(mask, { raw: shape }).blur(1.25).greyscale().raw().toBuffer();
  return sharp(smooth, { raw: shape }).resize(raw.width, raw.height, { fit: 'fill' })
    .greyscale().linear(7, -770).raw().toBuffer();
}
