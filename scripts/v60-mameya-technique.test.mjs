import assert from 'node:assert/strict';
import { generateV60Recipe, generateV60RecipeForTechnique, isMameyaV60Family, mameyaHomeVariation, validateV60Candidate, v60RecipeCarriesOver } from '../src/lib/v60Adapter.js';
import { buildExtractionIntent } from '../src/lib/extractionIntent.js';
import { buildTimerSteps } from '../src/lib/brewTimerSteps.js';
import { getV60TechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';
import { currentPourOverTips } from '../src/lib/pourOverCoaching.js';

// Koffee Mameya V60 (2026-11-27): 12g/180g, three equal pours 35 s apart
// (0:00/0:35/1:10), as both recipe cards ("60ml x3 / 35sec") and both
// counter videos show; small circles, no agitation, dripper lifted off by 1:30
// before drawdown ends.
const exact = generateV60RecipeForTechnique('mameya-three-pour', {}, { dose: 12, grinder: 'fellow-ode-gen2' });
assert.equal(validateV60Candidate(exact).valid, true, validateV60Candidate(exact).errors.join(', '));
assert.deepEqual(exact.steps.map((step) => step.timeSeconds), [0, 35, 70, 90]);
assert.deepEqual(exact.steps.map((step) => step.waterTotal), [60, 120, 180, 180]);
assert.equal(exact.ratio, '1:15');
assert.equal(exact.guideTargetSeconds, 90, 'the brew ends at the 1:30 pull, not at drawdown');
assert.deepEqual(exact.guideRangeSeconds, [85, 95]);
assert.match(exact.steps.at(-1).action, /Finish around 1:30\. Lift the dripper/);
assert.equal(exact.steps.at(-1).pullWindowSeconds, 0, 'one lift cue at 1:30, like every other dose');
// Pour path from the video (frame tracking of the kettle neck): pour 1 holds
// the center 2-3 s then small circles about once a second, pour 2 is small
// circles the whole way, pour 3 circles for the first half then holds still
// in the center.
assert.match(exact.steps[0].action, /about 6g per second/);
assert.match(exact.steps[0].action, /center for the first 2 to 3 seconds.*small circles, about one per second and about 3 cm across/i);
assert.match(exact.steps[1].action, /small circles the whole way.*about one per second/i);
assert.match(exact.steps[2].action, /small circles for the first half \(one spiral out and back\).*hold the spout still in the center/i);
assert.ok(exact.steps.every((step) => !/\b(?:gently swirl|give .* swirl|stir once)\b/i.test(step.action)), 'no agitation steps');
assert.doesNotMatch(exact.tips, /occasional drips/i, 'early-pull tips must not say to wait for drawdown');
// The cards say medium to medium-fine; the app starts at 800 microns.
assert.equal(exact.grindSize.microns, 806);
assert.equal(exact.grindSize.setting, '7');
assert.match(exact.tips, /^Treat the lift time as a starting point/, 'same tip as every other dose');
assert.ok(buildTimerSteps(exact).length === 4);

// 90C is the house temperature and is part of the method: a bean's usual
// temperature does not override it.
assert.equal(exact.waterTemp.celsius, 90);
assert.equal(generateV60RecipeForTechnique('mameya-three-pour', { targetTemperatureC: 96 }, { dose: 12 }).waterTemp.celsius, 90);
assert.equal(exact.sourceLineage.status, 'original', 'the 12g recipe is the house recipe as given');
assert.ok(!exact.sourceLineage.changedFields.includes('temperature'));
assert.equal(exact.sourceLineage.parameterSources.temperature, 'mameya-three-pour-observed-v1');
assert.equal(exact.sourceLineage.parameterSources.cadence, 'mameya-three-pour-observed-v1');
assert.match(exact.sourceLineage.adaptation, /^Observed method: Koffee Mameya/);

// Direct 20g guidance from the shop supersedes the earlier home schedule.
const twenty = generateV60RecipeForTechnique('mameya-three-pour', {}, { dose: 20 });
assert.deepEqual(twenty.steps.map((step) => step.waterTotal), [100, 200, 300, 300]);
assert.deepEqual(twenty.steps.map((step) => step.timeSeconds), [0, 35, 70, 100]);
assert.equal(twenty.guideTargetSeconds, 100);
assert.match(twenty.steps.at(-1).action, /around 1:40/);
assert.match(twenty.tips, /coarser.*same pour times/);
assert.match(twenty.tips, /keep the recipe even if water sits high/);
const savedTips = 'If the water drains slowly or the cup tastes bitter or drying, grind slightly coarser. Keep the same pour times.';
const saved = Object.freeze({ ...twenty, tips: savedTips });
assert.equal(currentPourOverTips(saved), twenty.tips);
assert.equal(currentPourOverTips({ ...saved, tips: 'My preferred grind' }), 'My preferred grind');
assert.equal(currentPourOverTips({ ...saved, technique: 'other' }), savedTips);
assert.equal(generateV60RecipeForTechnique('mameya-three-pour', {}, { dose: 15 }).tips, twenty.tips);
const home = mameyaHomeVariation(twenty);
assert.equal(validateV60Candidate(home).valid, true);
assert.deepEqual(home.steps.map(s => s.timeSeconds), [0, 35, 70, 125]);
assert.deepEqual(home.steps.slice(0, 3).map(s => s.pourSeconds), [17, 17, 17]);
assert.equal(home.sourceLineage.status, 'adapted');
assert.equal(mameyaHomeVariation(exact), null);
assert.equal(twenty.steps[0].pourSeconds, 10);
assert.deepEqual(buildTimerSteps(twenty).slice(0, 3).map(t => t.step.gramsPerSecond), [10,10,10]);

// Both reference doses and larger home adaptations keep real pauses.
for (const dose of [15, 20, 30]) {
  const recipe = generateV60RecipeForTechnique('mameya-three-pour', {}, { dose });
  assert.equal(validateV60Candidate(recipe).valid, true, `${dose}g: ${validateV60Candidate(recipe).errors.join(', ')}`);
  assert.equal(recipe.sourceLineage.status, dose === 20 ? 'original' : 'scaled');
  assert.equal(recipe.waterTemp.celsius, 90);
  assert.equal(recipe.sourceLineage.changedFields.includes('cadence'), dose !== 20);
  const [first, second, third, pull] = recipe.steps;
  assert.equal(third.waterTotal, recipe.waterGrams);
  assert.equal(second.timeSeconds, 35);
  assert.equal(third.timeSeconds, 70);
  assert.ok(recipe.guideTargetSeconds - third.timeSeconds - Number(third.action.match(/over about (\d+) seconds/)[1]) >= 10, `${dose}g: the dripper comes off at least the card's 10 s after the last pour ends`);
  const pourSeconds = Number(first.action.match(/over about (\d+) seconds/)[1]);
  assert.ok(second.timeSeconds - pourSeconds >= 5, `${dose}g leaves a pause between pours`);
  assert.equal(recipe.guideTargetSeconds, { 15: 94, 20: 100, 30: 105 }[dose]);
  assert.equal(pull.waterTotal, recipe.waterGrams);
  assert.equal(recipe.guideTargetSeconds, pull.timeSeconds);
  assert.ok(buildTimerSteps(recipe).length === 4);
}

// Abstract intents with no light roast behind them never land on it.
const intents = [{}, { finesRisk: 'high' }, { finesRisk: 'low', energyTendency: 'higher' }, { energyTendency: 'lower' },
  { techniquePreference: 'bloom-led-pulse' }, { techniquePreference: 'low-agitation-center' }, { desiredStrength: 'stronger' }];
for (const intent of intents) {
  for (const dose of [12, 15, 20, 30]) assert.notEqual(generateV60Recipe(intent, { dose }).technique, 'mameya-three-pour');
}

// Light roasts get Mameya across processes, origins and doses.
const technique = (bean, research = null, dose = 15) => generateV60Recipe(buildExtractionIntent(bean, research), { dose }).technique;
const alo = { name: 'Alo Zero Washed', origin: 'Ethiopia', process: 'Washed', roastLevel: 'light' };
for (const dose of [12, 15, 20, 24]) {
  const recipe = generateV60Recipe(buildExtractionIntent(alo, { cupStructureFamily: 'washed-ethiopia-clarity' }), { dose });
  assert.equal(recipe.technique, 'mameya-three-pour', `Alo-like bean at ${dose}g`);
  assert.equal(recipe.waterTemp.celsius, 90);
  assert.equal(recipe.waterGrams, Math.round(dose * 15));
  assert.match(recipe.reasoning, /35 seconds apart/);
}
const aloResearch = { cupStructureFamily: 'washed-ethiopia-clarity' };
assert.equal(technique({ ...alo, roastLevel: 'Ultra-Light' }, aloResearch), 'mameya-three-pour');
assert.equal(technique({ ...alo, origin: 'Colombia', variety: 'Gesha' }, { cupStructureFamily: 'washed-floral-clarity' }), 'mameya-three-pour');
assert.equal(isMameyaV60Family(buildExtractionIntent(alo, aloResearch)), true);

const tresDragones = { name: 'Tres Dragones', origin: 'Colombia', process: 'Natural', roastLevel: 'light' };
const lights = [
  [tresDragones, { cupStructureFamily: 'clean-natural-fruit' }],
  [{ ...alo, process: 'Natural' }, aloResearch],
  [{ ...alo, process: 'Honey' }, aloResearch],
  [{ ...alo, process: 'Washed Anaerobic' }, aloResearch],
  [alo, { ...aloResearch, processingNuance: 'co-fermented with fruit' }],
  [{ ...alo, origin: 'Kenya' }, { cupStructureFamily: 'washed-kenya-clarity' }],
  [{ ...alo, origin: 'Colombia' }, { cupStructureFamily: 'generic-washed' }],
  [alo, { cupStructureFamily: 'processed-clarity' }],
  [alo, { cupStructureFamily: 'medium-washed' }],
  [alo, null],
  [{ roastLevel: '浅煎り' }, null],
  [{ ...alo, process: 'Washed Anaerobic', brewingRec: 'This coffee can stall; watch for slow drawdown.' }, { cupStructureFamily: 'processed-clarity' }],
];
for (const [bean, research] of lights) {
  for (const dose of [12, 15, 20, 23.3, 25, 30]) {
    const card = generateV60Recipe(buildExtractionIntent(bean, research), { dose });
    assert.equal(card.technique, 'mameya-three-pour', JSON.stringify({ bean, research }));
    assert.equal(card.waterGrams, Math.round(15 * dose));
    assert.equal(card.waterTemp.celsius, 90);
    if (dose === 20) assert.deepEqual(card.steps.map(s => s.timeSeconds), [0, 35, 70, 100]);
  }
}
const outside = [
  [{ ...alo, roastLevel: 'medium' }, aloResearch],
  [{ ...alo, roastLevel: 'light-medium' }, aloResearch],
  [{ ...alo, roastLevel: 'medium-light' }, aloResearch],
  [{ ...alo, roastLevel: 'dark' }, aloResearch],
  [{ ...alo, roastLevel: '' }, aloResearch],
];
for (const [bean, research] of outside) {
  assert.notEqual(technique(bean, research), 'mameya-three-pour', JSON.stringify({ bean, research }));
}
const old = { ...generateV60Recipe({ finesRisk: 'high' }, { dose: 20 }), rulesVersion: 'v60-hot-rules-v14-mameya' };
assert.equal(v60RecipeCarriesOver(old, null, alo), false);
assert.equal(v60RecipeCarriesOver(old, null, { roastLevel: 'medium' }), true);
assert.equal(v60RecipeCarriesOver(old, null, { ...alo, recipeProvenance: { v60_hot: { source: 'apply', revisionId: 'chosen' } }, activeRevisionIds: { v60_hot: 'chosen' } }), true);
assert.equal(v60RecipeCarriesOver({ ...old, reasonCodes: ['EXPLICIT_TECHNIQUE_SELECTION'] }, null, alo), true);
assert.equal(v60RecipeCarriesOver({ ...old, recipePreview: { version: 1 } }, null, alo), true);
assert.equal(v60RecipeCarriesOver({ ...exact, rulesVersion: old.rulesVersion }, null, alo), true);
// A roaster's own complete V60 recipe still wins over the family rule.
const roasterRecipe = { id: 'roaster-v60', mode: 'hot', device: 'v60', configuration: 'V60 02', status: 'original', canonicalUrl: 'https://roaster.example/v60', doseGrams: 15, ratio: 16, temperatureC: 94, grind: 'medium', geometry: 'center spiral', cadence: '45s', agitation: 'low', guideSeconds: 180, steps: [{ timeSeconds: 0, waterTotal: 45, action: 'Bloom with a small spiral.' }, { timeSeconds: 45, waterTotal: 240, action: 'Pour a center spiral.' }] };
assert.equal(generateV60Recipe(buildExtractionIntent(alo, aloResearch), { dose: 15 }, { sourceInsights: { brewRecipes: [roasterRecipe] } }).technique, 'direct-roaster-v60');

// Other families keep their drawdown-based finish.
const hoffmann = generateV60RecipeForTechnique('hoffmann-small-pulses', {}, { dose: 15 });
assert.equal(hoffmann.guideTargetSeconds, 180);
assert.match(hoffmann.tips, /occasional drips/);

const option = getV60TechniqueOption('mameya-three-pour');
assert.equal(option.name, 'Koffee Mameya Three-Pour');
assert.equal(option.attribution.evidenceType, 'observed');
assert.ok(option.differences.some((line) => /Mameya confirmed.*1:40/.test(line)));
assert.ok(option.differences.some((line) => line.includes(twenty.tips)));
assert.ok(option.differences.some((line) => /35 seconds apart \(0:00, 0:35, 1:10\)/.test(line)));

console.log('v60 Mameya technique passed');
