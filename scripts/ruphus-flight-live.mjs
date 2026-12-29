// Real model, synthetic coffee and local authenticated handlers only. Run
// from the guarded and metered ruphus-barista-live harness.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { addRuphusAgentCapabilities, parseAgentFrames } from '../src/lib/ruphus/streamAgent.js';
import { normalizeRecipeEvidence } from '../src/lib/recipeEvidence.js';
import { buildExtractionIntent } from '../src/lib/extractionIntent.js';
import { generateKasuyaSwitch } from '../src/lib/v60SwitchAdapter.js';
import { recordBrew } from '../api/_lib/brewJournal.js';
import { cupFixture } from './ruphus-journal-live.mjs';

export async function threeBrews({ read, account, version }) {
  const bean = await read('jar2');
  const hybrid = generateKasuyaSwitch(buildExtractionIntent(normalizeRecipeEvidence(bean)), { dose: 15, grinder: 'fellow-ode-gen2' });
  const sessions = [];
  for (const [i, recipe] of [bean.handBrewRecipes.v60, hybrid, bean.handBrewRecipes.kalita].entries()) {
    const fixture = cupFixture(recipe, { measured: false, createdAt: Date.now() - (3 - i) * 300000, duration: [108000, 182000, 127000][i] });
    await recordBrew(getFirestore(), account, { ...fixture, clientVersion: version });
    sessions.push(fixture.event.sessionId);
  }
  return sessions;
}

export async function runFlight({ account, post, read, test, version, output, reset, verify, command }) {
  const reviews = async () => (await account.collection('tastings').get()).docs.map(doc => ({ ...doc.data(), id: doc.id }))
    .sort((a, b) => (a.flight?.label || '').localeCompare(b.flight?.label || ''));
  const contextRef = { surface: 'direct', sessionId: randomUUID() };
  let last, sent;
  const send = async body => {
    const raw = await post('/api/ruphus-agent', body);
    const frames = parseAgentFrames(raw.split('\n').filter(line => line && JSON.parse(line).type !== 'usage').join('\n'));
    return frames.at(-1);
  };
  const say = async (userText, phase, live = false) => {
    reset();
    sent = addRuphusAgentCapabilities({
      userText, turnId: randomUUID(), contextRef, replyTo: last?.turnId, clientVersion: version, timeZone: 'America/Los_Angeles',
      ...(last?.flight && last.flight.phase !== 'saved' ? { flightReply: last.turnId } : {}),
    });
    last = await send(sent);
    const calls = verify();
    output({ test: test.id, userText, answer: last?.text, calls, phase: last?.flight?.phase, cups: last?.flight?.cups });
    assert.equal(last.type, 'turn_completed');
    assert.equal(last.flight?.phase, phase);
    assert.equal(calls > 0, live);
    if (live) assert.doesNotMatch(last.text, /didn’t respond/);
    return last;
  };
  const save = async n => {
    assert.equal((await reviews()).length, 0);
    const receipt = await say('Save ' + n + (n === 1 ? ' review' : ' reviews'), 'saved');
    const rows = await reviews();
    assert.equal(rows.length, n);
    assert.deepEqual(receipt.flight.cups.map(c => c.id), rows.map(r => r.id));
    assert.equal(new Set(rows.map(t => t.flight.id)).size, 1);
    assert.equal(new Set(rows.map(t => t.id)).size, n);
    const replay = await send(sent);
    assert.deepEqual(replay.flight, receipt.flight);
    assert.deepEqual(await reviews(), rows);
    return rows;
  };
  if (test.id === 'flightmenu') {
    await say('Can you coach my tasting at Glitch? Cup A is called La Loma, B is called Alo Zero Wash and C is called La Joya.', 'taste', true);
    assert.deepEqual(last.flight.cups.map(c => c.name), ['La Loma', 'Alo Zero Wash', 'La Joya']);
    await say('A 3.5, B 4.5, C 4', 'review');
    assert.ok(last.flight.cups.every(c => !c.notes));
    await say('Ok ya can u save all three reviews for me', 'saved');
    const rows = await reviews();
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map(r => r.flight.name), ['La Loma', 'Alo Zero Wash', 'La Joya']);
    return;
  }
  if (test.id === 'flightfix') {
    await say('I’m at Glitch doing a cupping of three coffees.', 'taste');
    await say('A 4, B 3.5, C 5', 'review');
    const rows = await save(3);
    await say('Change my rating to 4', 'saved');
    assert.deepEqual(await reviews(), rows);
    await say('Actually, make cup B a 4.5', 'saved');
    assert.deepEqual(last.flight.cups.map(c => c.rating), [4, 4.5, 5]);
    const changed = await reviews();
    assert.deepEqual(changed[0], rows[0]);
    assert.deepEqual(changed[2], rows[2]);
    assert.equal(changed[1].id, rows[1].id);
    assert.equal(changed[1].rating, 4.5);
    assert.equal(last.journalUndo?.kind, 'review');
    await say('Undo my last review edit', 'saved');
    assert.deepEqual((await reviews()).map(r => r.rating), [4, 3.5, 5]);
    await account.collection('tastings').doc(rows[1].id).update({ rating: 2 });
    await say('Change B to 4', undefined);
    assert.match(last.text, /changed/);
    assert.deepEqual((await reviews()).map(r => r.rating), [4, 2, 5]);
    return;
  }
  if (test.id === 'flightmanual' || test.id === 'flightplan') {
    const planned = test.id === 'flightplan';
    await say(planned
      ? 'Let’s do a tasting between three different pour-over techniques on jar 2. I’m gonna do a V60 brew, a Switch brew and a Kalita brew.'
      : 'Let’s taste three cups of jar 2 at home without a timer.', 'taste');
    assert.ok(last.flight.cups.every(c => c.name === 'Huila La Loma' && c.linked));
    const ids = planned && await threeBrews({ account, read, version });
    if (planned) {
      assert.deepEqual(last.flight.cups.map(c => c.brewer), ['V60', 'V60 Switch', 'Kalita']);
      await say('Match brews', 'choose');
      await say('Use these brews', 'taste');
    }
    await say('A 3, B 4, C 5', 'review');
    const rows = await save(3);
    assert.ok(rows.every((r, i) => r.beanId === 'jar2' && (planned ? r.brewSessionId === ids[i] : !r.brewSessionId)));
    return;
  }
  if (['flightretry', 'flightdeleted', 'flightrecall', 'flightpause'].includes(test.id)) {
    await say('I’m at Glitch doing a cupping of three coffees.', 'taste');
    if (test.id === 'flightpause') {
      await say('Pause tasting', undefined);
      const thread = contextRef.sessionId;
      contextRef.sessionId = randomUUID();
      await say('Resume tasting', undefined);
      assert.match(last.text, /no active/);
      contextRef.sessionId = thread;
      await say('Resume tasting', 'taste');
    }
    await say('A 4, B 3.5, C 5', 'review');
    await say('Save 2 reviews', 'review');
    assert.equal((await reviews()).length, 0);
    if (test.id === 'flightretry') {
      const prior = last.turnId;
      const first = say('Save all', 'saved');
      const replay = send({ ...sent, turnId: randomUUID(), flightReply: prior, replyTo: prior });
      const results = await Promise.all([first, replay]);
      assert.equal(results[0].flight.phase, 'saved');
      assert.deepEqual(results[0].flight, results[1].flight);
      assert.equal((await reviews()).length, 3);
      return;
    }
    const rows = await save(3);
    if (test.id === 'flightpause') return;
    if (test.id === 'flightdeleted') {
      await account.collection('tastings').doc(rows[1].id).delete();
      await say('Show me my last flight', undefined);
      assert.match(last.text, /incomplete/);
      assert.equal((await reviews()).length, 2);
      return;
    }
    await say('Which one did I like best?', 'saved');
    assert.match(last.text, /5\/5 for C/);
    await account.collection('tastings').doc(rows[2].id).update({ rating: 2, notes: 'Dry as it cooled' });
    contextRef.sessionId = randomUUID();
    await say('Which one did I prefer in my last cupping at Glitch?', 'saved');
    assert.match(last.text, /4\/5 for A/);
    assert.equal(last.flight.cups[2].notes, 'Dry as it cooled');
    return;
  }
  if (test.id === 'flightnatural') {
    await say('Can you walk me through a tasting of three coffees at Glitch?', 'taste');
    await say('A smells of jasmine, B reminds me of cranberries and C is more like milk chocolate.', 'taste', true);
    await say('B is really bright but I can’t tell if that’s good or sour. Does it usually mean it’s bad?', 'taste', true);
    await say('That one is actually juicy after it cools. C is much heavier and the chocolate sticks around.', 'taste', true);
    await say('A tastes really clean. What would you compare next?', 'taste', true);
    await say('Rate cups', 'rate');
    await say('4.5/10', 'rate');
    assert.equal(last.flight.pending, 'A');
    await say('4.5 out of five', 'rate');
    await say('3.5 beans', 'rate');
    await say('skip', 'review');
    await say('Actually, make B a 4.5', 'review');
    const rows = await save(3);
    assert.deepEqual(rows.map(r => r.rating), [4.5, 4.5, undefined]);
    assert.match(rows[0].notes, /jasmine/);
    assert.match(rows[1].notes, /bright/);
    assert.match(rows[2].notes, /chocolate/);
    return;
  }
  if (test.id === 'flightcafe' || test.id === 'flightsingle' || test.id === 'flightcancel') {
    for (const bean of (await account.collection('beans').get()).docs) await bean.ref.delete();
    if (test.id === 'flightsingle') {
      await say('I’m at Glitch. Walk me through tasting one coffee.', 'taste');
      await say('It smells like honey but it is really light. Is light a bad thing?', 'taste', true);
      await say('Name A Huila La Loma', 'taste');
      await say('Rate cups', 'rate');
      await say('3.5 beans', 'review');
      const [cup] = await save(1);
      assert.equal(cup.rating, 3.5);
      assert.equal(cup.flight.name, 'Huila La Loma');
      assert.match(cup.notes, /honey/);
      return;
    }
    await say('Coach my tasting', 'where');
    await say('At a café', 'count');
    await say('3 cups', 'taste');
    if (test.id === 'flightcancel') {
      await say('Rate cups', 'rate');
      const stale = last.turnId;
      await say('Cancel tasting', undefined);
      const attempt = await send({ ...sent, replyTo: stale, flightReply: stale, turnId: randomUUID(), userText: 'Save all' });
      assert.match(attempt.text, /changed|expired/);
      assert.equal((await reviews()).length, 0);
      return;
    }
    await say('I’m at Glitch. A smells like jasmine, B is like peach and C smells like cocoa.', 'taste', true);
    await say('B feels more full and sweet but I can still taste A much longer. How do I decide?', 'taste', true);
    await say('Name A Ethiopia', 'taste');
    await say('Rate cups', 'rate');
    await say('A 4/5, B 3.5 beans, C 4.5/5', 'review');
    await say('Change B to 4 beans', 'review');
    const rows = await save(3);
    assert.deepEqual(rows.map(r => r.rating), [4, 4, 4.5]);
    assert.ok(rows.every(r => !r.beanId && !r.brewSessionId && r.flight.venue === 'Glitch'));
    assert.equal(rows[0].flight.name, 'Ethiopia');
    assert.match(rows[0].notes, /longer/);
    assert.match(rows[1].notes, /full and sweet/);
    for (const [i, note] of ['jasmine', 'peach', 'cocoa'].entries()) assert.ok(rows[i].notes.includes(note));
    assert.equal((await account.collection('beans').get()).size, 0);
    return;
  }
  const sessions = await threeBrews({ read, account, version });
  if (test.id === 'flightcontrast') {
    await say('Let’s taste the V60, Switch and Kalita brews of jar 2 together.', 'choose');
    await say('Use these brews', 'taste');
    await say('A tastes like lemon tea. B is sweeter and feels fuller. C tastes like chocolate. Why is the Switch different from the V60?', 'taste', true);
    assert.match(last.text, /valve|steep|immers|soak|pool|hold|sit|contact|percolat/i);
    await say('The V60 gets a 4, the Switch gets four and a half, and the Kalita is a three.', 'review');
    const saved = await save(3);
    assert.deepEqual(saved.map(r => r.rating), [4, 4.5, 3]);
    await say('What do these three cups tell you about my palate?', 'saved', true);
    assert.match(last.text, /sweeter|sweetness|fuller|body|weight|round/i);
    assert.deepEqual(await reviews(), saved);
    return;
  }
  if (test.id === 'flighttrial') {
    const target = { coffeeId: 'jar2', slotKey: 'kalita_hot' };
    const created = await command({ ...target, mode: 'start_attempt', actionId: randomUUID() });
    const attemptId = created.attempt.id;
    await command({ ...target, attemptId, mode: 'timer_started', actionId: randomUUID() });
    const trial = cupFixture((await read('jar2')).handBrewRecipes.kalita, { sessionId: attemptId });
    Object.assign(trial.event, { attemptId, revisionId: created.attempt.revisionId, createdAt: Date.now() });
    await post('/api/brew-history', { action: 'record', ...trial });
    await command({ ...target, attemptId, mode: 'complete_attempt', actionId: randomUUID() });
    sessions[2] = attemptId;
  }
  const home = 'Let’s do a tasting between three different pour-over techniques on jar 2, V60, Switch and Kalita.';
  if (test.id === 'flightblind') {
    await say('Let’s taste three cups blind at home', 'taste');
    const answer = await say('A is creamy, B is subtle and C is sharp. Is B just flat?', 'taste', true);
    assert.doesNotMatch(JSON.stringify(answer.flight) + answer.text, /switch|v60|kalita|glitch|huila/i);
    await say('A 4/5, B 4.5/5, C 3/5', 'reveal');
    await say('Match brews', 'choose');
    await say('Use brews 2, 1, 3', 'review');
    const rows = await save(3);
    assert.deepEqual(rows.map(r => r.brewSessionId), [sessions[1], sessions[2], sessions[0]]);
    assert.deepEqual(rows.map(r => r.rating), [4, 4.5, 3]);
    return;
  }
  const inline = test.id === 'flightinline';
  const setup = await say(inline
    ? 'Log three separate reviews for those three brews. V60 Classic 4/5, creamy and sweet. V60 Switch 3.5/5, tart apple but a dry finish. Kalita 4.5/5, subtle peach tea that lingered.'
    : home, 'choose');
  assert.deepEqual(setup.flight.proposed, [1, 2, 3]);
  assert.deepEqual(setup.flight.choices.slice(0, 3).map(c => c.brewer), ['V60', 'V60 Switch', 'Kalita Wave 155']);
  await say('Use these brews', inline ? 'review' : 'taste');
  if (test.id === 'flightstale') {
    await say('A 4/5, B 4.5/5, C 3/5', 'review');
    const other = account.collection('tastings').doc('other');
    await other.set({ beanId: 'jar2', brewSessionId: sessions[2], rating: 2 });
    const answer = await say('Save all', 'review');
    assert.match(answer.text, /Cup C already has a review/);
    assert.equal((await reviews()).length, 1);
    assert.equal((await other.get()).data().rating, 2);
    return;
  }
  if (test.id === 'flighttrial') await say('A 4, B 3.5, C 4.5', 'review');
  else if (!inline) {
    await say('A is creamy and sweet, B tastes like tart apple and C is subtle peach tea.', 'taste', true);
    await say('B has a dry finish. C is quieter. How can I tell if it’s flat or delicate?', 'taste', true);
    await say('Rate cups', 'rate');
    await say('4', 'rate');
    await say('3.5 beans', 'rate');
    await say('4.5/5', 'review');
  }
  const rows = await save(3);
  assert.deepEqual(rows.map(r => r.brewSessionId), sessions);
  assert.deepEqual(rows.map(r => r.rating), [4, 3.5, 4.5]);
  if (test.id === 'flighttrial') {
    const attempt = (await account.collection('brewAttempts').doc(sessions[2]).get()).data();
    assert.equal(attempt.status, 'tasted');
    assert.equal(attempt.tastingId, rows[2].id);
    assert.equal(rows[2].agentProvenance.snapshotHash, attempt.snapshotHash);
    return;
  }
  if (!inline) {
    assert.match(rows[1].notes, /dry finish/);
    assert.match(rows[2].notes, /quieter/);
  }
  for (const [i, note] of ['creamy', 'tart apple', 'peach tea'].entries()) {
    assert.ok(rows[i].notes.includes(note));
    assert.equal(rows[i].beanId, 'jar2');
    assert.equal(rows[i].cupContext.brewSessionId, sessions[i]);
  }
}
