import { glitchBedCue, glitchLiftWindow, manualSourceDisplay, validateManualSourceProjection } from './manualSourceProjection.js';
import { KASUYA_HYBRID } from '../data/v60SwitchSourceRegistry.js';
import { currentPourOverSteps, GLITCH_BED_CUE, GLITCH_WAVE_LIFT } from './pourOverCoaching.js';
import { sourceById } from '../data/v60SourceRegistry.js';
import { validateManualBrewState } from './ruphus/sourceTimerState.js';

export const PHASE_CONTRACT_VERSION = 1;
export const MAX_BREW_TIMER_AGE_MS = 6 * 60 * 60 * 1000;

export function restorableSourceTimerState(state, now = Date.now()) {
  const firstWater = state?.events?.['first-water'];
  if (!Number.isFinite(firstWater) || Number.isFinite(state?.events?.['extraction:complete'])) return state;
  return firstWater > 0 && firstWater <= now && now - firstWater < MAX_BREW_TIMER_AGE_MS
    ? state
    : null;
}

const WATER_ACTION = /\b(?:bloom|pour|pouring|water|hot water|pulse|finish)\b/i;
const PREP_ACTION = /\b(?:rinse|preheat|load|add\s+\d+(?:\.\d+)?\s*g\s*coffee|level the bed|server ice|brew ice|discard rinse)\b/i;
const formatTime = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

const sourceProjectionFor = (recipe) => recipe?.sourceProjection && typeof recipe.sourceProjection === 'object'
  ? recipe.sourceProjection
  : null;

export function sourceTimerMode(recipe) {
  const projection = sourceProjectionFor(recipe);
  const record = projection?.sourceExecution;
  if (projection?.timerReady !== true || !record || !Array.isArray(record.stages) || record.stages.length === 0) return null;
  if (projection.projectionVersion && !validateManualSourceProjection(projection).valid) return null;
  const automatic = record.clock?.origin === 'first-water'
    && record.stages.every((stage) => stage?.trigger?.type === 'elapsed' && Number.isFinite(stage.trigger.seconds));
  return automatic ? 'automatic' : 'confirmed';
}

// A recipe that ends with a pull on the clock (Glitch, Leaves and Koffee
// Mameya lift the dripper while coffee is still on the bed) finishes when you
// lift, not when the bed drains, so the timer must not say "finish on
// drawdown". Source cards mark it as finish.cue 'clock'; the V60 engine names
// that last step "Lift the dripper".
export function recipeEndsWithPull(recipe) {
  const projection = sourceProjectionFor(recipe);
  if (projection) return projection.finish?.cue === 'clock';
  const steps = Array.isArray(recipe?.steps) ? recipe.steps : [];
  return steps.at(-1)?.name === 'Lift the dripper';
}

// What the user lifts to end a pull: the SD1 ends by lifting the paper
// filter out, every other brewer by lifting the dripper off the server.
export function pullTarget(recipe) {
  return recipe?.device === 'sd1' ? 'paper filter' : 'dripper';
}

// Glitch at 10-12g ends when the bed says so. Its last pour carries the
// seconds from the end of the pour to the first look at the bed; the clock
// times around it are only a guide.
export function liftsOnBed(timerSteps) {
  return timerSteps?.at(-2)?.step?.liftAfterPourSeconds != null;
}

// A lift step names its planned time ("Finish around 1:40"). Once the brew has
// moved off that plan, move the times in the text with it.
export function shiftClockTimes(text, shiftMs) {
  const shift = Math.round((shiftMs || 0) / 1000);
  if (!shift || typeof text !== 'string') return text;
  return text.replace(/\b(\d{1,2}):([0-5]\d)\b/g, (_, minutes, seconds) => {
    const total = Math.max(0, Number(minutes) * 60 + Number(seconds) + shift);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  });
}

// Seconds the recipe leaves between the end of its last pour and the lift, so
// "Pour done" can count from the real end. Null without a timed lift, and for a
// source that never says how long its last pour takes (the SD1).
export function liftGapSeconds(recipe, timerSteps) {
  if (!recipeEndsWithPull(recipe)) return null;
  const last = timerSteps?.at(-2);
  const pourSeconds = last?.step?.pourSeconds ?? (last?.step?.kind === 'pour' ? last.step.durationSeconds : null);
  if (!(pourSeconds > 0)) return null;
  const gap = last.step.liftAfterPourSeconds ?? last.durationSeconds - pourSeconds;
  return gap > 0 ? gap : null;
}

// Use the last timed step for the actual lift cue. A guide range can
// start before the lift, and an instant cue has zero duration.
export function pullWindowSeconds(recipe) {
  if (!recipeEndsWithPull(recipe)) return null;
  const last = buildTimerSteps(recipe)?.at(-1);
  if (!Number.isFinite(last?.startSeconds)) return null;
  const duration = Number.isFinite(last.durationSeconds) && last.durationSeconds > 0 ? last.durationSeconds : 0;
  return [last.startSeconds, last.startSeconds + duration];
}

// Use the same whole seconds as the brew clock and the displayed lift time.
// A window starts with the lift step. Its last second is still on time.
export function liftCue({ elapsedMs, deadlineMs, windowSeconds = 0, bedLift = false, filter = false }) {
  const now = Math.floor(elapsedMs / 1000);
  const end = Math.round(deadlineMs / 1000);
  const start = end - windowSeconds;
  const at = formatTime(start);
  const range = windowSeconds ? `${at}–${formatTime(end)}` : at;
  const action = filter ? 'Lift filter' : 'Lift';
  const remaining = start - now;
  const duration = seconds => seconds < 60 ? `${seconds}s` : formatTime(seconds);
  if (bedLift) return {
    ready: remaining <= 0,
    title: remaining > 0 ? `Check in ${duration(remaining)}` : 'Lift at a thin layer',
    detail: `~${range}`,
  };
  if (remaining > 0) return {
    ready: false,
    title: `${action} in ${duration(remaining)}`,
    detail: windowSeconds ? range : `At ${at}`,
  };
  return {
    ready: true,
    title: `${action} now`,
    detail: now > end ? `${duration(now - end)} past ${formatTime(end)}` : windowSeconds ? range : `At ${at}`,
  };
}

// A pour can end well before the next scheduled step. Keep the stage clock
// intact so pausing and resuming never shifts the valve or lift cue.
export function activePourCue(recipe, timerStep, elapsedMs, scaleReached = null) {
  const stage = timerStep?.step;
  const seconds = stage?.pourSeconds ?? (stage?.kind === 'pour' ? stage.durationSeconds : null);
  if (!(seconds > 0)) return null;
  const remainingMs = seconds * 1000 - elapsedMs;
  // With a scale, follow the water actually poured. Otherwise use the recipe clock.
  const done = scaleReached ?? (remainingMs <= 0);
  if (stage.drawdownCue) {
    return done ? { name: 'Drawdown', action: stage.drawdownCue.instruction } : { remainingMs };
  }
  if (recipe.technique === KASUYA_HYBRID) {
    if (!done) return { remainingMs };
    const next = recipe.steps[timerStep.index + 1];
    if (next?.startOnTarget) return next;
    if (timerStep.index === 0) return { name: 'Bloom', action: `Keep the valve closed until ${next.time}.` };
    if (timerStep.index === 1) return { name: 'Wait', action: `Leave the valve open. Pour again at ${next.time}.` };
    if (timerStep.index === 2) return {
      name: 'Pour 3 complete', coolingTarget: recipe.waterTemp2.celsius,
      action: `Leave the valve open. Close it at ${next.time} for the final pour.`,
    };
    return { name: 'Steep', action: `Keep the valve closed. Open at ${next.time} and let it drain.` };
  }
  const wave = recipe?.sourceProjection?.sourceId?.startsWith('leaves-pinn-wave-');
  if (wave || recipe?.technique === 'leaves-v60-card') {
    if (!done) return { remainingMs };
    if (timerStep.index === 0) return { name: 'Wait', action: wave
      ? 'Let it bloom. Next, pour faster in small circles inside the paper.'
      : 'Leave the bed still. Next, repeat the spiral with a faster stream.' };
    if (timerStep.index === 1) return { name: 'Wait', action: 'Pause. Hold the next pour steady in the center.' };
    return { name: 'Drawdown', action: stage.drawdownAction || 'Let the coffee drain without swirling. Lift on cue, even if water remains.' };
  }
  if (stage?.pourPath && stage.kind === 'pour') {
    if (!done) return { remainingMs };
    if (stage.id === 'first') return { name: 'Wait', action: 'Let it bloom. Next, pour in steady circles inside the paper.' };
    if (recipe.sourceProjection?.sourceExecution?.waveSchedule === 'glitch-four') {
      return { name: 'Wait', action: stage.id === 'second'
        ? 'Pause. Repeat the steady circles on the third pour.'
        : 'Pause. For the last pour, move from small circles to a gentle center stream.' };
    }
    if (stage.id === 'second') return { name: 'Wait', action: 'Let it drain. Next, start in small circles and finish with a straight center pour.' };
    const lift = glitchLiftWindow(recipe.sourceProjection);
    return {
      name: 'Drawdown',
      action: glitchBedCue(recipe.sourceProjection) ? GLITCH_WAVE_LIFT.cue
        : lift
        ? 'Watch the water level. Lift while a shallow pool still covers the grounds.'
        : 'Let it drain without swirling. Lift at the cue or sooner if the bed is dry.',
    };
  }
  if (recipe?.steps?.[timerStep.index + 1]?.name === 'Lift the dripper') {
    return done ? { name: 'Drawdown', action: stage.drawdownAction || 'Let the coffee drain. Lift on cue, even if water remains.' } : { remainingMs };
  }
  const execution = recipe?.sourceProjection?.sourceExecution;
  if (recipe?.sourceProjection?.sourceId?.startsWith('mameya-wave-') && timerStep.index === execution?.stages?.length - 1) {
    return done ? { name: 'Drawdown', action: 'Let the bed drain. Finish when the stream slows to occasional drips.' } : { remainingMs };
  }
  if (!execution?.showPourDuration || stage.kind !== 'pour') return null;
  if (!done) return { remainingMs };
  if (stage.valve === 'closed') {
    return { name: 'Steep', action: 'Keep the valve closed. Open it at the next cue.' };
  }
  return { name: 'Wait', action: stage.valve === 'open'
    ? 'Keep the valve open and let the water drain.'
    : 'Let the bed settle until the next cue.' };
}

export function sourceTimerTotalSeconds(recipe) {
  const projection = sourceProjectionFor(recipe);
  const maxSeconds = (glitchLiftWindow(projection) || projection?.finish)?.maxSeconds;
  return Number.isFinite(maxSeconds) && maxSeconds > 0 ? maxSeconds : null;
}

export function sourceTimerDisplayStages(recipe) {
  const projection = sourceProjectionFor(recipe);
  return projection ? manualSourceDisplay(projection).stages : [];
}

export function resumeSourceTimerState(state, resumedAtMs) {
  const pausedAtMs = state?.sharedTimerPauseStartedAtMs;
  if (!state || !Number.isFinite(pausedAtMs) || !Number.isFinite(resumedAtMs) || resumedAtMs < pausedAtMs) return null;
  const pausedForMs = resumedAtMs - pausedAtMs;
  const shifted = {
    ...state,
    events: Object.fromEntries(Object.entries(state.events || {}).map(([name, atMs]) => [name, atMs + pausedForMs])),
    corrections: (state.corrections || []).map((correction) => ({
      ...correction,
      withdrawnAtMs: correction.withdrawnAtMs + pausedForMs,
      correctedAtMs: correction.correctedAtMs + pausedForMs,
    })),
  };
  delete shifted.sharedTimerPauseStartedAtMs;
  return shifted;
}

export function sourceRestoreStartedAt(recipe, sourceTimerState, sourceTimerBinding = null, now = Date.now()) {
  const projection = recipe?.sourceProjection;
  const record = projection?.sourceExecution;
  if (sourceTimerMode(recipe) !== 'automatic' || !record || !sourceTimerState) return null;
  const binding = {
    sourceId: projection.sourceId,
    sourceRevision: projection.sourceRevision,
    sourceConfiguration: projection.sourceConfiguration,
    configurationKey: projection.configurationKey,
    fingerprint: projection.sourceFingerprint || null,
    dose: projection.coffeeGrams,
    ...(sourceTimerBinding || {}),
  };
  const validation = validateManualBrewState(record, sourceTimerState, binding);
  const firstWater = sourceTimerState.events?.['first-water'];
  if (!validation.valid || !restorableSourceTimerState(sourceTimerState, now) || !Number.isFinite(firstWater)
    || Number.isFinite(sourceTimerState.events?.['extraction:complete'])) return null;
  return firstWater;
}

export async function saveBrewTimingEvent(onSaveTimingEvent, event) {
  if (typeof onSaveTimingEvent !== 'function') return 'ephemeral';
  try {
    const result = await onSaveTimingEvent(event);
    return result?.status || 'ephemeral';
  } catch {
    return 'failed';
  }
}

// Only the active pour has a flow target. The interval to the next step
// often includes a rest, and a valve step may separate two water targets.
function withPourFlow(step, previousWater) {
  const seconds = step.pourSeconds ?? (step.kind === 'pour' ? step.durationSeconds : null);
  const grams = step.waterTotal - previousWater;
  if (step.gramsPerSecond > 0 || !(seconds > 0) || !(grams > 0)) return step;
  return { ...step, gramsPerSecond: Math.round(10 * grams / seconds) / 10 };
}

function buildSourceTimerSteps(recipe) {
  if (sourceTimerMode(recipe) !== 'automatic') return null;
  const stages = sourceTimerDisplayStages(recipe);
  const drainCue = recipe.sourceProjection.sourceExecution?.drainCue;
  const bedCue = glitchBedCue(recipe.sourceProjection);
  const total = sourceTimerTotalSeconds(recipe);
  const out = [];
  let previousWater = 0;
  for (let index = 0; index < stages.length; index += 1) {
    const stage = stages[index];
    const start = stage?.trigger?.seconds;
    const nextStart = index + 1 < stages.length ? stages[index + 1]?.trigger?.seconds : total;
    if (!Number.isFinite(start) || start < 0 || (index > 0 && start <= out[index - 1].startSeconds)) return null;
    if (index + 1 < stages.length && (!Number.isFinite(nextStart) || nextStart <= start)) return null;
    if (index + 1 === stages.length && Number.isFinite(nextStart)
      && (nextStart < start || (nextStart === start && stage.kind !== 'finish'))) return null;
    const water = stage?.water && Number.isFinite(stage.water.value)
      ? stage.water
      : Number.isFinite(stage?.waterToGrams)
        ? { value: stage.waterToGrams, unit: 'g' }
        : Number.isFinite(stage?.waterToMilliliters)
          ? { value: stage.waterToMilliliters, unit: 'mL' }
          : null;
    out.push({
      index,
      startSeconds: start,
      durationSeconds: Number.isFinite(nextStart) && nextStart > start ? nextStart - start : null,
      openEnded: !Number.isFinite(nextStart) || nextStart === start,
      step: withPourFlow({
        ...stage,
        name: stage.kind === 'finish' && recipeEndsWithPull(recipe) ? 'Lift'
          : stage.kind === 'pour' ? 'Pour' : stage.kind === 'valve' ? 'Valve' : 'Step',
        action: stage.label,
        ...(water ? { water, waterTotal: water.value, waterUnit: water.unit } : {}),
        ...(drainCue && index === stages.length - 1 ? { drawdownCue: drainCue } : {}),
        ...(drainCue && index > 0 ? { waitForPour: true } : {}),
        ...(stage.id === 'center' && recipe.sourceProjection.sourceId?.startsWith('leaves-pinn-wave-') ? { waitForPour: true } : {}),
        ...(bedCue && stage.kind === 'finish' ? { liftCue: GLITCH_BED_CUE } : {}),
        ...(bedCue && stage.id === 'third' ? { liftAfterPourSeconds: GLITCH_WAVE_LIFT.afterPour[0] } : {}),
      }, previousWater),
    });
    if (water) previousWater = water.value;
  }
  return out;
}

// Read-time phase interpretation. It never mutates or persists legacy data.
// Ambiguous records remain viewable but are deliberately timer-disabled.
export function normalizeRecipePhases(recipe) {
  if (!recipe || typeof recipe !== 'object') return null;
  if (recipe.phaseContractVersion === PHASE_CONTRACT_VERSION) {
    return {
      ...recipe,
      prepSteps: Array.isArray(recipe.prepSteps) ? recipe.prepSteps : [],
      steps: Array.isArray(recipe.steps) ? currentPourOverSteps(recipe) : [],
      postBrewSteps: Array.isArray(recipe.postBrewSteps) ? recipe.postBrewSteps : [],
      phaseContractStatus: 'versioned',
    };
  }
  const rawSteps = Array.isArray(recipe.steps) ? recipe.steps : [];
  if (!rawSteps.length) return { ...recipe, prepSteps: [], postBrewSteps: [], phaseContractStatus: 'ambiguous', timerReady: false };
  // An unambiguous coffee-load step is preparation, even when legacy records
  // stored it at 0:00. Only water-bearing steps belong on the brew clock.
  const firstWaterIndex = rawSteps.findIndex((step) => WATER_ACTION.test(String(step?.action || '')) && Number.isFinite(step?.timeSeconds));
  if (firstWaterIndex < 0) return { ...recipe, prepSteps: [], postBrewSteps: [], phaseContractStatus: 'ambiguous', timerReady: false };
  const firstWaterTime = rawSteps[firstWaterIndex].timeSeconds;
  const prepSteps = rawSteps.slice(0, firstWaterIndex).filter((step) => PREP_ACTION.test(String(step?.action || '')) || !WATER_ACTION.test(String(step?.action || '')));
  const steps = rawSteps.slice(firstWaterIndex).map((step) => {
    const timeSeconds = Math.max(0, step.timeSeconds - firstWaterTime);
    const normalized = {
      ...step,
      timeSeconds,
      time: formatTime(timeSeconds),
      phase: 'brew',
    };
    // Keep downstream identity contracts intact: the timer owns normalized
    // anchors, while consumers still receive the exact stored step object.
    Object.defineProperty(normalized, '__sourceStep', { value: step, enumerable: false });
    return normalized;
  });
  // Legacy records do not declare whether their guide includes setup. Preserve
  // the stored guide by default; only an explicit phase marker authorizes a
  // subtraction. This protects the manual-finish/overtime contract from the
  // historical 4:42-vs-5:10 premature-end failure.
  const total = Number.isFinite(recipe.totalBrewTimeSeconds)
    ? (recipe.legacyTimingIncludesPrep === true
      ? Math.max(1, recipe.totalBrewTimeSeconds - firstWaterTime)
      : recipe.totalBrewTimeSeconds)
    : recipe.totalBrewTimeSeconds;
  const timerReady = recipe.timerReady === true && steps.length > 0 && steps.every((step, index) => index === 0 || step.timeSeconds > steps[index - 1].timeSeconds) && total > steps.at(-1).timeSeconds;
  return {
    ...recipe,
    prepSteps,
    steps,
    postBrewSteps: Array.isArray(recipe.postBrewSteps) ? recipe.postBrewSteps : [],
    totalBrewTimeSeconds: total,
    totalBrewTime: Number.isFinite(total) ? formatTime(total) : recipe.totalBrewTime,
    phaseContractStatus: 'legacy-normalized',
    phaseContractVersion: undefined,
    timerReady,
  };
}

// A lift at a single instant ends the schedule. Like a source timer's
// terminal cue, it stays on screen until the brewer confirms the lift.
export function isInstantLift(step) {
  return step?.name === 'Lift the dripper' && step.pullWindowSeconds === 0;
}

// A drain with no published length has no end time: the brewer ends the brew
// when the water is through.
export function drainsUntilDone(step) {
  return step?.untilDrained === true;
}

export function validTimerEnd(lastStep, seconds) {
  if (drainsUntilDone(lastStep)) return seconds == null && Number.isFinite(lastStep.timeSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0 || !Number.isFinite(lastStep?.timeSeconds)) return false;
  return isInstantLift(lastStep) ? seconds === lastStep.timeSeconds : seconds > lastStep.timeSeconds;
}

// All other steps must have a strictly positive interval.
export function buildTimerSteps(recipe) {
  if (sourceProjectionFor(recipe)) return buildSourceTimerSteps(recipe);
  const effective = normalizeRecipePhases(recipe);
  if (!effective?.timerReady) return null;
  const steps = Array.isArray(effective.steps) ? effective.steps : [];
  if (steps.length === 0) return null;
  const total = effective.totalBrewTimeSeconds;
  if (!validTimerEnd(steps.at(-1), total)) return null;
  const out = [];
  for (let i = 0; i < steps.length; i++) {
    const start = steps[i].timeSeconds;
    if (typeof start !== 'number') return null;
    const nextStart = i + 1 < steps.length ? steps[i + 1].timeSeconds : total;
    let step = steps[i].__sourceStep || steps[i];
    if (isInstantLift(step) || drainsUntilDone(step)) {
      if (i !== steps.length - 1) return null;
      out.push({ index: i, startSeconds: start, durationSeconds: null, openEnded: true, step });
      continue;
    }
    if (typeof nextStart !== 'number' || nextStart <= start) return null;
    // Older saved Leaves cards used the original flow rates at every dose.
    // Preserve their schedule and derive meter targets without parsing prose.
    if (effective.technique === 'leaves-v60-card' && i < 3 && !step.gramsPerSecond) {
      const gramsPerSecond = sourceById('leaves-v60-card-v1').pourTargets[i].gramsPerSecond;
      const grams = step.waterTotal - (steps[i - 1]?.waterTotal || 0);
      step = { ...step, gramsPerSecond, pourSeconds: Math.max(3, Math.round(grams / gramsPerSecond)), waitForPour: i === 2 };
    }
    out.push({ index: i, startSeconds: start, durationSeconds: nextStart - start, step: withPourFlow(step, steps[i - 1]?.waterTotal ?? 0) });
  }
  return out;
}

// Move a step's wall-clock anchor across one completed active interval.
// Paused time belongs on the anchor too: once the per-step pause accumulator is
// cleared, omitting it here would make the next step appear already elapsed.
export function advanceStepClock(stepStartedAtMs, durationMs, pausedMs = 0) {
  return stepStartedAtMs + durationMs + pausedMs;
}

export function resolveGuideState(globalElapsedMs, totalMs) {
  const safeGlobalElapsedMs = Number.isFinite(globalElapsedMs) ? Math.max(0, globalElapsedMs) : 0;
  const safeTotalMs = Number.isFinite(totalMs) ? Math.max(0, totalMs) : 0;
  return {
    reached: safeTotalMs > 0 && safeGlobalElapsedMs >= safeTotalMs,
    remainingMs: Math.max(0, safeTotalMs - safeGlobalElapsedMs),
    overtimeMs: Math.max(0, safeGlobalElapsedMs - safeTotalMs),
  };
}

// Manual navigation can enter the final instruction before its scheduled
// start. Keep that instruction's remaining time and progress ring anchored to
// the global guide instead of the shortened relative step chain.
export function resolveStepTiming({
  isFinalStep,
  nominalDurationMs,
  totalMs,
  globalElapsedMs,
  stepElapsedMs,
}) {
  const safeStepElapsedMs = Number.isFinite(stepElapsedMs) ? Math.max(0, stepElapsedMs) : 0;
  if (!isFinalStep) {
    const durationMs = Number.isFinite(nominalDurationMs) ? Math.max(1, nominalDurationMs) : 1;
    return {
      durationMs,
      remainingMs: Math.max(0, durationMs - safeStepElapsedMs),
    };
  }
  const { remainingMs } = resolveGuideState(globalElapsedMs, totalMs);
  return {
    durationMs: Math.max(1, safeStepElapsedMs + remainingMs),
    remainingMs,
  };
}
