import assert from 'node:assert/strict';
import { KALITA_CONFIGURATION } from '../src/data/kalitaConfiguration.js';
import { SD1_CONFIGURATION } from '../src/data/sd1Configuration.js';
import { V60_DOSE_BOUNDS } from '../src/data/v60Configuration.js';
import { V60_SWITCH_DOSE_BOUNDS } from '../src/data/v60SwitchConfiguration.js';
import { KALITA_SOURCES } from '../src/data/manualSources/kalita.js';
import { SWITCH_SOURCES } from '../src/data/manualSources/switch.js';
import { activePourCue, buildTimerSteps, liftGapSeconds, liftsOnBed, recipeEndsWithPull } from '../src/lib/brewTimerSteps.js';
import { AIDEN_ICED_MIN_DOSE, transformAiden, transformToFlashBrew } from '../src/lib/flashBrewTransform.js';
import { generateKalitaRecipe } from '../src/lib/kalitaAdapter.js';
import { generateKalitaIcedRecipe } from '../src/lib/kalitaIcedAdapter.js';
import { GLITCH_BED_CUE, GLITCH_V60_LIFT, GLITCH_WAVE_LIFT, smallDoseTip } from '../src/lib/pourOverCoaching.js';
import { scaleRecipeForDose } from '../src/lib/recipeScaling.js';
import { createRecipePreview } from '../src/lib/ruphus/recipePreview.js';
import { adaptedDoseBounds, generateManualSourceTechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';
import { generateKasuyaSwitch, generateV60SwitchRecipe } from '../src/lib/v60SwitchAdapter.js';
import { manualSourceRecipeView } from '../src/lib/manualSourceRecipeView.js';
import { generateV60RecipeForTechnique, v60RecipeCarriesOver } from '../src/lib/v60Adapter.js';
import { v60SwitchDoseForRequest } from '../src/lib/v60Generation.js';
import { resolveV60Configuration } from '../src/lib/v60InventoryEvaluation.js';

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
// Glitch at 10-12g ends on the bed, with 15-20 s after the 1:35 final pour as
// the guide on the Wave. The app used to say lift about two seconds after the
// pour (2026-12-25).
for (const id of ['glitch-origami-wave-155-2026', 'glitch-origami-wave-185-guide']) {
  for (const dose of [10, 11, 12]) {
    const recipe = source(id, dose);
    assert.deepEqual(lift(recipe), [110, 115], `${id} ${dose}g`);
    const steps = buildTimerSteps(recipe);
    assert.ok(liftsOnBed(steps));
    assert.equal(steps.at(-2).step.liftAfterPourSeconds, 15);
    assert.equal(steps.at(-1).step.action, GLITCH_WAVE_LIFT.cue);
    assert.equal(activePourCue(recipe, steps.at(-2), 15000).action, GLITCH_WAVE_LIFT.cue);
    const view = manualSourceRecipeView(recipe);
    assert.equal(view.sourceFinishLabel, `${GLITCH_BED_CUE} Usually around 1:50–1:55.`);
    assert.doesNotMatch(JSON.stringify([view.steps, view.sourceFinishLabel, view.reasoning]), /shallow pool/);
  }
  assert.equal(liftsOnBed(buildTimerSteps(source(id, 13))), false);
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
    // 12.5g is the first dose back on the clock blend, a little under the
    // 12g guide. Every whole gram still rises.
    if (dose !== 12.5) assert.ok(from >= previous, `${id} ${dose}g lift falls with the dose`);
    assert.ok(to > from, `${id} ${dose}g`);
    previous = Math.max(previous, from);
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
// Both Glitch V60 recipes at 10-12g: the same bed cue, and the wider 10-40 s
// that a V60 source supports. For the card this is the app's inference, and the
// recipe says so.
for (const [technique, dose] of ['glitch-v60-guide', 'glitch-card'].flatMap((id) => [10, 11, 12].map((grams) => [id, grams]))) {
  const recipe = generateV60RecipeForTechnique(technique, {}, { dose });
  const steps = buildTimerSteps(recipe);
  const pourEnd = recipe.steps[2].timeSeconds + recipe.steps[2].pourSeconds;
  assert.ok(liftsOnBed(steps));
  assert.deepEqual(recipe.guideRangeSeconds, [pourEnd + 10, pourEnd + 40], `${technique} ${dose}g`);
  assert.equal(liftGapSeconds(recipe, steps), 10);
  assert.deepEqual([steps.at(-1).startSeconds, steps.at(-1).durationSeconds], [pourEnd + 10, 30]);
  assert.equal(recipe.steps[3].action, GLITCH_V60_LIFT.cue);
  assert.equal(activePourCue(recipe, steps[2], 60000).action, GLITCH_V60_LIFT.cue);
  // A saved recipe with the old clock lift is rebuilt, unless Tal chose it.
  const saved = { ...recipe, rulesVersion: 'v60-hot-rules-v15-light-roast' };
  assert.equal(v60RecipeCarriesOver(saved), false);
  assert.equal(v60RecipeCarriesOver(saved, null, { recipeProvenance: { v60_hot: { source: 'apply', revisionId: 'r1' } }, activeRevisionIds: { v60_hot: 'r1' } }), true);
}
for (const [technique, dose] of [['glitch-v60-guide', 13], ['glitch-v60-guide', 20], ['glitch-card', 13], ['glitch-card', 15], ['mameya-three-pour', 12], ['leaves-v60-card', 12]]) {
  const recipe = generateV60RecipeForTechnique(technique, {}, { dose });
  assert.equal(liftsOnBed(buildTimerSteps(recipe)), false, `${technique} ${dose}g`);
  assert.equal(v60RecipeCarriesOver({ ...recipe, rulesVersion: 'v60-hot-rules-v15-light-roast' }), true, `${technique} ${dose}g`);
}
// The V60 Switch is a different brewer: no Switch recipe takes the bed cue.
const switchRecipes = [10, 11, 12].flatMap((dose) => [
  ...Object.entries(generators).filter(([name]) => name.includes('Switch')).map(([name, generate]) => [`${name} ${dose}g`, generate(dose)]),
  ...SWITCH_SOURCES.filter((record) => adaptedDoseBounds(record)).map((record) => [`${record.id} ${dose}g`, source(record.id, dose)]),
]);
assert.ok(switchRecipes.length > 12);
for (const [name, recipe] of switchRecipes) {
  assert.equal(liftsOnBed(buildTimerSteps(recipe)), false, name);
  assert.ok(!JSON.stringify(recipe).includes(GLITCH_BED_CUE) && !JSON.stringify(buildTimerSteps(recipe)).includes('liftAfterPourSeconds'), name);
}

// "Pour done" goes on every recipe with a lift, and on no other. The SD1 ends
// with a lift too, but its source never says how long the last pour takes.
for (const technique of ['glitch-v60-guide', 'glitch-card', 'mameya-three-pour', 'mameya-card-five', 'mameya-card-six', 'leaves-v60-card', 'hoffmann-small-pulses', 'gentle-main-pour']) {
  for (const dose of [10, 12, 13, 15, 20, 30]) {
    const recipe = generateV60RecipeForTechnique(technique, {}, { dose });
    assert.equal(liftGapSeconds(recipe, buildTimerSteps(recipe)) > 0, recipeEndsWithPull(recipe), `${technique} ${dose}g`);
  }
}
for (const [name, recipe] of switchRecipes) assert.equal(liftGapSeconds(recipe, buildTimerSteps(recipe)), null, name);
for (const id of ['glitch-origami-wave-155-2026', 'glitch-origami-wave-185-guide', 'leaves-pinn-wave-155-guide', 'leaves-pinn-wave-185-guide']) {
  for (const dose of [10, 12, 15, 20]) assert.ok(liftGapSeconds(source(id, dose), buildTimerSteps(source(id, dose))) >= 15, `${id} ${dose}g`);
}
const sd1 = generateManualSourceTechniqueOption('mameya-sd1-kakeru-10', {}, { device: 'sd1', mode: 'hot', dose: 10 }).recipe;
assert.equal(recipeEndsWithPull(sd1), true);
assert.equal(liftGapSeconds(sd1, buildTimerSteps(sd1)), null);

// Mameya's three pours: one lift cue, at least 10 s after the last pour. 12g
// used to open its cue at 1:25, five seconds early and before 11g.
for (let dose = 10, previous = 0; dose <= 30; dose += 0.5) {
  const { steps } = generateV60RecipeForTechnique('mameya-three-pour', {}, { dose });
  const [last, lift] = steps.slice(-2);
  assert.ok(lift.timeSeconds - last.timeSeconds - last.pourSeconds >= 10, `Mameya ${dose}g lifts too soon after the last pour`);
  assert.ok(lift.timeSeconds >= previous, `Mameya ${dose}g lift falls with the dose`);
  previous = lift.timeSeconds;
}

// Chemex, AeroPress and French press recipes come from a model and are scaled
// in the sheet. Hot and iced, the step text has to agree with the water tile.
const step = (timeSeconds, action, waterTotal) => ({ time: `${Math.floor(timeSeconds / 60)}:${String(timeSeconds % 60).padStart(2, '0')}`, timeSeconds, action, waterTotal });
const written = {
  chemex: [270, [step(0, 'Add 30g of medium-coarse coffee.', 0), step(10, 'Bloom with 60g water over the coffee.', 60), step(45, 'Pour to 288g.', 288), step(90, 'Pour to 480 grams.', 480)]],
  aeropress: [150, [step(0, 'Add 30g coffee, then pour 480g water.', 480), step(120, 'Press gently.', 480)]],
  'french-press': [540, [step(0, 'Pour 480g water over 30g coffee.', 480), step(240, 'Break the crust.', 480)]],
};
for (const [device, [totalBrewTimeSeconds, steps]] of Object.entries(written)) {
  const saved = { device, coffeeGrams: 30, waterGrams: 480, ratio: '1:16', timerReady: true, totalBrewTimeSeconds, steps };
  const hot = scaleRecipeForDose(saved, MIN);
  const iced = transformToFlashBrew(hot, device, MIN);
  assert.deepEqual([hot.coffeeGrams, hot.waterGrams], [10, 160], device);
  assert.deepEqual([iced.coffeeGrams, iced.waterGrams, iced.iceGrams], [10, 96, 64], device);
  for (const recipe of [hot, iced]) {
    const text = recipe.steps.map((item) => item.action).join(' ');
    assert.ok(buildTimerSteps(recipe)?.length, `${device} must run on the timer`);
    assert.match(text, /\b10g (?:of medium-coarse )?coffee/, `${device} keeps the coffee dose`);
    assert.match(text, new RegExp(`\\b${recipe.waterGrams} ?g`), `${device} names its own water`);
    if (recipe.isIced) assert.doesNotMatch(text, /\b160 ?g/, `${device} iced must not name the hot water`);
    assert.equal(smallDoseTip(recipe), null, `${device} has no sourced small-dose advice`);
  }
}

// The iced split applies to water only, however the step words the coffee dose.
const icedText = (device, dose, action, waterTotal) => {
  const steps = [step(0, action, waterTotal), step(60, 'Finish.', dose * 16)];
  const recipe = { device, coffeeGrams: dose, waterGrams: dose * 16, ratio: '1:16', timerReady: true, totalBrewTimeSeconds: 240, steps };
  return transformToFlashBrew(recipe, device, dose).steps.find((item) => !item.isIceStep).action;
};
const wording = [
  // [as written, water added in the step, iced text]
  ['Add 30g coffee', 0, 'Add 30g coffee'],
  ['Add ground coffee (30g)', 0, 'Add ground coffee (30g)'],
  ['Add ground coffee (30g)', undefined, 'Add ground coffee (30g)'],
  ['Add the 30g and level the bed', 0, 'Add the 30g and level the bed'],
  ['Add the 30g and level the bed', undefined, 'Add the 30g and level the bed'],
  ['Grind 30 grams medium-coarse', 0, 'Grind 30 grams medium-coarse'],
  ['Coffee: 30g', 0, 'Coffee: 30g'],
  ['Pour in the 30g and level the bed', 0, 'Pour in the 30g and level the bed'],
  ['Rinse with hot water and add the 30g', 0, 'Rinse with hot water and add the 30g'],
  ['Rinse with 200g water, discard, then tip in your dose of 30g.', 0, 'Rinse with 120g water, discard, then tip in your dose of 30g.'],
  ['Add 30.4g of freshly ground coffee', 0, 'Add 30.4g of freshly ground coffee'],
  ['Add ground coffee (30g), then bloom with 60g water', 60, 'Add ground coffee (30g), then bloom with 36g water'],
  ['Add the 30g and level the bed, then bloom with 30g water', 30, 'Add the 30g and level the bed, then bloom with 18g water'],
  ['Pour 480g water over the 30g of coffee', 480, 'Pour 288g water over the 30g of coffee'],
  ['Bloom with 30g', 30, 'Bloom with 18g'],
  ['Add 30g and swirl', 30, 'Add 18g and swirl'],
  ['Pour 30g over the coffee', 30, 'Pour 18g over the coffee'],
  ['Bloom the coffee (60g)', 60, 'Bloom the coffee (36g)'],
  ['Add 60g to the coffee', 60, 'Add 36g to the coffee'],
];
for (const device of ['chemex', 'aeropress', 'french-press']) {
  for (const [written30, waterTotal, expected] of wording) assert.equal(icedText(device, 30, written30, waterTotal), expected, `${device}: ${written30}`);
}

// The Aiden cannot brew under 150ml, so its iced dose stops at 15g.
assert.equal(AIDEN_ICED_MIN_DOSE, 15);
assert.equal(transformAiden({}, AIDEN_ICED_MIN_DOSE).brewWaterMl, 150);
assert.equal(resolveV60Configuration({ userCoffeeGrams: 10 }).dose, 10);
console.log('small dose parity passed');
