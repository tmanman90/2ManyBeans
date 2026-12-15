import assert from 'node:assert/strict';
import test from 'node:test';
import { createRuphusTools } from '../api/_lib/ruphusTools.js';
import { generateV60RecipeForTechnique } from '../src/lib/v60Adapter.js';

// The agent must pick the same shop recipe as the Brew button. Before
// 2026-12-10 its first V60 recipe and its resize ran the V60 adapter with no
// coffee evidence, so a Glitch coffee got Hoffmann's one-cup recipe there.
function harness(recipe, coffee, fullBean = null, userText = 'Make a V60 recipe for Jar one') {
  const context = {
    userText, sessionId: 'shop-recipes', conversation: [],
    rotationSnapshot: { refs: { c1: 'coffee-1' }, coffees: [{ refKey: 'c1', name: 'Jar one', recipes: recipe ? ['v60_hot'] : [], ...coffee }], setup: { grinder: 'fellow-ode-gen2' } },
    proposalState: { target: null },
    __ruphusPriorProposals: [],
  };
  return createRuphusTools({ uid: 'owner', context, readers: { readRecipe: async () => recipe, ...(fullBean ? { readCoffee: async () => fullBean } : {}) } });
}

async function firstRecipe(coffee, servingDoseGrams = null, fullBean = null, userText) {
  const tools = harness({ code: 'recipe_missing' }, coffee, fullBean, userText);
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
  assert.equal((await firstRecipe({ roaster: 'Tokado', sourcedBy: 'Koffee Mameya', origin: 'Kenya', process: 'Natural', roastLevel: 'Light' })).technique, 'mameya-three-pour');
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

test('Ruphus uses the actual coffee when making a first single-temperature Switch recipe', async () => {
  for (const [roastLevel, process, temp] of [['Light', 'Washed', 94], ['Dark', 'Natural', 88], ['Light', 'Anaerobic', 91]]) {
    const recipe = await firstRecipe({}, 20, { roastLevel, process }, 'Make a V60 Switch 03 recipe for Jar one');
    assert.equal(recipe.variant, 'switch');
    assert.equal(recipe.waterTemp.celsius, temp);
    assert.equal(recipe.waterTemp2, undefined);
  }
});

test('the agent reads the full bean, research included, like the Brew button', async () => {
  // Research says this light washed Ethiopia is the delicate family Mameya
  // brews with the fast three-pour; the rotation snapshot alone cannot say so.
  const bean = { name: 'Alo', roaster: 'Tokado', sourcedBy: 'Koffee Mameya', origin: 'Ethiopia', process: 'Washed', roastLevel: 'Light', beanResearch: { cupStructureFamily: 'washed-ethiopia-clarity', roastLevel: 'light' } };
  assert.equal((await firstRecipe({ roaster: 'Tokado', origin: 'Ethiopia', process: 'Washed' }, null, bean)).technique, 'mameya-three-pour');
  // A roast known only from research still picks the six-pour.
  const dark = { name: 'Deep', roaster: 'Bontain', sourcedBy: 'Koffee Mameya', origin: 'Brazil', process: 'Natural', beanResearch: { roastLevel: 'dark' } };
  assert.equal((await firstRecipe({ roaster: 'Bontain', origin: 'Brazil' }, null, dark)).technique, 'mameya-card-six');
});

test('the 20g Leaves preview uses the home spiral and exact lift', async () => {
  const recipe = await firstRecipe({ roaster: 'Leaves Coffee Roasters', origin: 'Mexico', process: 'Natural', roastLevel: 'Light' }, 20);
  assert.equal(recipe.steps[0].pourSeconds, 9);
  assert.equal(recipe.steps[0].gramsPerSecond, 5.1);
  assert.equal(recipe.steps.at(-1).timeSeconds, 140);
  assert.equal(recipe.totalBrewTimeSeconds, 140);
});

test('a dose change on a saved shop recipe rebuilds it consistently (dose control)', async () => {
  for (const [technique, dose, next] of [['mameya-card-five', 14, 16], ['glitch-v60-guide', 15.5, 18], ['leaves-v60-card', 13, 16], ['leaves-v60-card', 13, 20], ['leaves-v60-card', 20, 16]]) {
    const saved = generateV60RecipeForTechnique(technique, {}, { dose, grinder: 'fellow-ode-gen2' });
    const tools = harness(saved, { roaster: 'Somebody' });
    await tools.call('read_recipe', { coffeeRef: 'c1', slot: 'v60_hot' });
    const result = await tools.call('propose_recipe_change', {
      coffeeRef: 'c1', slot: 'v60_hot', intent: 'recipe_preview', change: { control: 'dose', value: next },
      servingDoseGrams: null, aidenProfile: null, experiment: null, explanation: null,
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    const after = result.artifact.after;
    assert.equal(after.technique, technique, `${technique} keeps its method`);
    assert.equal(after.coffeeGrams, next);
    assert.equal(after.steps.at(-1).waterTotal, after.waterGrams, `${technique} last step ends at the brew water`);
    if (technique === 'leaves-v60-card' && (dose === 20 || next === 20)) {
      const expected = generateV60RecipeForTechnique(technique, {}, { dose: next });
      assert.equal(after.ratio, expected.ratio);
      assert.equal(after.waterGrams, expected.waterGrams);
      assert.deepEqual(after.steps, expected.steps);
    } else {
      assert.equal(after.ratio, `1:${Math.round((after.waterGrams / next) * 10) / 10}`, `${technique} ratio label matches the water`);
    }
  }
});
