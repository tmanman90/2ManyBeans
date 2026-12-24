import assert from 'node:assert/strict';
import { generateV60Recipe, generateV60RecipeForTechnique, validateV60Candidate, v60RecipeCarriesOver } from '../src/lib/v60Adapter.js';
import { buildExtractionIntent } from '../src/lib/extractionIntent.js';
import { normalizeRecipeEvidence } from '../src/lib/recipeEvidence.js';
import { flowBand, flowLabel, holdForPour, pourTargets } from '../src/lib/scale/scaleSession.js';
import { activePourCue, buildTimerSteps, pullWindowSeconds } from '../src/lib/brewTimerSteps.js';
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
assert.equal(exact.ratio, '1:15.4');
assert.equal(exact.guideTargetSeconds, 120, 'the card\'s 2:00 limit is the pull');
assert.deepEqual(exact.guideRangeSeconds, [90, 120], 'the card\'s 1:30-2:00 window');
assert.match(exact.steps[0].action, /^Pour 30g over about 4 seconds \(about 7\.5g per second\), drawing an even spiral/);
assert.match(exact.steps[1].action, /^Pour to 130g total over about 7 seconds: a faster stream \(about 15g per second\) in the same spiral/);
assert.match(exact.steps[2].action, /^Pour to 200g total over about 7 seconds \(about 10g per second\), holding the stream in the center/);
assert.match(exact.steps[3].action, /lift the dripper off the server by 2:00, even if coffee is still on the bed/i);
assert.doesNotMatch(exact.steps[3].action, /grind finer|grind coarser/);
const savedLift = { ...exact.steps[3], action: exact.steps[3].action + ' If it drained well before 1:30, grind finer next time; if a lot of water is still on the bed, grind coarser.' };
const savedSteps = [...exact.steps.slice(0, 3), savedLift];
assert.equal(buildTimerSteps({ ...exact, steps: savedSteps }).at(-1).step.action, exact.steps[3].action);
assert.match(savedLift.action, /grind finer/);
assert.ok(exact.steps.every((step) => !/\b(?:gently swirl|give .* swirl|stir once|kettle)\b/i.test(step.action)), 'no agitation and one kettle');
assert.ok(!exact.prepSteps.some((step) => /second kettle/.test(step.action)), 'one kettle');
assert.doesNotMatch(exact.tips, /occasional drips/i, 'early-pull tips must not say to wait for drawdown');
assert.equal(exact.grindSize.microns, 806, 'Leaves\' medium (中挽き), about 800 microns');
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

// Larger brews keep the proportions and ease the middle and center pours.
const pullBy = { 12: 120, 15: 120, 18: 125, 20: 125, 24: 135, 30: 145 };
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
  assert.ok(last.timeSeconds >= 45 && last.timeSeconds - second.timeSeconds - seconds(second) >= 8, `${dose}g finishes pour 2 first`);
  assert.equal(recipe.guideTargetSeconds, pullBy[dose], `${dose}g pull`);
  assert.equal(pull.timeSeconds, recipe.guideTargetSeconds - (dose > 13 ? 0 : 5));
  if (dose <= 13) assert.equal(first.gramsPerSecond, 7.5);
  assert.ok(pull.timeSeconds - last.timeSeconds - seconds(last) >= 40, `${dose}g leaves time to drain`);
  assert.deepEqual(recipe.guideRangeSeconds, dose > 13 ? [pullBy[dose] - 5, pullBy[dose] + 5] : [recipe.guideTargetSeconds - 30, recipe.guideTargetSeconds]);
  assert.equal(recipe.waterTemp.celsius, 92);
}

const twenty = generateV60RecipeForTechnique('leaves-v60-card', {}, { dose: 20 });
assert.deepEqual(twenty.steps.map(step => step.timeSeconds), [0, 30, 60, 125]);
assert.equal(twenty.ratio, '1:15.4');
assert.deepEqual(twenty.steps.map(step => step.waterTotal), [46, 200, 308, 308]);
assert.deepEqual(twenty.steps.slice(0, 3).map(step => step.pourSeconds), [9, 17, 14]);
assert.deepEqual(twenty.steps.slice(0, 3).map(step => step.gramsPerSecond), [5.1, 9, 8]);
assert.equal(twenty.steps[2].timeSeconds - twenty.steps[1].timeSeconds - twenty.steps[1].pourSeconds, 13);
assert.match(twenty.steps[0].action, /controlled, even spirals/);
assert.match(twenty.steps[3].action, /at 2:05.*2:00 and 2:10.*shallow pool/);
assert.deepEqual(pullWindowSeconds(twenty), [125, 125]);
assert.equal(buildTimerSteps(twenty).at(-1).openEnded, true);
assert.equal(buildTimerSteps({ ...twenty, totalBrewTimeSeconds: 126 }), null);
assert.equal(buildTimerSteps({ ...exact, totalBrewTimeSeconds: 115 }), null);
assert.equal(validateV60Candidate({ ...twenty, guideTargetSeconds: 124 }).valid, false);
for (const recipe of [twenty, exact]) {
  const timerSteps = buildTimerSteps(recipe);
  let previous = 0;
  for (const { step } of timerSteps.slice(0, 3)) {
    const band = flowBand(step.gramsPerSecond);
    assert.equal(flowLabel(step.gramsPerSecond, band), 'Steady');
    assert.equal(flowLabel((step.waterTotal - previous) / step.pourSeconds, band), 'Steady');
    assert.equal(flowLabel(band.high + 1, band), 'Fast');
    assert.ok(step.action.includes(`about ${step.gramsPerSecond}g per second`));
    previous = step.waterTotal;
  }
}
const timerSteps = buildTimerSteps(twenty);
assert.equal(activePourCue(twenty, timerSteps[0], 6000).remainingMs, 3000);
assert.equal(activePourCue(twenty, timerSteps[0], 9000).name, 'Wait');
const middle = { timerSteps, stepIndex: 1, target: pourTargets(timerSteps)[1], connected: true };
assert.equal(holdForPour({ ...middle, grams: 126 }), true);
assert.equal(holdForPour({ ...middle, grams: 200, reachedAtMs: { 1: 51000 } }), false);
assert.equal(holdForPour({ ...middle, grams: 126, connected: false }), false);
assert.equal(activePourCue(twenty, timerSteps[1], 18000, false).name, undefined);
assert.equal(activePourCue(twenty, timerSteps[1], 12000, true).name, 'Wait');
assert.equal(activePourCue(twenty, timerSteps[2], 14000).name, 'Drawdown');
assert.match(activePourCue(twenty, timerSteps[2], 14000).action, /shallow pool/);
assert.equal(activePourCue(twenty, timerSteps[2], 63000, true).name, 'Drawdown');
const legacy = structuredClone(twenty);
legacy.rulesVersion = 'v60-hot-rules-v11-lift-drain';
for (const step of legacy.steps) {
  delete step.pourSeconds;
  delete step.gramsPerSecond;
  delete step.waitForPour;
}
assert.equal(v60RecipeCarriesOver(legacy), false);
assert.equal(v60RecipeCarriesOver({ ...legacy, technique: 'mameya-card-five' }), true);
assert.deepEqual(buildTimerSteps(legacy).slice(0, 3).map(({ step }) => step.gramsPerSecond), [7.5, 15, 10]);
assert.equal(legacy.steps[1].gramsPerSecond, undefined);

// No bean intent picks it; only Leaves' own beans (their card) and requests.
const intents = [{}, { finesRisk: 'high' }, { finesRisk: 'low', energyTendency: 'higher' }, { energyTendency: 'lower' },
  { techniquePreference: 'bloom-led-pulse' }, { techniquePreference: 'low-agitation-center' }, { desiredStrength: 'stronger' }];
for (const intent of intents) {
  for (const dose of [12, 15, 20, 30]) assert.notEqual(generateV60Recipe(intent, { dose }).technique, 'leaves-v60-card');
}
const laJoya = { name: 'Mexico La Joya', roaster: 'Leaves Coffee', origin: 'Mexico', process: 'Natural', roastLevel: 'light' };
const laJoyaIntent = buildExtractionIntent(laJoya, { cupStructureFamily: 'clean-natural-fruit' });
assert.deepEqual(generateV60Recipe(laJoyaIntent, { dose: 20 }, normalizeRecipeEvidence(laJoya, null)).steps, twenty.steps);
assert.equal(generateV60Recipe(laJoyaIntent, { dose: 13 }, normalizeRecipeEvidence(laJoya, { cupStructureFamily: 'clean-natural-fruit' })).technique, 'leaves-v60-card', 'Leaves beans get Leaves\' card');
assert.notEqual(generateV60Recipe(laJoyaIntent, { dose: 13 }, normalizeRecipeEvidence({ ...laJoya, roaster: 'Onyx' }, null)).technique, 'leaves-v60-card');

const option = getV60TechniqueOption('leaves-v60-card');
assert.equal(option.name, 'Leaves Coffee V60 Card');
assert.equal(option.attribution.evidenceType, 'primary');
assert.ok(option.differences.some((line) => /13g to 200g at 92C/.test(line)));
assert.ok(option.differences.some((line) => /lifts it by the card's 2:00 limit/.test(line)));
assert.equal(getV60TechniqueOption('leaves-two-kettle'), null, 'the two-kettle competition routine is retired');

console.log('v60 Leaves technique passed');
