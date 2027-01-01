import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateV60RecipeForTechnique } from '../src/lib/v60Adapter.js';
import { generateManualSourceTechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';
import { buildTimingEvent, formatCompletedTime, mergeTimingEvent, selectTimingMemory } from '../src/lib/brewTimingMemory.js';
import { cupFacts, liftReference, liftSchedule, matchingLiftEvent, timerHistoryContext } from '../src/lib/brewJournal.js';
import { comparePace, confirmedLift, reviewScale } from '../src/lib/scale/pourReview.js';
import { buildScaleSummary, pourTargets, TARGET_REACHED_G } from '../src/lib/scale/scaleSession.js';
import { coachingCup } from './fixtures/pour-coaching.mjs';
import { buildTimerSteps, liftCue, liftsOnBed, pullWindowSeconds, recipeEndsWithPull } from '../src/lib/brewTimerSteps.js';

const classic = (name, dose) => generateV60RecipeForTechnique(name, {}, { dose });
const previousLiftBrew = (history, ctx, reviews) => liftReference(matchingLiftEvent(history, ctx), reviews);
const source = (name, dose, device, size) => generateManualSourceTechniqueOption(name, {}, {
  device, dose, mode: 'hot', size, grinder: 'fellow-ode-gen2', ...(device === 'v60' ? { variant: 'switch' } : {}),
}).recipe;
const contextFor = recipe => timerHistoryContext('pearl', recipe);
const eventFor = (context, extras = {}) => buildTimingEvent({
  ...context, createdAt: 1000, sessionId: 'cup', actualElapsedMs: 110000, liftConfirmed: true,
  completionKind: 'userFinished', sourceEvents: { 'first-water': 0, 'extraction:complete': 110000 }, ...extras,
});
const rated = { beanId: 'pearl', brewSessionId: 'cup', rating: 4.5 };
const prior = { dose: 15, elapsedMs: 110000, confirmed: true, rating: 4.5 };
const mameya = classic('mameya-three-pour', 15);
const context = contextFor(mameya);

test('the banner follows the displayed lift time, including the second it turns brown', () => {
  const at = elapsedMs => liftCue({ elapsedMs, deadlineMs: 94000 });
  assert.deepEqual(at(87999), { title: 'Lift in 7s', detail: 'At 1:34', ready: false });
  assert.deepEqual(at(94000), { title: 'Lift now', detail: 'At 1:34', ready: true });
  assert.deepEqual(at(98000), { title: 'Lift now', detail: '4s past 1:34', ready: true });
  assert.equal(at(160000).detail, '1:06 past 1:34');
  assert.equal(liftCue({ elapsedMs: 93000, deadlineMs: 94600 }).title, 'Lift in 2s');
});

test('a window stays on time through its last second, a bed check stays a guide', () => {
  const at = elapsedMs => liftCue({ elapsedMs, deadlineMs: 255000, windowSeconds: 10, filter: true });
  assert.deepEqual(at(238000), { title: 'Lift filter in 7s', detail: '4:05–4:15', ready: false });
  assert.deepEqual(at(245000), { title: 'Lift filter now', detail: '4:05–4:15', ready: true });
  assert.equal(at(255999).detail, '4:05–4:15');
  assert.equal(at(256000).detail, '1s past 4:15');
  const check = elapsedMs => liftCue({ elapsedMs, deadlineMs: 115000, windowSeconds: 5, bedLift: true });
  assert.equal(check(107000).title, 'Check in 3s');
  assert.deepEqual(check(120000), { title: 'Lift at a thin layer', detail: '~1:50–1:55', ready: true });
});

test('real timed recipes round-trip through saved history with their own lift policy', () => {
  for (const [recipe, start, end, bed = false] of [
    [mameya, 94, 94],
    [classic('mameya-three-pour', 20), 100, 100],
    [classic('mameya-card-five', 15), 140, 145],
    [classic('mameya-card-six', 15), 180, 185],
    [classic('leaves-v60-card', 20), 125, 125],
    [classic('glitch-v60-guide', 20), 110, 110],
    [classic('glitch-card', 12), 105, 135, true],
    [source('leaves-pinn-wave-155-guide', 15, 'kalita', '155'), 95, 95],
    [source('leaves-pinn-wave-185-guide', 20, 'kalita', '185'), 105, 105],
    [source('glitch-origami-wave-155-2026', 12, 'kalita', '155'), 110, 115, true],
    [source('glitch-origami-wave-155-2026', 15, 'kalita', '155'), 140, 150],
    [source('glitch-origami-wave-185-guide', 15, 'kalita', '185'), 140, 150],
    [source('kasuya-switch-open-bloom-15', 15, 'v60'), 150, 150],
    [source('mameya-sd1-kakeru-10', 10, 'sd1'), 245, 255],
  ]) {
    assert.deepEqual(pullWindowSeconds(recipe), [start, end]);
    assert.equal(liftsOnBed(buildTimerSteps(recipe)), bed);
    const ctx = contextFor(recipe);
    const history = JSON.parse(JSON.stringify(mergeTimingEvent([], eventFor(ctx))));
    assert.deepEqual(cupFacts(history[0]).planned.liftGuide, { fromSec: start, toSec: end, checkBed: bed });
    assert.deepEqual(confirmedLift(history[0]), { atSec: 110 });
    assert.deepEqual(previousLiftBrew(history, ctx, [rated]), { ...prior, dose: ctx.doseGrams }, ctx.lineage.profile);
    // Replay the actual water targets through each brewer. For untimed
    // pours a made-up eight-second trace cannot create a pace goal.
    const steps = buildTimerSteps(recipe);
    const targets = pourTargets(steps);
    const intended = targets.map(({ stepIndex }) => {
      const { step, durationSeconds } = steps[stepIndex];
      return step.pourSeconds ?? (recipe.sourceProjection && step.kind === 'pour' && step.durationSeconds > 0 &&
        step.durationSeconds < durationSeconds ? step.durationSeconds : undefined);
    });
    const samples = [];
    const reachedAtMs = {};
    for (let t = 0; t <= end; t++) {
      let grams = 0;
      for (const [i, target] of targets.entries()) {
        const amount = target.targetG - (targets[i - 1]?.targetG || 0);
        grams += amount * Math.min(1, Math.max(0, t - target.startSeconds) / (intended[i] || 8));
        if (grams >= target.targetG - TARGET_REACHED_G) reachedAtMs[target.stepIndex] ??= 1000 * (t + 1);
      }
      samples.push({ atMs: 1000 * (t + 1), grams });
    }
    const scaleSummary = buildScaleSummary({ samples, targets, firstWaterAtMs: 1000, finishAtMs: 1000 * (end + 1),
      reachedAtMs, model: 'Test scale', protocol: 'fake', doseGrams: ctx.doseGrams });
    const measured = { ...history[0], actualElapsedMs: end * 1000, snapshot: JSON.stringify(recipe), scaleSummary };
    const facts = cupFacts(measured);
    assert.deepEqual(facts.planned.pours.map(p => p.pourSec), intended, recipe.technique);
    assert.equal(facts.pourPractice, undefined, recipe.technique);
    assert.equal(facts.liftTap.atSec, end);
  }
  for (const recipe of [source('kasuya-switch-open-bloom-15', 20, 'v60'),
    source('glitch-origami-wave-185-guide', 20, 'kalita', '185')]) {
    assert.equal(recipeEndsWithPull(recipe), false);
    assert.equal(contextFor(recipe).liftSchedule, undefined);
  }
});

test('A lift tap, the scale alert and the guide are independent. An ordinary finish cannot confirm a lift', () => {
  const { event } = coachingCup();
  assert.equal(formatCompletedTime(event.actualElapsedMs), '1:43');
  assert.equal(formatCompletedTime(59990), '1:00');
  assert.deepEqual(confirmedLift(event), { atSec: 103, afterTargetSec: 24, targetG: 225 });
  assert.deepEqual(confirmedLift({ ...event, actualElapsedMs: 94000 }), { atSec: 94 });
  assert.deepEqual(confirmedLift({ ...event, scaleSummary: undefined }), { atSec: 103 });
  for (const change of [{ liftConfirmed: false }, { liftConfirmed: undefined }, { completionKind: 'manualEarly' },
    { completionKind: 'skipped' }, { actualElapsedMs: 0 }, { actualElapsedMs: null }]) {
    assert.equal(confirmedLift({ ...event, ...change }), null);
  }
  for (const time of [null, -1, 105, 75.5]) {
    const copy = structuredClone(event);
    copy.scaleSummary.perStep.at(-1).reachedAtSec = time;
    assert.deepEqual(confirmedLift(copy), { atSec: 103 });
    assert.equal(cupFacts(copy).pourPractice, undefined);
  }
});

test('An interval containing rest is never scored as a pour, even from a legacy lift signature', () => {
  const { event, recipe } = coachingCup();
  const legacy = JSON.parse(event.liftSchedule);
  for (const row of legacy.slice(0, 3)) row[3] = row[1];
  for (const [i, step] of recipe.steps.slice(0, 3).entries()) {
    delete step.pourSeconds;
    step.kind = 'pour';
    step.durationSeconds = legacy[i][1];
  }
  const liftSchedule = JSON.stringify(legacy);
  const snapshot = JSON.stringify(recipe);
  for (const props of [{ liftSchedule }, { liftSchedule, snapshot }, { liftSchedule: undefined, snapshot }]) {
    const facts = cupFacts({ ...event, ...props });
    assert.equal(facts.planned.pours.length, 3);
    assert.ok(facts.planned.pours.every(p => p.pourSec == null && p.aimGps == null));
    assert.equal(facts.pourPractice, undefined);
  }
});

test('A saved schedule must agree with the scale before rating pace. An interruption or pause suppresses practice', () => {
  const { event, recipe } = coachingCup();
  for (const change of [{ liftSchedule: undefined }, { liftSchedule: 'not json' }, { actualElapsedMs: 100000 },
    { liftSchedule: JSON.stringify([[0, 10, 75, 10]]) }, { liftSchedule: event.liftSchedule.replace('150', '155') },
    { liftSchedule: event.liftSchedule.replace('35,35', '34,35') }]) {
    assert.equal(cupFacts({ ...event, ...change }).pourPractice, undefined);
  }
  assert.equal(cupFacts({ ...event, liftSchedule: undefined, snapshot: JSON.stringify(recipe) }).pourPractice.pour, 3);
  const broken = cupFacts(coachingCup({ interrupted: true }).event);
  assert.equal(broken.pourPractice, undefined);
  assert.ok(broken.pours.every(p => p.middleFlowGps === undefined));
  assert.equal(broken.pouredGrams, 226);
  for (const fault of [trace => trace.splice(40, 2, 0, 0), trace => trace.splice(42, 3, 149, 149, 149),
    trace => { trace[44] = null; }, trace => trace.splice(78)]) {
    const copy = structuredClone(event);
    fault(copy.scaleSummary.curve);
    assert.ok(cupFacts(copy).pours.every(p => p.middleFlowGps === undefined));
  }
});

test('One late peak needs a verified return to the plateau, a sustained addition or a lift off the scale stays raw', () => {
  const { event } = coachingCup();
  const original = structuredClone(event);
  const scale = reviewScale(event.scaleSummary, 15);
  assert.equal(scale.finalWaterG, 226);
  assert.equal(scale.peakWaterG, 232);
  assert.equal(scale.ratio, 15.1);
  assert.deepEqual(event, original);
  for (const change of [s => s.curve.fill(232, 98), s => s.curve.fill(0, 99), s => s.curve.splice(100), s => s.curve.splice(101),
    s => { s.curve[99] = 232; }, s => { s.perStep.at(-1).reachedAtSec = null; }]) {
    const s = structuredClone(event.scaleSummary);
    change(s);
    const reviewed = reviewScale(s, 15);
    assert.equal(reviewed.finalWaterG, 232);
    assert.equal(reviewed.peakWaterG, undefined);
    assert.equal(reviewed.perStep.at(-1).settledG, undefined);
    const facts = cupFacts({ ...event, scaleSummary: s, actualElapsedMs: (s.curve.length - 1) * 1000 });
    assert.equal(facts.pouredGrams, 232);
    assert.equal(facts.pours.at(-1).actualG, 232);
    assert.equal(facts.pourPractice, undefined);
  }
});

test('A maximum between retained samples has no timestamp. Only report weight with enough independent supporting readings', () => {
  const { event } = coachingCup();
  const raw = event.scaleSummary;
  raw.curve[98] = 226;
  const facts = cupFacts(event);
  assert.equal(raw.finalWaterG, 232);
  assert.equal(raw.peakWaterG, undefined);
  assert.equal(facts.peakWaterG, 232);
  assert.equal(facts.briefPeakAtSec, undefined);
  assert.equal(facts.pouredGrams, 226);
  assert.equal(facts.pours.at(-1).settledG, 226);
  raw.curve[102] = 228.5;
  const uncertain = cupFacts(event);
  assert.equal(uncertain.peakWaterG, 232);
  assert.equal(uncertain.waterBasis, 'final weight unknown');
  assert.equal(uncertain.pouredGrams, null);
  assert.equal(uncertain.pours.at(-1).actualG, null);
  assert.equal(uncertain.pourPractice, undefined);
  assert.equal(reviewScale(raw, 15).ratio, null);
  assert.equal(raw.perStep.at(-1).actualG, 232);
});

test('A taper can settle on the next sample. Borderline pace gets no correction and late pours use a relative cue', () => {
  assert.equal(comparePace(9.2, 7.5), 'near');
  assert.equal(comparePace(9.3, 7.5), 'faster');
  assert.equal(comparePace(5.8, 7.5), 'near');
  assert.equal(comparePace(5.7, 7.5), 'slower');
  assert.equal(comparePace(7, undefined), null);
  const { event } = coachingCup();
  event.scaleSummary.curve[12] = 74.2;
  assert.equal(cupFacts(event).pours[0].settledAtSec, 13);
  const late = coachingCup().event;
  const { curve, perStep } = late.scaleSummary;
  curve.splice(70, 0, 152, 152, 152);
  curve.splice(92, 3);
  perStep.at(-1).reachedAtSec += 3;
  const practice = cupFacts(late).pourPractice;
  assert.equal(practice.secondsIntoPour, 5);
  assert.equal(practice.halfwaySec, undefined);
  assert.equal(practice.scaleGAtHalfway, undefined);
});

test('Replay sampled pours at 10 Hz with four start offsets. Compare the thinned trace with known rates', t => {
  let checked = 0;
  let maxError = 0;
  for (const dose of [12, 15, 20]) {
    const recipe = classic('mameya-three-pour', dose);
    const steps = buildTimerSteps(recipe);
    const targets = pourTargets(steps);
    const times = targets.map(({ stepIndex }) => steps[stepIndex].step.pourSeconds);
    for (const offset of [0, 0.25, 0.5, 0.75]) {
      for (const speed of [0.7, 1, 1.3]) {
        const rates = times.map((time, i) => (targets[i].targetG - (targets[i - 1]?.targetG ?? 0)) / time * (i === 2 ? speed : 1));
        const samples = [];
        const reachedAtMs = {};
        const origin = 3000;
        const finishAtMs = origin + 111200;
        for (let atMs = origin; atMs <= finishAtMs; atMs += 100) {
          let grams = 0;
          for (const [i, target] of targets.entries()) {
            const seconds = (atMs - origin) / 1000 - target.startSeconds - offset;
            grams = Math.min(target.targetG, grams + Math.max(0, seconds) * rates[i]);
            if (grams >= target.targetG - TARGET_REACHED_G) reachedAtMs[target.stepIndex] ??= atMs;
          }
          samples.push({ atMs, grams: Math.max(0, grams + 0.1 * Math.sin(atMs / 348)) });
        }
        const scaleSummary = buildScaleSummary({ firstWaterAtMs: origin, finishAtMs, samples, targets, reachedAtMs,
          model: 'Test scale', protocol: 'fake', doseGrams: dose });
        const facts = cupFacts(eventFor(contextFor(recipe), { scaleSummary, actualElapsedMs: finishAtMs - origin }));
        for (const [i, pour] of facts.pours.entries()) {
          const error = Math.abs(pour.middleFlowGps - rates[i]) / rates[i];
          assert.ok(error < 0.08, JSON.stringify({ dose, offset, speed, i, pour, rates }));
          maxError = Math.max(maxError, error);
          checked++;
        }
        assert.equal(facts.pourPractice?.pace, speed === 1 ? undefined : speed > 1 ? 'faster' : 'slower');
        if (speed !== 1) assert.equal(facts.pourPractice.pour, 3);
      }
    }
  }
  t.diagnostic(checked + ' synthetic pours, max relative error ' + (maxError * 100).toFixed(2) + '%');
});

test('only the newest matching completed brew contributes a time and its own rating', () => {
  const old = eventFor(context);
  const latest = eventFor(context, { sessionId: 'latest', createdAt: 3000, actualElapsedMs: 100000 });
  const history = [old, latest, eventFor(context, { createdAt: 4000, sessionId: 'skipped', completionKind: 'skipped' })];
  const other = { ...rated, beanId: 'other', brewSessionId: 'latest' };
  assert.deepEqual(previousLiftBrew(history, context, [rated, other]), { ...prior, elapsedMs: 100000, rating: null });
  assert.deepEqual(previousLiftBrew(history, { ...context, sessionId: 'latest' }, [rated]), prior);
  const legacy = eventFor(context, { liftConfirmed: undefined, liftSchedule: undefined, attemptId: 'trial' });
  assert.deepEqual(previousLiftBrew([legacy], context, [{ ...rated, brewSessionId: null, attemptId: 'trial' }]),
    { ...prior, confirmed: false });
  assert.equal(previousLiftBrew([legacy], context, [{ ...rated, attemptId: 'trial', brewSessionId: 'other' }]).rating, null);
  assert.equal(previousLiftBrew([old], context, [{ ...rated, brewSessionId: null, cupContext: { brewSessionId: 'cup' } }]).rating, 4.5);
  for (const rating of [undefined, 0, NaN, 6]) assert.equal(previousLiftBrew([old], context, [{ ...rated, rating }]).rating, null);
});

test('another bean, dose, size, variant, mode or custom pour schedule cannot supply a lift', () => {
  const event = eventFor(context);
  const changedSteps = structuredClone(buildTimerSteps(mameya));
  changedSteps[1].step.waterTotal += 5;
  for (const changes of [{ beanId: 'another' }, { doseGrams: 20 }, { targetMs: 100000 }, { mode: 'iced' },
    { v60Variant: 'switch' }, { liftSchedule: liftSchedule(changedSteps) },
    { lineage: { ...context.lineage, technique: 'other' } }]) {
    assert.equal(previousLiftBrew([event], { ...context, ...changes }, [rated]), null);
    assert.equal(selectTimingMemory([event], { ...context, ...changes }), null);
  }
  const wave = contextFor(source('glitch-origami-wave-155-2026', 15, 'kalita', '155'));
  assert.equal(previousLiftBrew([eventFor(wave)], { ...wave, kalitaSize: '185' }, [rated]), null);
});
