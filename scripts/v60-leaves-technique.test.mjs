import assert from 'node:assert/strict';
import { generateV60Recipe, generateV60RecipeForTechnique, validateV60Candidate } from '../src/lib/v60Adapter.js';
import { buildExtractionIntent } from '../src/lib/extractionIntent.js';
import { normalizeRecipeEvidence } from '../src/lib/recipeEvidence.js';
import { buildTimerSteps } from '../src/lib/brewTimerSteps.js';
import { getV60TechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';

// Leaves Coffee Roasters' own V60 card (packed with every bag): 13g to 200g,
// 92C; 0:00 30g at 7.5 g/s in an even spiral, 0:30 to 130g at 15 g/s, 0:45 to
// 200g at 10 g/s in the center; done in 1:30-2:00. Their current Pinn card
// lifts the dripper before it drains, so the app lifts it by 2:00.
const exact = generateV60RecipeForTechnique('leaves-v60-card', {}, { dose: 13, grinder: 'fellow-ode-gen2' });
assert.equal(validateV60Candidate(exact).valid, true, validateV60Candidate(exact).errors.join(', '));
assert.deepEqual(exact.steps.map((step) => step.timeSeconds), [0, 30, 45, 115]);
assert.deepEqual(exact.steps.map((step) => step.waterTotal), [30, 130, 200, 200]);
assert.equal(exact.waterGrams, 200);
assert.equal(exact.ratio, '1:15.38');
assert.equal(exact.guideTargetSeconds, 120, 'the card\'s 2:00 limit is the pull');
assert.deepEqual(exact.guideRangeSeconds, [90, 120], 'the card\'s 1:30-2:00 window');
assert.match(exact.steps[0].action, /^Pour 30g over about 4 seconds \(about 7\.5g per second\), drawing an even spiral/);
assert.match(exact.steps[1].action, /^Pour to 130g total over about 7 seconds: a faster stream \(about 15g per second\) in the same spiral/);
assert.match(exact.steps[2].action, /^Pour to 200g total over about 7 seconds \(about 10g per second\), holding the stream in the center/);
assert.match(exact.steps[3].action, /lift the dripper off the server by 2:00, even if coffee is still on the bed/i);
assert.match(exact.steps[3].action, /drained well before 1:30, grind finer next time/);
assert.ok(exact.steps.every((step) => !/\b(?:gently swirl|give .* swirl|stir once|kettle)\b/i.test(step.action)), 'no agitation and one kettle');
assert.ok(!exact.prepSteps.some((step) => /second kettle/.test(step.action)), 'one kettle');
assert.doesNotMatch(exact.tips, /occasional drips/i, 'early-pull tips must not say to wait for drawdown');
assert.equal(exact.grindSize.microns, 806, 'starts at the top of Leaves\' 500-800 micron range');
assert.equal(buildTimerSteps(exact).length, 4);

// 92C on the V60 card, whatever the bean's usual temperature.
assert.equal(exact.waterTemp.celsius, 92);
assert.equal(generateV60RecipeForTechnique('leaves-v60-card', { targetTemperatureC: 96 }, { dose: 13 }).waterTemp.celsius, 92);

// Lineage: Leaves' card as written, run on the V60 02 instead of its V60 01.
assert.equal(exact.sourceLineage.status, 'adapted');
assert.deepEqual(exact.sourceLineage.changedFields, ['brewer']);
assert.equal(exact.sourceLineage.parameterSources.temperature, 'leaves-v60-card-v1');
assert.equal(exact.sourceLineage.parameterSources.cadence, 'leaves-v60-card-v1');
assert.match(exact.sourceLineage.adaptation, /^Published method: Leaves Coffee Roasters.*Written for the Hario V60 01; the app runs it on the V60 02\.$/);

// Bigger doses: grams scale with the water, pours keep the card's flow rates,
// a pour starts later only when the one before it needs the time, and the
// deeper bed gets 2 s per extra gram before the pull (20g comes off at 2:15).
const pullBy = { 12: 120, 15: 125, 18: 130, 20: 135, 24: 140, 30: 155 };
for (const dose of [12, 15, 18, 20, 24, 30]) {
  const recipe = generateV60RecipeForTechnique('leaves-v60-card', {}, { dose });
  assert.equal(validateV60Candidate(recipe).valid, true, `${dose}g: ${validateV60Candidate(recipe).errors.join(', ')}`);
  assert.equal(buildTimerSteps(recipe).length, 4);
  const [first, second, last, pull] = recipe.steps;
  const seconds = (step) => Number(step.action.match(/over about (\d+) seconds/)[1]);
  assert.equal(recipe.waterGrams, Math.round(dose * 200 / 13));
  assert.equal(first.waterTotal, Math.round(recipe.waterGrams * 30 / 200));
  assert.equal(second.waterTotal, Math.round(recipe.waterGrams * 130 / 200));
  assert.equal(last.waterTotal, recipe.waterGrams);
  assert.ok(second.timeSeconds >= 30 && second.timeSeconds - seconds(first) >= 15, `${dose}g rests after the first pour`);
  assert.ok(last.timeSeconds >= 45 && last.timeSeconds - second.timeSeconds - seconds(second) >= 3, `${dose}g finishes pour 2 first`);
  assert.equal(recipe.guideTargetSeconds, pullBy[dose], `${dose}g pull`);
  assert.equal(pull.timeSeconds, recipe.guideTargetSeconds - 5);
  assert.ok(pull.timeSeconds - last.timeSeconds - seconds(last) >= 40, `${dose}g leaves time to drain`);
  assert.deepEqual(recipe.guideRangeSeconds, [recipe.guideTargetSeconds - 30, recipe.guideTargetSeconds]);
  assert.equal(recipe.waterTemp.celsius, 92);
}

// No bean intent picks it; only Leaves' own beans (their card) and requests.
const intents = [{}, { finesRisk: 'high' }, { finesRisk: 'low', energyTendency: 'higher' }, { energyTendency: 'lower' },
  { techniquePreference: 'bloom-led-pulse' }, { techniquePreference: 'low-agitation-center' }, { desiredStrength: 'stronger' }];
for (const intent of intents) {
  for (const dose of [12, 15, 20, 30]) assert.notEqual(generateV60Recipe(intent, { dose }).technique, 'leaves-v60-card');
}
const laJoya = { name: 'Mexico La Joya', roaster: 'Leaves Coffee', origin: 'Mexico', process: 'Natural', roastLevel: 'light' };
const laJoyaIntent = buildExtractionIntent(laJoya, { cupStructureFamily: 'clean-natural-fruit' });
assert.equal(generateV60Recipe(laJoyaIntent, { dose: 13 }, normalizeRecipeEvidence(laJoya, { cupStructureFamily: 'clean-natural-fruit' })).technique, 'leaves-v60-card', 'Leaves beans get Leaves\' card');
assert.notEqual(generateV60Recipe(laJoyaIntent, { dose: 13 }, normalizeRecipeEvidence({ ...laJoya, roaster: 'Onyx' }, null)).technique, 'leaves-v60-card');

const option = getV60TechniqueOption('leaves-v60-card');
assert.equal(option.name, 'Leaves Coffee V60 Card');
assert.equal(option.attribution.evidenceType, 'primary');
assert.ok(option.differences.some((line) => /13g to 200g at 92C/.test(line)));
assert.ok(option.differences.some((line) => /lifts it by the card's 2:00 limit/.test(line)));
assert.equal(getV60TechniqueOption('leaves-two-kettle'), null, 'the two-kettle competition routine is retired');

console.log('v60 Leaves technique passed');
