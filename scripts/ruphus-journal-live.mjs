// Synthetic account only. The parent harness supplies a live, metered model
// and authenticated endpoints backed by the two local Firebase emulators.
import assert from 'node:assert/strict';
import { purgeDeletedBeanBrews, readBrew, recordBrew, setBrewGrind } from '../api/_lib/brewJournal.js';
import { randomUUID } from 'node:crypto';
import { addRuphusAgentCapabilities, parseAgentFrames } from '../src/lib/ruphus/streamAgent.js';
import { buildTimingEvent, timingContextFromRecipe } from '../src/lib/brewTimingMemory.js';
import { manualSourceRecipeView } from '../src/lib/manualSourceRecipeView.js';
import { brewLaunch, recipeWithGrind } from '../src/lib/brewJournal.js';

export function cupFixture(saved, options = {}) {
  const { sessionId = randomUUID(), createdAt = Date.now(), duration = 130000, grind = '8', measured = true } = options;
  const recipe = manualSourceRecipeView(recipeWithGrind(saved, grind, 'fellow-ode-gen2'), { roastLevel: 'Light' });
  const actuals = [[0,0],[10,41],[37,41],[54,143],[82,143],[97,241],[130,241]];
  const scaleSummary = {
    protocol: 'fake', model: 'Pearl', finalWaterG: 241, ratio: 241/15, firstWaterAtMs: createdAt,
    avgFlowGps: 5.3, peakFlowGps: 9.6, bloomSec: 37, perStep: [
      { targetG: 40, actualG: 41, dueSec: 0, reachedAtSec: 10 },
      { targetG: 140, actualG: 143, dueSec: 35, reachedAtSec: 54 },
      { targetG: 240, actualG: 241, dueSec: 80, reachedAtSec: 97 },
    ],
    curve: Array.from({ length: 131 }, (_, sec) => {
      const i = Math.max(1, actuals.findIndex(([end]) => end >= sec));
      const [from, base] = actuals[i-1];
      const [to, final] = actuals[i];
      return base + (final-base) * (sec-from) / (to-from);
    }),
  };
  const event = buildTimingEvent({ ...timingContextFromRecipe({ beanId: 'jar2', recipe }), createdAt,
    completionKind: 'userFinished', actualElapsedMs: duration, sessionId,
    sourceEvents: { 'first-water': createdAt, 'extraction:complete': createdAt + duration },
    sourceCorrections: [], ...(measured ? { scaleSummary } : {}) });
  assert.ok(event);
  return { recipe, event };
}

export async function runJournal({ account, post, read, command, test, version, output, reset, verify }) {
  const base = (await read('jar2')).handBrewRecipes.kalita;
  const yesterday = cupFixture(base, { createdAt: Date.now() - 86400000 });
  const today = cupFixture(base, { measured: false, duration: 121000, grind: '7.6' });
  const journal = async (action, fields = {}) => JSON.parse(await post('/api/brew-history', { action, ...fields }));
  await journal('record', yesterday);
  assert.equal((await journal('record', yesterday)).replay, true);
  await journal('record', today);
  const history = await journal('list');
  assert.deepEqual(history.entries.map(item => item.sessionId), [today.event.sessionId, yesterday.event.sessionId]);
  let contextRef, replyTo;
  const launch = fixture => {
    const sessionId = randomUUID();
    replyTo = null;
    contextRef = fixture ? { ...brewLaunch(fixture.event), sessionId } : { surface: 'direct', sessionId };
  };
  const say = async (userText, live = false) => {
    reset();
    const turnId = replyTo ? randomUUID() : contextRef.sessionId;
    const raw = await post('/api/ruphus-agent', addRuphusAgentCapabilities({
      userText, turnId, replyTo, contextRef, clientVersion: version, timeZone: 'America/Los_Angeles',
    }));
    const frames = parseAgentFrames(raw.split('\n').filter(line => line && JSON.parse(line).type !== 'usage').join('\n'));
    const end = frames.at(-1);
    const calls = verify();
    output({ test: test.id, userText, answer: end?.text, calls, cards: frames.filter(f => f.type === 'artifact_ready').map(f => f.artifact?.type), saved: Boolean(end.tastingId), status: end.type,
      tools: frames.filter(f => f.type === 'tool_started').map(f => f.name || f.toolName) });
    assert.equal(end.type, 'turn_completed');
    assert.equal(calls > 0, live);
    replyTo = turnId;
    return { ...end, cards: frames.filter(f => f.type === 'artifact_ready').map(f => f.artifact) };
  };
  const reviews = async () => (await account.collection('tastings').get()).docs.map(doc => doc.data());
  const get = sessionId => journal('get', { beanId: 'jar2', sessionId });
  launch(yesterday);
  if (test.id === 'retention') {
    const oldCup = cupFixture(base, { createdAt: Date.now() - 8 * 86400000 });
    const bean = account.collection('beans').doc('jar2');
    await bean.update({ handBrewTimingMemory: [oldCup.event] });
    assert.equal((await get(oldCup.event.sessionId)).brew.actualElapsedMs, 130000);
    for (let n = 1; n <= 26; n++) await journal('record', cupFixture(base, { createdAt: Date.now() - n * 1000 }));
    const cache = (await read('jar2')).handBrewTimingMemory;
    assert.equal(cache.length, 24);
    assert.ok(cache.every(row => row.sessionId !== oldCup.event.sessionId));
    assert.equal((await get(oldCup.event.sessionId)).brew.scaleSummary.finalWaterG, 241);
    const id = randomUUID();
    await account.collection('brewAttempts').doc(id).set({ id, ownerId: account.id, coffeeId: 'jar2', slotKey: 'kalita_hot',
      completedAt: new Date(Date.now() - 7 * 86400000).toISOString(), status: 'completed', snapshot: JSON.parse(JSON.stringify(yesterday.recipe)) });
    const trial = await get(id);
    assert.equal(trial.brew.actualElapsedMs, null);
    assert.equal(trial.recipe.waterGrams, 240);
    assert.equal((await journal('list')).entries.length, 30);
    const batch = account.firestore.batch();
    for (let i = 0; i < 70; i++) {
      const sessionId = randomUUID();
      batch.create(account.collection('brewHistory').doc(sessionId), { ...today.event, sessionId });
    }
    await batch.commit();
    const page = await journal('list');
    assert.ok(page.cursor);
    const more = await journal('list', { cursor: page.cursor });
    assert.equal(more.cursor, null);
    assert.equal(new Set([...page.entries, ...more.entries].map(e => e.sessionId)).size, 100);
    const db = account.firestore;
    const conflict = code => err => err.status === code;
    await assert.rejects(() => readBrew(account, 'jar1', today.event.sessionId), conflict(404));
    await assert.rejects(() => readBrew(account, 'jar2', '../invalid-id'), conflict(400));
    await assert.rejects(() => readBrew(account.parent.doc(randomUUID()), 'jar2', today.event.sessionId), conflict(404));
    await assert.rejects(() => recordBrew(db, account, { ...today, recipe: { ...today.recipe, coffeeGrams: 10, userCoffeeGrams: 10 } }), conflict(400));
    const change = { beanId: 'jar2', sessionId: yesterday.event.sessionId, grind: '7.6' };
    await setBrewGrind(db, account, change);
    await setBrewGrind(db, account, change);
    await assert.rejects(() => setBrewGrind(db, account, { ...change, grind: '7.2' }), conflict(409));
    await assert.rejects(() => purgeDeletedBeanBrews(db, account, 'jar2'), conflict(409));
    for (let index = 0; index < 3; index++) await journal('record', cupFixture(base));
    await bean.delete();
    const result = await journal('purge', { beanId: 'jar2' });
    assert.equal(result.removed, 102);
    assert.equal((await account.collection('brewHistory').get()).size, 0);
    output({ test: test.id, cache: cache.length, unique: 100, ownerGuard: true, conflict: true, cleaned: result.removed });
    return;
  }
  if (test.id === 'latestreview') {
    launch(null);
    await say('Log a short review for my last brew for jar 2. Sweet and floral. 4/5.');
    const [latest] = await reviews();
    assert.equal(latest.brewSessionId, today.event.sessionId);
    assert.equal(latest.notes, 'Sweet and floral.');
    return;
  }
  if (test.id === 'trialreview') {
    const target = { coffeeId: 'jar2', slotKey: 'kalita_hot' };
    const created = await command({ ...target, mode: 'start_attempt', actionId: randomUUID() });
    const attemptId = created.attempt.id;
    await command({ ...target, attemptId, mode: 'timer_started', actionId: randomUUID() });
    const trial = cupFixture(base, { sessionId: attemptId });
    Object.assign(trial.event, { attemptId, revisionId: created.attempt.revisionId });
    await journal('record', trial);
    await command({ ...target, attemptId, mode: 'complete_attempt', actionId: randomUUID() });
    launch(trial);
    const saved = await say('Log this cup. Sweet cocoa and dried fruit. 4/5.');
    assert.ok(saved.tastingId);
    const attempt = (await account.collection('brewAttempts').doc(attemptId).get()).data();
    assert.equal(attempt.status, 'tasted');
    assert.equal(attempt.tastingId, saved.tastingId);
    const [review] = await reviews();
    assert.equal(review.attemptId, attemptId);
    assert.equal(review.agentProvenance.snapshotHash, attempt.snapshotHash);
    assert.equal(review.brewSessionId, attemptId);
    return;
  }
  if (test.id === 'archivedcup') {
    await account.collection('beans').doc('jar2').update({ status: 'FINISHED', jarSlot: null });
    const saved = await say('Log a review. Excellent chocolate finish. 4/5.');
    assert.ok(saved.tastingId);
    assert.equal((await reviews())[0].brewSessionId, yesterday.event.sessionId);
    const answer = await say('How much did I pour in this cup and when did it finish?', true);
    assert.match(answer.text, /241/);
    assert.match(answer.text, /2:10|130 seconds/);
    return;
  }
  if (test.id === 'selectedbefore') {
    const previous = cupFixture(base, { createdAt: Date.now() - 2 * 86400000, measured: false, duration: 102000 });
    await journal('record', previous);
    await account.collection('tastings').doc('comparison').set({
      beanId: 'jar2', brewSessionId: previous.event.sessionId, notes: 'Short finish. Too lemony.', rating: 2,
      date: new Date(previous.event.createdAt).toISOString().slice(0,10),
    });
    for (let i = 1; i <= 6; i++) await journal('record', cupFixture(base, { createdAt: Date.now() - i * 1000, duration: 132000 }));
    const next = await say('Compare this cup to the preceding one on the same brewer. What were the two brew times?', true);
    assert.match(next.text, /2:10|130 seconds/);
    assert.match(next.text, /1:42|102 seconds/);
    return;
  }
  if (test.id === 'switchcup') {
    const { generateKasuyaSwitch } = await import('../src/lib/v60SwitchAdapter.js');
    const recipe = generateKasuyaSwitch({}, { dose: 20, grinder: 'fellow-ode-gen2' });
    const event = buildTimingEvent({ ...timingContextFromRecipe({ beanId: 'jar2', recipe }), createdAt: Date.now(),
      completionKind: 'userFinished', actualElapsedMs: 157000, sessionId: randomUUID() });
    assert.ok(event);
    await journal('record', { event, recipe });
    launch({ event });
    const saved = await say('Log this one. Sweet, smooth and long. 4/5.');
    assert.ok(saved.tastingId);
    const response = await say('Which brewer did I use for this cup, and what time did I finish?', true);
    assert.match(response.text, /Switch/i);
    assert.match(response.text, /2:37|157 seconds/);
    return;
  }
  if (test.id === 'fullinline') {
    const result = await say('Log a full review for this cup. Aroma: Jasmine. First sip: Juicy. Acidity: Lemon. Sweetness: Honey. Body: Silky. Finish: Tea. Next time: Keep grind. Rating: 4/5.');
    assert.ok(result.tastingId);
    const [saved] = await reviews();
    assert.equal(saved.reviewType, 'full');
    assert.equal(saved.brewSessionId, yesterday.event.sessionId);
    assert.match(saved.aroma, /Jasmine/);
    assert.match(saved.finish, /Tea/);
    assert.equal(saved.rating, 4);
    return;
  }
  if (test.id === 'directfull') {
    launch(null);
    const first = await say('Can you log a full review for jar 2?');
    assert.match(first.text, /smell/);
    await say('Coffee blossom.');
    await say('Tropical fruit.');
    await say('skip');
    const saved = await say('Save now');
    assert.ok(saved.tastingId);
    const [row] = await reviews();
    assert.equal(row.reviewType, 'full');
    assert.equal(row.aroma, 'Coffee blossom.');
    assert.equal(row.firstSip, 'Tropical fruit.');
    assert.equal(row.beanId, 'jar2');
    assert.equal(row.brewSessionId, undefined);
    assert.ok(!row.acidity && !row.rating);
    return;
  }
  if (test.id === 'oldreview') {
    const old = cupFixture(base, { createdAt: Date.now() - 110 * 86400000 });
    await journal('record', old);
    launch(old);
    const saved = await say('Log this cup. I loved the fresh apricot finish, 5/5.');
    assert.ok(saved.tastingId);
    await account.collection('chatSessions').doc('active').delete();
    launch(old);
    const response = await say('What were my tasting notes for this exact cup?', true);
    assert.match(response.text, /apricot/i);
    assert.equal((await reviews()).length, 1);
    return;
  }
  if (test.id === 'clarifyreview') {
    launch(null);
    const question = await say('Log a review. Sweet, long chocolate finish. 4/5.');
    assert.match(question.text, /which coffee/i);
    assert.equal((await reviews()).length, 0);
    await say('Jar 2');
    const [saved] = await reviews();
    assert.equal(saved.beanId, 'jar2');
    assert.match(saved.notes, /chocolate/);
    return;
  }
  if (test.id === 'revisit') {
    await say('Log this one. Sweet cocoa, just a little flat. 4/5. Used 7.6 instead of 8.');
    await account.collection('chatSessions').doc('active').delete();
    launch(today);
    const next = await say('This one’s better but still a little flat.', true);
    assert.ok(!next.tastingId);
    assert.match(next.text, /yesterday|last (?:time|cup|brew)|before|earlier|7\.6|2:10|2:01|130[ -]sec|121[ -]sec|(?:nine|9)[ -]sec|cocoa/i);
    const follow = await say('More sweet than sour. Maybe a little watery. I want the finish to last longer.', true);
    assert.ok(!follow.tastingId);
    const changed = await say('Can you make that change for the next cup? Show me the card.', true);
    assert.deepEqual(changed.cards.map(c => c.type), ['recipe_proposal']);
    assert.equal((await reviews()).length, 1);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return;
  }
  if (test.id === 'directreview') {
    launch(null);
    await say('Log a short review for jar 2. Lovely cocoa sweetness. 4/5.');
    const all = await reviews();
    assert.equal(all.length, 1);
    assert.equal(all[0].beanId, 'jar2');
    assert.equal(all[0].notes, 'Lovely cocoa sweetness.');
    assert.equal(all[0].rating, 4);
    assert.equal(all[0].brewSessionId, undefined);
    return;
  }
  if (test.id === 'brewlookup') {
    await say('Log this one. Sweet and balanced, 4/5. Used 7.6 instead of 8.');
    launch(null);
    const match = await say('Recreate my best brew for jar 2.');
    assert.equal(match.brewMatches[0].sessionId, yesterday.event.sessionId);
    assert.equal(match.brewMatches[0].grind, '7.6');
    const latest = await say('Show me my latest Kalita brew for jar 2.');
    assert.equal(latest.brewMatches[0].sessionId, today.event.sessionId);
    assert.equal((await reviews()).length, 1);
    launch(today);
    await say('Log a review. Equally sweet. 4/5.');
    const tie = await say('Recreate my best one.');
    assert.equal(tie.brewMatches.length, 2);
    return;
  }
  if (test.id === 'review') {
    await say('Log this one. Really sweet, some chocolate, slightly flat. 4/5. Used 7.6 instead of 8.');
    assert.equal((await get(yesterday.event.sessionId)).brew.actualGrind, '7.6');
    assert.equal((await get(today.event.sessionId)).brew.actualGrind, undefined);
    assert.equal((await reviews())[0].rating, 4);
    await say('Log that');
    assert.equal((await reviews()).length, 1);
    launch(today);
    await say('Let’s do a full review for this cup.');
    await say('cancel');
    assert.equal((await reviews()).length, 1);
    await say('Let’s do a full review for this cup.');
    for (const detail of ['Jasmine', 'Round and sweet', 'Gentle citrus', 'Honey', 'Silky', 'Long and floral', 'Same grind', '4']) await say(detail);
    const all = await reviews();
    assert.equal(all.length, 2);
    const record = all.find(row => row.brewSessionId === today.event.sessionId);
    assert.equal(record.aroma, 'Jasmine');
    assert.equal(record.finish, 'Long and floral');
    assert.equal(record.changeTomorrow, 'Same grind');
    assert.equal(record.rating, 4);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return;
  }
  if (test.id === 'tomorrow') {
    await say('Log this one. Chocolate, sweet but flat. 4/5. Used 7.6 instead of 8.');
    await account.collection('chatSessions').doc('active').delete();
    launch(today);
    const next = await say('Better today but still a little flat. What did I actually brew yesterday, and what changed today?', true);
    assert.match(next.text, /7\.6/);
    assert.match(next.text, /2:10|130[ -]sec/i);
    assert.match(next.text, /2:01|121[ -]sec/i);
    assert.match(next.text, /un(?:logged|known|recorded|confirmed)|missing|can[’']t|cannot|no (?:actual|measured|reported)|\b(?:didn[’']t|don[’']t|not|isn[’']t|wasn[’']t|aren[’']t|weren[’']t|only|without)\b/i);
    assert.doesNotMatch(next.text, /\b(?:grind|dial|water)\s+(?:was |is |moved |went |stayed |ran )+(?:essentially )?(?:the same|unchanged|finer|coarser)/i);
    assert.equal((await reviews()).length, 1);
    return;
  }
  const selected = await say('How much water did I actually pour in this cup, and when did I hit my last pour target?', true);
  assert.match(selected.text, /241/);
  assert.match(selected.text, /1:37|97[ -]sec/);
  assert.equal((await reviews()).length, 0);
  await say('I lifted at 2:10. This was sweet with chocolate, but a little flat. I used 7.6 instead of 8.', true);
  assert.equal((await reviews()).length, 0);
  await say('Log that as a short review.');
  const all = await reviews();
  assert.equal(all.length, 1);
  assert.equal(all[0].brewSessionId, yesterday.event.sessionId);
  assert.match(all[0].notes, /chocolate/);
  const { brew } = await get(yesterday.event.sessionId);
  assert.equal(brew.actualGrind, '7.6');
  assert.equal(brew.plan.grind, '8');
  assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
}
