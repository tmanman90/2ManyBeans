import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRuphusTools } from '../api/_lib/ruphusTools.js';
import { buildEspressoRecipe } from '../src/lib/espressoRecipes.js';
import { controlInstructions, CONTROL_TOOL, repeatSelectedCup } from '../api/_lib/ruphusAppAction.js';
import { normalizeAgentSession, inflateAgentSession } from '../src/lib/ruphus/session.js';
import {
  APP_ACTION_CAPABILITY, APP_CONTROLS, GENERAL_ACTIONS, BAG_ACTIONS, CUP_ACTIONS, REVIEW_ACTIONS, RECIPE_ACTIONS, HISTORY_ACTIONS,
  appControl, currentBeanForControl, bagActionAllowed, bagStatusForOldControl, machineRecipeHash, grindControlVersion,
} from '../src/lib/ruphus/appActions.js';

const coffee = { id: 'secretBeanKey', name: 'Pearl', status: 'ACTIVE', jarSlot: 2, aidenRecipe: { title: 'Test', ratio: 15 } };
const target = { beanId: coffee.id, name: coffee.name, status: coffee.status, jarSlot: 2, frozen: false };
function harness({ capabilities = [APP_ACTION_CAPABILITY], binding, method, bean = coffee, setup = {}, userText = 'Open my coffee' } = {}) {
  let reads = 0;
  const tools = createRuphusTools({
    uid: 'owner',
    context: {
      __ruphusClientCapabilities: capabilities, __ruphusRefs: { c2: coffee.id },
      turnBinding: binding, methodBinding: method, userText, rotationSnapshot: { setup },
    },
    readers: { async readCoffee({ uid, coffeeId }) {
      assert.equal(uid, 'owner');
      assert.equal(coffeeId, coffee.id);
      reads++;
      return bean;
    } },
  });
  return { tools, reads: () => reads, act: (action, fields = {}) => tools.call(CONTROL_TOOL,
    { action, coffeeRef: 'c2', grind: null, method: null, ...fields }) };
}

test('only an unchanged repeat of the open cup bypasses the recipe editor', async () => {
  const selectedBrew = { coffeeRef: 'c2' };
  const offeredControl = { card: { kind: 'repeat_brew' } };
  let calls = 0;
  const tools = { names: [CONTROL_TOOL], offeredControl, call: async (name, args) => {
    assert.equal(name, CONTROL_TOOL);
    assert.deepEqual(args, { action: 'repeat_brew', coffeeRef: 'c2', method: null, grind: null });
    calls++;
    return { ok: true };
  } };
  for (const userText of ['Please repeat this cup.', 'Can we brew it again?', 'Get this exact cup ready so I can brew it again, using this log.']) {
    assert.equal((await repeatSelectedCup({ userText, selectedBrew }, tools)).appAction, offeredControl.card);
  }
  for (const userText of ['Should I repeat it?', 'Do not repeat this cup', 'Repeat with 20g', 'Make this cup brighter',
    'Repeat this brew but one click finer', 'How do I brew it again?', 'Repeat the last 155', 'Make this']) {
    assert.equal(await repeatSelectedCup({ userText, selectedBrew }, tools), null, userText);
  }
  assert.equal(await repeatSelectedCup({ userText: 'Brew it again' }, tools), null);
  assert.equal(await repeatSelectedCup({ userText: 'Brew it again', selectedBrew }, { ...tools, names: [] }), null);
  assert.equal(calls, 3);
});

test('Older clients never get an unusable control. Every current control has a closed schema', async () => {
  const old = harness({ capabilities: [] });
  assert.ok(!old.tools.names.includes(CONTROL_TOOL));
  assert.ok(!old.tools.definitions.some(d => d.name === CONTROL_TOOL));
  await assert.rejects(old.act('edit_bean'), err => err.code === 'tool_unavailable');
  const { tools, act, reads } = harness();
  const definition = tools.definitions.find(d => d.name === CONTROL_TOOL);
  assert.equal(definition.strict, true);
  assert.equal(definition.parameters.additionalProperties, false);
  const expected = [...GENERAL_ACTIONS, ...BAG_ACTIONS, ...CUP_ACTIONS, ...REVIEW_ACTIONS, ...RECIPE_ACTIONS, ...HISTORY_ACTIONS,
    'bean_details', 'edit_bean', 'guided_tasting', 'manual_tasting'].sort();
  assert.deepEqual(Object.keys(APP_CONTROLS).sort(), expected);
  assert.deepEqual(Object.keys(controlInstructions).sort(), expected);
  for (const instruction of Object.values(controlInstructions)) {
    assert.doesNotMatch(instruction, /I(?:'ve|’ve)? (?:opened|updated|logged|moved|froze|archived|saved|changed)/i);
  }
  assert.deepEqual([...definition.parameters.properties.action.enum].sort(), expected);
  for (const action of ['__proto__', 'constructor', 'delete_account', 'force_write', '../secret']) {
    assert.equal((await act(action)).ok, false);
    assert.equal(appControl({ ...target, kind: action }), null);
  }
  await assert.rejects(act('finish_bag', { uid: 'different' }));
  assert.equal(reads(), 0);
  assert.equal(tools.offeredControl, null);
});

test('Every supported control preserves its destination through a chat relaunch', async () => {
  const roundTrip = (card) => {
    const messages = [{ role: 'assistant', text: controlInstructions[card.kind], turnId: 'response', appAction: card }];
    const session = normalizeAgentSession({ contextRef: { surface: 'direct', sessionId: 'thread' }, messages });
    assert.deepEqual(inflateAgentSession(session).messages[0].appAction, card, card.kind);
  };
  for (const kind of Object.keys(APP_CONTROLS)) {
    if (CUP_ACTIONS.includes(kind) || REVIEW_ACTIONS.includes(kind) || RECIPE_ACTIONS.includes(kind)) {
      const base = { kind, ...target };
      if (CUP_ACTIONS.includes(kind)) roundTrip({ ...base, sessionId: 'cup' });
      if (REVIEW_ACTIONS.includes(kind)) roundTrip({ ...base, tastingId: 'review' });
      if (RECIPE_ACTIONS.includes(kind)) roundTrip({ ...base, slot: 'v60_hot', recipeLink: {
        coffeeId: target.beanId, slotKey: 'v60_hot', sourceHash: 'version', revisionId: null, dose: 20,
      } });
      continue;
    }
    const bean = kind === 'choose_jar' ? { ...coffee, status: 'SEALED', jarSlot: null }
      : kind === 'restore_bag' ? { ...coffee, status: 'FINISHED', jarSlot: null }
      : kind === 'thaw_bag' ? { ...coffee, frozenAt: '2026-12-01' } : coffee;
    const { tools, act } = harness({ bean });
    assert.ok((await act(kind)).ok, kind);
    const card = tools.offeredControl.card;
    assert.equal(card.kind, kind);
    assert.equal(card.beanId, GENERAL_ACTIONS.includes(kind) ? undefined : coffee.id);
    roundTrip(card);
  }
});

test('A specific tasting cannot silently open as a generic review without a cup link', async () => {
  for (const kind of ['guided_tasting', 'manual_tasting']) {
    const { tools, act } = harness({ userText: 'Take me to the manual tasting form for that cup' });
    assert.equal((await act(kind)).ok, false);
    assert.equal(tools.offeredControl, null);
  }
});

test('Controls use only the locked coffee and cannot replace each other or share internal IDs with the model', async () => {
  const { act, reads, tools } = harness({ binding: { status: 'locked', coffeeRef: 'c2' } });
  assert.equal((await act('finish_bag', { coffeeRef: 'c1' })).ok, false);
  assert.equal(reads(), 0);
  const result = await act('freeze_bag');
  assert.equal(result.ok, true);
  assert.ok(!JSON.stringify(result).includes(coffee.id));
  assert.deepEqual(tools.offeredControl.card, { kind: 'freeze_bag', ...target });
  assert.equal((await act('settings')).ok, false);
  assert.equal(tools.offeredControl.card.kind, 'freeze_bag');
  assert.equal((await harness({ binding: { status: 'ambiguous' } }).act('finish_bag')).ok, false);
  assert.equal((await harness({ bean: { ...coffee, id: 'other' } }).act('edit_bean')).ok, false);
  assert.equal((await harness().act('record_grind')).ok, false);
});

test('A card is bound to its displayed bag, jar and state. It never changes a different bag', async () => {
  const card = appControl({ ...target, kind: 'return_bag', url: '/foo', path: '../other', patch: { status: 'FINISHED' } });
  assert.deepEqual(card, { kind: 'return_bag', ...target });
  assert.equal(currentBeanForControl(card, [coffee]), coffee);
  for (const change of [{ id: 'new' }, { status: 'SEALED' }, { jarSlot: 3 }, { name: 'Elsewhere' }, { frozenAt: '2026-01-01' }]) {
    assert.equal(currentBeanForControl(card, [{ ...coffee, ...change }]), null);
  }
  for (const action of BAG_ACTIONS) assert.ok(!bagActionAllowed(action, { ...coffee, status: 'FINISHED' }));
  const archived = { ...coffee, status: 'FINISHED', jarSlot: null };
  assert.equal(bagStatusForOldControl(card, [coffee]), null);
  assert.equal(bagStatusForOldControl(card, [archived]), 'Now in Archive');
  assert.equal(bagStatusForOldControl(card, [{ ...coffee, status: 'SEALED', jarSlot: null }]), 'Now in inventory');
  assert.ok(bagActionAllowed('restore_bag', archived));
  assert.equal((await harness({ bean: archived }).act('restore_bag')).ok, true);
  assert.equal((await harness().act('restore_bag')).ok, false);
  assert.equal(bagActionAllowed('choose_jar', coffee), false);
  assert.equal(bagActionAllowed('choose_jar', { ...coffee, status: 'SEALED', frozenAt: '2026-01-01' }), false);
  assert.equal((await harness().act('thaw_bag')).ok, false);
  assert.equal((await harness().act('choose_jar')).ok, false);
});

test('An explicit request to move the known inventory bag reaches the jar picker even with a generic coffee button', async () => {
  const bean = { ...coffee, status: 'SEALED', jarSlot: null };
  for (const [userText, kind] of [
    ['Please move Pearl from inventory back into an empty jar.', 'choose_jar'],
    ['Show me Pearl. Do not move this coffee into a jar.', 'bean_details'],
    ['How do I move Pearl into a jar?', 'bean_details'],
  ]) {
    const { act, tools } = harness({ bean, userText, binding: { status: 'locked', coffeeRef: 'c2' } });
    assert.ok((await act('bean_details')).ok);
    assert.equal(tools.offeredControl.card.kind, kind);
  }
});

test('The bag in jar 2 can go back into inventory without opening the jar picker', async () => {
  const details = harness({ userText: 'Open the coffee in jar 2.' });
  assert.ok((await details.act('bean_details')).ok);
  assert.equal(details.tools.offeredControl.card.kind, 'bean_details');
  for (const action of ['return_bag', 'choose_jar', 'bean_details']) {
    const { act, tools } = harness({ userText: 'Put the bag in jar 2 back in my inventory please' });
    assert.ok((await act(action)).ok);
    assert.equal(tools.offeredControl.card.kind, 'return_bag');
  }
});

test('Espresso opens the saved setup from the sheet and rejects generated baselines and stale profiles', async () => {
  const setup = { espressoMachine: 'breville-barista-express', espressoBasket: 'stock-double-single-wall',
    espressoGrinder: 'integrated', espressoSetupConfirmed: true };
  const build = doseGrams => buildEspressoRecipe({ bean: coffee, setup, doseGrams, source: 'user_saved' }).recipe;
  const first = build(18);
  const latest = build(19);
  const bean = { ...coffee, espressoRecipe: first, espressoRecipesBySetup: { [latest.setupKey]: latest } };
  const { tools, act } = harness({ setup, bean });
  assert.ok((await act('open_recipe', { method: 'espresso' })).ok);
  const card = tools.offeredControl.card;
  assert.equal(currentBeanForControl(card, [bean], setup), bean);
  assert.equal(currentBeanForControl(card, [{ ...bean, espressoRecipesBySetup: {} }], setup), null);
  assert.equal(machineRecipeHash(coffee, 'espresso', setup), null);
  assert.equal(machineRecipeHash({ ...coffee, espressoRecipe: first }, 'espresso', { ...setup, espressoGrinder: 'external' }), null);
});

test('Recipe buttons require the right machine, current saved data and compatible view', async () => {
  const { tools, act } = harness();
  assert.equal((await act('open_timer', { method: 'aiden' })).ok, false);
  assert.equal((await act('open_recipe', { method: 'espresso' })).ok, false);
  assert.equal((await act('open_recipe', { method: 'aiden' })).ok, true);
  const card = tools.offeredControl.card;
  assert.equal(currentBeanForControl(card, [coffee]), coffee);
  assert.equal(currentBeanForControl(card, [{ ...coffee, aidenRecipe: { ratio: 14 } }]), null);
  assert.equal(machineRecipeHash(coffee, 'v60_hot'), null);
  assert.equal(appControl({ ...card, kind: 'open_timer' }), null);
  assert.equal(appControl({ ...card, machineHash: null }), null);
  assert.equal((await harness({ method: { slot: 'kalita_hot' } }).act('open_recipe', { method: 'aiden' })).ok, false);
  const timer = { ...target, kind: 'open_timer', slot: 'kalita_hot' };
  const recipeLink = { coffeeId: coffee.id, slotKey: timer.slot, sourceHash: 'hash', revisionId: 'rev', dose: 15 };
  assert.deepEqual(appControl({ ...timer, recipeLink }), { ...timer, recipeLink });
  for (const invalid of [{ coffeeId: 'other' }, { slotKey: 'v60_hot' }, { revisionId: '../bad' }, { dose: -1 }, { sourceHash: '' }])
    assert.equal(appControl({ ...timer, recipeLink: { ...recipeLink, ...invalid } }), null);
});

test('Only vetted assistant buttons survive chat reload. Invalid cup links never degrade to unlinked tastings', () => {
  for (const kind of [...CUP_ACTIONS, 'guided_tasting', 'manual_tasting']) {
    assert.equal(appControl({ ...target, kind, sessionId: '../bad' }), null);
  }
  for (const kind of REVIEW_ACTIONS) assert.equal(appControl({ ...target, kind, tastingId: 'another/path' }), null);
  const brew = { beanId: target.beanId, sessionId: 'brew', actualGrind: '7.6' };
  const grindVersion = grindControlVersion(brew, { setting: '8' });
  const appAction = { ...target, kind: 'record_grind', sessionId: 'brew', grind: '7.2', grindVersion, alsoRecipe: true };
  assert.notEqual(grindVersion, grindControlVersion(brew, { setting: '7' }));
  assert.notEqual(grindVersion, grindControlVersion({ ...brew, actualGrind: '7' }, { setting: '8' }));
  assert.equal(appControl({ ...appAction, grindVersion: 'invalid' }).grind, undefined);
  const session = normalizeAgentSession({ contextRef: { surface: 'direct', sessionId: 'thread' }, messages: [
    { role: 'user', text: 'Edit grind', turnId: 'turn', appAction, journalUndo: { kind: 'grind', until: 123 } },
    { role: 'assistant', text: 'Open this cup', turnId: 'turn', appAction: { ...appAction, patch: { status: 'FINISHED' } },
      journalUndo: { kind: 'grind', until: 123, previousGrind: '8' } },
  ] });
  const { messages } = inflateAgentSession(session);
  assert.equal(messages[0].appAction, undefined);
  assert.equal(messages[0].journalUndo, undefined);
  assert.deepEqual(messages[1].journalUndo, { kind: 'grind', until: 123 });
  assert.deepEqual(messages[1].appAction, appAction);
});
