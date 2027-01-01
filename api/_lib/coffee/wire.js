import { maxWire } from './access.js';

// JSON-RPC echoes the caller's ID. The HTTP handler admits at most 256
// serialized bytes of ID. Include both the text and envelope encodings.
export const wireSize = result => Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id: 'x'.repeat(256), result }));
const content = data => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
export const fits = data => wireSize(content(data)) <= maxWire;

export function reply(data, error = false) {
  const result = { ...content(data), ...(error ? { isError: true } : {}) };
  return wireSize(result) > maxWire ? { ...content({ error: 'narrow_request', complete: false }), isError: true } : result;
}
