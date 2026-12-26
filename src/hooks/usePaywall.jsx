// usePaywall: the global paywall sheet, and the one check in front of it.
//
//   requirePlan  use before any paid feature. Resolves true when the user may
//                go on. If the plan is still loading it waits, then carries on
//                with the same tap; it shows the paywall only once the plan is
//                known not to cover the feature.
//   openPaywall  for an explicit "Upgrade" tap, or after the server refused.

import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSubscription } from '../contexts/SubscriptionContext';

const PaywallContext = createContext(null);

// How long a tap waits for the plan before the user is offered a retry.
const PLAN_WAIT_MS = 8000;

// true or false once the plan is known, null while it is not.
function planCovers({ hasPro, hasUltra, planKnown }, tier) {
  if (tier === 'ultra' ? hasUltra : hasPro) return true;
  return planKnown ? false : null;
}

/**
 * Provider wraps the app once. Exposes the paywall state, requirePlan and
 * openPaywall. Renders children; main.jsx mounts the actual paywall and the
 * plan-check dialog (PaywallMount).
 */
export function PaywallProvider({ children }) {
  const subscription = useSubscription();
  const { hasPro, hasUltra, planKnown, recheckPlan } = subscription;
  const subscriptionRef = useRef(subscription);
  useLayoutEffect(() => { subscriptionRef.current = subscription; }, [subscription]);

  const [paywallContext, setPaywallContext] = useState(null);
  // The tap waiting for the plan: { feature, promote, resolve, phase }.
  const [planCheck, setPlanCheck] = useState(null);
  const planCheckRef = useRef(null);

  const close = useCallback(() => setPaywallContext(null), []);

  const openPaywall = useCallback(
    ({ feature = 'generic', promote = 'pro' } = {}) => {
      setPaywallContext({ trigger: feature, promote });
    },
    []
  );

  const updatePlanCheck = useCallback((next) => {
    planCheckRef.current = next;
    setPlanCheck(next);
  }, []);

  const requirePlan = useCallback(({ feature, promote }) => {
    // A newer tap replaces the one still waiting.
    planCheckRef.current?.resolve(false);
    updatePlanCheck(null);
    const covered = planCovers(subscriptionRef.current, promote);
    if (covered === false) openPaywall({ feature, promote });
    if (covered !== null) return Promise.resolve(covered);
    return new Promise((resolve) => {
      updatePlanCheck({ feature, promote, resolve, phase: 'checking' });
    });
  }, [openPaywall, updatePlanCheck]);

  const cancelPlanCheck = useCallback(() => {
    planCheckRef.current?.resolve(false);
    updatePlanCheck(null);
  }, [updatePlanCheck]);

  const retryPlanCheck = useCallback(() => {
    if (!planCheckRef.current) return; // tapped while the dialog was closing
    updatePlanCheck({ ...planCheckRef.current, phase: 'checking' });
    recheckPlan();
  }, [recheckPlan, updatePlanCheck]);

  useEffect(() => {
    if (!planCheck) return;
    const covered = planCovers({ hasPro, hasUltra, planKnown }, planCheck.promote);
    if (covered !== null) {
      updatePlanCheck(null);
      if (!covered) openPaywall(planCheck);
      planCheck.resolve(covered);
      return;
    }
    if (planCheck.phase !== 'checking') return;
    const timer = setTimeout(() => updatePlanCheck({ ...planCheck, phase: 'failed' }), PLAN_WAIT_MS);
    return () => clearTimeout(timer);
  }, [planCheck, hasPro, hasUltra, planKnown, openPaywall, updatePlanCheck]);

  const planCheckPhase = planCheck?.phase ?? null;
  const value = useMemo(
    () => ({ hasPro, paywallContext, openPaywall, close, requirePlan, planCheckPhase, retryPlanCheck, cancelPlanCheck }),
    [hasPro, paywallContext, openPaywall, close, requirePlan, planCheckPhase, retryPlanCheck, cancelPlanCheck]
  );

  return <PaywallContext.Provider value={value}>{children}</PaywallContext.Provider>;
}

export function usePaywall() {
  const ctx = useContext(PaywallContext);
  if (!ctx) {
    throw new Error('usePaywall must be used within a PaywallProvider');
  }
  return ctx;
}
