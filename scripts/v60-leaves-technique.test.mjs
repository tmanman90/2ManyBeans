import assert from 'node:assert/strict';
import { generateV60Recipe, generateV60RecipeForTechnique, validateV60Candidate } from '../src/lib/v60Adapter.js';
import { buildExtractionIntent } from '../src/lib/extractionIntent.js';
import { buildTimerSteps } from '../src/lib/brewTimerSteps.js';
import { getV60TechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';

// Leaves Coffee Roasters bar, Tokyo (two brews filmed 2026-11-28): bloom,
// three short center pulses, two steady center pours, dripper pulled about
// 1:35 to 1:45. 12g/180g from Leaves' published competition brew.
const exact = generateV60RecipeForTechnique('leaves-center-pour', {}, { dose: 12, grinder: 'fellow-ode-gen2' });
assert.equal(validateV60Candidate(exact).valid, true, validateV60Candidate(exact).errors.join(', '));
assert.deepEqual(exact.steps.map((step) => step.timeSeconds), [0, 15, 45, 60, 95]);
assert.deepEqual(exact.steps.map((step) => step.waterTotal), [50, 90, 135, 180, 180]);
assert.equal(exact.ratio, '1:15');
// Pulled at 1:34 and about 1:44 on video, so the brew ends by 1:40.
assert.equal(exact.guideTargetSeconds, 100);
assert.deepEqual(exact.guideRangeSeconds, [95, 105]);
assert.match(exact.steps.at(-1).action, /lift the dripper off the server by 1:40/i);
// Timings line up with the video: pours of about 8 s at ~6 g/s, 2 s pulses
// about 8 s apart, and real pauses between the phases.
assert.match(exact.steps[0].action, /50g over about 8 seconds/);
assert.match(exact.steps[1].action, /three short pulses.*about 2 seconds.*wait about 6 seconds.*by 0:33/i);
assert.match(exact.steps[2].action, /about 8 seconds/);
assert.match(exact.steps[3].action, /about 8 seconds/);
// Pour path: the spout tip was visible and stayed over the center; no circles.
for (const step of exact.steps.slice(0, 4)) {
  assert.match(step.action, /center/i, step.action);
  assert.doesNotMatch(step.action, /spiral|small circles,|circles about|in circles/i, step.action);
}
assert.ok(exact.steps.every((step) => !/\b(?:gently swirl|give .* swirl|stir once)\b/i.test(step.action)), 'no agitation steps');
assert.doesNotMatch(exact.tips, /occasional drips/i, 'early-pull tips must not say to wait for drawdown');
assert.equal(exact.grindSize.microns, 836);
assert.equal(buildTimerSteps(exact).length, 5);

// What the videos could not show stays marked as the app's: the temperature
// (bean temperature, 95C by default) and the brewer (a fluted cone there).
assert.equal(exact.waterTemp.celsius, 95);
assert.equal(generateV60RecipeForTechnique('leaves-center-pour', { targetTemperatureC: 92 }, { dose: 12 }).waterTemp.celsius, 92);
assert.equal(exact.sourceLineage.status, 'adapted');
assert.deepEqual(exact.sourceLineage.changedFields, ['temperature', 'brewer']);
assert.equal(exact.sourceLineage.parameterSources.temperature, 'v60-adaptation-bounded-v1');
assert.equal(exact.sourceLineage.parameterSources.cadence, 'leaves-center-pour-observed-v1');
assert.match(exact.sourceLineage.adaptation, /^Observed method: Leaves Coffee Roasters.*Kettle temperature was not recorded.*fluted black cone.*V60 02/);

// Bigger doses keep the order and flow, stretch the clock only as needed,
// and always leave a pause before each phase and an early pull.
let lastGuide = 0;
for (const dose of [15, 18, 20, 24, 30]) {
  const recipe = generateV60RecipeForTechnique('leaves-center-pour', {}, { dose });
  assert.equal(validateV60Candidate(recipe).valid, true, `${dose}g: ${validateV60Candidate(recipe).errors.join(', ')}`);
  assert.equal(buildTimerSteps(recipe).length, 5);
  const [bloom, pulses, third, last, pull] = recipe.steps;
  assert.equal(last.waterTotal, recipe.waterGrams);
  assert.equal(pull.waterTotal, recipe.waterGrams);
  const seconds = (step) => Number(step.action.match(/over about (\d+) seconds/)[1]);
  assert.ok(pulses.timeSeconds - seconds(bloom) >= 6, `${dose}g rests after the bloom`);
  const pulsesEnd = Number(pulses.action.match(/by (\d):(\d\d)/).slice(1).reduce((min, sec) => Number(min) * 60 + Number(sec)));
  assert.ok(third.timeSeconds - pulsesEnd >= 6, `${dose}g rests after the pulses`);
  assert.ok(last.timeSeconds - third.timeSeconds - seconds(third) >= 5, `${dose}g rests before the last pour`);
  assert.ok(pull.timeSeconds - last.timeSeconds - seconds(last) >= 25, `${dose}g pulls about 25 s after the last pour`);
  assert.equal(recipe.guideTargetSeconds, pull.timeSeconds + 5);
  assert.ok(recipe.guideTargetSeconds >= lastGuide && recipe.guideTargetSeconds <= 140, `${dose}g stays a short brew`);
  lastGuide = recipe.guideTargetSeconds;
}

// On request only: the beans Leaves brewed are unknown, so no intent picks it.
const intents = [{}, { finesRisk: 'high' }, { finesRisk: 'low', energyTendency: 'higher' }, { energyTendency: 'lower' },
  { techniquePreference: 'bloom-led-pulse' }, { techniquePreference: 'low-agitation-center' }, { desiredStrength: 'stronger' }];
for (const intent of intents) {
  for (const dose of [12, 15, 20, 30]) assert.notEqual(generateV60Recipe(intent, { dose }).technique, 'leaves-center-pour');
}
const natural = { name: 'Finca Maya Geisha', origin: 'Panama', process: 'Natural', roastLevel: 'light' };
assert.notEqual(generateV60Recipe(buildExtractionIntent(natural, { cupStructureFamily: 'clean-natural-fruit' }), { dose: 12 }).technique, 'leaves-center-pour');

const option = getV60TechniqueOption('leaves-center-pour');
assert.equal(option.name, 'Leaves Coffee Center Pour');
assert.equal(option.attribution.evidenceType, 'observed');
assert.ok(option.differences.some((line) => /not a published recipe/.test(line)));
assert.ok(option.differences.some((line) => /estimated/.test(line)));

console.log('v60 Leaves technique passed');
