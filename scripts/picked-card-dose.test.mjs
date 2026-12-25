import assert from 'node:assert/strict';
import test from 'node:test';
import { endsOnBed, estimatedFinishFrom, generateV60Recipe, generateV60RecipeForTechnique, isPickedV60Recipe, V60_RULES_VERSION, v60RecipeCarriesOver, validateV60Candidate } from '../src/lib/v60Adapter.js';
import { V60_TECHNIQUES, sourceById } from '../src/data/v60SourceRegistry.js';
import { createRecipePreview } from '../src/lib/ruphus/recipePreview.js';
import { resizePickedCard } from '../src/lib/pickedCard.js';
import { scaleRecipeForDose } from '../src/lib/recipeScaling.js';
import { buildTimerSteps } from '../src/lib/brewTimerSteps.js';
import { generateManualSourceTechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';

// 2026-12-25: Tal picked the Glitch 15 g card, changed the dose, and the brew
// sheet swapped in another recipe. "Stay put."
const grinder = 'fellow-ode-gen2';
const make = (technique, dose) => ({ ...generateV60RecipeForTechnique(technique, {}, { dose, grinder }), grinder });
const cards = Object.values(V60_TECHNIQUES).flatMap((technique) => {
  try { return [make(technique.id, sourceById(technique.sourceIds[0]).doseGrams)]; } catch { return []; }
});
const brew = (recipe) => ({ technique: recipe.technique, dose: recipe.coffeeGrams, water: recipe.waterGrams, steps: recipe.steps, finish: recipe.totalBrewTimeSeconds, range: recipe.guideRangeSeconds, grind: recipe.grindSize?.setting });
const doses = Array.from({ length: 21 }, (_, index) => index + 10);

test('every picked V60 card keeps its method at every dose, the same in the sheet and the Ruphus preview', () => {
  assert.equal(cards.length, 10);
  for (const card of cards) {
    for (const dose of doses) {
      const sheet = scaleRecipeForDose(card, dose);
      const label = `${card.technique} at ${dose}g`;
      assert.equal(sheet.technique, card.technique, label);
      assert.equal(sheet.coffeeGrams, dose, label);
      assert.ok(isPickedV60Recipe(sheet), label);
      assert.ok(validateV60Candidate(sheet).valid, label);
      assert.ok(buildTimerSteps(sheet), label);
      assert.deepEqual(brew(sheet), brew(createRecipePreview({ recipe: card, dose, configuration: { grinder } })), label);
    }
  }
});

test('a dose shows the same card whichever doses came before it, and the way back is the card itself', () => {
  for (const card of cards) {
    for (const via of [10, 12, 18, 20, 30]) {
      const stop = { ...scaleRecipeForDose(card, via), grinder };
      for (const dose of [10, 13, 16, 20, 30, card.coffeeGrams]) {
        assert.deepEqual(brew(scaleRecipeForDose(stop, dose)), brew(scaleRecipeForDose(card, dose)), `${card.technique} ${via}g to ${dose}g`);
        assert.doesNotThrow(() => createRecipePreview({ recipe: stop, dose, configuration: { grinder } }), `${card.technique} preview ${via}g to ${dose}g`);
      }
    }
  }
});

test('the Glitch card lifts on the water level at 10 to 12 g and on its own clock at 15 g', () => {
  const card = make('glitch-card', 15);
  for (const dose of [10, 11, 12]) {
    assert.ok(endsOnBed('glitch-card', dose));
    for (const recipe of [scaleRecipeForDose(card, dose), createRecipePreview({ recipe: card, dose })]) {
      assert.ok(recipe.steps.at(-1).liftCue, `${dose}g`);
      assert.equal(recipe.steps.at(-1).timeSeconds, make('glitch-card', dose).steps.at(-1).timeSeconds);
    }
  }
  const back = createRecipePreview({ recipe: scaleRecipeForDose(card, 11), dose: 15 });
  assert.deepEqual(back.steps, card.steps);
  assert.equal(back.recipePreview.baseDose, 11);
});

test('Glitch and Mameya cards show one time per dose everywhere, 2 s per gram, and say when it is an estimate', () => {
  // Finish by dose. Tal chose this on 2026-12-25 (docs/data/card-dose-times-2026-12-25.md).
  const finishes = {
    'glitch-card': { 13: 145, 14: 150, 15: 150, 16: 155, 18: 155, 20: 160, 25: 170, 30: 180 },
    'mameya-card-five': { 10: 135, 14: 140, 15: 145, 18: 150, 20: 150, 25: 160, 30: 170 },
    'mameya-card-six': { 10: 170, 12: 180, 14: 180, 15: 185, 18: 190, 20: 190, 25: 200, 30: 210 },
  };
  const sourced = { 'glitch-card': [15], 'mameya-card-five': [14], 'mameya-card-six': [12, 14] };
  for (const [technique, times] of Object.entries(finishes)) {
    const card = make(technique, sourceById(V60_TECHNIQUES[Object.keys(V60_TECHNIQUES).find((key) => V60_TECHNIQUES[key].id === technique)].sourceIds[0]).doseGrams);
    // The same card when the app matched it to the coffee.
    const automatic = { ...card, reasonCodes: ['MAMEYA_OWN_COFFEE_SIX_POUR'] };
    // Saved by an earlier version with the card's clock held.
    const held = { ...card, coffeeGrams: 18, waterGrams: Math.round(card.waterGrams * 18 / card.coffeeGrams), steps: card.steps.map((step) => ({ ...step, waterTotal: Math.round(step.waterTotal * 18 / card.coffeeGrams) })) };
    for (const [grams, seconds] of Object.entries(times)) {
      const dose = Number(grams);
      const label = `${technique} at ${dose}g`;
      assert.equal(make(technique, dose).totalBrewTimeSeconds, seconds, label);
      for (const from of [card, automatic, held]) {
        if (from === held && dose === 18) continue;
        assert.equal(scaleRecipeForDose(from, dose).totalBrewTimeSeconds, seconds, `${label}, sheet`);
        assert.equal(createRecipePreview({ recipe: from, dose, configuration: { grinder } }).totalBrewTimeSeconds, seconds, `${label}, preview`);
      }
      assert.equal(estimatedFinishFrom(make(technique, dose)), sourced[technique].includes(dose) ? null : card.coffeeGrams, label);
    }
  }
  assert.equal(estimatedFinishFrom(make('glitch-card', 11)), null, 'the water level ends a small Glitch bed');
  assert.equal(estimatedFinishFrom(make('hoffmann-small-pulses', 20)), null);
});

test('changed pours still resize in Ruphus, and a rules update never swaps a picked card', () => {
  const card = make('mameya-card-six', 14);
  const changed = { ...card, steps: card.steps.map((step, index) => (index === 1 ? { ...step, timeSeconds: 40, time: '0:40' } : step)) };
  const preview = createRecipePreview({ recipe: changed, dose: 16, configuration: { grinder } });
  assert.equal(preview.steps[1].timeSeconds, 40);
  assert.equal(preview.waterGrams, 240);
  const saved = (recipe) => ({ ...recipe, rulesVersion: 'v60-hot-rules-v16-bed-cue' });
  assert.notEqual(V60_RULES_VERSION, 'v60-hot-rules-v16-bed-cue');
  assert.equal(v60RecipeCarriesOver(saved(make('mameya-card-six', 12))), true);
  assert.equal(v60RecipeCarriesOver(saved(make('glitch-card', 12))), true);
  const automatic = { ...make('mameya-card-six', 12), reasonCodes: ['MAMEYA_OWN_COFFEE_SIX_POUR'] };
  assert.equal(v60RecipeCarriesOver(saved(automatic)), false, 'the 12g finish is new');
  assert.equal(v60RecipeCarriesOver(saved({ ...automatic, coffeeGrams: 14 })), true);
});

test('a tuned grind, ratio or pour survives the new dose', () => {
  const card = make('glitch-card', 15);
  const finer = { ...card, grindSize: { ...card.grindSize, setting: '6.2', microns: 760 } };
  assert.equal(resizePickedCard(finer, 18).grindSize.setting, '6.2');
  assert.equal(resizePickedCard(card, 18).sourceLineage.changedFields.includes('grind'), false);
  const stronger = createRecipePreview({ recipe: card, dose: 15, ratio: 15 });
  assert.equal(resizePickedCard(stronger, 20).waterGrams, 300);
  const longerBloom = { ...card, steps: card.steps.map((step, index) => (index === 1 ? { ...step, timeSeconds: 45, time: '0:45' } : step)) };
  assert.equal(resizePickedCard(longerBloom, 20), null);
  const scaled = scaleRecipeForDose(longerBloom, 20);
  assert.equal(scaled.steps[1].timeSeconds, 45);
  assert.equal(scaled.waterGrams, 320);
});

test('a recipe the app chose is not treated as a picked card', () => {
  const automatic = generateV60Recipe({}, { dose: 15, grinder });
  assert.equal(isPickedV60Recipe(automatic), false);
  assert.equal(resizePickedCard(automatic, 20), null);
});

test('a shop card written for one dose says so instead of printing undefined', () => {
  const { recipe } = generateManualSourceTechniqueOption('beanrock-v60-iced-02-japanese-2021', {}, { device: 'v60', variant: 'classic', size: '02', mode: 'iced', grinder });
  assert.throws(() => createRecipePreview({ recipe, dose: 25 }), (error) => /own 20g dose/.test(error.message) && !/undefined/.test(error.message));
});
