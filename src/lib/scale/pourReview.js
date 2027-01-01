// The saved trace has one reading per wall-clock second. A target alert
// (within two grams), the end of a rise and a tap are three different events.
import { flowBand, TARGET_REACHED_G } from './scaleSession.js';

const tenth = value => Math.round(value * 10) / 10;

export function sameScaleClock(summary, elapsedMs) {
  return Number.isFinite(elapsedMs) && elapsedMs > 0 && Array.isArray(summary?.curve) &&
    summary.curve.length === Math.floor(elapsedMs / 1000) + 1;
}

export function confirmedLift({ actualElapsedMs, completionKind, liftConfirmed, scaleSummary }) {
  if (completionKind !== 'userFinished' || liftConfirmed !== true ||
    !Number.isFinite(actualElapsedMs) || actualElapsedMs <= 0) return null;
  const atSec = Math.round(actualElapsedMs / 1000);
  const last = scaleSummary?.perStep?.at(-1);
  // The timer excludes pauses. Earlier summaries time their scale readings
  // from first water, including pauses. Never subtract across different clocks.
  if (!sameScaleClock(scaleSummary, actualElapsedMs) || !Number.isFinite(last?.targetG) || last.targetG <= 0 ||
    !Number.isInteger(last.reachedAtSec) || last.reachedAtSec < 0 || last.reachedAtSec > atSec) return { atSec };
  return { atSec, afterTargetSec: atSec - last.reachedAtSec, targetG: last.targetG };
}

// Interpolate only the middle of a sustained rise. Trim the start and
// taper, where the one-second sampling interval has the greatest effect.
function crossing(curve, from, to, grams) {
  for (let i = from + 1; i <= to; i++) {
    if (curve[i] >= grams) return i - 1 + (grams - curve[i - 1]) / (curve[i] - curve[i - 1]);
  }
  return null;
}

function measurePours(grams, perStep) {
  if (grams[0] > 3) return null;
  const pours = [];
  let start = null;
  for (let i = 1; i < grams.length; i++) {
    const delta = grams[i] - grams[i - 1];
    // A tare, removal, stalled connection or interrupted pour can make the
    // boundaries ambiguous. Keep the original measurements in that case.
    if (delta < -1 || delta > 20) return null;
    if (delta >= 1) {
      start ??= i - 1;
      continue;
    }
    if (start == null) continue;
    // A fraction of a gram can arrive in the last sampled second. Count
    // this taper only when followed by the same stable plateau.
    const end = delta > 0.3 ? i : i - 1;
    const step = perStep[pours.length];
    const added = grams[end] - grams[start];
    if (!step || !Number.isFinite(step.targetG) || !(step.targetG > (perStep[pours.length - 1]?.targetG ?? 0)) || !Number.isFinite(step.actualG) ||
      !Number.isInteger(step.reachedAtSec) || step.reachedAtSec < start || step.reachedAtSec > end + 1 ||
      end - start < 4 || added < 12 || end + 2 >= grams.length ||
      Math.abs(grams[end + 1] - grams[end]) > 0.6 || Math.abs(grams[end + 2] - grams[end]) > 0.6 ||
      grams[end] < step.targetG - TARGET_REACHED_G ||
      Math.abs(grams[start] - (pours.at(-1)?.settledG ?? 0)) > 2 ||
      (pours.length && start - pours.at(-1).settledAtSec < 3)) return null;
    const from = crossing(grams, start, end, grams[start] + added * 0.1);
    const to = crossing(grams, start, end, grams[start] + added * 0.9);
    if (from == null || to == null || to - from < 3) return null;
    pours.push({ riseFromSec: start, settledG: grams[end], settledAtSec: end, middleFlowGps: tenth(0.8 * added / (to - from)) });
    start = null;
  }
  if (start != null || pours.length !== perStep.length ||
    Math.abs(grams.at(-1) - pours.at(-1).settledG) > 2) return null;
  return pours;
}

// A late isolated spike can be verified independently of the pouring pace.
// Require the same steady weight on both sides, through the last sample.
function settledAfterSpike(summary) {
  const { curve, finalWaterG: peak } = summary;
  const last = summary.perStep.at(-1);
  const i = curve.indexOf(peak);
  if (!Number.isFinite(last?.targetG) || last.targetG <= 0 ||
    !Number.isInteger(last.reachedAtSec) || last.reachedAtSec < 0 || i < last.reachedAtSec + 3 ||
    i + 3 >= curve.length || last.actualG !== peak || i < 3) return null;
  const stable = curve.slice(i - 3, i).concat(curve.slice(i + 1));
  const value = stable.slice().sort((a, b) => a - b)[Math.floor(stable.length / 2)];
  if (peak - value <= TARGET_REACHED_G || value < last.targetG - TARGET_REACHED_G ||
    Math.max(...stable) - Math.min(...stable) > 0.6 ||
    curve.slice(0, i).some(weight => weight > value + 1)) return null;
  return { value, atSec: i };
}

// The original maximum is sampled more often than the saved curve. If it
// never appears on the curve we cannot say when (or why) it happened.
// Only use a final estimate after a verified rise and a steady, complete
// finish. Otherwise surface the conflict instead of grading the peak.
function checkUnseenPeak({ finalWaterG, curve, perStep }, pours) {
  const last = perStep.at(-1);
  if (!Number.isFinite(finalWaterG) || last?.actualG !== finalWaterG ||
      !Number.isInteger(last.reachedAtSec) || last.reachedAtSec < 0 || curve.length - last.reachedAtSec < 7 ||
      finalWaterG - Math.max(...curve) <= TARGET_REACHED_G) return null;
  const end = curve.slice(-6).sort((a, b) => a - b);
  const stable = pours && end[5] - end[0] <= 0.6 && Math.max(...curve) - end[3] <= 1 &&
    Math.abs(pours.at(-1).settledG - end[3]) <= 0.6;
  return { value: stable ? end[3] : null };
}

// A read-only view. Preserve the original peak and trace for inspection.
export function reviewScale(summary, doseGrams) {
  if (!summary) return null;
  const { curve, perStep } = summary;
  if (!Array.isArray(curve) || curve.length < 7 || curve.length > 1200 ||
    !Array.isArray(perStep) || !perStep.length || perStep.length > 20 ||
    !curve.every(g => Number.isFinite(g) && g >= 0)) return summary;
  const grams = curve.map((g, i) => i === 0 || i === curve.length - 1 ? g
    : [curve[i - 1], g, curve[i + 1]].sort((a, b) => a - b)[1]);
  const pours = measurePours(grams, perStep);
  const settled = settledAfterSpike(summary) ?? checkUnseenPeak(summary, pours);
  // A median can remove a late bump before there are enough samples
  // to verify the plateau. Keep a single raw reading until then.
  if (!settled && (!pours || Math.abs(summary.finalWaterG - pours.at(-1).settledG) > TARGET_REACHED_G)) return summary;
  return {
    ...summary,
    perStep: perStep.map((step, i) => ({ ...step, ...(settled?.value === null ? {} : pours?.[i]),
      ...(i === perStep.length - 1 && settled ? { settledG: settled.value,
        ...(settled.value == null ? { actualG: null } : {}) } : {}) })),
    ...(settled != null ? {
      peakWaterG: summary.finalWaterG, ...(settled.atSec != null ? { briefPeakAtSec: settled.atSec } : {}),
      finalWaterG: settled.value, ratio: doseGrams > 0 && settled.value != null ? tenth(settled.value / doseGrams) : null,
    } : {}),
  };
}

// Leave a small buffer beyond the live meter's band. A one-second
// downsample and one-decimal rounding can flip borderline comparisons.
export function comparePace(estimated, aim) {
  if (!Number.isFinite(estimated) || estimated <= 0 || !Number.isFinite(aim) || aim <= 0) return null;
  const { low, high } = flowBand(aim);
  const margin = Math.max(0.1, aim * 0.03);
  return estimated > high + margin ? 'faster' : estimated < low - margin ? 'slower' : 'near';
}

// One repeatable practice point.
// This is a reference for an even pour, never a new recipe or a taste score.
export function pourPractice(scale, plan, actualElapsedMs) {
  if (!plan?.length || !sameScaleClock(scale, actualElapsedMs)) return null;
  let best = null;
  for (const [i, { startSec, targetG, pourSec, aimGps }] of plan.entries()) {
    const { middleFlowGps: pace, riseFromSec } = scale.perStep[i] || {};
    const direction = comparePace(pace, aimGps);
    if (!direction || direction === 'near' || !(pourSec >= 6)) continue;
    const deviation = Math.abs(pace / aimGps - 1);
    if (best && deviation <= best.deviation) continue;
    const halfSec = startSec + pourSec / 2;
    const onClock = Math.abs(riseFromSec - startSec) <= 1 && Number.isInteger(halfSec);
    const halfG = Math.round(((plan[i - 1]?.targetG ?? 0) + targetG) / 2);
    best = { deviation, cue: {
      pour: i + 1, estimatedMiddleGps: pace, aimGps, pace: direction,
      halfwayG: halfG,
      ...(onClock && Number.isFinite(scale.curve[halfSec])
        ? { halfwaySec: halfSec, scaleGAtHalfway: scale.curve[halfSec] }
        : { secondsIntoPour: pourSec / 2 }),
    } };
  }
  return best?.cue ?? null;
}
