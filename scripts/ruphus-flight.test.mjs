import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flightTurn } from '../api/_lib/ruphusFlight.js';
import { coachRequest } from '../api/_lib/ruphusFlightCoach.js';
import { matchBrews, readyCup } from '../api/_lib/ruphusFlightJournal.js';
import { blankCups, collectObservations, cupSections, setupWords, startsFlight } from '../api/_lib/ruphusFlightWords.js';
import { cupRating, ratingIn } from '../api/_lib/ruphusRating.js';
import { FLIGHT_CAPABILITY, flightCard, reviewCoffee, flightDetail } from '../src/lib/ruphus/tastingFlight.js';
import { restoreChatMessage } from '../src/lib/ruphus/session.js';

test('An invitation to taste routes to chat. Equipment, old flights and single journal commands retain their routes', () => {
  for (const text of [
    'Coach my tasting', 'Let’s do a tasting in chat', 'I’m at Glitch doing a cupping of three coffees',
    'Do a tasting', 'Do a comparative tasting at home', 'Let’s do a flight, I don’t have a timer',
    'Can we do a blind tasting?', 'I have a flight of 3 coffees', 'I’ve got a coffee flight here',
    'Let’s do a tasting between three different pour-over techniques. I’m gonna do a V60 brew, a Switch brew and a Kalita brew.',
    'Log three separate reviews for those three brews', 'Compare these two cups', 'Walk me through tasting this coffee at a café',
  ]) assert.equal(startsFlight(text), true, text);
  for (const text of [
    'Start guided tasting', 'Log a tasting for jar 2', 'Give this 4 beans', 'Do I need a cupping spoon?',
    'Which did I prefer in my last cupping at Glitch?', 'I have a flight to Tokyo', 'How do I compare two brews?',
    'Don’t start a flight', 'Can you compare the two recipes?', 'Show me my last flight',
  ]) assert.equal(startsFlight(text), false, text);
});

test('Cups count techniques separately from the bean, scores, time and jar number', () => {
  const home = setupWords('I’m going to do a V60, V60 Switch and Kalita Wave 155 on one coffee from jar 2');
  assert.equal(home.planned, true);
  assert.equal(home.count, 3);
  assert.deepEqual(home.methods, ['v60', 'switch', 'kalita']);
  assert.equal(home.kind, 'home');
  for (const text of ['at a coffee shop', 'a coffee flight at Glitch', 'a coffee tasting']) {
    assert.equal(setupWords(text).count, 0, text);
  }
  assert.equal(setupWords('Cupping of 3 coffees at Glitch').venue, 'Glitch');
  assert.equal(setupWords('this cup at a café').count, 1);
  for (const text of ['seven cups', 'zero cups', '10 cups', '0 cups']) assert.deepEqual(blankCups(setupWords(text).count), []);
  assert.equal(blankCups(6).at(-1).label, 'F');
});

test('Classic, Switch, Kalita and explicit cup letters map by identity, not by row order', () => {
  const cups = blankCups(3, ['switch', 'kalita', 'v60']);
  const parts = cupSections('V60 Classic 4/5, floral. V60 Switch 3.5, full. Wave 155 4.5, smooth', cups);
  assert.deepEqual(parts.map(p => p.label), ['C', 'A', 'B']);
  assert.deepEqual(cupSections('Cup B: peach. c is more cocoa, A is sweet', cups).map(p => p.label), ['B', 'C', 'A']);
  assert.equal(cupSections('V60 is lively', blankCups(2, ['v60', 'v60']))[0].label, null);
});

test('Accept exact notes with their own labels even if extraction misses a cup or supplies invented text', () => {
  const draft = { cups: blankCups(3), kind: 'cafe' };
  collectObservations(draft, 'At Glitch. A is not sweet, B is peach and C is cocoa. Is B flat?', {
    venue: 'Another café', observations: [
      { label: 'A', note: 'peach', coffee: 'Geisha' }, { label: 'B', note: 'peach' },
      { label: 'C', note: 'vanilla', rating: 5, coffee: 'B is peach' },
    ],
  });
  assert.equal(draft.venue, 'Glitch');
  assert.deepEqual(draft.cups.map(c => c.notes), ['not sweet', 'peach', 'cocoa.']);
  assert.ok(draft.cups.every(c => !c.name && !c.rating));
  draft.lastQuestion = 'Does B still feel sharp?';
  collectObservations(draft, 'That one is actually juicy now. C is heavier.', { observations: [] });
  assert.match(draft.cups[1].notes, /juicy/);
  assert.doesNotMatch(draft.cups[2].notes, /juicy/);
  assert.match(draft.cups[2].notes, /heavier/);
  collectObservations(draft, 'B feels more full and sweet but I can still taste A much longer. How do I decide?', {
    observations: [{ label: 'A', note: 'I can still taste A much longer' }],
  });
  assert.match(draft.cups[0].notes, /much longer/);
  assert.doesNotMatch(draft.cups[1].notes, /much longer/);
});

test('Keep an observation even when the same sentence asks about a flavor the user is unsure of', () => {
  for (const result of [null, { observations: [] }, { observations: [{ label: 'B', note: 'sour' }] }]) {
    const draft = { cups: blankCups(3), kind: 'cafe' };
    collectObservations(draft, 'B is really bright but I can’t tell if that’s good or sour. Does it usually mean it’s bad?', result);
    assert.deepEqual(draft.cups.map(c => c.notes), [undefined, 'really bright', undefined]);
  }
});

test('A single coffee at a café needs no explicit A, even with a follow-up question or missed extraction', () => {
  for (const result of [null, { observations: [] }, { observations: [{ label: 'A', note: 'smells like honey' }] }]) {
    const draft = { cups: blankCups(1), kind: 'cafe', lastQuestion: 'What does the aroma remind you of?' };
    collectObservations(draft, 'It smells like honey but it is really light. Is light a bad thing?', result);
    assert.match(draft.cups[0].notes, /honey/);
    assert.doesNotMatch(draft.cups[0].notes, /bad thing/);
  }
});

test('Only the user can supply a rating. Accept half beans without treating a brew setting or a question as a rating', () => {
  for (const text of ['4½', '4.5 beans', 'four and a half out of five', '4,5/5', '4.5 stars']) {
    assert.equal(ratingIn(text, true).value, 4.5, text);
  }
  for (const text of ['3.5 g', 'rating 1:15', 'rate it 3 minutes', 'rating -3', 'rating 4.5/10', '3.25', '5½', '4 seconds', '12/5', 'grind 3.5']) {
    assert.equal(ratingIn(text, true), null, text);
  }
  assert.equal(ratingIn('4'), null);
  assert.deepEqual(cupRating('Actually, make cup C a 4', true), { label: 'C', value: 4 });
  for (const text of ['A 3', 'Maybe give cup A 3', 'Don’t give B 3', 'Can you give cup B 4.5/10', 'Make C 5½']) {
    assert.equal(cupRating(text, true), null, text);
  }
  const draft = { cups: blankCups(2), phase: 'taste' };
  for (const text of ['Maybe give A 4 beans?', 'Don’t give B 3/5', 'A is delicious. B tastes bitter.']) {
    collectObservations(draft, text, { observations: [] });
    assert.ok(draft.cups.every(c => !c.rating));
  }
  assert.equal(readyCup({ skipped: true, notes: '   ' }), false);
  assert.equal(readyCup({ skipped: true, notes: 'Clean' }), true);
});

test('Blind cards, restored sessions and the live coach payload hide identities and private references', () => {
  const cup = { label: 'A', name: 'Hidden lot', beanId: 'secret-id', rating: 4, notes: 'Tea',
    link: { sessionId: 'private-session', facts: { brewer: 'V60 Switch' } } };
  const draft = { phase: 'taste', kind: 'cafe', venue: 'Hidden venue', blind: true, cups: [cup] };
  const card = flightCard(draft);
  const stored = restoreChatMessage({ role: 'assistant', id: 'msg', content: 'Taste', flight: draft });
  assert.deepEqual(stored.flight, card);
  assert.doesNotMatch(JSON.stringify(card), /secret-id|private-session|Hidden|Switch|Tea/);
  const req = coachRequest(draft, 'Is it delicate or flat?');
  assert.deepEqual(req.tools, []);
  assert.equal(req.store, false);
  assert.match(req.input[0].content, /CURATED_COFFEE/);
  assert.match(req.input[1].content, /Tea/);
  assert.match(req.input[1].content, /five seconds/);
  assert.doesNotMatch(req.input[1].content, /secret-id|private-session|Hidden|Switch/);
  assert.equal(flightCard({ phase: 'review', cups: [] }), null);
  assert.equal(flightCard({ phase: 'saved', cups: [{ id: '../bad' }] }).cups[0].id, undefined);
  assert.equal(flightCard({ phase: 'taste', cups: Array(100).fill(cup) }).cups.length, 6);
});

test('Home brew matching rejects ambiguous, duplicate, partial and reviewed selections before a database read', async () => {
  const draft = { cups: blankCups(3), choices: [{}, {}, {}, { reviewed: true }] };
  for (const order of [[], [1], [1, 2], [1, 2, 3, 4], [1, 1, 2], [0, 2, 3], [1, 2, 4], [1, 2, 8]]) {
    assert.equal(await matchBrews(null, draft, order), null);
  }
});

test('A café review stays identifiable without an inventory entry', () => {
  const flight = { kind: 'cafe', name: 'La Loma', label: 'B', count: 3, venue: 'Glitch', blind: true };
  assert.deepEqual(reviewCoffee({ flight }, []), { name: 'La Loma', roaster: 'Glitch' });
  assert.equal(flightDetail({ flight }), 'Cup B · Blind tasting');
  assert.equal(reviewCoffee({ flight: { ...flight, name: '' } }, []).name, 'Cup B');
});

// Only the draft document is faked here. The live suite exercises real
// authenticated Firestore emulator transactions and re-opens all receipts.
function chat() {
  let state;
  const ref = { collection: () => ref, doc: () => ref, get: async () => ({ data: () => structuredClone(state) }) };
  const db = { ...ref, runTransaction: fn => fn({ get: ref.get, set: (_, value) => { state = structuredClone(value); } }) };
  let turn = 0;
  return async (userText, overrides = {}) => flightTurn({
    context: { __ruphusClientCapabilities: [FLIGHT_CAPABILITY] }, contextRef: { sessionId: 'thread' },
    canWrite: true, now: 100, uid: 'owner', db, turnId: 'turn' + ++turn, userText,
    ...(state?.draft ? { replyTo: state.turnId, flightReply: state.turnId } : {}), ...overrides,
  }, async () => { throw new Error('Offline'); });
}

test('Without model access the user can label cups, give feedback, choose exact ratings and check the full draft', async () => {
  const say = chat();
  assert.equal((await say('Coach my tasting')).flight.phase, 'where');
  assert.equal((await say('At a café')).flight.phase, 'count');
  assert.equal((await say('3 cups')).flight.phase, 'taste');
  assert.match((await say('A: jasmine, B: peach, C: chocolate')).text, /didn’t respond/);
  assert.equal((await say('Rate cups')).flight.pending, 'A');
  assert.equal((await say('5.5')).flight.pending, 'A');
  assert.equal((await say('4.5')).flight.pending, 'B');
  const ambiguous = await say('a 4');
  assert.equal(ambiguous.flight.cups[0].rating, 4.5);
  assert.match(ambiguous.text, /cup A or cup B/);
  assert.equal((await say('skip')).flight.pending, 'C');
  const review = (await say('3.5 beans')).flight;
  assert.equal(review.phase, 'review');
  assert.deepEqual(review.cups.map(c => [c.notes, c.rating]), [['jasmine', 4.5], ['peach', null], ['chocolate', 3.5]]);
  assert.equal((await say('Save 2 reviews')).flight.phase, 'review');
  assert.match((await say('Cancel tasting')).text, /discarded/);
});

test('Dictated scores preserve cup identity, including the article in “B is a four”', async () => {
  for (const text of [
    'I’d give the V60 four beans, the Switch four and a half, and the Kalita a three and a half.',
    'Cup A gets a 4, cup B a 4.5, and cup C a 3.5',
    'a 4, b 4.5 and c 3.5', 'A is a 4, B is a 4.5, C is a 3.5',
    'Give the V60 4 the switch 4.5 and the Kalita 3.5',
  ]) {
    const say = chat();
    await say('Let’s do a tasting at home with the V60, Switch and Kalita, no timer');
    const { flight } = await say(text);
    assert.equal(flight.phase, 'review', text);
    assert.deepEqual(flight.cups.map(c => c.rating), [4, 4.5, 3.5], text);
    assert.ok(flight.cups.every(c => !c.notes), text);
  }
  const say = chat();
  await say('At Glitch tasting three coffees');
  const question = await say('The grinder setting for A is a 4');
  assert.ok(question.flight.cups.every(c => !c.rating));
  await say('Rate cups');
  await say('4');
  const pending = await say('I’d give it a 4.5');
  assert.deepEqual(pending.flight.cups.map(c => c.rating), [4, 4.5, null]);
});

test('A rejected long note leaves the previous note and the new turn ready for a retry', async () => {
  const say = chat();
  await say('I am at Glitch tasting one coffee');
  const full = 'x'.repeat(2398);
  await say(full);
  assert.match((await say('Very sweet')).text, /2,400/);
  const { flight } = await say('4/5', { replyTo: 'turn3', flightReply: 'turn3' });
  assert.equal(flight.phase, 'review');
  assert.equal(flight.cups[0].notes, full);
});

test('A rating without notes may be skipped only after the user adds a note', async () => {
  const say = chat();
  await say('I am at Glitch tasting one coffee');
  await say('Rate cups');
  assert.match((await say('Skip rating')).text, /one thing/);
  const { flight } = await say('Honey and a light finish');
  assert.equal(flight.phase, 'review');
  assert.equal(flight.cups[0].notes, 'Honey and a light finish');
  assert.equal(flight.cups[0].skipped, true);
});

test('Inactive clients cannot start a draft. Wrong-thread, expired and stale replies cannot save or replace a draft', async () => {
  const say = chat();
  assert.equal(await say('Coach my tasting', { context: {} }), null);
  assert.match((await say('Coach my tasting', { canWrite: false })).text, /isn’t available/);
  await say('Let’s do a blind tasting');
  await say('At home, no timer');
  assert.equal((await say('2 cups')).flight.blind, true);
  for (const overrides of [{ replyTo: 'old' }, { contextRef: { sessionId: 'other' } }, { now: 86400101 }]) {
    assert.match((await say('Save all', overrides)).text, /changed or expired/);
  }
  assert.equal((await say('Resume tasting')).flight.phase, 'taste');
});
