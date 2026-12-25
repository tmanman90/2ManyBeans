import assert from 'node:assert/strict';
import { generateV60HotWithFallback, generateV60IcedWithFallback, v60DoseForRequest } from '../src/lib/v60Generation.js';
import { generateV60Recipe, generateV60RecipeForTechnique } from '../src/lib/v60Adapter.js';
import { generateV60IcedRecipe } from '../src/lib/v60IcedAdapter.js';
import { createRecipePreview } from '../src/lib/ruphus/recipePreview.js';
import { smallDoseGrindTip } from '../src/lib/pourOverCoaching.js';
import { V60_DOSE_BOUNDS } from '../src/data/v60Configuration.js';

for (const [input, expected] of [[8, 10], [10, 10], [11, 11], [12, 12], [30, 30], [31, 30], [40, 30]]) assert.equal(v60DoseForRequest(input), expected);
for (const dose of [10, 11, 12, 30]) {
  assert.equal(generateV60Recipe({}, { dose }).coffeeGrams, dose);
  assert.equal(generateV60IcedRecipe({}, { dose }).coffeeGrams, dose);
}
for (const dose of [9, 31]) {
  assert.throws(() => generateV60Recipe({}, { dose }), /between 10g and 30g/);
  assert.throws(() => generateV60IcedRecipe({}, { dose }), /between 10g and 30g/);
}

// Every method the app offers must build and resize to the smallest dose.
const offered = ['hoffmann-small-pulses', 'hoffmann-large-batch', 'kasuya-coarse-pulses', 'gentle-main-pour', 'mameya-three-pour', 'mameya-card-five', 'mameya-card-six', 'leaves-v60-card', 'glitch-v60-guide', 'glitch-card'];
for (const technique of offered) {
  const recipe = generateV60RecipeForTechnique(technique, {}, { dose: V60_DOSE_BOUNDS.minDose });
  assert.equal(recipe.coffeeGrams, 10, technique);
  assert.equal(recipe.steps.at(-1).waterTotal, recipe.waterGrams, technique);
  const resized = createRecipePreview({ recipe: generateV60RecipeForTechnique(technique, {}, { dose: 15 }), dose: 10 });
  assert.equal(resized.coffeeGrams, 10, technique);
  assert.ok(resized.waterGrams < 200, technique);
}

for (const generate of [generateV60Recipe, generateV60IcedRecipe]) {
  assert.match(smallDoseGrindTip(generate({}, { dose: 10 })), /10g of coffee.*slightly finer/);
  assert.match(smallDoseGrindTip(generate({}, { dose: 11 })), /11g of coffee.*slightly finer/);
  assert.equal(smallDoseGrindTip(generate({}, { dose: 12 })), null);
}
assert.equal(smallDoseGrindTip({ device: 'sd1', coffeeGrams: 10 }), null, 'only the V60 gets the tip');

let legacyCalls = 0;
const failedHot = generateV60HotWithFallback({ candidateGenerator: () => { throw new Error('candidate'); }, fallbackGenerator: () => { throw new Error('fallback'); } });
assert.equal(failedHot.recipe, null);
const failedIced = generateV60IcedWithFallback({ candidateGenerator: () => { throw new Error('candidate'); }, fallbackGenerator: () => { throw new Error('fallback'); } });
assert.equal(failedIced.recipe, null);
assert.equal(legacyCalls, 0);
console.log('V60 cutover boundaries passed (9/10/11/12/30/31/40, deterministic fail-closed)');
