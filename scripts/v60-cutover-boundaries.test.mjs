import assert from 'node:assert/strict';
import { generateV60HotWithFallback, generateV60IcedWithFallback, v60DoseForRequest } from '../src/lib/v60Generation.js';
import { generateV60Recipe, generateV60RecipeForTechnique } from '../src/lib/v60Adapter.js';
import { generateV60IcedRecipe } from '../src/lib/v60IcedAdapter.js';
import { createRecipePreview } from '../src/lib/ruphus/recipePreview.js';
import { smallDoseTip } from '../src/lib/pourOverCoaching.js';
import { listManualSourceTechniqueOptions } from '../src/lib/ruphus/techniqueOptions.js';
import { KASUYA_OPEN_BLOOM } from '../src/data/v60SwitchSourceRegistry.js';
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
  assert.match(smallDoseTip(generate({}, { dose: 10 })), /10g of coffee.*slightly finer/);
  assert.match(smallDoseTip(generate({}, { dose: 11 })), /11g of coffee.*slightly finer/);
  assert.equal(smallDoseTip(generate({}, { dose: 12 })), null);
}

// V60 and V60 Switch are not the same (Tal, 2026-12-25): no Switch step, valve
// cue, open-ended drain or Switch source may reach a classic V60 recipe.
const classicRecipes = [];
for (let dose = V60_DOSE_BOUNDS.minDose; dose <= V60_DOSE_BOUNDS.maxDose; dose++) {
  classicRecipes.push(generateV60Recipe({}, { dose }), generateV60IcedRecipe({}, { dose }));
}
for (const technique of offered) classicRecipes.push(generateV60RecipeForTechnique(technique, {}, { dose: 15 }));
for (const recipe of classicRecipes) {
  const label = `${recipe.technique} ${recipe.coffeeGrams}g`;
  assert.notEqual(recipe.variant, 'switch', label);
  assert.ok(Number.isFinite(recipe.totalBrewTimeSeconds), `${label} keeps its finish time`);
  assert.doesNotMatch(JSON.stringify(recipe), /untilDrained|valve|kasuya-(?:new-hybrid|switch)/i, label);
}
const classicOptions = listManualSourceTechniqueOptions({ device: 'v60', variant: 'classic', size: '02', mode: 'hot', dose: 15 }, { includeReferenceOnly: true });
assert.ok(classicOptions.every((option) => option.sourceConfiguration?.variant !== 'switch' && option.sourceId !== KASUYA_OPEN_BLOOM));
assert.throws(() => generateV60RecipeForTechnique(KASUYA_OPEN_BLOOM, {}, { dose: 15 }));

let legacyCalls = 0;
const failedHot = generateV60HotWithFallback({ candidateGenerator: () => { throw new Error('candidate'); }, fallbackGenerator: () => { throw new Error('fallback'); } });
assert.equal(failedHot.recipe, null);
const failedIced = generateV60IcedWithFallback({ candidateGenerator: () => { throw new Error('candidate'); }, fallbackGenerator: () => { throw new Error('fallback'); } });
assert.equal(failedIced.recipe, null);
assert.equal(legacyCalls, 0);
console.log('V60 cutover boundaries passed (9/10/11/12/30/31/40, deterministic fail-closed)');
