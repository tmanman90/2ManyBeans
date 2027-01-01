import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';

export const revision = 'coffee-1';
export const day = 86400000;
export const maxWire = 15 * 1024;
export const key = () => randomBytes(18).toString('base64url');
export const digest = value => createHash('sha256').update(value).digest('hex');
export const fail = (code, status = 400, details) => { throw Object.assign(new Error(code), { coffeeError: code, status, details }); };
export const publicError = e => e?.coffeeError ? { error: e.coffeeError, ...e.details } : { error: 'coffee_unavailable' };
export const toData = value => JSON.parse(JSON.stringify(value));
export const validId = s => typeof s === 'string' && /^[\w-]{24}$/.test(s);

// Only a server policy can enable a connection. A profile field, client flag
// or chat message is never sufficient. Preview hosts need their own audience.
export function pilot(db, env = process.env) {
  const owners = new Set((env.COFFEE_MCP_OWNERS || '').split(',').map(s => s.trim()).filter(Boolean));
  const origin = env.VERCEL_ENV === 'production' ? 'https://2manybeans.vercel.app' : env.COFFEE_MCP_ORIGIN;
  let allowed = false;
  try {
    const url = new URL(origin);
    allowed = url.origin === origin && (url.protocol === 'https:' ||
      (env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)));
  } catch { /* disabled */ }
  const enabled = uid => Boolean(allowed && uid && owners.has(digest(uid)));
  return { db, origin, enabled, options: [], now: Date.now, auth: () => getAuth() };
}

export async function owner(p, uid, issuedAt) {
  if (!p.enabled(uid)) fail('connection_unavailable', 403);
  const user = p.db.collection('users').doc(uid);
  const [profile, account] = await Promise.all([user.get(), p.auth().getUser(uid).catch(error => {
    if (error.code === 'auth/user-not-found') return null;
    fail('coffee_unavailable', 503);
  })]);
  if (!profile.exists || !account || account.disabled || !Number.isFinite(issuedAt) || issuedAt < Date.parse(account.tokensValidAfterTime)) fail('connection_expired', 401);
  if (profile.data()?.aiDataConsent !== true) fail('consent_required', 403);
  return { user, grinder: profile.data().preferences?.grinder || 'fellow-ode-gen2' };
}

export function checkGrant(p, g, uid, scope = null) {
  if (!g || g.uid !== uid || !p.enabled(uid) || g.origin !== p.origin || g.revoked || !(g.expires > p.now())) {
    fail('connection_expired', 401);
  }
  if (scope && (!p.options.includes(scope) || !g.scopes.includes(scope))) fail('permission_disabled', 403);
}

export const grantRef = (p, id) => p.db.collection('coffeeConnections').doc(id);
const grantInfo = snap => {
  const { name, issued, expires, scopes: selected, lastUsed } = snap.data();
  return { id: snap.id, name, issued, expires, scopes: selected, lastUsed: lastUsed || null };
};

export async function settings(p, auth, action) {
  const { uid } = auth;
  if (action.action === 'revoke') {
    const ref = grantRef(p, action.connection);
    await p.db.runTransaction(async tx => {
      if ((await tx.get(ref)).data()?.uid !== uid) fail('connection_missing', 404);
      tx.update(ref, { revoked: true });
    });
    return { revoked: true };
  }
  const active = p.db.collection('coffeeConnections').where('uid', '==', uid);
  const visible = d => !d.data().revoked && d.data().expires > p.now();
  if (action.action === 'connections') {
    const connections = (await active.get()).docs.filter(visible).map(grantInfo);
    return { enabled: p.enabled(uid), connections, options: p.enabled(uid) ? p.options : [], endpoint: p.enabled(uid) ? p.origin + '/api/coffee-mcp' : null };
  }
  if (action.action !== 'issue') fail('invalid_action');
  const authAt = auth.auth_time * 1000;
  const issued = p.now();
  if (!Number.isFinite(authAt) || authAt > issued + 60000 || authAt < issued - 600000) fail('sign_in_again', 403);
  await owner(p, uid, authAt);
  if (action.scopes.some(s => !p.options.includes(s))) fail('permission_disabled', 403);
  const id = key();
  const secret = randomBytes(32).toString('base64url');
  const data = { uid, origin: p.origin, issued, authAt, expires: issued + 30 * day, name: action.name,
    revoked: false, scopes: [...new Set(action.scopes)], verifier: digest(secret) };
  await p.db.runTransaction(async tx => {
    const previous = (await tx.get(active)).docs;
    if (previous.filter(visible).length >= 5) fail('connection_limit', 409);
    for (const d of previous) if (!visible(d)) tx.delete(d.ref);
    tx.create(grantRef(p, id), { ...data, deleteAfter: new Date(data.expires + day) });
  });
  return { id, token: 'coffee1.' + id + '.' + secret, expires: data.expires };
}

export async function connect(p, header) {
  const match = /^Bearer coffee1\.([\w-]{24})\.([\w-]{43})$/.exec(header || '');
  if (!match) fail('connection_required', 401);
  const [, id, secret] = match;
  const ref = grantRef(p, id);
  const grant = await p.db.runTransaction(async tx => {
    const data = (await tx.get(ref)).data();
    if (!data || !timingSafeEqual(Buffer.from(data.verifier), Buffer.from(digest(secret)))) fail('connection_required', 401);
    checkGrant(p, data, data.uid);
    const now = p.now();
    const count = data.window > now - 60000 ? data.count + 1 : 1;
    if (count > 90) fail('slow_down', 429);
    tx.update(ref, { count, window: count === 1 ? now : data.window, lastUsed: now });
    return data;
  });
  const { user, grinder } = await owner(p, grant.uid, grant.authAt);
  // References have meaning only with this particular grant. Even if two
  // accounts have identical document IDs they cannot exchange handles.
  const mac = (kind, value) => createHmac('sha256', grant.verifier).update(kind + ':' + value).digest('base64url');
  const sign = (kind, value) => value + '.' + mac(kind, value);
  function resolve(kind, handle) {
    const i = handle.lastIndexOf('.');
    const value = handle.slice(0, i);
    if (i < 1 || sign(kind, value) !== handle) fail('reference_unavailable', 404);
    return value;
  }
  return { p, user, grinder, grant, ref, sign, resolve, scopes: p.options.filter(s => grant.scopes.includes(s)) };
}
