import assert from 'node:assert/strict';
import { generateV60Recipe, generateV60RecipeForTechnique, validateV60Candidate } from '../src/lib/v60Adapter.js';
import { buildExtractionIntent } from '../src/lib/extractionIntent.js';
import { buildTimerSteps } from '../src/lib/brewTimerSteps.js';
import { getV60TechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';

// Leaves Coffee Roasters' routine (Acaia video, Japan Brewers Cup 2025):
// 35g and 65g at 95C at 0:00 and 0:25, the last 80g at 78C at 0:45, drip
// stopped at 1:30. Pour path from Tal's bar videos (2026-11-28): small
// circles in every pour.
const exact = generateV60RecipeForTechnique('leaves-two-kettle', {}, { dose: 12, grinder: 'fellow-ode-gen2' });
assert.equal(validateV60Candidate(exact).valid, true, validateV60Candidate(exact).errors.join(', '));
assert.deepEqual(exact.steps.map((step) => step.timeSeconds), [0, 25, 45, 85]);
assert.deepEqual(exact.steps.map((step) => step.waterTotal), [35, 100, 180, 180]);
assert.equal(exact.ratio, '1:15');
assert.equal(exact.guideTargetSeconds, 90, 'Leaves stops the drip at 1:30');
assert.deepEqual(exact.guideRangeSeconds, [85, 95]);
assert.match(exact.steps.at(-1).action, /lift the dripper off the server by 1:30.*about 125g in the server/i);

// Two kettles: the first two pours at 95C, the last at 78C, with a prep step
// for the second kettle. The bean's own temperature does not override it.
assert.equal(exact.waterTemp.celsius, 95);
assert.equal(generateV60RecipeForTechnique('leaves-two-kettle', { targetTemperatureC: 92 }, { dose: 12 }).waterTemp.celsius, 95);
assert.match(exact.steps[0].action, /from the 95°C kettle/);
assert.match(exact.steps[1].action, /from the 95°C kettle/);
assert.match(exact.steps[2].action, /^Switch to the 78°C kettle\./);
assert.ok(exact.prepSteps.some((step) => /second kettle to 78°C/.test(step.action)));
assert.ok(!generateV60RecipeForTechnique('mameya-three-pour', {}, { dose: 12 }).prepSteps.some((step) => /second kettle/.test(step.action)), 'one-kettle methods keep their prep');

// Pour path: small circles in every pour, spout low, no agitation.
for (const step of exact.steps.slice(0, 3)) assert.match(step.action, /small circles/, step.action);
assert.match(exact.steps[0].action, /about 2 to 3 cm across and a little faster than one a second/);
assert.match(exact.steps[0].action, /spout low, just above the dripper rim/);
assert.ok(exact.steps.every((step) => !/\b(?:gently swirl|give .* swirl|stir once)\b/i.test(step.action)), 'no agitation steps');
assert.doesNotMatch(exact.tips, /occasional drips/i, 'early-pull tips must not say to wait for drawdown');
assert.equal(exact.grindSize.microns, 806, 'starts at the top of Leaves\' 500-800 micron range');
assert.equal(buildTimerSteps(exact).length, 4);

// Lineage: Leaves' numbers, with the ratio (13g on stage) and the brewer
// (Origami Pinn) marked as the app's changes.
assert.equal(exact.sourceLineage.status, 'adapted');
assert.ok(exact.sourceLineage.changedFields.includes('ratio'));
assert.ok(exact.sourceLineage.changedFields.includes('brewer'));
assert.ok(!exact.sourceLineage.changedFields.includes('temperature'));
assert.equal(exact.sourceLineage.parameterSources.temperature, 'leaves-two-kettle-v1');
assert.match(exact.sourceLineage.adaptation, /^Published method: Leaves Coffee Roasters.*Origami Pinn dripper.*V60 02/);

// Bigger doses keep the order, the kettle switch and an early pull; a pour
// starts late only when the one before it needs the time.
let lastGuide = 0;
for (const dose of [15, 18, 20, 24, 30]) {
  const recipe = generateV60RecipeForTechnique('leaves-two-kettle', {}, { dose });
  assert.equal(validateV60Candidate(recipe).valid, true, `${dose}g: ${validateV60Candidate(recipe).errors.join(', ')}`);
  assert.equal(buildTimerSteps(recipe).length, 4);
  const [bloom, second, last, pull] = recipe.steps;
  const seconds = (step) => Number(step.action.match(/over about (\d+) seconds/)[1]);
  assert.ok(second.timeSeconds >= 25 && second.timeSeconds - seconds(bloom) >= 8, `${dose}g rests after the bloom`);
  assert.ok(last.timeSeconds >= 45 && last.timeSeconds - second.timeSeconds - seconds(second) >= 3, `${dose}g ends pour 2 before the switch`);
  assert.match(last.action, /^Switch to the 78°C kettle/);
  assert.equal(last.waterTotal, recipe.waterGrams);
  assert.ok(pull.timeSeconds - last.timeSeconds - seconds(last) >= 25, `${dose}g pulls about 25 s after the last pour`);
  assert.equal(recipe.guideTargetSeconds, pull.timeSeconds + 5);
  assert.ok(recipe.guideTargetSeconds >= lastGuide && recipe.guideTargetSeconds <= 125, `${dose}g stays a short brew`);
  lastGuide = recipe.guideTargetSeconds;
}

// On request only: no intent picks it automatically.
const intents = [{}, { finesRisk: 'high' }, { finesRisk: 'low', energyTendency: 'higher' }, { energyTendency: 'lower' },
  { techniquePreference: 'bloom-led-pulse' }, { techniquePreference: 'low-agitation-center' }, { desiredStrength: 'stronger' }];
for (const intent of intents) {
  for (const dose of [12, 15, 20, 30]) assert.notEqual(generateV60Recipe(intent, { dose }).technique, 'leaves-two-kettle');
}
const geisha = { name: 'Finca Maya Geisha', origin: 'Panama', process: 'Natural', roastLevel: 'light' };
assert.notEqual(generateV60Recipe(buildExtractionIntent(geisha, { cupStructureFamily: 'clean-natural-fruit' }), { dose: 12 }).technique, 'leaves-two-kettle');

const option = getV60TechniqueOption('leaves-two-kettle');
assert.equal(option.name, 'Leaves Coffee Two-Kettle');
assert.equal(option.attribution.evidenceType, 'primary');
assert.ok(option.differences.some((line) => /95C.*78C/.test(line)));
assert.ok(option.differences.some((line) => /two kettles/i.test(line)));

console.log('v60 Leaves technique passed');
