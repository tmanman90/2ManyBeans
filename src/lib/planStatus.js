// Works out what the user's plan is from the two places that know:
//   record: users/{uid}.subscription in Firestore, written by the RevenueCat
//           webhook and by code redemption.
//   rc:     what RevenueCat last answered: through its SDK on this device or,
//           where there is no SDK (the website), through our server.
//
// `planKnown` is the point of this file. "Not loaded yet" and "free" used to
// look the same, so a paying user who tapped quickly was shown the paywall.
// Nothing may treat a user as free until planKnown is true.

const LIVE_STATUSES = new Set(['active', 'trial']);
const time = (value) => Date.parse(value) || 0;

/**
 * Sort a subscription record into one of four states:
 *   none    no subscription was ever recorded
 *   live    paid up
 *   lapsed  still marked active, but its end date has passed. Either it renewed
 *           and the webhook has not landed, or it ended. Only RevenueCat knows.
 *   ended   expired, or a redeemed code ran out (codes never renew)
 */
export function readSubscriptionRecord(sub, now = Date.now()) {
  const record = {
    plan: sub?.plan ?? null,
    status: sub?.status ?? null,
    expiresAt: sub?.expiresAt ?? null,
    updatedAt: time(sub?.lastEventAt),
  };
  if (!sub || !(sub.status || sub.plan || sub.expiresAt || sub.originalPurchaseDate || sub.lastEventType)) {
    return { ...record, state: 'none' };
  }
  if (!LIVE_STATUSES.has(sub.status)) return { ...record, state: 'ended' };
  const endsAt = time(sub.expiresAt);
  if (!endsAt || endsAt > now) return { ...record, state: 'live' };
  return { ...record, state: sub.lastEventType === 'REDEMPTION_CODE' ? 'ended' : 'lapsed' };
}

/** The end date RevenueCat must be asked about, or null when it need not be. */
export const lapsedEndDate = (record) => (record?.state === 'lapsed' ? record.expiresAt : null);

/** Our server's answer (api/plan.js) about a plan past `lapse`, in the `rc` shape. */
export function planFromServer({ pro, ultra, checkedAt }, record, lapse) {
  const tier = ultra ? 'ultra' : pro ? 'pro' : null;
  const samePlan = tier && record?.plan?.startsWith(tier);
  return {
    hasPro: Boolean(tier),
    hasUltra: tier === 'ultra',
    plan: samePlan ? record.plan : tier && `${tier}_monthly`,
    requestedAt: time(checkedAt),
    checkedLapse: lapse,
  };
}

/**
 * @param {object|null} record  readSubscriptionRecord() result, null until loaded
 * @param {boolean} recordConfirmed  the record came from the server, not only
 *   from this device's copy (which reads as empty when the phone is offline)
 * @param {object|null} rc  null until RevenueCat answers, then one of
 *   { unavailable: true }, { failed: true, checkedLapse } or
 *   { hasPro, hasUltra, plan, requestedAt, checkedLapse }
 */
export function resolvePlan({ record, recordConfirmed, rc }) {
  const live = record?.state === 'live';
  const recordPlan = live && typeof record.plan === 'string' ? record.plan : '';
  const recordUltra = recordPlan.startsWith('ultra');
  const recordPro = recordUltra || recordPlan.startsWith('pro');

  // An ending recorded after RevenueCat last answered beats that older answer.
  const rcOutdated = record?.state === 'ended' && !(rc?.requestedAt > record.updatedAt);
  const rcPro = Boolean(rc?.hasPro) && !rcOutdated;
  const rcUltra = Boolean(rc?.hasUltra) && !rcOutdated;

  const hasPro = recordPro || rcPro;
  const hasUltra = recordUltra || rcUltra;
  const lapse = lapsedEndDate(record);
  const lapseSettled = !lapse || (!rc?.failed && rc?.checkedLapse === lapse);

  return {
    hasPro,
    hasUltra,
    plan: recordPro && (recordUltra || !rcUltra) ? recordPlan : (rcPro ? rc.plan : null),
    status: recordPro ? record.status : (rcPro ? 'active' : null),
    planKnown: Boolean(record && recordConfirmed && rc) && lapseSettled,
  };
}
