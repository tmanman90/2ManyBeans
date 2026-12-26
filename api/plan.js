// Tells a signed-in user which plan they have, asking RevenueCat when the
// saved record has passed its end date. The website has no RevenueCat SDK, so
// it calls this before treating a lapsed plan as ended.
import { withCorsAuth } from './_lib/cors-auth.js';
import { checkEntitlement } from './_lib/checkEntitlement.js';

export async function planResponse(uid, res, check = checkEntitlement) {
  const { pro, ultra, unavailable } = await check(uid);
  if (unavailable) return res.status(503).json({ error: 'entitlement_check_unavailable' });
  return res.status(200).json({ pro, ultra, checkedAt: new Date().toISOString() });
}

export default withCorsAuth((req, res, decodedToken) => planResponse(decodedToken?.uid, res));
