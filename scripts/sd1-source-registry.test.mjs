// Suprima SD1: the two shop records, their projection onto the SD1 device and
// the recipe the Brew button makes. Numbers are pinned to the sources
// (Koffee Mameya Kakeru video, THE COFFEESHOP 2026-01-20 article).
import assert from 'node:assert/strict';
import test from 'node:test';

import { SD1_SOURCES } from '../src/data/manualSources/sd1.js';
import { SD1_CONFIGURATION } from '../src/data/sd1Configuration.js';
import { validateManualSourceRecord } from '../src/lib/manualRecipeContract.js';
import { validateManualSourceRecipeSnapshot } from '../src/lib/ruphus/contracts.js';
import { adaptedDoseBounds, generateManualSourceTechniqueOption, listManualSourceTechniqueOptions } from '../src/lib/ruphus/techniqueOptions.js';
import { generateSd1Recipe } from '../src/lib/sd1Generation.js';
import { sd1DoseForRequest } from '../src/lib/handBrewCachePolicy.js';
import { validateExecutableRecipe } from '../src/lib/ruphus/legacyRecipeResolver.js';

const pours = (recipe) => recipe.stages.filter((stage) => stage.kind === 'pour');
const pourClock = (recipe) => pours(recipe).map((stage) => stage.trigger.seconds);
const pourTotals = (recipe) => pours(recipe).map((stage) => stage.water.value);
const finish = (recipe) => recipe.stages.find((stage) => stage.kind === 'finish');

test('SD1 records validate and describe the SD1 exactly', () => {
  assert.deepEqual(SD1_SOURCES.map((record) => record.id), ['mameya-sd1-kakeru-10', 'thecoffeeshop-sd1-10']);
  for (const record of SD1_SOURCES) {
    assert.deepEqual(validateManualSourceRecord(record), { valid: true, errors: [] }, record.id);
    assert.equal(record.equipment.brewer, 'sd1');
    assert.equal(record.equipment.filter, 'conical-02-paper');
    assert.equal(record.mode, 'hot');
    assert.equal(record.coffeeGrams, 10);
    assert.equal(record.water.brewGrams, 160);
    assert.equal(record.admission.status, 'ready');
    assert.ok(record.stages.every((stage) => stage.agitation === null && stage.geometry === null), 'no stir, swirl or pour path is invented');
  }
  assert.deepEqual(adaptedDoseBounds(SD1_SOURCES[0]), [10, 22]);
});

test('Koffee Mameya at 10g: four 40g pours at 0:00/0:55/1:30/2:15, 90C, paper out at about 4:05', () => {
  const recipe = generateSd1Recipe({ dose: 10 });
  assert.equal(recipe.method, 'sd1');
  assert.equal(recipe.device, 'sd1');
  assert.equal(recipe.mode, 'hot');
  assert.equal(Object.hasOwn(recipe, 'v60Size'), false);
  assert.equal(Object.hasOwn(recipe, 'kalitaSize'), false);
  assert.equal(recipe.sourceId, SD1_CONFIGURATION.defaultSourceId);
  assert.equal(recipe.coffeeGrams, 10);
  assert.equal(recipe.waterGrams, 160);
  assert.deepEqual(recipe.temperature, { value: 90, unit: 'C' });
  assert.deepEqual(pourClock(recipe), [0, 55, 90, 135]);
  assert.deepEqual(pourTotals(recipe), [40, 80, 120, 160]);
  assert.equal(finish(recipe).trigger.seconds, 245);
  assert.deepEqual(recipe.guideRangeSeconds, [240, 255]);
  assert.equal(recipe.timerReady, true);
  assert.deepEqual(validateManualSourceRecipeSnapshot(recipe), { valid: true, errors: [] });
  assert.equal(validateExecutableRecipe(recipe, 'sd1_hot').valid, true);
  // The pour times are an editorial choice, recorded with its reason.
  assert.match(JSON.stringify(recipe.sourceProjection.adaptation.changes), /THE COFFEESHOP/);
});

test('Koffee Mameya at 15g: 60g pours on the same clock', () => {
  const recipe = generateSd1Recipe({ dose: 15 });
  assert.equal(recipe.coffeeGrams, 15);
  assert.equal(recipe.waterGrams, 240);
  assert.deepEqual(pourClock(recipe), [0, 55, 90, 135]);
  assert.deepEqual(pourTotals(recipe), [60, 120, 180, 240]);
  assert.equal(finish(recipe).trigger.seconds, 245);
  assert.equal(recipe.sourceProjection.adaptation.status, 'scaled');
  assert.match(pours(recipe)[1].label, /60g; total 120g/);
});

test('the SD1 dose stays inside 10-22g', () => {
  assert.throws(() => generateSd1Recipe({ dose: 23 }), /10g through 22g/);
  assert.throws(() => generateSd1Recipe({ dose: 9 }), /10g through 22g/);
  assert.equal(generateSd1Recipe({ dose: 22 }).waterGrams, 352);
  assert.equal(sd1DoseForRequest(undefined), 10);
  assert.equal(sd1DoseForRequest(30), 10);
  assert.equal(sd1DoseForRequest(18), 18);
});

test('THE COFFEESHOP: the same pours at 92C, finish 3:50-4:00', () => {
  const recipe = generateSd1Recipe({ sourceId: 'thecoffeeshop-sd1-10', dose: 10 });
  assert.deepEqual(recipe.temperature, { value: 92, unit: 'C' });
  assert.deepEqual(pourClock(recipe), [0, 55, 90, 135]);
  assert.deepEqual(pourTotals(recipe), [40, 80, 120, 160]);
  assert.ok(pours(recipe).every((stage) => stage.durationSeconds === 10));
  assert.deepEqual(recipe.guideRangeSeconds, [230, 240]);
  assert.equal(recipe.sourceProjection.adaptation.status, 'original');
});

test('the SD1 recipe carries the app grind estimate, never a V60 baseline', () => {
  const recipe = generateSd1Recipe({ dose: 10, grinder: 'fellow-ode-gen2' });
  assert.ok(recipe.grindSize, 'grindSize is set');
  assert.ok(Math.abs(recipe.grindSize.microns - SD1_CONFIGURATION.grindBaselineMicrons) <= 30, `near 750 microns, got ${recipe.grindSize.microns}`);
  assert.equal(recipe.sourceLineage.grindAdaptation.baselineKind, 'app-estimate');
  assert.equal(recipe.grindSize.description, 'Medium-fine', "the sources' words, not the app's micron band");
  assert.equal(recipe.grindSize.setting, '6.2');
  assert.equal(recipe.sourceLineage.grindAdaptation.baselineMicrons, 750);
  assert.equal(recipe.sourceLineage.grindAdaptation.adjustmentMicrons, 0);
  // A bean intent that moves the V60 grind does not move the SD1 grind.
  const finer = generateManualSourceTechniqueOption('mameya-sd1-kakeru-10', { grindAdjustmentMicrons: -45, reasonCodes: ['TEST'] }, { device: 'sd1', dose: 10, grinder: 'fellow-ode-gen2' }).recipe;
  assert.equal(finer.sourceLineage.grindAdaptation.targetMicrons, 750);
});

test('SD1 options list only SD1 sources, and SD1 sources never list for a V60 or Kalita', () => {
  assert.deepEqual(listManualSourceTechniqueOptions({ device: 'sd1', mode: 'hot' }).map((option) => option.sourceId), ['mameya-sd1-kakeru-10', 'thecoffeeshop-sd1-10']);
  const v60 = listManualSourceTechniqueOptions({ device: 'v60', variant: 'classic', size: '02', mode: 'hot' }, { includeReferenceOnly: true });
  const kalita = listManualSourceTechniqueOptions({ device: 'kalita', size: '155', mode: 'hot' }, { includeReferenceOnly: true });
  assert.equal([...v60, ...kalita].some((option) => /sd1/.test(option.sourceId)), false);
});
