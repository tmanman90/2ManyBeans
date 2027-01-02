// Retain only a handle to the selected file while its scan is being edited.
// Raw files never belong in a scan request, saved bean or analytics event.
const originals = new WeakMap();
const MAX_BYTES = 3_000_000;

export function rememberShotSource(photo, file) {
  if (file.type === 'image/jpeg' && file.size <= MAX_BYTES) originals.set(photo, file);
  return photo;
}

// Removing EXIF must not turn a portrait sideways. Pass non-upright images
// through the normal browser-oriented canvas path instead.
function upright(exif) {
  const tiff = new DataView(exif.buffer, exif.byteOffset + 6, exif.length - 6);
  const little = tiff.getUint16(0) === 0x4949;
  if (!little && tiff.getUint16(0) !== 0x4d4d) return false;
  if (tiff.getUint16(2, little) !== 42) return false;
  const start = tiff.getUint32(4, little);
  const count = tiff.getUint16(start, little);
  if (start + 2 + count * 12 > tiff.byteLength) return false;
  for (let i = 0; i < count; i++) {
    const offset = start + 2 + 12 * i;
    if (tiff.getUint16(offset, little) === 0x0112) return tiff.getUint16(offset + 8, little) === 1;
  }
  return true;
}

// Copy the coded pixels of a single baseline JPEG without recompression.
// Only keep decoding tables, the color profile and scan data. Strip location,
// timestamps, embedded thumbnails, XMP and comments before any network call.
// Unrecognized layouts use the already sanitized scan copy.
export function cleanShotJpeg(bytes) {
  try {
    if (bytes.length > MAX_BYTES || bytes[0] !== 255 || bytes[1] !== 216) return null;
    const parts = [bytes.subarray(0, 2)];
    let frame = false;
    for (let pos = 2; pos + 4 <= bytes.length;) {
      const marker = bytes[pos + 1];
      const end = pos + 2 + bytes[pos + 2] * 256 + bytes[pos + 3];
      if (bytes[pos] !== 255 || end > bytes.length || end < pos + 4) return null;
      const data = bytes.subarray(pos + 4, end);
      if (marker === 0xda && frame) {
        // Single scan only. Other markers may introduce more metadata.
        for (let p = end; p < bytes.length - 2; p++) {
          if (bytes[p] !== 255) continue;
          const next = bytes[++p];
          if (next !== 0 && !(next >= 0xd0 && next <= 0xd7)) return null;
        }
        if (bytes.at(-2) !== 255 || bytes.at(-1) !== 217) return null;
        return new Blob([...parts, bytes.subarray(pos)], { type: 'image/jpeg' });
      }
      if (marker >= 0xe0 && marker <= 0xef) {
        const tag = String.fromCharCode(...data.subarray(0, 12));
        if (marker === 0xe1 && tag.startsWith('Exif\0\0') && !upright(data)) return null;
        if (marker === 0xe2 && tag === 'ICC_PROFILE\0') parts.push(bytes.subarray(pos, end));
      } else if ([0xc0, 0xc4, 0xdb, 0xdd].includes(marker)) {
        if (marker === 0xc0) {
          const height = data[1] * 256 + data[2], width = data[3] * 256 + data[4];
          if (frame || !width || !height || Math.max(width, height) > 4096 || data[5] !== 3) return null;
          frame = true;
        }
        parts.push(bytes.subarray(pos, end));
      } else if (marker !== 0xfe) return null;
      pos = end;
    }
  } catch { /* malformed EXIF */ }
  return null;
}

export async function productShotSource(photo) {
  const file = originals.get(photo);
  if (!file) return photo;
  try {
    const clean = cleanShotJpeg(new Uint8Array(await file.arrayBuffer()));
    if (!clean) return photo;
    const reader = new FileReader();
    return await new Promise((resolve, reject) => {
      reader.onload = () => resolve({ base64: reader.result.split(',')[1], mediaType: clean.type });
      reader.onerror = reject;
      reader.readAsDataURL(clean);
    });
  } catch {
    return photo;
  }
}
