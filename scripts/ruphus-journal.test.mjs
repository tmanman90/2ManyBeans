import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewRequest, sensoryFromText } from '../api/_lib/ruphusReview.js';
import { historyRequest, localDate } from '../api/_lib/ruphusHistory.js';
import { completedTrial, journalRow, validKey } from '../api/_lib/brewJournal.js';
import { cupEvidence, includeTimerBrews, projectBrewEvidence } from '../api/_lib/ruphusBrewEvidence.js';
import { brewLaunch, brewerName, cupFacts, dialValue, grindLabel, grindUpdate, isBrewed, journalEntries,
  matchingRecipe, recipePlan, recipeWithGrind, reviewForBrew, validGrind } from '../src/lib/brewJournal.js';
import { moveOdeClicks } from '../src/lib/brewMethods.js';
import { buildTimingEvent, timingContextFromRecipe } from '../src/lib/brewTimingMemory.js';

const grinder = 'fellow-ode-gen2';
const recipe = {
  grinder, device: 'kalita', kalitaSize: '155', coffeeGrams: 15, waterGrams: 240,
  waterTemp: { celsius: 90 }, grindSize: { setting: '8' }, totalBrewTimeSeconds: 140,
  technique: 'test', sourceLineage: { grindAdaptation: { grinder, baselineMicrons: 895 } },
};
const beanId = 'first';
const sessionId = 'timer-1';
const createdAt = Date.UTC(2026, 11, 27, 6, 59);
const timer = buildTimingEvent({
  ...timingContextFromRecipe({ beanId, recipe }), sessionId, createdAt,
  completionKind: 'manualEarly', actualElapsedMs: 130000, targetMs: 140000,
});
const event = { ...timer, plan: recipePlan(recipe), actualGrind: '7.6', snapshot: JSON.stringify(recipe) };
const bean = { id: beanId, name: 'Pearl', handBrewRecipes: { kalita: recipe }, handBrewTimingMemory: [timer] };

test('Ruphus compares only observations present on both sides of a brew comparison', () => {
  const now = { brewer: 'Wave 155', brewedAt: '2026-12-27T16:59Z', elapsedSeconds: 121, planned: { grind: '7.6', waterG: 240 } };
  const previous = { brewer: 'Wave 155', brewedAt: '2026-12-26T16:59Z', elapsedSeconds: 130, pouredGrams: 241, reportedGrind: '7.6' };
  const result = cupEvidence(now, previous);
  assert.deepEqual(result.changeFromPreviousCup, { elapsedSecondsDelta: -9, pouredGramsDelta: 'unknown', grind: 'unknown' });
  assert.equal(result.observed.reportedGrind, null);
  assert.equal(result.observed.pouredGrams, null);
  assert.equal(result.observed.planned, undefined);
  assert.equal(result.planAtStart.grind, '7.6');
  assert.deepEqual(cupEvidence({ ...now, pouredGrams: 240.1, reportedGrind: '8' }, previous).changeFromPreviousCup,
    { elapsedSecondsDelta: -9, pouredGramsDelta: -0.9, grind: { from: '7.6', to: '8' } });
  assert.equal(cupEvidence(previous, now).changeFromPreviousCup, undefined);
  assert.equal(cupEvidence(now, { ...previous, brewer: 'V60' }).changeFromPreviousCup, undefined);
});

test('Brew history keeps the timer and review independent and only includes completed sessions', () => {
  assert.ok(timer);
  const later = { ...event, createdAt: createdAt + 20, sessionId: 'later' };
  const other = { ...event, beanId: 'other' };
  const skipped = { ...event, completionKind: 'skipped', sessionId: 'skip' };
  assert.ok(!isBrewed(skipped));
  const entries = journalEntries([bean], [skipped, event, later, other, event]);
  assert.deepEqual(entries.map(c => c.sessionId), ['later', 'timer-1']);
  assert.equal(entries[1].actualGrind, '7.6');
  assert.equal(journalEntries([bean], [])[0].actualElapsedMs, 130000);
  assert.equal(journalEntries([{ id: 'other', handBrewTimingMemory: [timer] }], []).length, 0);
  const trial = { ...event, completionKind: 'attemptCompleted', attemptId: sessionId, actualElapsedMs: null };
  assert.equal(journalEntries([bean], [trial])[0].actualElapsedMs, 130000);
  assert.equal(journalEntries([bean, { id: 'other' }], [other, event]).length, 2);
  assert.equal(reviewForBrew(event, [{ beanId, notes: 'recent' }, { beanId: 'other', brewSessionId: sessionId }]), null);
  assert.equal(reviewForBrew(event, [{ beanId, cupContext: { brewSessionId: sessionId }, rating: 5 }]).rating, 5);
  assert.equal(reviewForBrew(trial, [{ beanId, attemptId: sessionId, rating: 4 }]).rating, 4);
  assert.equal(reviewForBrew(trial, [{ beanId, attemptId: sessionId, brewSessionId: 'later' }]), null);
});

test('Only trusted completed trials of the correct owner and brewer can restore old recipes', () => {
  const attempt = { id: sessionId, coffeeId: beanId, ownerId: 'owner', slotKey: 'kalita_hot', status: 'completed',
    snapshot: recipe, completedAt: new Date(createdAt).toISOString() };
  for (const invalid of [{ ownerId: 'other' }, { slotKey: 'v60_hot' }, { status: 'timer_started' }, { sessionId: 'other' },
    { completedAt: null }, { id: '../invalid' }, { snapshot: null }]) {
    assert.equal(completedTrial('owner', { ...attempt, ...invalid }), null);
  }
  assert.ok(!validKey('a/b'));
  const old = completedTrial('owner', attempt);
  assert.equal(old.actualElapsedMs, null);
  assert.equal(cupFacts(old).elapsedSeconds, undefined);
  assert.equal(cupFacts(old).pouredGrams, undefined);
  assert.equal(cupFacts(old).planned.waterG, 240);
  assert.equal(journalRow(old).snapshot, undefined);
});

test('The selected cup carries both coffee and session. Measured water is kept separate from planned water', () => {
  assert.deepEqual(brewLaunch(event), { surface: 'brew_summary', coffeeRef: beanId,
    launchItem: { kind: 'brew', ref: sessionId, method: 'kalita_hot' } });
  assert.equal(brewerName(event), 'Kalita Wave 155');
  assert.equal(brewerName({ device: 'v60', mode: 'iced', v60Variant: 'switch' }), 'V60 Switch · Iced');
  const summary = { finalWaterG: 241, perStep: [{ targetG: 240, actualG: 241, reachedAtSec: 97 }] };
  const measured = cupFacts({ ...event, scaleSummary: summary });
  assert.equal(measured.planned.waterG, 240);
  assert.equal(measured.pouredGrams, 241);
  assert.equal(measured.planned.grind, '8');
  assert.equal(measured.reportedGrind, '7.6');
  assert.equal(measured.pours[0].reachedAtSec, 97);
  assert.equal(measured.elapsedSeconds, 130);
  assert.equal(cupFacts(timer).planned, undefined);
  assert.equal(cupFacts(timer).reportedGrind, undefined);
  assert.equal(localDate(createdAt, 'America/Los_Angeles'), '2026-12-26');
  assert.equal(localDate(createdAt, 'Invalid'), '2026-12-27');
});

test('The chat evidence deduplicates the cache, preserves plan and actuals, and only joins this exact review', () => {
  const older = { ...event, sessionId: 'older', createdAt: createdAt - 1 };
  const rows = includeTimerBrews(beanId, [], [older, event], [timer]);
  const evidence = projectBrewEvidence(rows, [], [
    { beanId, brewSessionId: sessionId, notes: 'Cocoa', changeTomorrow: 'Less water', rating: 4 },
    { beanId: 'other', brewSessionId: sessionId, notes: 'Wrong coffee' },
    { beanId, brewSessionId: 'older', notes: 'Wrong brew' },
  ]);
  assert.equal(evidence.length, 2);
  assert.equal(evidence[0].sessionId, sessionId);
  assert.match(evidence[0].notes, /Cocoa.*Less water/);
  assert.doesNotMatch(evidence[0].notes, /Wrong/);
  assert.equal(evidence[0].snapshot.grindSize.setting, '7.6');
  assert.equal(evidence[0].cup.planned.grind, '8');
  assert.equal(evidence[0].water, undefined);
  assert.equal(evidence[1].notes, 'Wrong brew');
});

test('Grind corrections follow physical clicks, cannot mutate the original, and only target the matching recipe', () => {
  assert.equal(moveOdeClicks(8, -1), 7.6);
  assert.equal(grindLabel(7.6, grinder), '7.6');
  for (const bad of ['7.5', '0', '-8', '11.2', null, '7.6g']) assert.equal(validGrind(bad, grinder), false);
  assert.equal(dialValue('2.3.5', '1zpresso-jx-pro'), 115);
  assert.equal(grindLabel('105', '1zpresso-jx-pro'), '2.2.5');
  assert.equal(grindLabel('30 clicks', 'comandante-c40'), '30 clicks');
  assert.equal(validGrind('30.5', 'comandante-c40'), false);
  assert.throws(() => recipeWithGrind(recipe, 7.5));
  const changed = recipeWithGrind(recipe, 7.6);
  assert.equal(recipe.grindSize.setting, '8');
  assert.equal(recipe.sourceLineage.grindAdaptation.userAdjusted, undefined);
  assert.equal(changed.sourceLineage.grindAdaptation.userAdjusted, true);
  assert.equal(changed.coffeeGrams, 15);
  assert.equal(changed.waterGrams, 240);
  assert.equal(matchingRecipe(bean, event), recipe);
  for (const mismatch of [{ beanId: 'other' }, { kalitaSize: '185' }, { plan: { grinder: 'comandante-c40' } }, { mode: 'iced' }])
    assert.equal(matchingRecipe(bean, { ...event, ...mismatch }), null);
  assert.deepEqual(grindUpdate(changed, true), { 'handBrewIcedRecipes.kalita': changed });
});

test('Only explicit tasting requests start a review, never advice, recipe saves or navigation', () => {
  for (const text of ['It was sweet, 4/5', 'What should I log?', 'Will you log my reviews automatically?',
    'Can you show me my previous review?', 'Do not log this. Chocolate 4/5', 'Don’t save that', 'Review this recipe',
    'Log in', 'Log out', 'Log this as a recipe. Sweet and flat.', 'Log this workout', 'Add a bag',
    'Save that recipe', 'Save this setting', 'Start a timer', 'Record this video', 'Could you log this if I asked?',
    'Log this as a test message', 'This was great. How do I save it?', 'Log this recipe. Grind 7.6.'])
    assert.equal(reviewRequest(text), null, text);
  assert.equal(reviewRequest('Log this one. Chocolate and sweet. 4/5.').mode, 'short');
  assert.equal(reviewRequest('Log that as a short review').previous, true);
  assert.equal(reviewRequest('Let’s do a full review for this cup.').mode, 'full');
  assert.equal(reviewRequest('Log my last brew for jar 2. Nice.').recent, 'last');
  assert.equal(reviewRequest('Sweet but flat. Can you log that?').remainder, 'Sweet but flat');
});

test('The user controls review details and grind. No inferred taste, rating, target, dose or time', () => {
  assert.deepEqual(sensoryFromText('for this cup.'), {});
  assert.deepEqual(sensoryFromText('aroma: tea, body: light, finish: cocoa. Rating: 4/5'),
    { aroma: 'tea', body: 'light', finish: 'cocoa', rating: 4 });
  assert.equal(sensoryFromText('4.5', 'rating').rating, 4.5);
  assert.equal(sensoryFromText('Sweet. I used 7.6 instead of 8.').grind, '7.6');
  assert.equal(sensoryFromText('Ode at 7.6.').grind, '7.6');
  for (const raw of ['Next time grind 7.6', 'Try grind 7.6', 'I used 7.6 g', 'I used 4/5', 'I used 2:10',
    'I used 15 grams', 'I used 90°C', 'I didn’t use grind 7.6', 'I used 5 seconds', 'Ground 2 clicks finer'])
    assert.equal(sensoryFromText(raw).grind, undefined, raw);
});

test('Repeat brew requests never swallow a request to change the recipe or a factual question', () => {
  const match = historyRequest('Can you recreate my best Kalita 155 brew for jar 2?');
  assert.equal(match.device, 'kalita');
  assert.ok(match.best && match.repeat);
  assert.equal(match.size, '155');
  assert.equal(historyRequest('Show me yesterday’s V60 brew').when, 'yesterday');
  for (const raw of ['Show me a different recipe', 'How does it taste?', 'What was my last grind on the V60?',
    'Make this cup stronger', 'Make a 20g cup', 'Brew the last one at 15 g', 'Show me why the last cup tasted flat'])
    assert.equal(historyRequest(raw), null, raw);
});
