// Agent tools for the Suprima SD1. Before the slot registry, an unknown slot
// fell through to V60 in generatedFirstRecipe (a V60 starter), in
// techniqueDraftRecipe (a V60 02 placeholder) and in the tool schemas.
// The SD1 slot is offered only to an app bundle that declares the sd1_hot
// capability and only when the request carries an SD1 signal.
import assert from 'node:assert/strict';
import test from 'node:test';

import { createRuphusTools } from '../api/_lib/ruphusTools.js';
import { agentSlotsForContext } from '../api/_lib/ruphusAgentSlots.js';
import { buildOpenAIRequest } from '../api/_lib/ruphusProviders/openai.js';
import { RUPHUS_GPT6_LUNA_PROMPT, RUPHUS_GPT6_LUNA_SD1_ADDENDUM } from '../api/_lib/ruphusPromptGpt6Luna.js';
import { agentSlotKeys } from '../src/lib/brewSlots.js';
import { absentRecipeSourceHash } from '../src/lib/ruphus/recipeSourceState.js';
import { explicitMethodFromText, resolveMethod } from '../src/lib/ruphus/methodResolver.js';
import { addRuphusAgentCapabilities } from '../src/lib/ruphus/streamAgent.js';
import { generateSd1Recipe } from '../src/lib/sd1Generation.js';
import { generateKalitaRecipe } from '../src/lib/kalitaAdapter.js';

const LEGACY_SLOTS = ['aiden', 'v60_hot', 'v60_iced', 'kalita_hot', 'kalita_iced', 'espresso'];
const mameyaCoffee = { refKey: 'c1', name: 'Koffee Mameya Ethiopia', roaster: 'Koffee Mameya', process: 'washed', roastLevel: 'light', recipes: [] };

function harness({ userText, defaultMethod = 'sd1_hot', recipe = { code: 'recipe_missing' }, kalita = null, capabilities = ['technique_experiment_v1', 'sd1_hot'], coffees = [mameyaCoffee] } = {}) {
  const reads = [];
  const context = {
    userText, sessionId: 'sd1-agent', conversation: [],
    rotationSnapshot: { refs: { c1: 'coffee-1' }, coffees, setup: { grinder: 'fellow-ode-gen2', defaultMethod } },
    proposalState: { target: null },
    __ruphusPriorProposals: [],
    __ruphusClientCapabilities: capabilities,
  };
  const tools = createRuphusTools({ uid: 'owner', context, readers: {
    readRecipe: async ({ slotKey }) => {
      reads.push(slotKey);
      if (slotKey === 'sd1_hot') return recipe;
      if (slotKey === 'kalita_hot' && kalita) return kalita;
      return { code: 'recipe_missing' };
    },
    readCoffee: async () => ({ id: 'coffee-1', ...mameyaCoffee }),
  } });
  return { tools, context, reads };
}

const enumFor = (tools, name) => {
  const definition = tools.definitions.find((item) => item.name === name);
  const slot = definition.parameters.properties.slot;
  return slot.enum || slot.anyOf?.[0]?.enum;
};
const propose = (tools, args) => tools.call('propose_recipe_change', { coffeeRef: 'c1', slot: 'sd1_hot', intent: 'recipe_preview', baseline: null, change: null, servingDoseGrams: null, aidenProfile: null, experiment: null, explanation: null, ...args });

test('tool slot enums include sd1_hot only for a capable app with an SD1 signal', () => {
  const sd1Owner = harness({ userText: 'hi' }).tools;
  const v60Owner = harness({ userText: 'hi', defaultMethod: 'v60_hot' }).tools;
  const oldBundle = harness({ userText: 'brew it on my SD1', capabilities: ['technique_experiment_v1'] }).tools;
  for (const name of ['read_coffee_evidence', 'read_recipe', 'propose_recipe_change', 'review_trial_recipe']) {
    assert.ok(enumFor(sd1Owner, name).includes('sd1_hot'), name);
    assert.deepEqual(enumFor(v60Owner, name), LEGACY_SLOTS, name);
    assert.deepEqual(enumFor(oldBundle, name), LEGACY_SLOTS, `${name}: an old bundle never sees sd1_hot`);
  }
  assert.deepEqual(enumFor(sd1Owner, 'read_technique_options'), ['v60_hot', 'kalita_hot', 'sd1_hot']);
  assert.deepEqual(enumFor(v60Owner, 'read_technique_options'), ['v60_hot', 'kalita_hot']);
});

test('an Aiden owner brewing the SD1 from the brew menu still reaches sd1_hot', () => {
  const signals = [
    harness({ userText: 'Use the Mameya recipe for my SD1', defaultMethod: 'aiden' }).context,
    harness({ userText: 'make me a Suprima recipe', defaultMethod: 'aiden' }).context,
    harness({ userText: 'it tasted flat', defaultMethod: 'aiden', coffees: [{ ...mameyaCoffee, recipes: ['sd1_hot'] }] }).context,
    { ...harness({ userText: 'it tasted flat', defaultMethod: 'aiden' }).context, methodBinding: { status: 'locked', slot: 'sd1_hot' } },
  ];
  const withSd1Recipe = harness({ userText: 'it tasted flat', defaultMethod: 'aiden' }).context;
  Object.defineProperty(withSd1Recipe, '__ruphusSd1Recipes', { value: true });
  signals.push(withSd1Recipe);
  for (const context of signals) assert.ok(agentSlotsForContext(context).includes('sd1_hot'), context.userText);
  assert.equal(agentSlotsForContext(harness({ userText: 'it tasted flat', defaultMethod: 'aiden' }).context).includes('sd1_hot'), false, 'no SD1 signal');
  assert.deepEqual(addRuphusAgentCapabilities({}).commandCapabilities, ['technique_experiment_v1', 'sd1_hot', 'app_controls_v1', 'tasting_flight_v1']);
});

test('a request without the SD1 capability cannot reach the SD1 slot', async () => {
  const { tools, reads } = harness({ userText: 'SD1 options', capabilities: [] });
  const result = await tools.call('read_technique_options', { coffeeRef: 'c1', slot: 'sd1_hot', intent: 'recipe_preview' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'unsupported_brewer');
  assert.deepEqual(reads, []);
});

test('read_technique_options lists the SD1 shop recipes, Mameya first, for an SD1 owner', async () => {
  const { tools, context } = harness({ userText: 'Give me a Mameya recipe for my SD1' });
  const result = await tools.call('read_technique_options', { coffeeRef: 'c1', slot: 'sd1_hot', intent: 'recipe_preview' });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.actionable, true);
  assert.deepEqual(result.options.map((option) => option.sourceId), ['mameya-sd1-kakeru-10', 'thecoffeeshop-sd1-10']);
  assert.equal(result.current.configuration.device, 'sd1');
  assert.equal(context.proposalState.techniqueReady.slot, 'sd1_hot');
  const proposed = await propose(tools, { experiment: { kind: 'manual_source_technique', techniqueId: result.options[0].id, familyId: null, sourceId: null } });
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  assert.equal(proposed.artifact.slotKey, 'sd1_hot');
  assert.equal(proposed.artifact.after.device, 'sd1');
  assert.equal(proposed.artifact.after.sourceProjection.sourceId, 'mameya-sd1-kakeru-10');
  assert.equal(proposed.artifact.after.coffeeGrams, 10);
});

test('naming a shop or the Suprima asks for options, not an earlier card', async () => {
  for (const userText of ['Use the Mameya recipe for my SD1', 'make me a Suprima recipe', 'try the Mameya technique on the SD1', 'brew the Mameya one']) {
    const result = await harness({ userText }).tools.call('read_technique_options', { coffeeRef: 'c1', slot: 'sd1_hot', intent: 'recipe_preview' });
    assert.equal(result.ok, true, `${userText}: ${JSON.stringify(result)}`);
    assert.equal(result.actionable, true, userText);
    assert.ok(result.options.length >= 2, userText);
  }
  const kalita = generateKalitaRecipe({}, { size: '155', dose: 15 });
  for (const userText of ['try the Glitch recipe', 'use the Glitch technique', 'make the Mameya recipe']) {
    const result = await harness({ userText, defaultMethod: 'kalita_hot', kalita }).tools.call('read_technique_options', { coffeeRef: 'c1', slot: 'kalita_hot', intent: 'recipe_preview' });
    assert.equal(result.ok, true, `${userText}: ${JSON.stringify(result)}`);
    assert.ok(result.options.filter((option) => option.executable).length > 0, userText);
  }
});

test('a first SD1 recipe is the Koffee Mameya source projection, not a V60 starter', async () => {
  const { tools, context } = harness({ userText: 'Make me a recipe for this on my SD1' });
  const read = await tools.call('read_recipe', { coffeeRef: 'c1', slot: 'sd1_hot' });
  assert.equal(read.sourceState, 'absent');
  assert.equal(read.displayName, 'Suprima SD1');
  assert.deepEqual(read.creation.allowedControls, ['dose']);
  assert.deepEqual(read.creation.configurations[0].bounds.doseGrams, [10, 22]);
  const proposed = await propose(tools, {});
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  const after = proposed.artifact.after;
  assert.equal(after.method, 'sd1');
  assert.equal(after.device, 'sd1');
  assert.equal(Object.hasOwn(after, 'v60Size'), false);
  assert.equal(after.sourceProjection.sourceId, 'mameya-sd1-kakeru-10');
  assert.deepEqual(after.stages, generateSd1Recipe({ dose: 10, grinder: 'fellow-ode-gen2' }).stages);
  assert.equal(proposed.artifact.sourceState, 'absent');
  assert.equal(context.__ruphusResolvedTargets.get('c1:sd1_hot').sourceHash, absentRecipeSourceHash('sd1_hot'));
  // Only its dose moves on a first SD1 recipe.
  const { tools: ratioTools } = harness({ userText: 'Make me an SD1 recipe at 1:15' });
  await ratioTools.call('read_recipe', { coffeeRef: 'c1', slot: 'sd1_hot' });
  const ratio = await propose(ratioTools, { change: { control: 'ratio', value: 15 } });
  assert.equal(ratio.ok, false);
  assert.equal(ratio.code, 'unsupported_first_recipe_control');
});

test('a finer grind on a saved SD1 recipe moves from the app estimate', async () => {
  const saved = generateSd1Recipe({ dose: 10, grinder: 'fellow-ode-gen2' });
  const { tools } = harness({ userText: 'it tasted thin, go one click finer', recipe: saved });
  const read = await tools.call('read_recipe', { coffeeRef: 'c1', slot: 'sd1_hot' });
  const finer = read.grinderGuidance?.oneClickFiner;
  assert.ok(finer != null, `an Ode click finer is offered: ${JSON.stringify(read.grinderGuidance)}`);
  const proposed = await propose(tools, { baseline: 'saved_recipe', change: { control: 'grind', value: finer } });
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  assert.ok(proposed.artifact.after.grindSize.microns < saved.grindSize.microns, 'finer than before');
  assert.equal(String(proposed.artifact.after.grindSize.setting), String(finer));
  assert.equal(proposed.artifact.after.grindSize.description, 'Medium-fine');
  assert.match(JSON.stringify(proposed.artifact.after.sourceProjection.adaptation.changes), /app's SD1 estimate/);
});

test('the agent names the SD1 and keeps it hot only', () => {
  assert.equal(explicitMethodFromText('brew it on my Suprima'), 'sd1_hot');
  assert.equal(explicitMethodFromText('my SD1 tasted flat'), 'sd1_hot');
  assert.equal(explicitMethodFromText('an iced SD1'), null);
  const now = Date.parse('2026-12-10T12:00:00Z');
  const cold = { userText: 'it went cold and tasted flat', now };
  assert.equal(resolveMethod({ ...cold, defaultMethod: 'sd1_hot', attempts: [{ slotKey: 'sd1_hot', createdAt: '2026-12-09T08:00:00Z' }] }).slot, 'sd1_hot');
  assert.equal(resolveMethod({ ...cold, recipes: ['sd1_hot'] }).slot, 'sd1_hot');
  assert.equal(resolveMethod({ ...cold, launchMethod: 'sd1_hot' }).slot, 'sd1_hot');
  assert.equal(resolveMethod({ ...cold, defaultMethod: 'kalita_hot', attempts: [{ slotKey: 'kalita_hot', createdAt: '2026-12-09T08:00:00Z' }] }).slot, 'kalita_iced');
});

test('the SD1 prompt lines reach only an SD1 request; everyone else gets the measured request', () => {
  const tools = [{ type: 'function', name: 'read_technique_options', description: 'old', strict: true, parameters: { type: 'object', properties: {} } }];
  const plain = buildOpenAIRequest({ instructions: '', input: [], tools, maxOutputTokens: 10 });
  assert.equal(plain.instructions, RUPHUS_GPT6_LUNA_PROMPT);
  assert.equal(plain.tools[0].description.includes('sd1_hot'), false);
  assert.deepEqual(plain.text.format.schema.properties.slot.anyOf[0].enum, LEGACY_SLOTS);
  const sd1 = buildOpenAIRequest({ instructions: '', input: [], tools, maxOutputTokens: 10, slotKeys: agentSlotKeys(['sd1_hot']) });
  assert.equal(sd1.instructions, `${RUPHUS_GPT6_LUNA_PROMPT}\n\n${RUPHUS_GPT6_LUNA_SD1_ADDENDUM}`);
  assert.match(sd1.tools[0].description, /sd1_hot/);
  assert.ok(sd1.text.format.schema.properties.slot.anyOf[0].enum.includes('sd1_hot'));
  assert.deepEqual(agentSlotKeys(), LEGACY_SLOTS);
});

test('refusals mention the SD1 only to an SD1 request', async () => {
  const plain = await harness({ userText: 'explain techniques', defaultMethod: 'v60_hot', capabilities: [] }).tools.call('read_technique_options', { coffeeRef: 'c1', slot: 'aiden', intent: 'information' });
  assert.equal(plain.ok, false);
  assert.doesNotMatch(plain.message, /SD1/);
  const sd1 = await harness({ userText: 'explain techniques for my SD1' }).tools.call('read_technique_options', { coffeeRef: 'c1', slot: 'aiden', intent: 'information' });
  assert.match(sd1.message, /SD1/);
});
