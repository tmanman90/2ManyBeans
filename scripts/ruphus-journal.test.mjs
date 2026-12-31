import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewRequest, sensoryFromText } from '../api/_lib/ruphusReview.js';
import { historyRequest, localDate } from '../api/_lib/ruphusHistory.js';
import { completedTrial, correctedGrind, journalRow, validKey } from '../api/_lib/brewJournal.js';
import { cupGrindReport, grindRequest, reportedGrind, reviewCorrection, requestsLoggedGrind } from '../api/_lib/ruphusJournalIntent.js';
import { priorJournalTurn, sameBrewRequest } from '../api/_lib/ruphusJournalTarget.js';
import { journalEditTurn, prepareCupReport } from '../api/_lib/ruphusJournalEdit.js';
import { createRuphusTools, diagnosticRecommendationReady } from '../api/_lib/ruphusTools.js';
import { APP_ACTION_CAPABILITY } from '../src/lib/ruphus/appActions.js';
import { normalizeAgentSession, inflateAgentSession } from '../src/lib/ruphus/session.js';
import { cupEvidence, includeTimerBrews, priorCupComparison, projectBrewEvidence } from '../api/_lib/ruphusBrewEvidence.js';
import { brewGrind, brewLaunch, brewerName, cupFacts, dialValue, grindLabel, grindUpdate, isBrewed, journalEntries,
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

test('Reusing a logged setting in a recipe requires an explicit one-control follow-up', () => {
  for (const text of ['Can you also make that grind my saved recipe for this Kalita? Keep the rest the same.',
    'Save that grind to my recipe too', 'Use this grind for my recipe', 'Update my recipe to use the logged setting',
    'Use that grind for my V60 recipe', 'Can u copy that grind into the saved recipe for this V60?']) assert.ok(requestsLoggedGrind(text), text);
  for (const text of ['Update the recipe too', 'Can u also save that to my recipe?', 'And the recipe too?']) {
    assert.equal(requestsLoggedGrind(text), false);
    assert.equal(requestsLoggedGrind(text, true), true);
  }
  for (const text of ['Do I keep that grind in my saved recipe?', 'Do not use that grind for my recipe',
    'Add that grind to my recipe and change it to 15g', 'Make 7.6 the grind in my recipe',
    'Use that grind in my recipe for jar 2', 'Keep the recipe the same', 'Set my recipe one click finer',
    'Use that grind in the log', 'What was that grind on my recipe?']) assert.equal(requestsLoggedGrind(text, true), false, text);
});

test('Use the linked grind editor for click and rotation dials, never treat the log value as microns', async () => {
  for (const [dial, grind, setting, expected] of [
    ['comandante-c40', '22 clicks', '24 clicks', '22'], ['1zpresso-jx-pro', '2.3.4', '2.3.6', '2.3.4'],
  ]) {
    const contextRef = { ...brewLaunch(event), sessionId: 'thread' };
    const brew = { ...event, plan: { ...event.plan, grinder: dial }, actualGrind: grind };
    const current = { ...bean, status: 'ACTIVE', handBrewRecipes: { kalita: { ...recipe, grinder: dial, grindSize: { setting } } } };
    const user = { collection: name => ({ doc: id => ({ get: async () => {
      assert.ok(name === 'beans' && id === beanId || name === 'brewHistory' && id === sessionId);
      return { exists: true, data: () => name === 'beans' ? current : brew };
    } }) }) };
    const db = { collection: () => ({ doc: () => user }) };
    const context = { turnBinding: { status: 'locked', coffeeRef: 'c1' }, __ruphusRefs: { c1: beanId }, selectedBrew: {},
      __ruphusClientCapabilities: [APP_ACTION_CAPABILITY], rotationSnapshot: { setup: { grinder: dial } } };
    const priorSession = { contextRef, messages: [
      { role: 'user', turnId: 'a', text: 'Log my grind' },
      { role: 'assistant', turnId: 'a', createdAt, text: 'Recorded', journalUndo: { kind: 'grind', until: createdAt + 55000 },
        brewMatches: [{ beanId, sessionId, grind }] },
    ] };
    const input = { db, context, contextRef, priorSession, userText: 'Update my recipe too.', canWrite: true,
      now: createdAt + 5000, turnId: 'b', replyTo: 'a' };
    const result = await journalEditTurn(input);
    assert.equal(result.appAction?.kind, 'record_grind');
    assert.equal(result.appAction?.grind, expected);
    assert.equal(result.appAction?.alsoRecipe, true);
    assert.equal(result.grindPreview, undefined);
    assert.equal((await journalEditTurn({ ...input, userText: 'Update my V60 recipe too.' })).appAction, undefined);
  }
});

test('only first-hand dial reports in a verified cup can be attached during coaching', () => {
  const contextRef = { ...brewLaunch(event), sessionId: 'thread' };
  const context = { selectedBrew: { ...cupFacts(timer), planned: event.plan }, launchCoffeeId: 'c1', __ruphusRefs: { c1: beanId } };
  const input = { contextRef, context, canWrite: true, turnId: 'turn', userText: 'I used grind 7.2' };
  const prepare = fields => prepareCupReport({ ...input, ...fields });
  const report = prepare({});
  assert.equal(report.grind, '7.2');
  assert.ok(report.standalone);
  const feedback = 'Muted, with body but no top notes and a short finish. Grind was 6.2 per the recipe rec';
  assert.equal(prepare({ userText: feedback }).grind, '6.2');
  assert.equal(prepare({ userText: feedback }).standalone, false);
  assert.equal(prepare({ userText: 'The 155 drained completely in 1:45. I used 7 on my Ode.' })?.grind, '7');
  assert.equal(prepare({ userText: 'I brewed 15g today. I used 7 on my Ode.' })?.grind, '7');
  assert.equal(prepare({ userText: 'The 185 drained completely in 1:45. I used 7 on my Ode.' }), null);
  assert.equal(prepare({ userText: 'I brewed 20g today. I used 7 on my Ode.' }), null);
  assert.equal(prepare({ userText: 'The 155 drained in 1:45. I used 7 on my Ode. Or 6.6.' }), null);
  const following = text => prepare({ replyTo: 'previous', priorSession: { contextRef, messages: [
    { role: 'user', turnId: 'previous', text: 'How do these two compare?' },
    { role: 'assistant', turnId: 'previous', text, createdAt: Date.now() },
  ] } });
  assert.equal(following('Was the earlier cup also 7.2?'), null);
  assert.equal(following('The earlier recipe called for 7.2. How did this cup taste?')?.grind, '7.2');
  for (const [line, expected] of [
    ['I actually used 7.2 on the Ode for this one.', '7.2'], ['I ground it at 6,6.', '6.6'],
    ['Grind was 7 on my Ode gen 2.', '7'], ['I used 24 clicks on my Comandante.', '24'],
    ['Used 24 clicks on my Comandante C40.', '24'], ['Ground it at 6.6.', '6.6'],
    ['My grind was 1.2.3 on my JX-Pro.', '1.2.3'],
  ]) assert.equal(cupGrindReport(line)?.grind, expected, line);
  for (const line of [
    'The recipe said 6.2.', 'The recipe grind was 6.2.', 'Your grind was 6.2.', 'The plan was 6.2.',
    'He used 6.2.', 'My friend said I used 6.2.', 'I think I used 6.2.', 'I used 6.2 or 7.',
    'The recipe. Grind was 6.2.', 'I used 6.2. Wait, that’s wrong.', 'I usually grind at 6.2.',
    'I used 6.2?','If I used 6.2', 'Maybe I used 6.2', 'I didn’t use 6.2.', 'I used 6.2, don’t log it',
    'I used 6.2 on my Ode yesterday.', 'On my other brewer, I used 6.2', 'The first one was better. I used 6.2',
    'I used 6.2 grams', 'I used 6.2g', 'I used 6.2 oz', 'I used 6.2/10', 'I used 6.2 and 7',
    'I used 6.2 on my Ode for jar 1.', 'Try 6.2 tomorrow on the Kalita', 'I used 6.2. Delete that log.',
    'I used 6.2 on the V60', 'I used grind 6.2 and would like to update the recipe too.',
    '“I used 6.2”', 'I used 7.4', 'I used 24 clicks on my Comandante', 'I used 7 clicks on my Ode',
  ]) assert.equal(prepare({ userText: line }), null, line);
  for (const fields of [
    { canWrite: false }, { replyTo: 'expired' }, { contextRef: { ...contextRef, coffeeRef: 'other' } },
    { contextRef: { ...contextRef, surface: 'recipe_kalita_v60' } }, { contextRef: { surface: 'direct' } },
    { context: { ...context, turnBinding: { status: 'ambiguous' } } }, { context: { ...context, selectedBrew: null } },
    { context: { ...context, selectedBrew: cupFacts(event) } }, { context: { ...context, selectedBrew: cupFacts(timer) } },
  ]) assert.equal(prepare(fields), null);
});

test('a plain muted report needs a follow-up while body with a fading finish supports a test', () => {
  const conversation = [{ role: 'assistant', content: 'Was it bright and thin or muted?' }];
  for (const line of ['It was muted', 'A little muted ya', 'Is it muted?', 'What if I had body but no finish?']) {
    assert.equal(diagnosticRecommendationReady(line, conversation), false, line);
  }
  for (const line of ['some body with not much after taste', 'full-bodied with a short finish', 'sour and thin']) {
    assert.equal(diagnosticRecommendationReady(line), true, line);
  }
});

test('An explicit log correction uses the grind the user reports for the cup', () => {
  for (const line of [
    'I ended up brewwing that one with a 7.2 grind size can u update in the log',
    'I used 7.2 instead of 8. Can you save that?',
    'I ground at 7.2. Update the log',
    'Change my grind from 8 to 7.2 in the brew log',
    'Update the grind in yesterday’s Kalita log for jar 2 to 7.2',
    'Log my grind as 7.2', 'Could you record a grind of 7.2?',
    'Log my grind as 7.2 at 8 am', 'Update the log to grind 7,2',
    'I used my Ode on setting 7.2 not 8, plz save that',
    'Change the grind of yesterday’s cup to 7.2',
    'I want you to correct the grind in the log to 7.2',
    'I used 7.2. Please update my log without changing my saved recipe.',
    'Log my grind as 7.2, don’t update my saved recipe.',
    'My 15g Kalita finished in 2:10. I used 7.2 on my Ode, please fix this brew.',
    '7.2 was my grind, update this in the log',
  ]) assert.deepEqual(grindRequest(line), { grind: '7.2' }, line);
  assert.deepEqual(grindRequest('log that', 'I actually used 7.2'), { grind: '7.2' });
  assert.equal(reportedGrind('grind 7.2 or grind 7.6'), null);
  assert.equal(grindRequest('Log my grind for that cup').grind, null);
  assert.equal(grindRequest('Log my grind as 8? No, I did 7.2').grind, null);
  assert.equal(grindRequest('Log the grind of 8/10').grind, null);
  assert.equal(correctedGrind(event, '7.2', '7.6'), '7.2');
  assert.throws(() => correctedGrind(event, '7.2', '8'), e => e.status === 409);
  assert.throws(() => correctedGrind(event, '7.4', '7.6'), e => e.status === 400);
});

test('Advice, uncertainty, negation, another target and a full tasting do not enter grind-only writes', () => {
  for (const line of [
    'I used grind 7.2', 'Should I log 7.2 for that cup?', 'Use grind 7.2 next time',
    'I haven’t brewed it. Can you record grind 7.2?', 'I have not tried it. Record grind 7.2.',
    'Never update that brew log, I used grind 7.2', 'If I used grind 7.2 could you record it?',
    'Could I update the log to grind 7.2?', 'Do not log that grind 7.2',
    'Update my recipe to grind 7.2.', 'I used 7.2 on the grinder. What does that change?',
    'What did I log as the grind for my last brew?', 'Log my review. Used 7.2, sweet and clean',
    'Log a full review. 4/5, grind 7.2', 'I think it was 7.2 or 7.6, update my log',
    'Log 15g', 'Log 4/5', 'Record this brew, finished at 2:10', 'Log this. I used 7.2 grams.',
  ]) assert.equal(grindRequest(line), null, line);
  for (const line of ['Try grind 7.2', 'Did I use 7.2?', 'I used 7.2 once for jar 1', 'Maybe I used 7.2'])
    assert.equal(grindRequest('log that', line), null, line);
  assert.ok(!sameBrewRequest('the V60', event));
  assert.ok(!sameBrewRequest('iced Kalita 185', event));
  assert.ok(sameBrewRequest('the Kalita 155', event));
  assert.ok(sameBrewRequest('Glitch Coffee Origami × Kalita Wave 155', event));
  assert.ok(!sameBrewRequest('the Origami or the Kalita', event));
  for (const text of ['Chemex', 'Suprima SD-1', 'espresso', 'AeroPress', 'French press', '20g Kalita', 'Switch']) {
    assert.equal(sameBrewRequest(text, event), false, text);
  }
});

test('Requests covering a recipe and a cup are previews. Never treat both as permission for a log-only write', () => {
  for (const text of [
    'I used 7.2 on my Ode. Can u change it in both my log and the saved recipe?',
    'Set the grind to 7.2 in my saved recipe and brew log.',
    'I went with 7.2, update the log & recipe',
  ]) assert.deepEqual(grindRequest(text), { grind: '7.2', alsoRecipe: true }, text);
  for (const text of [
    'Update the recipe, not the log. Grind 7.2',
    'I used 7.2. Should I change the log and recipe?',
    'Set my recipe and log to grind 7.2 or 7.6',
  ]) assert.equal(grindRequest(text), null, text);
});

test('Unclear or negated grind instructions cannot turn into tasting entries', () => {
  for (const text of [
    'This cup wasn’t grind 7.2. Please update the log', 'Log my grind as 7.2 or 7.6',
    'Log this grind as 7.2 if that sounds good', 'Log the grind I didn’t use, 7.2',
    'I used grind 7.2, can you update the water to 8 in my brew log?',
    'Record my grind as 7.2, or maybe 7', 'I went one click finer than 8. Log that.',
  ]) {
    assert.equal(grindRequest(text), null, text);
    assert.equal(reviewRequest(text), null, text);
  }
  assert.equal(reviewRequest('Can u log it, sweet finish, 4/5').remainder, 'sweet finish, 4/5');
  assert.equal(reviewRequest('Log: grind 7.2, sweet chocolate').remainder, 'grind 7.2, sweet chocolate');
});

test('Review amendments are narrow, validated field changes', () => {
  assert.deepEqual(reviewCorrection('Can u change my rating to 4.5/5?'), { field: 'rating', value: 4.5 });
  assert.deepEqual(reviewCorrection('Update my review to 4.5 stars'), { field: 'rating', value: 4.5 });
  assert.deepEqual(reviewCorrection('Set my rating to 3.5 beans'), { field: 'rating', value: 3.5 });
  assert.deepEqual(reviewCorrection('Set my rating to 4.5 for that cup'), { field: 'rating', value: 4.5 });
  assert.deepEqual(reviewCorrection('Add “Lingers longer” to my review'), { field: 'notes', value: 'Lingers longer', append: true });
  assert.deepEqual(reviewCorrection('Update my aftertaste to Lemon tea'), { field: 'finish', value: 'Lemon tea', append: false });
  for (const line of ['Love it 5/5', 'Set rating to 5.5', 'Do not change rating to 3/5', 'Can I change my rating to 4?', 'Change rating to 4 and grind to 7.2'])
    assert.equal(reviewCorrection(line), null, line);
});

test('Only validated journal links survive a relaunch and only the exact preceding exchange is reusable', () => {
  const contextRef = { ...brewLaunch(event), sessionId: 'thread' };
  const match = { beanId, sessionId, date: createdAt, dose: 15, brewer: 'Kalita', name: 'Pearl', grind: '7.2' };
  const link = { tastingId: 'review1', brewMatches: [{ ...match, arbitrary: 'no' }, { ...match, sessionId: '../bad' }] };
  const priorSession = normalizeAgentSession({ contextRef, messages: [
    { role: 'user', text: 'I used 7.2', turnId: 'a', ...link },
    { role: 'assistant', text: 'Want me to log it?', turnId: 'a', ...link },
    { role: 'user', text: 'log that', turnId: 'b' },
  ] });
  const { messages } = inflateAgentSession(priorSession);
  assert.equal(messages[0].tastingId, undefined);
  assert.equal(messages[1].tastingId, 'review1');
  assert.deepEqual(messages[1].brewMatches, [{ ...match, rating: 0, repeat: false }]);
  const input = { contextRef, priorSession, replyTo: 'a', turnId: 'b' };
  assert.equal(priorJournalTurn(input).previous, 'I used 7.2');
  assert.equal(priorJournalTurn({ ...input, contextRef: { ...contextRef, sessionId: 'other' } }), null);
  assert.equal(priorJournalTurn({ ...input, replyTo: 'other' }), null);
  assert.equal(priorJournalTurn({ ...input, now: Date.now() + 60 * 60000 }), null);
});

test('every manual brewer keeps its own recipe dial until confirmed, including repeat and comparison views', () => {
  assert.equal(brewGrind(timer), null);
  for (const [device, mode, kalitaSize, v60Variant] of [
    ['kalita', 'hot', '155'], ['kalita', 'hot', '185'], ['kalita', 'iced', '155'], ['kalita', 'iced', '185'],
    ['v60', 'hot', null, 'classic'], ['v60', 'hot', null, 'switch'], ['v60', 'iced', null, 'classic'],
    ['sd1', 'hot'], ['chemex', 'hot'], ['aeropress', 'hot'], ['french-press', 'hot'],
  ]) {
    const current = { ...timer, device, mode, kalitaSize, v60Variant, plan: recipePlan(recipe) };
    assert.deepEqual(brewGrind(current), { setting: '8', basis: 'recipe' });
    assert.deepEqual(brewGrind({ ...current, actualGrind: '7.2' }), { setting: '7.2', basis: 'reported' });
    const row = { cup: cupFacts(current), coffeeId: beanId, sessionId, completed: true, slotKey: brewLaunch(current).launchItem.method };
    const old = { ...row, sessionId: 'prior', feedback: ['Juicy'], cup: cupFacts({ ...current, createdAt: createdAt - 1000, actualGrind: '7' }) };
    const invalid = [{ ...old, coffeeId: 'another' }, row, { ...old, completed: false }, { ...old, cup: cupFacts({ ...current, createdAt: createdAt + 1000 }) }];
    assert.equal(priorCupComparison(row, invalid), null);
    const comparison = priorCupComparison(row, [...invalid, old]);
    assert.equal(comparison.earlierTasting, 'Juicy');
    assert.equal(comparison.current.brewer, brewerName(current));
    assert.deepEqual(comparison.current.dial, { setting: '8', basis: 'recipe' });
    assert.deepEqual(comparison.earlier.dial, { setting: '7', basis: 'reported' });
    assert.equal(cupEvidence(row.cup, old.cup).observed.reportedGrind, null);
  }
});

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

test('an opened press or Chemex brew keeps its dial even when the bean has a saved Kalita', async () => {
  for (const device of ['chemex', 'aeropress', 'french-press']) {
    const card = { device, grinder, mode: 'hot', coffeeGrams: 15, waterGrams: 240,
      totalBrewTimeSeconds: 140, grindSize: { setting: '6.6' } };
    const cup = { ...buildTimingEvent({ ...timingContextFromRecipe({ beanId, recipe: card }),
      sessionId: 'press', createdAt: Date.now(), completionKind: 'userFinished', actualElapsedMs: 130000 }),
      plan: recipePlan(card), snapshot: JSON.stringify(card) };
    const context = { userText: 'What grind did this use?', launchCoffeeId: 'c1', __ruphusRefs: { c1: beanId },
      __ruphusLaunchContext: brewLaunch(cup), selectedBrew: { ...cupFacts(cup), coffeeRef: 'c1' },
      rotationSnapshot: { setup: { grinder }, coffees: [{ refKey: 'c1', name: bean.name }] } };
    const tools = createRuphusTools({ uid: 'owner', context, readers: {
      readCoffee: async () => bean, readRecipe: async () => [{ slotKey: 'kalita_hot', recipe }],
      readBrews: async () => includeTimerBrews(beanId, [], [cup, event], []),
    } });
    const result = await tools.call('read_coffee_evidence', { coffeeRef: 'c1' });
    assert.equal(result.method.displayName, brewerName(cup));
    assert.equal(result.selectedRecipe, null);
    assert.equal(result.recipe, undefined);
    assert.equal(result.recentBrews.length, 1);
    const [opened] = result.recentBrews;
    assert.equal(opened.selected, true);
    assert.equal(opened.planAtStart.grind, '6.6');
    assert.equal(opened.observed.reportedGrind, null);
  }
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
  assert.deepEqual(sensoryFromText('Aroma: Jasmine. I used 7.2 on my Ode.'), { aroma: 'Jasmine.', grind: '7.2' });
  assert.equal(sensoryFromText('Notes: I used 7.2 and it was sweeter.').notes, 'I used 7.2 and it was sweeter.');
  assert.equal(sensoryFromText('4.5', 'rating').rating, 4.5);
  for (const phrase of ['3.5 beans', '3½ beans', '3.5/5', 'three and a half beans', '3,5 out of five']) {
    assert.deepEqual(sensoryFromText(phrase, 'rating'), { rating: 3.5 }, phrase);
  }
  for (const phrase of ['5.5 beans', '15 beans', '3.25 beans', '3/50', '3.5 g', 'Ode 3.5', 'rating 4/10']) {
    assert.equal(sensoryFromText(phrase, 'rating').rating, undefined, phrase);
  }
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
  for (const request of ['Take me to the manual tasting form for this cup', 'Open the guided tasting for this coffee',
    'Show reviews for this cup', 'Pull up the timer for this coffee']) assert.equal(historyRequest(request), null);
  for (const raw of ['Show me a different recipe', 'How does it taste?', 'What was my last grind on the V60?',
    'Make this cup stronger', 'Make a 20g cup', 'Brew the last one at 15 g', 'Show me why the last cup tasted flat'])
    assert.equal(historyRequest(raw), null, raw);
});
