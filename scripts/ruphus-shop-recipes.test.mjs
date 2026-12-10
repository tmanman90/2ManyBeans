import assert from 'node:assert/strict';
import test from 'node:test';
import { createRuphusTools } from '../api/_lib/ruphusTools.js';
import { generateV60RecipeForTechnique } from '../src/lib/v60Adapter.js';

// The agent must pick the same shop recipe as the Brew button. Before
// 2026-12-10 its first V60 recipe and its resize ran the V60 adapter with no
// coffee evidence, so a Glitch coffee got Hoffmann's one-cup recipe there.
function harness(recipe, coffee) {
  const context = {
    userText: 'Make a V60 recipe for Jar one', sessionId: 'shop-recipes', conversation: [],
    rotationSnapshot: { refs: { c1: 'coffee-1' }, coffees: [{ refKey: 'c1', name: 'Jar one', recipes: recipe ? ['v60_hot'] : [], ...coffee }], setup: { grinder: 'fellow-ode-gen2' } },
    proposalState: { target: null },
    __ruphusPriorProposals: [],
  };
  return createRuphusTools({ uid: 'owner', context, readers: { readRecipe: async () => recipe } });
}

async function firstRecipe(coffee, servingDoseGrams = null) {
  const tools = harness({ code: 'recipe_missing' }, coffee);
  await tools.call('read_recipe', { coffeeRef: 'c1', slot: 'v60_hot' });
  const result = await tools.call('propose_recipe_change', {
    coffeeRef: 'c1', slot: 'v60_hot', intent: 'recipe_preview', change: null,
    servingDoseGrams, aidenProfile: null, experiment: null, explanation: null,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.artifact.after;
}

test('a first V60 recipe from the agent follows the coffee\'s shop', async () => {
  assert.equal((await firstRecipe({ roaster: 'GLITCH COFFEE & ROASTERS', origin: 'Colombia', process: 'Natural', roastLevel: 'Light' })).technique, 'glitch-v60-guide');
  assert.equal((await firstRecipe({ roaster: 'Leaves Coffee Roasters', origin: 'Mexico', process: 'Natural', roastLevel: 'Light' })).technique, 'leaves-v60-card');
  assert.equal((await firstRecipe({ roaster: 'Tokado', sourcedBy: 'Koffee Mameya', origin: 'Ethiopia', process: 'Washed', roastLevel: 'Medium' })).technique, 'mameya-card-six');
  assert.equal((await firstRecipe({ roaster: 'Tokado', sourcedBy: 'Koffee Mameya', origin: 'Kenya', process: 'Natural', roastLevel: 'Light' })).technique, 'mameya-card-five');
  assert.ok(!['glitch-v60-guide', 'leaves-v60-card', 'mameya-card-five', 'mameya-card-six'].includes((await firstRecipe({ roaster: 'Onyx Coffee Lab', origin: 'Colombia', process: 'Washed', roastLevel: 'Light' })).technique));
});

test('resizing a saved shop recipe keeps that shop\'s method', async () => {
  const saved = generateV60RecipeForTechnique('glitch-v60-guide', {}, { dose: 15, grinder: 'fellow-ode-gen2' });
  const tools = harness(saved, { roaster: 'GLITCH COFFEE & ROASTERS', origin: 'Colombia', process: 'Natural', roastLevel: 'Light' });
  await tools.call('read_recipe', { coffeeRef: 'c1', slot: 'v60_hot' });
  const result = await tools.call('propose_recipe_change', {
    coffeeRef: 'c1', slot: 'v60_hot', intent: 'recipe_preview', change: null,
    servingDoseGrams: 20, aidenProfile: null, experiment: null, explanation: null,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.artifact.after.technique, 'glitch-v60-guide');
  assert.match(result.artifact.after.steps[0].action, /stir 5 times/);
});
