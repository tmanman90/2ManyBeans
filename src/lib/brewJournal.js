import { LEARNING_COMPLETION_KINDS, matchingTimingEvents, normalizeTimingHistory, timingContextFromRecipe } from './brewTimingMemory.js';
import { buildTimerSteps, recipeEndsWithPull } from './brewTimerSteps.js';
import { confirmedLift, pourPractice, reviewScale, sameScaleClock } from './scale/pourReview.js';
import { SLOTLESS_DEVICES, slotDevice, slotForRecipe } from './brewSlots.js';
import { createRecipePreview } from './ruphus/recipePreview.js';
import { descriptorForMicrons, formatGrinderSetting, grinderSettingToMicrons, isOdeStep } from './brewMethods.js';

export const journalSlot = event => slotForRecipe({ device: event.device, mode: event.mode });
export const isBrewed = event => Boolean(event?.sessionId && event.beanId && (LEARNING_COMPLETION_KINDS.has(event.completionKind)
  || (event.completionKind === 'attemptCompleted' && event.attemptId === event.sessionId)));
export const brewKey = event => JSON.stringify([event.beanId, event.sessionId]);
export const sameBrewer = (a, b) => a.device === b.device && a.mode === b.mode
  && String(a.kalitaSize || '') === String(b.kalitaSize || '') && (a.v60Variant || 'classic') === (b.v60Variant || 'classic');

export function brewerName(event) {
  const names = {
    v60: event.v60Variant === 'switch' ? 'V60 Switch' : 'V60',
    kalita: ['Kalita Wave', event.kalitaSize].filter(Boolean).join(' '),
    sd1: 'Suprima SD1', chemex: 'Chemex', aeropress: 'AeroPress', 'french-press': 'French press',
  };
  return (names[event.device] || event.device) + (event.mode === 'iced' ? ' · Iced' : '');
}

export function localBrewDate(event) {
  const date = new Date(event.createdAt);
  return [date.getFullYear(), ...[date.getMonth() + 1, date.getDate()].map(x => String(x).padStart(2, '0'))].join('-');
}

// Never borrow a setting from the bean's current recipe for an older cup.
export function recipePlan(recipe) {
  if (!recipe) return null;
  const setting = recipe.grindSize?.setting;
  const sourceTemp = recipe.sourceTemperatureLabel?.match?.(/^(\d+(?:\.\d+)?)\s*°C$/);
  const grinder = recipe.grinder || recipe.sourceLineage?.grindAdaptation?.grinder;
  return {
    waterG: Number.isFinite(recipe.waterGrams) ? recipe.waterGrams : null,
    temperatureC: Number.isFinite(recipe.waterTemp?.celsius) ? recipe.waterTemp.celsius : sourceTemp ? Number(sourceTemp[1]) : null,
    ...(Number.isFinite(recipe.waterTemp2?.celsius) ? { finalTemperatureC: recipe.waterTemp2.celsius } : {}),
    grind: typeof setting === 'string' || Number.isFinite(setting) ? String(setting).slice(0, 30) : null,
    grinder: typeof grinder === 'string' ? grinder.slice(0, 60) : null,
    name: [recipe.techniqueLabel, recipe.title, recipe.sourceProjection?.title].find(v => typeof v === 'string' && v.trim())?.slice(0, 120) || null,
  };
}

// A timer remembers the dial on the card it started with. A scale cannot
// confirm that setting. Only an explicit choice or report can do that.
export function brewGrind(event) {
  const setting = event?.actualGrind || event?.plan?.grind;
  if (!setting) return null;
  return { setting: String(setting), basis: event.actualGrind ? 'reported' : 'recipe' };
}

// The editor works in dial values (or clicks), preserving the grinder's own
// notation in recipes, history and the chat evidence.
export function dialValue(value, grinder) {
  const label = String(value ?? '').trim();
  if (grinder === '1zpresso-jx-pro') {
    const parts = label.match(/^(\d{1,2})\.([0-3])\.(\d)$/);
    if (parts) {
      const clicks = Number(parts[1]) * 40 + Number(parts[2]) * 10 + Number(parts[3]);
      return clicks > 0 && clicks <= 999 ? clicks : null;
    }
  }
  const numeric = grinder === 'comandante-c40' ? label.replace(/ clicks?$/i, '') : label;
  if (!/^\d{1,4}(?:\.\d{1,3})?$/.test(numeric)) return null;
  const number = Number(numeric);
  if (grinder === 'fellow-ode-gen2' && !isOdeStep(number)) return null;
  if (['1zpresso-jx-pro', 'comandante-c40', 'baratza-encore-esp', 'baratza-virtuoso-plus'].includes(grinder)
    && (!Number.isInteger(number) || number <= 0 || number > 999)) return null;
  return number;
}

export const validGrind = (value, grinder) => dialValue(value, grinder) !== null;
export function grindLabel(value, grinder) {
  const number = dialValue(value, grinder);
  return number == null ? null : String(formatGrinderSetting(number, grinder));
}

export function recipeWithGrind(recipe, value, grinder = recipe?.grinder, { forSave = true } = {}) {
  const setting = grindLabel(value, grinder);
  if (!recipe || setting == null) throw new Error('Choose a valid grind setting.');
  const microns = grinderSettingToMicrons(dialValue(value, grinder), grinder);
  const grindSize = { ...recipe.grindSize, setting, microns, description: microns ? descriptorForMicrons(microns) : '', grinderSpecific: true };
  // Keep explicit physical controls in an existing Ruphus proposal in sync.
  // The source record itself remains untouched for an ordinary dial correction.
  const controls = recipe.sourceProjection?.adaptation?.controls;
  let derived = null;
  if (forSave && controls?.grindMicrons != null && microns != null && microns >= 300 && microns <= 1200) {
    derived = createRecipePreview({ recipe, dose: recipe.coffeeGrams, configuration: { grinder, sourceControls: { grindMicrons: microns } } });
  }
  const result = { ...recipe, ...derived, ...(grinder ? { grinder } : {}), grindSize };
  const adaptation = result.sourceLineage?.grindAdaptation;
  if (adaptation && microns) {
    result.sourceLineage = { ...result.sourceLineage, grindAdaptation: {
      ...adaptation, grinder, targetMicrons: microns, userAdjusted: true,
      ...(Number.isFinite(adaptation.baselineMicrons) ? { adjustmentMicrons: microns - adaptation.baselineMicrons } : {}),
      disclosure: 'Your setting for this coffee and grinder.',
    } };
  }
  return result;
}

export function matchingRecipe(bean, event) {
  if (bean?.id !== event.beanId) return null;
  const saved = (event.mode === 'iced' ? bean.handBrewIcedRecipes : bean.handBrewRecipes)?.[event.device];
  const config = saved?.sourceProjection?.sourceConfiguration;
  if (!saved?.grindSize || !sameBrewer(event, { ...saved, kalitaSize: saved.device === 'kalita' ? saved.kalitaSize || config?.size : null,
    mode: event.mode, v60Variant: saved.variant === 'switch' || config?.variant === 'switch' ? 'switch' : null })
    || (event.plan?.grinder && saved.grinder && event.plan.grinder !== saved.grinder)) return null;
  return saved;
}

export const grindUpdate = (recipe, iced) => ({
  ...(!iced && SLOTLESS_DEVICES.includes(recipe.device) ? { handBrewRecipe: recipe } : {}),
  [(iced ? 'handBrewIcedRecipes.' : 'handBrewRecipes.') + (recipe.device || slotDevice(slotForRecipe(recipe)))]: recipe,
});

export function reviewForBrew(event, tastings) {
  return tastings.find(t => t.beanId === event.beanId && ((t.brewSessionId || t.cupContext?.brewSessionId)
    ? (t.brewSessionId || t.cupContext?.brewSessionId) === event.sessionId
    : event.attemptId && t.attemptId === event.attemptId)) || null;
}

// A pour edit can leave the technique, dose and final time unchanged. Keep
// the planned weights and timing independent of actual pour speed and holds.
export function liftSchedule(steps) {
  return JSON.stringify(steps.map(({ startSeconds, durationSeconds, step }) =>
    [startSeconds, durationSeconds, step.waterTotal, step.pourSeconds ?? step.durationSeconds, step.liftAfterPourSeconds]));
}

// The preview, running timer and saved event all use the original plan,
// independent of any delays in the current session.
export function timerHistoryContext(beanId, recipe, sessionId = null) {
  const mode = recipe?.isIced || recipe?.mode === 'iced' ? 'iced' : 'hot';
  const context = timingContextFromRecipe({ beanId, recipe, mode });
  const steps = recipeEndsWithPull(recipe) && buildTimerSteps(recipe);
  return steps ? { ...context, sessionId, liftSchedule: liftSchedule(steps) } : context;
}

// This is a reference, including for the SD1. It never trains the timer.
export function matchingLiftEvent(history, context) {
  if (!(context?.targetMs > 0) || !context.liftSchedule) return null;
  return matchingTimingEvents(history, context)[0] || null;
}

export function liftReference(event, tastings = []) {
  if (!event) return null;
  const rating = reviewForBrew(event, tastings)?.rating;
  return {
    dose: event.doseGrams,
    elapsedMs: event.actualElapsedMs,
    confirmed: event.liftConfirmed === true,
    rating: Number.isFinite(rating) && rating > 0 && rating <= 5 ? rating : null,
  };
}

// The timer retains a short window for coaching. Older apps only wrote that
// window. Fold it into the durable journal without showing an attempt twice.
export function journalEntries(beans, history = []) {
  const byId = new Map(beans.map(bean => [bean.id, bean]));
  const entries = new Map();
  for (const bean of beans) {
    for (const event of normalizeTimingHistory(bean.handBrewTimingMemory)) {
      if (isBrewed(event) && event.beanId === bean.id) entries.set(brewKey(event), event);
    }
  }
  for (const record of history) {
    if (!isBrewed(record) || !byId.has(record.beanId)) continue;
    const key = brewKey(record);
    const prior = entries.get(key);
    entries.set(key, record.completionKind === 'attemptCompleted' && prior
      ? { ...record, ...prior } : { ...prior, ...record });
  }
  return [...entries.values()].sort((a, b) => b.createdAt - a.createdAt || a.sessionId.localeCompare(b.sessionId));
}

export function brewLaunch(event) {
  const method = journalSlot(event);
  return { surface: 'brew_summary', coffeeRef: event.beanId,
    launchItem: { kind: 'brew', ref: event.sessionId, ...(method ? { method } : {}) } };
}

export function plannedPourSeconds(recipe, { step, durationSeconds }) {
  if (step.pourSeconds > 0) return step.pourSeconds;
  if (recipe?.sourceProjection && step.kind === 'pour' && step.durationSeconds > 0 && step.durationSeconds < durationSeconds) {
    return step.durationSeconds;
  }
}

// Match only this cup's recorded targets. The step duration often includes
// a rest, so only a separate pouring time can establish a pace.
function recordedSteps(event, scale) {
  if (!event.liftSchedule && !scale?.perStep?.length) return {};
  try {
    const schedule = event.liftSchedule ? JSON.parse(event.liftSchedule) : null;
    const recipe = event.snapshot ? JSON.parse(event.snapshot) : null;
    const frozen = recipe && buildTimerSteps(recipe);
    const rows = schedule || frozen?.map(({ startSeconds, durationSeconds, step }) =>
      [startSeconds, durationSeconds, step.waterTotal]);
    if (!Array.isArray(rows) || !rows.length || rows.length > 60 || !rows.every((row, i) =>
      Array.isArray(row) && Number.isFinite(row[0]) && row[0] >= 0 && row[0] <= 86400 &&
      (!i || row[0] >= rows[i - 1][0]))) return {};
    const planned = {};
    // The displayed guide can be a range or a bed check. This is the
    // original schedule, not a claim about when a live alert fired.
    const [fromSec, width] = rows.at(-1);
    const toSec = fromSec + (width ?? 0);
    if (schedule && rows.length >= 2 && fromSec > 0 && Number.isFinite(toSec) &&
      toSec >= fromSec && toSec * 1000 === event.targetMs) {
      planned.liftGuide = { fromSec, toSec, checkBed: rows.at(-2)[4] != null };
    }
    if (!scale?.perStep?.length || scale.perStep.length > 20) return planned;
    const pours = [];
    let previous = 0;
    for (const [i, [startSec, interval, targetG, legacyDuration]] of rows.entries()) {
      if (!Number.isFinite(targetG) || targetG <= previous) continue;
      const plan = frozen?.[i];
      if (recipe && (!plan || plan.startSeconds !== startSec || plan.step.waterTotal !== targetG)) return planned;
      // A saved interval often runs through the rest. Only use a typed
      // source pour's shorter duration, or an explicit pourSeconds value.
      // In old schedules column 3 also held untyped durations. Leave the
      // matching signature intact but reject an ambiguous whole interval.
      const seconds = plan ? plannedPourSeconds(recipe, plan) : legacyDuration < interval ? legacyDuration : null;
      const step = scale.perStep[pours.length];
      if (!step || targetG !== step.targetG || step.dueSec !== startSec) return planned;
      const grams = targetG - previous;
      const timed = Number.isFinite(seconds) && seconds > 0 && seconds <= 300;
      pours.push({ startSec, targetG, ...(timed ? { pourSec: seconds,
        aimGps: Math.round(10 * grams / seconds) / 10 } : {}) });
      previous = targetG;
    }
    if (pours.length === scale.perStep.length) planned.pours = pours;
    return planned;
  } catch {
    return {};
  }
}

// A scale reading is water added. It is never the beverage yield.
export function cupFacts(event) {
  const scale = reviewScale(event.scaleSummary, event.doseGrams);
  const liftTap = confirmedLift(event);
  const aligned = sameScaleClock(scale, event.actualElapsedMs);
  const settledAt = scale?.perStep?.at(-1)?.settledAtSec;
  if (liftTap && aligned && Number.isInteger(settledAt) && settledAt <= liftTap.atSec) {
    liftTap.afterSettledSec = liftTap.atSec - settledAt;
  }
  const steps = recordedSteps(event, scale);
  const practice = pourPractice(scale, steps.pours, event.actualElapsedMs);
  const planned = event.plan || steps.pours || steps.liftGuide ? { ...event.plan, ...steps } : null;
  return {
    brewer: brewerName(event), doseGrams: event.doseGrams,
    ...(Number.isFinite(event.createdAt) ? { brewedAt: new Date(event.createdAt).toISOString() } : {}),
    ...(Number.isFinite(event.actualElapsedMs) ? { elapsedSeconds: Math.round(event.actualElapsedMs / 1000) } : {}),
    ...(planned ? { planned } : {}),
    ...(liftTap ? { liftTap } : {}),
    ...(practice ? { pourPractice: practice } : {}),
    ...(event.actualGrind ? { reportedGrind: event.actualGrind } : {}),
    ...(scale ? { pouredGrams: scale.finalWaterG, bloomSeconds: scale.bloomSec,
      ...(scale.peakWaterG ? { peakWaterG: scale.peakWaterG,
        ...(scale.briefPeakAtSec != null ? { briefPeakAtSec: scale.briefPeakAtSec } : {}),
        waterBasis: scale.finalWaterG == null ? 'final weight unknown' : 'estimated settled weight' } : {}),
      pours: scale.perStep.map(({ targetG, actualG, reachedAtSec, settledG, settledAtSec, middleFlowGps }) => ({
        targetG, reachedAtSec: Number.isInteger(reachedAtSec) && reachedAtSec >= 0 ? reachedAtSec : null,
        ...(settledG != null ? { settledG } : { actualG }),
        ...(aligned && middleFlowGps != null ? { settledAtSec, middleFlowGps } : {}),
      })),
      peakFlowGps: scale.peakFlowGps, avgFlowGps: scale.avgFlowGps } : {}),
  };
}
