import assert from 'node:assert/strict';
import { generateV60Recipe, generateV60RecipeForTechnique } from '../src/lib/v60Adapter.js';
const large = generateV60Recipe({}, { dose: 30 });
assert.match(large.steps[0].action, /60g/);
assert.match(large.steps[1].action, /300g/);
assert.match(large.steps[3].action, /stir.*swirl/i);
assert.doesNotMatch(large.steps[3].action, /do not swirl|off the paper/i);
const rao = generateV60Recipe({ energyTendency: 'higher', finesRisk: 'low' }, { dose: 20 });
assert.match(rao.steps[0].action, /spin.*firmly/i);
assert.match(rao.steps[1].action, /gentle.*spin/i);
assert.match(rao.steps[2].action, /gentle spin/i);
const heart = generateV60Recipe({ finesRisk: 'high' }, { dose: 20 });
assert.match(heart.steps[0].action, /50g/i);
assert.match(heart.steps[0].action, /without stirring|do not stir/i);
assert.match(heart.steps[1].action, /slow.*continuous center pour/i);
assert.match(heart.steps[2].action, /without stirring/i);
assert.equal(heart.sourceLineage.parameterSources.agitation, 'v60-adaptation-bounded-v1');
const adapted = generateV60Recipe({ cupDirection: { body: 'supported' } }, { dose: 18 });
assert.equal(adapted.sourceLineage.changedFields.includes('ratio'), true);
assert.equal(adapted.sourceLineage.parameterSources.ratio, 'v60-adaptation-bounded-v1');
const kasuya = generateV60Recipe({ techniquePreference: 'bloom-led-pulse' }, { dose: 20 });
assert.deepEqual(kasuya.steps.map((step) => [step.timeSeconds, step.waterTotal]), [[0, 50], [45, 120], [90, 180], [130, 240], [160, 300]]);
assert.equal(kasuya.sourceLineage.status, 'original');
const oneCup = generateV60Recipe({}, { dose: 15 });
assert.deepEqual(oneCup.steps.map((step) => step.timeSeconds), [0, 45, 60, 70, 80, 90, 100, 110, 120]);
assert.deepEqual(oneCup.steps.filter((step) => /pour/i.test(step.name)).map((step) => step.waterTotal), [100, 150, 200, 250]);
assert.deepEqual(oneCup.guideRangeSeconds, [165, 210]);
const heartScaled = generateV60Recipe({ energyTendency: 'lower' }, { dose: 15 });
assert.deepEqual(heartScaled.steps.map((step) => step.timeSeconds), [0, 20, 80]);
assert.equal(heartScaled.steps[0].waterTotal, 45);
assert.match(heartScaled.steps[1].action, /reach 245g around 1:20/i);
assert.ok(heartScaled.guideRangeSeconds[1] - heartScaled.guideRangeSeconds[0] >= 40);
for (const recipe of [oneCup, large, rao, heart, heartScaled, adapted, kasuya]) {
  assert.ok(recipe.steps.every((step) => step.name && step.action));
  assert.doesNotMatch(`${recipe.reasoning} ${recipe.steps.map((step) => step.action).join(' ')}`, /available extraction evidence|source bloom energy|source's final stir|bounded high-fines|small 12 18/i);
}
// Pour path is its own lever: every hot V60 pour names circles or a spiral,
// except Heart's published slow center pour (2026-11-27, after Tal saw
// Mameya spiral every pour and found the app's pours center-only) and the
// last pour of Leaves' card, which its card puts "in a centralised position".
const pathRecipes = [rao, adapted];
for (const dose of [12, 15, 20, 30]) {
  const leaves = generateV60RecipeForTechnique('leaves-v60-card', {}, { dose });
  const pours = leaves.steps.filter((step) => /^Pour\b/.test(step.action));
  assert.equal(pours.length, 3);
  pours.slice(0, 2).forEach((step) => assert.match(step.action, /spiral/, step.action));
  assert.match(pours[2].action, /holding the stream in the center/);
}
for (const technique of ['hoffmann-small-pulses', 'hoffmann-large-batch', 'kasuya-coarse-pulses', 'mameya-three-pour', 'glitch-card']) {
  for (const dose of [12, 15, 20, 30]) pathRecipes.push(generateV60RecipeForTechnique(technique, {}, { dose }));
}
for (const recipe of pathRecipes) {
  for (const step of recipe.steps.filter((candidate) => /^Pour\b/.test(candidate.action))) {
    assert.match(step.action, /spiral|circle/i, `${recipe.technique} ${recipe.coffeeGrams}g: ${step.action}`);
  }
}
const kasuyaCopy = generateV60Recipe({ techniquePreference: 'bloom-led-pulse' }, { dose: 18 });
assert.ok(kasuyaCopy.steps.every((step) => /circles/i.test(step.action)), 'Kasuya pulses keep the restrained spiral the registry names');
console.log('v60 technique copy/provenance passed (large, Rao, Heart, incomplete Kurasu adaptation)');
