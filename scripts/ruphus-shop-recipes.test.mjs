import assert from 'node:assert/strict';
import test from 'node:test';
import { createRuphusTools } from '../api/_lib/ruphusTools.js';
import { generateKalitaHotForBean } from '../src/lib/kalitaGeneration.js';
import { manualSourceRecipeView } from '../src/lib/manualSourceRecipeView.js';
import { normalizeRecipeEvidence } from '../src/lib/recipeEvidence.js';
import { buildExtractionIntent } from '../src/lib/extractionIntent.js';
import { createRecipePreview } from '../src/lib/ruphus/recipePreview.js';
import { scaleRecipeForDose } from '../src/lib/recipeScaling.js';
import { buildTimerSteps, activePourCue } from '../src/lib/brewTimerSteps.js';
import { generateV60RecipeForTechnique, v60RecipeCarriesOver } from '../src/lib/v60Adapter.js';

// The agent must pick the same shop recipe as the Brew button. Before
// 2026-12-10 its first V60 recipe and its resize ran the V60 adapter with no
// coffee evidence, so a Glitch coffee got Hoffmann's one-cup recipe there.
function harness(recipe, coffee, fullBean = null, userText = 'Make a V60 recipe for Jar one', prior = []) {
  const context = {
    userText, sessionId: 'shop-recipes', conversation: [],
    rotationSnapshot: { refs: { c1: 'coffee-1' }, coffees: [{ refKey: 'c1', name: 'Jar one', recipes: recipe ? ['v60_hot'] : [], ...coffee }], setup: { grinder: 'fellow-ode-gen2' } },
    proposalState: { target: null },
    __ruphusPriorProposals: prior,
  };
  return createRuphusTools({ uid: 'owner', context, readers: { readRecipe: async () => recipe, ...(fullBean ? { readCoffee: async () => fullBean } : {}) } });
}

test('fresh GLITCH Wave cards agree in Brew and Ruphus, while a chosen lesson wins', async () => {
  const bean = { roaster: 'GLITCH COFFEE & ROASTERS', roastLevel: 'Light', origin: 'Colombia' };
  const evidence = normalizeRecipeEvidence(bean, null);
  const intent = buildExtractionIntent(evidence);
  for (const size of ['155', '185']) for (const requested of [null, 15, 20]) {
    const dose = requested ?? (size === '155' ? 15 : 20);
    const configuration = { size, dose, grinder: 'fellow-ode-gen2' };
    const brew = generateKalitaHotForBean({ intent, configuration, evidence });
    const tools = harness({ code: 'recipe_missing' }, {}, bean, `Make a hot Wave ${size} recipe for Jar one`);
    const target = { coffeeRef: 'c1', slot: 'kalita_hot' };
    await tools.call('read_recipe', target);
    const result = await tools.call('propose_recipe_change', {
      ...target, intent: 'recipe_preview', change: null, servingDoseGrams: requested, aidenProfile: null, experiment: null, explanation: null,
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    const chat = result.artifact.after;
    assert.equal(chat.kalitaSize, size);
    assert.equal(chat.coffeeGrams, dose);
    assert.equal(chat.sourceRevision, 2);
    assert.equal(chat.sourceId, brew.sourceId);
    assert.deepEqual(buildTimerSteps(chat), buildTimerSteps(brew));
    const sheet = manualSourceRecipeView(chat);
    assert.deepEqual(sheet.steps.filter(step => step.kind === 'pour').map(s => s.waterTotal), dose === 15 ? [40,140,240] : [50,140,230,320]);
    assert.match(sheet.sourceFinishLabel, dose === 15 ? /2:20/ : /gaps between/);
    const picked = generateKalitaHotForBean({ configuration, intent, evidence, selectedSourceId: 'mameya-wave-155-six-pour-guide' });
    assert.equal(picked.sourceId, `mameya-wave-${size}-six-pour-guide`);
    const generic = generateKalitaHotForBean({ configuration, intent, evidence: { roaster: 'Somewhere Else' } });
    assert.equal(generic.sourceProjection, undefined);
  }
});

test('an explicit dose works for a new GLITCH Wave and its unsaved follow-up', async () => {
  const bean = { roaster: 'GLITCH COFFEE & ROASTERS', roastLevel: 'Light' };
  const target = { coffeeRef: 'c1', slot: 'kalita_hot' };
  const prior = [];
  for (const dose of [15, 20, 15]) {
    const text = prior.length ? `Make it ${dose}g instead` : 'Make a hot Wave 185 recipe for Jar one at 15g';
    const tools = harness({ code: 'recipe_missing' }, {}, bean, text, prior);
    const read = await tools.call('read_recipe', target);
    if (prior.length) assert.equal(read.currentReview?.editable, true);
    const result = await tools.call('propose_recipe_change', {
      ...target, intent: 'recipe_preview', change: { control: 'dose', value: dose }, servingDoseGrams: null,
      aidenProfile: null, experiment: null, explanation: null,
    });
    assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
    const { after, before } = result.artifact;
    assert.equal(before, null);
    assert.equal(after.sourceId, 'glitch-origami-wave-185-guide');
    assert.equal(after.coffeeGrams, dose);
    assert.deepEqual(manualSourceRecipeView(after).steps.filter(s => s.kind === 'pour').map(s => s.waterTotal),
      dose === 15 ? [40, 140, 240] : [50, 140, 230, 320]);
    prior.push({ ...result.artifact, coffeeId: 'coffee-1', status: 'proposed' });
  }
});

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
  assert.equal((await firstRecipe({ roaster: 'Onyx Coffee Lab', origin: 'Colombia', process: 'Washed', roastLevel: 'Light' })).technique, 'mameya-three-pour');
  const bean = { roaster: 'PHILOCOFFEA', origin: 'Ethiopia', process: 'Washed Anaerobic', roastLevel: 'Light', brewingRec: 'Tends to clog at the end.' };
  const card = await firstRecipe(bean, 20, bean);
  assert.equal(card.technique, 'mameya-three-pour');
  assert.deepEqual(card.steps.map(step => step.timeSeconds), [0, 35, 70, 100]);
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
  assert.equal(recipe.ratio, '1:15.4');
  assert.equal(recipe.steps[1].pourSeconds, 17);
  assert.equal(recipe.steps[2].timeSeconds, 60);
  assert.equal(recipe.steps.at(-1).timeSeconds, 125);
  assert.equal(recipe.totalBrewTimeSeconds, 125);
  assert.deepEqual(recipe.guideRangeSeconds, [120, 130]);
});

test('a dose change on a saved shop recipe rebuilds it consistently (dose control)', async () => {
  for (const [technique, dose, next] of [['mameya-card-five', 14, 16], ['glitch-v60-guide', 15.5, 18], ['glitch-v60-guide', 19, 20], ['glitch-v60-guide', 20, 21], ['mameya-three-pour', 20, 19], ['leaves-v60-card', 13, 16], ['leaves-v60-card', 13, 20], ['leaves-v60-card', 20, 16], ['leaves-v60-card', 19, 20], ['leaves-v60-card', 20, 24]]) {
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
    if (technique !== 'mameya-card-five') {
      const expected = generateV60RecipeForTechnique(technique, {}, { dose: next });
      assert.equal(after.ratio, expected.ratio);
      assert.equal(after.waterGrams, expected.waterGrams);
      assert.deepEqual(after.steps, expected.steps);
    } else {
      assert.equal(after.ratio, `1:${Math.round((after.waterGrams / next) * 10) / 10}`, `${technique} ratio label matches the water`);
    }
  }
});

const schedules = [
  ['glitch-v60-guide', 'Glitch Coffee', 260 / 15.5, [77, 219, 335], [0, 35, 75, 110], [13, 15, 15], 90],
  ['leaves-v60-card', 'Leaves Coffee Roasters', 200 / 13, [46, 200, 308], [0, 30, 60, 125], [9, 17, 14], 92],
  ['mameya-three-pour', 'Koffee Mameya', 15, [100, 200, 300], [0, 35, 70, 100], [10, 10, 10], 90],
];
for (const [method, roaster, ratio, weights, starts, durations, temperature] of schedules) {
  test(`${roaster} applies the home schedule to new coffees and scales each dose consistently`, async () => {
    const base = await firstRecipe({ roaster, roastLevel: 'Light', origin: 'Kenya', process: 'Washed' }, 20);
    assert.equal(base.technique, method);
    assert.equal(base.waterTemp.celsius, temperature);
    assert.deepEqual(base.steps.slice(0, 3).map(s => s.waterTotal), weights);
    assert.deepEqual(base.steps.map(s => s.timeSeconds), starts);
    assert.deepEqual(base.steps.slice(0, 3).map(s => s.pourSeconds), durations);
    assert.deepEqual(base.guideRangeSeconds, [starts[3] - 5, starts[3] + 5]);
    const mameya = method === 'mameya-three-pour';
    assert.match(base.sourceLineage.adaptation, mameya ? /confirmed the 20 g/ : /home adjustments/);
    const previous = { ...base, rulesVersion: 'v60-hot-rules-v13-shop-dose' };
    assert.equal(v60RecipeCarriesOver(previous), !mameya);
    const saved = structuredClone(base);
    for (let dose = 12; dose <= 30; dose += 0.5) {
      const generated = generateV60RecipeForTechnique(method, {}, { dose });
      const preview = createRecipePreview({ recipe: base, dose });
      const displayed = scaleRecipeForDose(base, dose);
      assert.equal(generated.waterGrams, Math.round(dose * ratio));
      assert.deepEqual(preview.steps, generated.steps);
      assert.deepEqual(displayed.steps, generated.steps);
      assert.equal(preview.guideTargetSeconds, generated.guideTargetSeconds);
      const timer = buildTimerSteps(preview);
      assert.equal(timer.length, 4);
      for (let i = 0; i < 3; i++) {
        const { step, startSeconds } = timer[i];
        const rest = timer[i + 1].startSeconds - startSeconds - step.pourSeconds;
        assert.ok(rest >= (method === 'leaves-v60-card' ? 8 : 5), `${dose}g rest after pour ${i + 1}`);
        assert.ok(step.gramsPerSecond > 0);
        if (mameya) {
          assert.equal(step.pourSeconds, Math.max(10, Math.ceil(dose / 2)));
          if (i < 2) assert.equal(rest, 35 - step.pourSeconds);
          else if (dose >= 20) assert.equal(rest, 20);
        }
      }
      assert.equal(activePourCue(preview, timer[2], timer[2].step.pourSeconds * 1000).name, 'Drawdown');
    }
    assert.deepEqual(base, saved);
    const legacy = { ...base, rulesVersion: 'v60-hot-rules-v11-lift-drain' };
    const bean = { recipeProvenance: { v60_hot: { source: 'apply', revisionId: 'saved' } }, activeRevisionIds: { v60_hot: 'saved' } };
    assert.equal(v60RecipeCarriesOver(legacy), false);
    assert.equal(v60RecipeCarriesOver(legacy, null, bean), true);
  });
}

test('changing the ratio then resizing preserves the new ratio and keeps flow and pour text in sync', () => {
  for (const [technique] of schedules) {
    const recipe = generateV60RecipeForTechnique(technique, {}, { dose: 20 });
    const changed = createRecipePreview({ recipe, dose: 20, ratio: 17 });
    const resized = createRecipePreview({ recipe: changed, dose: 21 });
    assert.equal(resized.waterGrams, 357);
    assert.equal(resized.ratio, '1:17');
    let previous = 0;
    for (const step of resized.steps.slice(0, 3)) {
      const poured = step.waterTotal - previous;
      assert.equal(step.gramsPerSecond, Math.round(10 * poured / step.pourSeconds) / 10);
      if (technique === 'glitch-v60-guide') assert.ok(step.action.includes(`${poured}g`));
      previous = step.waterTotal;
    }
  }
});
