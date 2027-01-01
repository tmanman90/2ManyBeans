import { z } from 'zod/v4';
import { getDb, withCorsAuth } from './_lib/cors-auth.js';
import { fail, pilot, publicError, settings, validId } from './_lib/coffee/access.js';

const schema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('connections') }),
  z.strictObject({ action: z.literal('issue'), name: z.string().trim().min(1).max(50), scopes: z.array(z.never()).max(0).default([]) }),
  z.strictObject({ action: z.literal('revoke'), connection: z.string().refine(validId) }),
]);

export default withCorsAuth(async (req, res, auth) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    if (!auth?.uid) fail('sign_in_again', 401);
    const p = pilot(getDb());
    const origin = req.headers.origin;
    if (!origin || ![p.origin, 'capacitor://localhost'].includes(origin)) fail('invalid_origin', 403);
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) fail('invalid_request');
    return res.json(await settings(p, auth, parsed.data));
  } catch (e) {
    return res.status(e.coffeeError ? e.status : 503).json(publicError(e));
  }
});
