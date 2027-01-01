import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { getDb } from './_lib/cors-auth.js';
import { connect, fail, pilot, publicError } from './_lib/coffee/access.js';
import { coffeeServer } from './_lib/coffee/tools.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  let server;
  try {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      fail('post_required', 405);
    }
    const p = pilot(getDb());
    if (!p.origin || req.headers.host !== new URL(p.origin).host || (req.headers.origin && req.headers.origin !== p.origin)) fail('invalid_origin', 403);
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || body.jsonrpc !== '2.0' ||
      Buffer.byteLength(JSON.stringify(body)) > 16000 || Buffer.byteLength(JSON.stringify(body.id ?? 0)) > 256) fail('invalid_request');
    const ctx = await connect(p, req.headers.authorization);
    server = coffeeServer(ctx);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (e) {
    if (res.headersSent) return res.end();
    if (e.status === 401) res.setHeader('WWW-Authenticate', 'Bearer realm="2manybeans"');
    return res.status(e.coffeeError ? e.status : 503).json(publicError(e));
  } finally {
    await server?.close().catch(() => {});
  }
}
