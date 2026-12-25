import { useEffect, useLayoutEffect, useRef } from 'react';
import { BREW_METHODS } from '../lib/brewMethods';
import { useTemperature } from './useTemperature.js';
import { shiftClockTimes } from '../lib/brewTimerSteps.js';
import {
  brewActivityAttributes,
  buildBrewActivity,
  endBrewActivity,
  onRateCupTapped,
  publishBrewActivity,
  requestBrewAlertPermission,
} from '../lib/brewLiveActivity';

const methodLabel = (context) => {
  if (context?.v60Variant === 'switch') return 'Switch';
  return BREW_METHODS[context?.device]?.label?.replace(/ Recipe$/, '') || null;
};

// Mirrors the open brew timer on the Dynamic Island and Lock Screen.
// Publishes on transitions only (phase, step, source readiness, scale hold, the
// end of the last pour, chill).
export function useBrewLiveActivity({ open, timer, recipe, bean, sessionRef, attemptId, chilled, onRateCup, stepEndMs = null, liftTextShiftMs = 0, pourEndKey = null }) {
  const { phase, stepIndex, timerSteps } = timer;
  const { text } = useTemperature();
  const sourceStatus = timer.sourceReadiness?.status || null;
  const sourceActive = Boolean(timer.sourceActive);
  const holding = Boolean(timer.holding);
  // Same rule as the in-app chill screen.
  const iced = Boolean(recipe?.isIced);
  const latest = useRef(null);
  // Layout effects run before the effects below, so they read this render.
  useLayoutEffect(() => {
    latest.current = { timer, recipe, bean, sessionRef, attemptId, iced, onRateCup, stepEndMs, liftTextShiftMs };
  });
  const publishedRef = useRef(false);

  // iOS asks once; later calls return at once. Asking as the timer opens
  // lets the first brew already buzz at each pour.
  useEffect(() => {
    if (open) requestBrewAlertPermission();
  }, [open]);

  useEffect(() => {
    const { timer: t, recipe: r, bean: b, sessionRef: s, attemptId: id, iced: isIced, stepEndMs: endMs, liftTextShiftMs: liftShift } = latest.current;
    const activity = open ? buildBrewActivity({
      phase,
      stepIndex,
      timerSteps: timerSteps?.map((entry, index) => {
        const action = index === timerSteps.length - 1 ? shiftClockTimes(entry.step.action, liftShift) : entry.step.action;
        return { ...entry, step: { ...entry.step, action: text(action) } };
      }),
      globalElapsedMs: t.readGlobalMs(),
      stepElapsedMs: t.readStepMs(),
      currentStepDurationMs: t.currentStepDurationMs,
      stepEndMs: endMs,
      totalMs: t.totalMs,
      confirmedSource: t.sourceMode === 'confirmed',
      holding,
      sourceReadiness: t.sourceReadiness,
      sourceActive,
      completionElapsedMs: t.completionElapsedMs,
      completionAtMs: t.completionAtMs,
      iced: isIced,
      chilled,
      chillNote: text(r?.postBrewSteps?.[0]?.action),
    }) : null;
    if (!activity) {
      if (publishedRef.current) endBrewActivity();
      publishedRef.current = false;
      return;
    }
    const context = s.current;
    publishBrewActivity(brewActivityAttributes({
      sessionId: context?.sessionId || id,
      beanName: b?.name || b?.roasterName || null,
      methodLabel: methodLabel(context),
      doseGrams: context?.doseGrams,
      iced: isIced,
    }), activity);
    publishedRef.current = true;
  }, [open, phase, stepIndex, timerSteps, sourceStatus, sourceActive, holding, pourEndKey, chilled, text]);

  useEffect(() => () => {
    if (publishedRef.current) endBrewActivity();
  }, []);

  const canRate = Boolean(onRateCup);
  useEffect(() => {
    if (!open || phase !== 'done' || !canRate) return undefined;
    return onRateCupTapped(() => latest.current.onRateCup?.());
  }, [open, phase, canRate]);
}
