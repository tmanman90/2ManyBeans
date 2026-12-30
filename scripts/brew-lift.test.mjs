import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateV60RecipeForTechnique } from '../src/lib/v60Adapter.js';
import { generateManualSourceTechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';
import { buildTimingEvent, mergeTimingEvent, selectTimingMemory } from '../src/lib/brewTimingMemory.js';
import { liftReference, liftSchedule, matchingLiftEvent, timerHistoryContext } from '../src/lib/brewJournal.js';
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
    assert.deepEqual(previousLiftBrew(history, ctx, [rated]), { ...prior, dose: ctx.doseGrams }, ctx.lineage.profile);
  }
  for (const recipe of [source('kasuya-switch-open-bloom-15', 20, 'v60'),
    source('glitch-origami-wave-185-guide', 20, 'kalita', '185')]) {
    assert.equal(recipeEndsWithPull(recipe), false);
    assert.equal(contextFor(recipe).liftSchedule, undefined);
  }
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
