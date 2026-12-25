import assert from 'node:assert/strict';
import test from 'node:test';
import { endsOnBed, generateV60Recipe, generateV60RecipeForTechnique, isPickedV60Recipe, validateV60Candidate } from '../src/lib/v60Adapter.js';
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
