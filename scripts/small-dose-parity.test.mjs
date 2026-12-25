import assert from 'node:assert/strict';
import { KALITA_CONFIGURATION } from '../src/data/kalitaConfiguration.js';
import { SD1_CONFIGURATION } from '../src/data/sd1Configuration.js';
import { V60_DOSE_BOUNDS } from '../src/data/v60Configuration.js';
import { V60_SWITCH_DOSE_BOUNDS } from '../src/data/v60SwitchConfiguration.js';
import { KALITA_SOURCES } from '../src/data/manualSources/kalita.js';
import { SWITCH_SOURCES } from '../src/data/manualSources/switch.js';
import { buildTimerSteps } from '../src/lib/brewTimerSteps.js';
import { generateKalitaRecipe } from '../src/lib/kalitaAdapter.js';
import { generateKalitaIcedRecipe } from '../src/lib/kalitaIcedAdapter.js';
import { smallDoseTip } from '../src/lib/pourOverCoaching.js';
import { scaleRecipeForDose } from '../src/lib/recipeScaling.js';
import { createRecipePreview } from '../src/lib/ruphus/recipePreview.js';
import { adaptedDoseBounds, generateManualSourceTechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';
import { generateKasuyaSwitch, generateV60SwitchRecipe } from '../src/lib/v60SwitchAdapter.js';
import { generateV60RecipeForTechnique } from '../src/lib/v60Adapter.js';
import { v60SwitchDoseForRequest } from '../src/lib/v60Generation.js';

// Every hand brewer goes down to the same dose (Tal, 2026-12-25).
const MIN = 10;
for (const [name, bounds] of Object.entries({
  v60: V60_DOSE_BOUNDS, switch: V60_SWITCH_DOSE_BOUNDS, sd1: SD1_CONFIGURATION,
  'kalita 155': KALITA_CONFIGURATION['155'], 'kalita 185': KALITA_CONFIGURATION['185'],
})) assert.equal(bounds.minDose, MIN, `${name} minimum dose`);
for (const [input, expected] of [[9, 10], [10, 10], [14, 14], [31, 30]]) assert.equal(v60SwitchDoseForRequest(input), expected);

const generators = {
  'hot 155': (dose) => generateKalitaRecipe({}, { size: '155', dose }),
  'hot 185': (dose) => generateKalitaRecipe({}, { size: '185', dose }),
  'Kasuya Switch': (dose) => generateKasuyaSwitch({}, { dose }),
  ...Object.fromEntries(['light', 'medium', 'dark'].map((roast) => [`${roast} Switch`, (dose) => generateV60SwitchRecipe({}, { dose, roast })])),
  ...Object.fromEntries(['155', '185'].flatMap((size) => ['brew-over-ice', 'chill-after'].map((chillingMethod) => (
    [`iced ${size} ${chillingMethod}`, (dose) => generateKalitaIcedRecipe({}, { size, dose, chillingMethod })])))),
};
for (const [name, generate] of Object.entries(generators)) {
  for (const dose of [10, 11, 12, 13, 14]) {
    const recipe = generate(dose);
    const label = `${name} ${dose}g`;
    assert.equal(recipe.coffeeGrams, dose, label);
    assert.equal(recipe.steps.at(-1).waterTotal, recipe.waterGrams, label);
    assert.ok(buildTimerSteps(recipe)?.length, `${label} must run on the timer`);
    assert.ok(recipe.totalBrewTimeSeconds >= recipe.steps.at(-1).timeSeconds + 20, `${label} leaves time to drain`);
  }
  assert.throws(() => generate(9), /between 10g and/, name);
  // Resizing a saved 15g recipe, in the sheet and through Ruphus, lands on 10g.
  const resized = createRecipePreview({ recipe: generate(15), dose: 10 });
  assert.equal(resized.coffeeGrams, 10, name);
  assert.ok(buildTimerSteps(resized)?.length, name);
  assert.throws(() => createRecipePreview({ recipe: generate(15), dose: 9 }), /unsupported-dose/, name);
  const tip = name.includes('Switch') ? /valve closed about 10 seconds longer/ : /slightly finer/;
  assert.match(smallDoseTip(generate(10)), tip, name);
  assert.match(smallDoseTip(generate(11)), tip, name);
  assert.equal(smallDoseTip(generate(12)), null, name);
}
assert.equal(smallDoseTip({ device: 'sd1', coffeeGrams: 10 }), null, 'the SD1 recipes are written for 10g');
assert.equal(scaleRecipeForDose(generateKasuyaSwitch({}, { dose: 20 }), 10).coffeeGrams, 10);

// A Wave 185 under 15g has a thinner bed than the 155, so it cannot be given
// a longer clock than the 155 at the same dose.
for (const dose of [10, 12, 14]) {
  assert.ok(generators['hot 185'](dose).totalBrewTimeSeconds <= generators['hot 155'](dose).totalBrewTimeSeconds, `185 ${dose}g total`);
}

// Published recipes that resize go down to 10g too.
const sourceConfiguration = (record, dose) => ({
  device: record.equipment.brewer === 'switch' ? 'v60' : 'kalita',
  variant: record.equipment.brewer === 'switch' ? 'switch' : 'wave',
  size: record.equipment.size, model: record.equipment.model, filter: record.equipment.filter,
  material: record.equipment.material, mode: record.mode, dose,
});
const source = (id, dose) => {
  const record = [...KALITA_SOURCES, ...SWITCH_SOURCES].find((item) => item.id === id);
  return generateManualSourceTechniqueOption(id, {}, sourceConfiguration(record, dose)).recipe;
};
for (const record of [...KALITA_SOURCES, ...SWITCH_SOURCES]) {
  const bounds = adaptedDoseBounds(record);
  if (bounds) assert.equal(bounds[0], MIN, record.id);
}
const lift = (recipe) => [recipe.finish.minSeconds, recipe.finish.maxSeconds];
// The Glitch lift falls with the dose and never jumps back up below 12g. It
// waits 10 s after the final pour, which ends at 1:35: Tal finished the pour
// and was told to lift about two seconds later (2026-12-25).
for (const id of ['glitch-origami-wave-155-2026', 'glitch-origami-wave-185-guide']) {
  for (const dose of [10, 11, 12]) assert.deepEqual(lift(source(id, dose)), [105, 110], `${id} ${dose}g`);
}
for (const id of ['leaves-pinn-wave-155-guide', 'leaves-pinn-wave-185-guide']) {
  const recipe = source(id, 10);
  const last = recipe.stages.filter((stage) => stage.kind === 'pour').at(-1);
  assert.ok(lift(recipe)[0] >= last.trigger.seconds + last.durationSeconds + 35, id);
}
// The Tokyo Switch keeps its 2:00 release: a small dose is not steeped less.
const tokyo = source('japan-switch-03-hybrid', 10);
assert.equal(tokyo.waterGrams, 160);
assert.equal(tokyo.stages.at(-1).trigger.seconds, 120);
assert.deepEqual(lift(tokyo), [180, 180]);
assert.match(smallDoseTip(tokyo), /valve closed/);
for (const id of ['glitch-origami-wave-155-2026', 'glitch-origami-wave-185-guide']) {
  let previous = 0;
  for (let dose = 10; dose <= 20; dose += 0.5) {
    const recipe = source(id, dose);
    const last = recipe.stages.filter((stage) => stage.kind === 'pour').at(-1);
    const [from, to] = lift(recipe);
    assert.ok(from - last.trigger.seconds - last.durationSeconds >= 10, `${id} ${dose}g lifts too soon after the last pour`);
    assert.ok(from >= previous && to > from, `${id} ${dose}g lift falls with the dose`);
    previous = from;
  }
}
// Both Glitch V60 recipes: even the early end of the lift window waits.
for (const technique of ['glitch-v60-guide', 'glitch-card']) {
  let previous = 0;
  for (let dose = 10; dose <= 30; dose += 0.5) {
    const recipe = generateV60RecipeForTechnique(technique, {}, { dose });
    const last = recipe.steps.at(-2);
    assert.ok(recipe.guideRangeSeconds[0] - last.timeSeconds - last.pourSeconds >= 10, `${technique} ${dose}g lifts too soon after the last pour`);
    assert.ok(recipe.steps.at(-1).timeSeconds >= previous, `${technique} ${dose}g lift falls with the dose`);
    previous = recipe.steps.at(-1).timeSeconds;
  }
}
// Mameya's three pours: one lift cue, at least 10 s after the last pour. 12g
// used to open its cue at 1:25, five seconds early and before 11g.
for (let dose = 10, previous = 0; dose <= 30; dose += 0.5) {
  const { steps } = generateV60RecipeForTechnique('mameya-three-pour', {}, { dose });
  const [last, lift] = steps.slice(-2);
  assert.ok(lift.timeSeconds - last.timeSeconds - last.pourSeconds >= 10, `Mameya ${dose}g lifts too soon after the last pour`);
  assert.ok(lift.timeSeconds >= previous, `Mameya ${dose}g lift falls with the dose`);
  previous = lift.timeSeconds;
}
console.log('small dose parity passed');
