// Client-side subscription state. Listens to the two places that know the
// user's plan and hands both answers to src/lib/planStatus.js to combine:
//   1. Firestore `users/{uid}.subscription`, on web and native.
//   2. The RevenueCat SDK, native only. It knows about a purchase or renewal
//      before the webhook has written it to Firestore. The website has no
//      SDK, so past an end date it asks our server, which asks RevenueCat.
//
// Gate paid features with requirePlan() from usePaywall, never with a bare
// `!hasPro`: hasPro is also false while the plan is still loading.

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import {
  deriveEntitlements,
  fetchFreshCustomerInfo,
  isRevenueCatAvailable,
  logInRevenueCat,
  onCustomerInfoUpdate,
} from '../lib/revenuecat';
import { lapsedEndDate, planFromServer, readSubscriptionRecord, resolvePlan } from '../lib/planStatus';
import { fetchWithRetry } from '../lib/fetchWithRetry';
import { API_BASE } from '../lib/apiBase';

// Exported so tests/harnesses can inject a fixed subscription value via the raw Provider.
export const SubscriptionContext = createContext(null);

const NO_FREE_USAGE = { aiScans: 0, tasteTests: 0, productShots: 0 };
const NOT_LOADED = {
  record: null,
  recordConfirmed: false,
  firestoreLoaded: false,
  freeUsage: NO_FREE_USAGE,
  rc: null,
};
// Demo mode has no account, so there is nothing to wait for.
const SIGNED_OUT = {
  ...NOT_LOADED,
  record: readSubscriptionRecord(null),
  recordConfirmed: true,
  rc: { unavailable: true },
};

export function SubscriptionProvider({ uid, children }) {
  const [sources, setSources] = useState(uid ? NOT_LOADED : SIGNED_OUT);
  const [attempt, setAttempt] = useState(0);

  // Reset on every uid change so a previous user's plan never leaks into the
  // next user's session on a shared device. Must stay above the listeners.
  useEffect(() => {
    setSources(uid ? NOT_LOADED : SIGNED_OUT);
    setAttempt(0);
  }, [uid]);

  // Source 1: Firestore. Metadata changes are included because the first
  // answer can come from this device (empty when offline); the server's
  // confirmation of it is a metadata-only change.
  useEffect(() => {
    if (!uid) return;
    return onSnapshot(
      doc(db, 'users', uid),
      { includeMetadataChanges: true },
      (snap) => {
        const sub = snap.data()?.subscription;
        setSources((prev) => ({
          ...prev,
          record: readSubscriptionRecord(sub),
          recordConfirmed: prev.recordConfirmed || !snap.metadata.fromCache,
          firestoreLoaded: true,
          freeUsage: { ...NO_FREE_USAGE, ...sub?.freeUsage },
        }));
      },
      (err) => {
        console.error('[SubscriptionContext] Firestore listener error', err);
        // firestoreLoaded flips even on error so onboarding's R13 cannot sit
        // on a spinner forever. The plan itself stays unknown.
        setSources((prev) => ({ ...prev, firestoreLoaded: true }));
      }
    );
  }, [uid, attempt]);

  // Source 2: RevenueCat. Logging in ties purchases to the Firebase user and
  // answers with that user's plan. Past an end date, and on a retry, the SDK's
  // saved answer may predate the renewal, so ask its server again.
  const lapse = lapsedEndDate(sources.record);
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    const fail = (err) => {
      console.error('[SubscriptionContext] RevenueCat check failed', err);
      if (cancelled) return;
      // Keep an earlier "paid" answer; a failed refresh says nothing new.
      setSources((prev) => (prev.rc?.hasPro ? prev : { ...prev, rc: { failed: true } }));
    };

    if (!isRevenueCatAvailable()) {
      if (!lapse) {
        setSources((prev) => ({ ...prev, rc: { unavailable: true } }));
        return;
      }
      fetchWithRetry({ url: `${API_BASE}/api/plan`, body: {}, timeout: 15000, serviceName: 'Plan' })
        .then((answer) => {
          if (cancelled) return;
          setSources((prev) => ({ ...prev, rc: planFromServer(answer, prev.record, lapse) }));
        })
        .catch(fail);
      return () => { cancelled = true; };
    }

    const accept = (info, checkedLapse) => {
      if (cancelled) return;
      setSources((prev) => ({
        ...prev,
        rc: {
          ...deriveEntitlements(info),
          requestedAt: Date.parse(info?.requestDate) || 0,
          checkedLapse: checkedLapse ?? prev.rc?.checkedLapse ?? null,
        },
      }));
    };

    const unsubscribe = onCustomerInfoUpdate((info) => accept(info));
    logInRevenueCat(uid)
      .then(async (info) => {
        accept(info);
        if (lapse || attempt > 0) accept(await fetchFreshCustomerInfo(), lapse);
      })
      .catch(fail);

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [uid, attempt, lapse]);

  const recheckPlan = useCallback(() => setAttempt((n) => n + 1), []);

  const value = useMemo(() => ({
    ...resolvePlan(sources),
    freeUsage: sources.freeUsage,
    firestoreLoaded: sources.firestoreLoaded,
    // True once RevenueCat has answered, failed, or turned out not to exist here.
    rcHydrated: sources.rc !== null,
    recheckPlan,
  }), [sources, recheckPlan]);

  return (
    <SubscriptionContext.Provider value={value}>
      {children}
    </SubscriptionContext.Provider>
  );
}

export function useSubscription() {
  const ctx = useContext(SubscriptionContext);
  if (!ctx) {
    throw new Error('useSubscription must be used within a SubscriptionProvider');
  }
  return ctx;
}
