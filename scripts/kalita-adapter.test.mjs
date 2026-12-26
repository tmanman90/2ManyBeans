import assert from 'node:assert/strict';
import { generateKalitaRecipe, kalitaDrainedBy, kalitaFinishEstimated, validateKalitaCandidate, withKalitaDoseFinish } from '../src/lib/kalitaAdapter.js';
import { currentPourOverTips, WAVE_TIP } from '../src/lib/pourOverCoaching.js';
import { scaleRecipeForDose } from '../src/lib/recipeScaling.js';
import { createRecipePreview } from '../src/lib/ruphus/recipePreview.js';

const washed = { confidence: 'high', finesRisk: 'high', energyTendency: 'higher', reasonCodes: ['WASHED_FLATBED_FINES_GUARD'] };
const r155 = generateKalitaRecipe(washed, { size: '155', dose: 15, grinder: 'fellow-ode-gen2' });
const r185 = generateKalitaRecipe(washed, { size: '185', dose: 20, grinder: 'fellow-opus' });
const r30 = generateKalitaRecipe({ confidence: 'low', reasonCodes: [] }, { size: '185', dose: 30, grinder: 'comandante-c40' });
const r155Extended = generateKalitaRecipe({ targetRatio: 16, targetTemperatureC: 96, techniquePreference: 'low-agitation-center', reasonCodes: [] }, { size: '155', dose: 20, grinder: 'fellow-ode-gen2' });
assert.deepEqual(r155, generateKalitaRecipe(washed, { size: '155', dose: 15, grinder: 'fellow-ode-gen2' }));
assert.notEqual(r155.totalBrewTimeSeconds, r185.totalBrewTimeSeconds);
assert.notEqual(r185.totalBrewTimeSeconds, r30.totalBrewTimeSeconds);
for (const recipe of [r155, r185, r30]) {
  assert.match(recipe.tips, /keep the recipe even if it drains early or late/);
  assert.match(recipe.tips, /Lift when the steady stream slows to drips/);
  assert.match(recipe.tips, /slowly and tastes dry.*coarser/);
  assert.match(recipe.tips, /fast and tastes sour.*finer/);
  const tips = recipe.tips.split('. ')[0] + '. If it stalls, go coarser before reducing agitation; if it races and tastes thin, make one bounded finer or hotter adjustment.';
  assert.equal(currentPourOverTips({ ...recipe, tips }), recipe.tips);
  assert.equal(currentPourOverTips({ ...recipe, tips: 'My notes. ' + tips }), 'My notes. ' + tips);
}
assert.equal(r155.technique, 'low-agitation-center');
assert.match(r155.techniqueInstruction, /center/i);
// Pour path (circle/spiral) and brewer swirl are separate levers. The bloom
// must wet the whole bed; no hot Wave technique bans the pour path outright.
assert.match(r155.steps[0].action, /spiral from the center out/i);
assert.match(r155.steps[0].action, /do not swirl/i);
assert.match(r155.steps[2].action, /tight center circle/i);
assert.match(r155.steps[2].action, /do not stir or swirl/i);
const intents = [
  { reasonCodes: [] },
  { finesRisk: 'high', reasonCodes: [] },
  { solubilityRisk: 'high', reasonCodes: [] },
  { energyTendency: 'higher', reasonCodes: [] },
  ...['low-agitation-center', 'bloom-led-pulse', 'center-to-spiral-pulse', 'low-agitation-no-swirl'].map((techniquePreference) => ({ techniquePreference, reasonCodes: [] })),
];
for (const intent of intents) {
  for (const [size, dose] of [['155', 15], ['185', 20], ['185', 30]]) {
    const recipe = generateKalitaRecipe(intent, { size, dose });
    const copy = [recipe.techniqueInstruction, ...recipe.steps.map((step) => step.action)].join(' ');
    assert.doesNotMatch(copy, /do not (?:use a wide )?spiral|avoid spiral|no spiral/i, `${recipe.technique} ${size} ${dose}g bans spiraling`);
    assert.match(recipe.steps[0].action, /every ground is wet/i, `${recipe.technique} bloom must wet the whole bed`);
    for (const step of recipe.steps.slice(1)) assert.match(step.action, /circle|spiral/i, `${recipe.technique} pour lacks a pour path: ${step.action}`);
  }
}
const unknown = generateKalitaRecipe({ reasonCodes: [] }, { size: '185', dose: 20 });
assert.equal(unknown.technique, 'low-agitation-no-swirl');
assert.match(unknown.steps[1].action, /small circles from the center outward/i);
assert.match(unknown.steps.at(-1).action, /no swirl needed/i);
assert.deepEqual(r155.steps.map((step) => [step.timeSeconds, step.waterTotal]), [[0, 45], [40, 108], [75, 240]]);
assert.equal(r155Extended.doseProfile, '155-extended');
assert.equal(r155Extended.waterGrams, 320);
assert.ok(r155Extended.totalBrewTimeSeconds > r155.totalBrewTimeSeconds);
assert.equal(validateKalitaCandidate({ ...r155, totalBrewTimeSeconds: 0 }).valid, false);
// Published Wave recipes (src/data/manualSources/kalita.js, Drop, Ozone,
// Onyx, Madcap) finish 2:30-4:00 and count the bloom pour inside a 30-45s
// bloom window. Large 185 doses split the water into several pours.
assert.equal(r155.totalBrewTimeSeconds, 165);
assert.equal(r185.totalBrewTimeSeconds, 195);
assert.equal(r30.totalBrewTimeSeconds, 225);
for (const dose of [15, 18, 20, 22, 25, 30, 36]) {
  const recipe = generateKalitaRecipe({}, { size: '185', dose });
  assert.ok(recipe.totalBrewTimeSeconds >= 150 && recipe.totalBrewTimeSeconds <= 240, `185 ${dose}g total ${recipe.totalBrewTime}`);
  assert.ok(recipe.steps[1].timeSeconds >= 40, `185 ${dose}g bloom window too short for the bloom pour`);
  assert.equal(recipe.steps.length - 1, dose > 22 ? 4 : 2, `185 ${dose}g pour count`);
  const largestPour = Math.max(...recipe.steps.slice(1).map((step, index) => step.waterTotal - recipe.steps[index].waterTotal));
  assert.ok(largestPour <= 200, `185 ${dose}g has a ${largestPour}g single pour`);
}
assert.deepEqual(r30.steps.map((step) => [step.timeSeconds, step.waterTotal]), [[0, 90], [45, 192], [70, 288], [95, 384], [120, 480]]);
assert.equal(r155Extended.steps.length - 1, 3);

// 10g and 11g are drained by 2:00 on both sizes, whatever the bean; 12g and up
// keep 2:45 (Tal, 2026-12-25). Only the 155 at 10g has a published recipe.
const finish = (recipe) => [recipe.totalBrewTime, recipe.totalBrewTimeSeconds, recipe.guideTargetSeconds, recipe.drawdownTarget];
// What the app saved for the same recipe before this change.
const savedBefore = (recipe) => ({ ...recipe, totalBrewTime: '2:45', totalBrewTimeSeconds: 165, guideTargetSeconds: 165, drawdownTarget: '2:20-3:05', tips: `Aim for 2:20 to 3:05. ${WAVE_TIP}` });
for (const size of ['155', '185']) {
  const at = (dose, intent = {}) => generateKalitaRecipe(intent, { size, dose });
  for (const dose of [10, 11]) {
    for (const contactTimeAdjustmentSeconds of [-15, 0, 30]) {
      assert.deepEqual(finish(at(dose, { contactTimeAdjustmentSeconds })), ['2:00', 120, 120, 'by 2:00'], `${size} ${dose}g`);
    }
    const recipe = at(dose);
    const estimated = size === '185' || dose === 11;
    assert.equal(kalitaDrainedBy(recipe), true);
    assert.equal(kalitaFinishEstimated(recipe), estimated);
    assert.equal(recipe.tips, `Aim to finish by 2:00${estimated ? ` (our estimate for ${dose}g on a Wave ${size})` : ''}. ${WAVE_TIP}`);
    assert.deepEqual(recipe.steps.map((step) => step.timeSeconds), [0, 40, 75], 'the pours stay');
    assert.deepEqual(recipe.grindSize, at(12).grindSize, 'the grind stays');
    // A recipe saved before this change takes the new time and keeps the rest.
    const saved = { ...savedBefore(recipe), grindSize: { ...recipe.grindSize, setting: '5.2' } };
    assert.deepEqual(withKalitaDoseFinish(saved), { ...recipe, grindSize: saved.grindSize });
    assert.deepEqual(withKalitaDoseFinish(recipe), recipe);
    assert.equal(createRecipePreview({ recipe: saved, dose }).totalBrewTimeSeconds, 120);
    assert.equal(withKalitaDoseFinish({ ...saved, tips: 'My notes.' }).tips, 'My notes.');
    // Resizing, in the sheet and through Ruphus, crosses 12g both ways.
    for (const resized of [scaleRecipeForDose(at(12), dose), createRecipePreview({ recipe: at(12), dose }), createRecipePreview({ recipe: at(15), dose })]) {
      assert.deepEqual([finish(resized), resized.tips], [finish(recipe), recipe.tips]);
    }
    for (const resized of [scaleRecipeForDose(recipe, 12), createRecipePreview({ recipe, dose: 12 })]) {
      assert.deepEqual([finish(resized), resized.tips], [finish(at(12)), at(12).tips]);
    }
  }
  for (const dose of [12, 13, 14]) {
    const recipe = at(dose);
    assert.deepEqual(finish(recipe), ['2:45', 165, 165, '2:20-3:05'], `${size} ${dose}g`);
    assert.equal(withKalitaDoseFinish(recipe), recipe, 'a saved recipe is untouched');
    assert.equal(kalitaDrainedBy(recipe) || kalitaFinishEstimated(recipe), false);
  }
  // Pours someone moved, shop cards and iced recipes keep their own time.
  const old = savedBefore(at(10));
  for (const other of [
    { ...old, steps: old.steps.map((step, index) => (index === 2 ? { ...step, timeSeconds: 100 } : step)) },
    { ...old, sourceProjection: {} }, { ...old, mode: 'iced', isIced: true }, { ...old, device: 'v60' }, null,
  ]) assert.equal(withKalitaDoseFinish(other), other);
}
console.log('kalita adapter passed');
