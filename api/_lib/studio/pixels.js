export const mix = (a, b, t) => a + (b - a) * t;
export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
export const quantile = (values, q = .5) =>
  values.sort((a, b) => a - b)[Math.round(q * (values.length - 1))];

// All projected colour and type is sampled from the decoded camera RGB.
// The caller supplies interior coordinates with room for the next pixel.
export function sample(data, width, x, y, pixels, offset) {
  const col = Math.floor(x), row = Math.floor(y);
  const dx = x - col, dy = y - row;
  const start = (row * width + col) * 3;
  for (let c = 0; c < 3; c++) {
    const i = start + c, j = i + width * 3;
    pixels[offset + c] = Math.round(mix(mix(data[i], data[i + 3], dx), mix(data[j], data[j + 3], dx), dy));
  }
}
