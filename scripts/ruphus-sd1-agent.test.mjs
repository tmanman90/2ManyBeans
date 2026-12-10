// Agent tools for the Suprima SD1. Before the slot registry, an unknown slot
// fell through to V60 in generatedFirstRecipe (a V60 starter), in
// techniqueDraftRecipe (a V60 02 placeholder) and in the tool schemas.
import assert from 'node:assert/strict';
import test from 'node:test';

import { createRuphusTools } from '../api/_lib/ruphusTools.js';
import { buildOpenAIRequest } from '../api/_lib/ruphusProviders/openai.js';
import { RUPHUS_GPT6_LUNA_PROMPT, RUPHUS_GPT6_LUNA_SD1_ADDENDUM } from '../api/_lib/ruphusPromptGpt6Luna.js';
import { agentSlotKeys } from '../src/lib/brewSlots.js';
import { absentRecipeSourceHash } from '../src/lib/ruphus/recipeSourceState.js';
import { explicitMethodFromText, resolveMethod } from '../src/lib/ruphus/methodResolver.js';
import { generateSd1Recipe } from '../src/lib/sd1Generation.js';

const mameyaCoffee = { refKey: 'c1', name: 'Koffee Mameya Ethiopia', roaster: 'Koffee Mameya', process: 'washed', roastLevel: 'light', recipes: [] };

function harness({ userText, defaultMethod = 'sd1_hot', recipe = { code: 'recipe_missing' } } = {}) {
  const reads = [];
  const context = {
    userText, sessionId: 'sd1-agent', conversation: [],
    rotationSnapshot: { refs: { c1: 'coffee-1' }, coffees: [mameyaCoffee], setup: { grinder: 'fellow-ode-gen2', defaultMethod } },
    proposalState: { target: null },
    __ruphusPriorProposals: [],
  };
  const tools = createRuphusTools({ uid: 'owner', context, readers: {
    readRecipe: async ({ slotKey }) => { reads.push(slotKey); return slotKey === 'sd1_hot' ? recipe : { code: 'recipe_missing' }; },
    readCoffee: async () => ({ id: 'coffee-1', ...mameyaCoffee }),
  } });
  return { tools, context, reads };
}

const enumFor = (tools, name) => {
  const definition = tools.definitions.find((item) => item.name === name);
  const slot = definition.parameters.properties.slot;
  return slot.enum || slot.anyOf?.[0]?.enum;
};

test('tool slot enums include sd1_hot only for an SD1 owner', () => {
  const sd1Owner = harness({ userText: 'hi' }).tools;
  const v60Owner = harness({ userText: 'hi', defaultMethod: 'v60_hot' }).tools;
  for (const name of ['read_coffee_evidence', 'read_recipe', 'propose_recipe_change', 'review_trial_recipe']) {
    assert.ok(enumFor(sd1Owner, name).includes('sd1_hot'), name);
    assert.deepEqual(enumFor(v60Owner, name), ['aiden', 'v60_hot', 'v60_iced', 'kalita_hot', 'kalita_iced', 'espresso'], name);
  }
  assert.deepEqual(enumFor(sd1Owner, 'read_technique_options'), ['v60_hot', 'kalita_hot', 'sd1_hot']);
  assert.deepEqual(enumFor(v60Owner, 'read_technique_options'), ['v60_hot', 'kalita_hot']);
});

test('a non-SD1 owner cannot reach the SD1 slot', async () => {
  const { tools, reads } = harness({ userText: 'SD1 options', defaultMethod: 'v60_hot' });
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
  const proposed = await tools.call('propose_recipe_change', { coffeeRef: 'c1', slot: 'sd1_hot', intent: 'recipe_preview', baseline: null, change: null, servingDoseGrams: null, aidenProfile: null, experiment: { kind: 'manual_source_technique', techniqueId: result.options[0].id, familyId: null, sourceId: null }, explanation: null });
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  assert.equal(proposed.artifact.slotKey, 'sd1_hot');
  assert.equal(proposed.artifact.after.device, 'sd1');
  assert.equal(proposed.artifact.after.sourceProjection.sourceId, 'mameya-sd1-kakeru-10');
  assert.equal(proposed.artifact.after.coffeeGrams, 10);
});

test('a first SD1 recipe is the Koffee Mameya source projection, not a V60 starter', async () => {
  const { tools, context } = harness({ userText: 'Make me a recipe for this on my SD1' });
  const read = await tools.call('read_recipe', { coffeeRef: 'c1', slot: 'sd1_hot' });
  assert.equal(read.sourceState, 'absent');
  assert.equal(read.displayName, 'Suprima SD1');
  assert.deepEqual(read.creation.allowedControls, ['dose']);
  assert.deepEqual(read.creation.configurations[0].bounds.doseGrams, [10, 22]);
  const proposed = await tools.call('propose_recipe_change', { coffeeRef: 'c1', slot: 'sd1_hot', intent: 'recipe_preview', baseline: null, change: null, servingDoseGrams: null, aidenProfile: null, experiment: null, explanation: null });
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
  const ratio = await ratioTools.call('propose_recipe_change', { coffeeRef: 'c1', slot: 'sd1_hot', intent: 'recipe_preview', baseline: null, change: { control: 'ratio', value: 15 }, servingDoseGrams: null, aidenProfile: null, experiment: null, explanation: null });
  assert.equal(ratio.ok, false);
  assert.equal(ratio.code, 'unsupported_first_recipe_control');
});

test('the agent names the SD1 and keeps it hot only', () => {
  assert.equal(explicitMethodFromText('brew it on my Suprima'), 'sd1_hot');
  assert.equal(explicitMethodFromText('my SD1 tasted flat'), 'sd1_hot');
  assert.equal(explicitMethodFromText('an iced SD1'), null);
  const iced = resolveMethod({ userText: 'make it iced', defaultMethod: 'sd1_hot' });
  assert.notEqual(iced?.slot, 'sd1_iced');
});

test('the SD1 prompt lines reach only an SD1 owner; everyone else gets the measured request', () => {
  const tools = [{ type: 'function', name: 'read_technique_options', description: 'old', strict: true, parameters: { type: 'object', properties: {} } }];
  const plain = buildOpenAIRequest({ instructions: '', input: [], tools, maxOutputTokens: 10 });
  assert.equal(plain.instructions, RUPHUS_GPT6_LUNA_PROMPT);
  assert.deepEqual(plain.text.format.schema.properties.slot.anyOf[0].enum, agentSlotKeys());
  const sd1 = buildOpenAIRequest({ instructions: '', input: [], tools, maxOutputTokens: 10, slotKeys: agentSlotKeys('sd1_hot') });
  assert.equal(sd1.instructions, `${RUPHUS_GPT6_LUNA_PROMPT}\n\n${RUPHUS_GPT6_LUNA_SD1_ADDENDUM}`);
  assert.match(sd1.tools[0].description, /sd1_hot/);
  assert.ok(sd1.text.format.schema.properties.slot.anyOf[0].enum.includes('sd1_hot'));
  assert.equal(agentSlotKeys().includes('sd1_hot'), false);
});
