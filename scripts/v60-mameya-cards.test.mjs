import assert from 'node:assert/strict';
import { generateV60Recipe, generateV60RecipeForTechnique, isMameyaCoffee, validateV60Candidate } from '../src/lib/v60Adapter.js';
import { buildExtractionIntent } from '../src/lib/extractionIntent.js';
import { normalizeRecipeEvidence } from '../src/lib/recipeEvidence.js';
import { buildTimerSteps, pullTarget, pullWindowSeconds, recipeEndsWithPull } from '../src/lib/brewTimerSteps.js';
import { getV60TechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';

// These two historical cards informed the V60 reconstructions. The 2021
// card doesn't identify the brewer. Other cards have different splits.
const five = generateV60RecipeForTechnique('mameya-card-five', {}, { dose: 14, grinder: 'fellow-ode-gen2' });
assert.equal(validateV60Candidate(five).valid, true, validateV60Candidate(five).errors.join(', '));
assert.deepEqual(five.steps.map((step) => [step.timeSeconds, step.waterTotal]), [[0, 42], [30, 84], [55, 126], [80, 168], [105, 210], [135, 210]]);
assert.equal(five.waterTemp.celsius, 90);
assert.equal(five.ratio, '1:15');
assert.equal(five.totalBrewTime, '2:20');
assert.match(five.steps[0].action, /^Pour 42g over the whole bed .* bloom until 0:30\. Do not stir or swirl\.$/);
assert.match(five.steps[1].action, /circles across the bed so the stream stirs the grounds a little/);
assert.ok(five.steps.slice(2, 5).every((step) => /thin, quiet stream on the center only/.test(step.action)));
assert.equal(five.steps[5].action, 'Finish by 2:20: lift the dripper off the server, even if it is still dripping.');
assert.ok(five.steps.every((step) => !/spoon|swirl the|weigh/i.test(step.action)), 'no spoon, no swirl, no scale reading');
// Other cards time later pours. The 2022 Hario and 2021 Haile Selassie cards do not.
assert.equal(five.sourceLineage.status, 'adapted');
assert.deepEqual(five.sourceLineage.changedFields, ['cadence', 'brewer', 'geometry', 'agitation', 'guide']);
assert.match(five.sourceLineage.adaptation, /Hario.*owner.*V60.*early lift are app choices/);
assert.match(five.sourceLineage.adaptation, /the app spaces them 25 seconds apart/);
assert.equal(buildTimerSteps(five).length, 6);

const six = generateV60RecipeForTechnique('mameya-card-six', {}, { dose: 14 });
assert.equal(validateV60Candidate(six).valid, true);
assert.deepEqual(six.steps.map((step) => step.waterTotal), [35, 70, 105, 140, 175, 210, 210]);
assert.deepEqual(six.steps.map((step) => step.timeSeconds), [0, 30, 55, 80, 105, 130, 175]);
assert.equal(six.totalBrewTime, '3:00');
assert.match(six.sourceLineage.adaptation, /Haile Selassie.*names no brewer.*app chose the V60 02/);
assert.equal(six.sourceLineage.parameterSources.guide, five.sourceLineage.parameterSources.geometry);
assert.ok(six.grindSize.microns > five.grindSize.microns, 'medium (中挽) is coarser than medium-fine (中細挽き)');

// Other doses keep the pour count and clock and end a little later.
for (const dose of [12, 15, 15.5, 18, 20, 24, 25, 30]) {
  for (const id of ['mameya-card-five', 'mameya-card-six']) {
    const recipe = generateV60RecipeForTechnique(id, {}, { dose });
    assert.equal(validateV60Candidate(recipe).valid, true, `${id} ${dose}g`);
    assert.equal(recipe.steps.length, id === 'mameya-card-five' ? 6 : 7);
    assert.equal(recipe.steps.at(-2).waterTotal, recipe.waterGrams);
    assert.ok(recipe.guideTargetSeconds >= (id === 'mameya-card-five' ? 140 : 180) - 5);
  }
}

// A coffee from Mameya (it sells other roasters' beans, so the roaster or the
// "sourced by" field) starts with three pours, or six when medium or
// darker and a V60 is specified. Five pours remain available on request.
const pick = (bean) => generateV60Recipe(buildExtractionIntent(normalizeRecipeEvidence(bean, null)), { dose: 15 }, normalizeRecipeEvidence(bean, null)).technique;
const base = { name: 'Test', origin: 'Ethiopia', process: 'Washed', roastLevel: 'Light' };
assert.equal(pick({ ...base, roaster: 'Tokado', sourcedBy: 'Koffee Mameya', process: 'Natural' }), 'mameya-three-pour');
assert.equal(pick({ ...base, roaster: 'Tokado', sourcedBy: 'KOFFEE MAMEYA', roastLevel: 'Medium' }), 'mameya-card-six');
assert.equal(pick({ ...base, roaster: 'Bontain', sourcedBy: 'Koffee Mameya Kakeru', roastLevel: 'Dark' }), 'mameya-card-six');
assert.equal(pick({ ...base, roaster: 'Koffee Mameya', roastLevel: 'Light-Medium', process: 'Honey' }), 'mameya-three-pour');
assert.equal(isMameyaCoffee({ roaster: 'Onyx', sourcedBy: '豆屋 Coffee' }), false, '豆屋 alone is a generic word');
assert.equal(pick({ ...base, roaster: 'Onyx', sourcedBy: '豆屋 Coffee', process: 'Natural' }), 'mameya-three-pour', 'the light roast gets the default regardless of shop');
assert.equal(isMameyaCoffee({ roaster: 'Rose', sourcedBy: null }), false);
assert.equal(isMameyaCoffee({ roaster: 'Rose', sourcedBy: 'Mameya' }), true, 'a bare "Mameya" counts in sourced-by');
assert.equal(isMameyaCoffee({ roaster: 'Mameya', sourcedBy: null }), false, 'but not as a roaster name on its own');
assert.equal(isMameyaCoffee({ roaster: 'Coffee Mameya', sourcedBy: null }), true);
assert.equal(isMameyaCoffee({ roaster: 'x', sourcedBy: 'コーヒー マメヤ' }), true);
// The scanner stores roasts in English; dark-roast names map to six pours.
for (const roast of ['French', 'Italian', 'Full City', 'Medium-Dark']) {
  assert.equal(pick({ ...base, roaster: 'Tokado', sourcedBy: 'Koffee Mameya', roastLevel: roast }), 'mameya-card-six', roast);
}
assert.equal(isMameyaCoffee({ roaster: 'Mame Polepole', sourcedBy: 'コーヒーマメヤ' }), true);
// Explicit Mameya reasons explain the pick.
const mameyaRecipe = generateV60Recipe(buildExtractionIntent(normalizeRecipeEvidence({ ...base, roaster: 'Tokado', sourcedBy: 'Koffee Mameya', roastLevel: 'Medium' }, null)), { dose: 15 }, normalizeRecipeEvidence({ ...base, roaster: 'Tokado', sourcedBy: 'Koffee Mameya', roastLevel: 'Medium' }, null));
assert.match(mameyaRecipe.reasoning, /^This coffee is from Koffee Mameya\. For medium and darker roasts/);

assert.equal(getV60TechniqueOption('mameya-card-five').name, 'Koffee Mameya Five-Pour Card');
assert.equal(getV60TechniqueOption('mameya-card-six').name, 'Koffee Mameya Six-Pour Card');

// A saved recipe from a method this release did not change is kept (with any
// tuned grind) after the version bump; shop coffees always rebuild.
const { v60RecipeCarriesOver } = await import('../src/lib/v60Adapter.js');
const oldVersions = { engineVersion: 'v60-hot-engine-v3', rulesVersion: 'v60-hot-rules-v7-mameya-light-washed', sourceRegistryVersion: 'v60-hot-sources-v4' };
assert.equal(v60RecipeCarriesOver({ ...oldVersions, technique: 'hoffmann-small-pulses' }, { roaster: 'Onyx' }), true);
assert.equal(v60RecipeCarriesOver({ ...oldVersions, technique: 'hoffmann-small-pulses' }, { roaster: 'GLITCH COFFEE & ROASTERS' }), false, 'Glitch beans rebuild to get their own recipe');
assert.equal(v60RecipeCarriesOver({ ...oldVersions, technique: 'rao-two-stage' }, { roaster: 'x', sourcedBy: 'Koffee Mameya' }), false);
assert.equal(v60RecipeCarriesOver({ ...oldVersions, technique: 'mameya-three-pour' }, { roaster: 'Rose' }), false, 'a changed method rebuilds');
assert.equal(v60RecipeCarriesOver({ ...oldVersions, technique: 'hoffmann-small-pulses', engineVersion: 'v60-hot-engine-v2' }, { roaster: 'Onyx' }), false);

// The brew timer must say "lift the dripper", not "finish on drawdown", for
// recipes that end with a pull on the clock (2026-12-10).
for (const id of ['mameya-card-five', 'mameya-card-six', 'mameya-three-pour', 'glitch-v60-guide', 'leaves-v60-card']) {
  const recipe = generateV60RecipeForTechnique(id, {}, { dose: 15 });
  assert.equal(recipeEndsWithPull(recipe), true, id);
  assert.equal(pullTarget(recipe), 'dripper');
}
assert.equal(recipeEndsWithPull(generateV60RecipeForTechnique('hoffmann-small-pulses', {}, { dose: 15 })), false, 'a drawdown finish stays a drawdown');
// "Lift now" waits for the lift step, which matches that step's own words.
// Home adaptations signal lift at the midpoint of their window.
const leaves = generateV60RecipeForTechnique('leaves-v60-card', {}, { dose: 15 });
assert.deepEqual(pullWindowSeconds(leaves), [120, 120]);
assert.ok(leaves.guideRangeSeconds[0] < 120, 'the drawdown window opens before the lift');
assert.match(leaves.steps.at(-1).action, /at 2:00/);
assert.deepEqual(pullWindowSeconds(generateV60RecipeForTechnique('glitch-v60-guide', {}, { dose: 20 })), [110, 110]);
assert.deepEqual(pullWindowSeconds(five), [135, 140]);
assert.equal(pullWindowSeconds(generateV60RecipeForTechnique('hoffmann-small-pulses', {}, { dose: 15 })), null);
{
  const { generateSd1Recipe } = await import('../src/lib/sd1Generation.js');
  const sd1 = generateSd1Recipe({ sourceId: 'mameya-sd1-kakeru-10', dose: 15 });
  assert.equal(recipeEndsWithPull(sd1), true, 'Mameya lifts the SD1 paper out on the clock');
  assert.equal(pullTarget(sd1), 'paper filter');
  assert.deepEqual(sd1.sourceProjection.finish, { minSeconds: 240, maxSeconds: 255, cue: 'clock' }, 'the SD1 window does not move with the dose');
  assert.equal(recipeEndsWithPull(generateSd1Recipe({ sourceId: 'thecoffeeshop-sd1-10', dose: 10 })), false);
}

// At a bigger dose the drain after the last pour never gets shorter than the
// card's, and the lift moves about 2 s per gram (2026-12-12): bigger pours end
// later on a deeper bed. docs/data/v60-lift-drain-2026-12-12.md.
{
  const drainAfterLastPour = (recipe) => {
    const timer = buildTimerSteps(recipe);
    const lastPour = timer.at(-2);
    const lift = pullWindowSeconds(recipe)[0];
    return lift - (lastPour.startSeconds + Number(lastPour.step.action.match(/over about (\d+) seconds/)?.[1]
      ?? (lastPour.step.action.match(/by (\d+):(\d+)/) ? Number(RegExp.$1) * 60 + Number(RegExp.$2) - lastPour.startSeconds : 0)));
  };
  for (const [id, cardDose] of [['mameya-three-pour', 12], ['mameya-card-five', 14], ['mameya-card-six', 14]]) {
    const card = drainAfterLastPour(generateV60RecipeForTechnique(id, {}, { dose: cardDose }));
    for (const dose of [cardDose + 2, cardDose + 5, 20, 25].filter((value) => value > cardDose && value <= 30)) {
      assert.ok(drainAfterLastPour(generateV60RecipeForTechnique(id, {}, { dose })) >= card, `${id} ${dose}g drains at least the card's ${card} s after the last pour`);
    }
  }
  const lift = (id, dose) => generateV60RecipeForTechnique(id, {}, { dose }).steps.at(-1).action;
  assert.match(lift('mameya-three-pour', 20), /around 1:40/);
  assert.match(lift('mameya-card-five', 20), /by 2:30/);
  assert.match(lift('mameya-card-six', 20), /by 3:10/);
  assert.match(lift('glitch-v60-guide', 20), /between 1:45 and 1:55/);
  assert.match(lift('glitch-v60-guide', 15.5), /between 1:40 and 1:50/, 'the V60 lift is a home cue');
  assert.match(lift('leaves-v60-card', 20), /at 2:05/);
}

console.log('v60 Mameya card methods passed');
