import assert from 'node:assert/strict';
import { generateKalitaRecipe } from '../src/lib/kalitaAdapter.js';
import { generateV60Recipe } from '../src/lib/v60Adapter.js';
import { generateV60TechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';
import { generateV60IcedRecipe } from '../src/lib/v60IcedAdapter.js';
import { generateV60SwitchRecipe } from '../src/lib/v60SwitchAdapter.js';
import { generateKalitaIcedRecipe } from '../src/lib/kalitaIcedAdapter.js';
import {
  createRecipePreview,
  RecipePreviewError,
  validateRecipePreview,
  RECIPE_PREVIEW_VERSION,
} from '../src/lib/ruphus/recipePreview.js';
import { grinderSettingToMicrons, isOdeStep, moveOdeClicks } from '../src/lib/brewMethods.js';

// Ratio intent is independent from the serving-size example. The source
// recipe is untouched and every timed water total follows the same ratio.
{
  const source = generateKalitaRecipe({}, { size: '155', dose: 13 });
  const snapshot = structuredClone(source);
  const preview = createRecipePreview({ recipe: source, dose: 13 });
  const larger = createRecipePreview({ recipe: source, dose: 20 });
  const ratioOnly = createRecipePreview({ recipe: source, dose: 13, targetRatio: 15 });

  assert.equal(preview.coffeeGrams, 13);
  assert.equal(preview.waterGrams, 208);
  assert.equal(preview.ratio, '1:16');
  assert.equal(preview.steps.at(-1).waterTotal, 208);
  assert.match(preview.steps.at(-1).action, /208g/);
  assert.equal(preview.ratioIntent.targetRatio, 16);
  assert.equal(preview.ratioIntent.exampleDose, 13);
  assert.equal(preview.recipePreview.version, RECIPE_PREVIEW_VERSION);
  assert.equal(larger.coffeeGrams, 20);
  assert.equal(larger.waterGrams, 320);
  assert.equal(larger.steps.at(-1).waterTotal, 320);
  assert.equal(ratioOnly.waterGrams, 195);
  assert.deepEqual(ratioOnly.steps.map((step) => step.waterTotal), [37, 88, 195]);
  assert.match(ratioOnly.steps.at(-1).action, /195g/);
  assert.deepEqual(source, snapshot);
}

// A ratio preview may be the trusted base for a later dose preview. Its
// rounded gram totals are ordinary scaling, not customized pours, so the
// recognized source family remains eligible across the profile boundary.
{
  const source = generateV60Recipe({}, { dose: 15, grinder: 'fellow-ode-gen2' });
  const snapshot = structuredClone(source);
  const ratioPreview = createRecipePreview({ recipe: source, dose: 20, targetRatio: 15, configuration: { grinder: 'fellow-ode-gen2' } });
  const dosePreview = createRecipePreview({ recipe: ratioPreview, dose: 30, configuration: { grinder: 'fellow-ode-gen2' } });
  assert.equal(dosePreview.coffeeGrams, 30);
  assert.equal(dosePreview.waterGrams, 450);
  assert.equal(dosePreview.ratio, '1:15');
  assert.equal(dosePreview.technique, source.technique);
  assert.deepEqual(dosePreview.sourceLineage.sourceIds, source.sourceLineage.sourceIds);
  assert.equal(dosePreview.recipePreview.regenerated, true);
  assert.deepEqual(source, snapshot);
}

// Crossing a Kalita 155 dose profile regenerates the complete schedule rather
// than copying 155-small timing to the extended dose.
{
  const source = generateKalitaRecipe({ targetTemperatureC: 99 }, { size: '155', dose: 13, grinder: 'fellow-opus' });
  const preview = createRecipePreview({ recipe: source, dose: 20 });

  assert.equal(preview.coffeeGrams, 20);
  assert.equal(preview.waterGrams, 320);
  assert.equal(preview.doseProfile, '155-extended');
  assert.equal(preview.totalBrewTimeSeconds, 195);
  assert.equal(preview.steps.at(-1).waterTotal, 320);
  assert.equal(preview.recipePreview.regenerated, true);
  assert.equal(preview.technique, source.technique);
  assert.deepEqual(preview.grindSize, source.grindSize);
  assert.equal(preview.waterTemp.celsius, source.waterTemp.celsius);
}

// A recognized legacy V60 source may regenerate its own family across the
// 12–30g range, retaining the source, standard configuration, ratio, and a
// valid timed schedule. The saved source remains immutable.
{
  const source = generateV60Recipe({}, { dose: 20, grinder: 'fellow-ode-gen2' });
  const snapshot = structuredClone(source);
  const preview = createRecipePreview({ recipe: source, dose: 30, targetRatio: 15, configuration: { grinder: 'fellow-ode-gen2' } });
  assert.equal(preview.coffeeGrams, 30);
  assert.equal(preview.waterGrams, 450);
  assert.equal(preview.ratio, '1:15');
  assert.equal(preview.technique, source.technique);
  assert.deepEqual(preview.sourceLineage.sourceIds, source.sourceLineage.sourceIds);
  assert.equal(preview.configurationKey, source.configurationKey);
  assert.equal(preview.v60Size, source.v60Size);
  assert.equal(preview.timerReady, true);
  assert.equal(preview.steps.at(-1).waterTotal, 450);
  assert.ok(preview.guideTargetSeconds > preview.steps.at(-1).timeSeconds);
  assert.ok(isOdeStep(preview.grindSize.setting));
  assert.deepEqual(source, snapshot);
}

// A saved source label is display metadata, so a same-source dose regeneration
// must keep it instead of replacing it with the generator's family label.
{
  const source = generateV60TechniqueOption('kasuya-coarse-pulses', {}, { dose: 20, grinder: 'fellow-ode-gen2' }).recipe;
  source.techniqueLabel = 'Tetsu Kasuya 4:6 method';
  const snapshot = structuredClone(source);
  const preview = createRecipePreview({ recipe: source, dose: 24, configuration: { grinder: 'fellow-ode-gen2' } });
  assert.equal(preview.techniqueLabel, 'Tetsu Kasuya 4:6 method');
  assert.equal(preview.technique, source.technique);
  assert.deepEqual(preview.sourceLineage.sourceIds, source.sourceLineage.sourceIds);
  assert.deepEqual(source, snapshot);
}

// Invalid persisted Ode values are repaired only in the derived preview. The
// trusted grinder context is required; other grinders and qualitative/source
// exact values stay untouched.
{
  const source = generateV60Recipe({}, { dose: 20, grinder: 'fellow-ode-gen2' });
  source.grindSize = { ...source.grindSize, setting: '5.9', microns: 999, description: 'legacy' };
  const snapshot = structuredClone(source);
  const preview = createRecipePreview({ recipe: source, dose: 20, configuration: { grinder: 'fellow-ode-gen2' } });
  assert.equal(preview.grindSize.setting, '6');
  assert.equal(preview.grindSize.microns, grinderSettingToMicrons(6, 'fellow-ode-gen2'));
  assert.equal(preview.recipePreview.regenerated, false);
  assert.equal(preview.recipePreview.grindNormalization.from, '5.9');
  assert.equal(preview.recipePreview.grindNormalization.to, '6');
  assert.deepEqual(source, snapshot);
  const other = createRecipePreview({ recipe: source, dose: 20, configuration: { grinder: 'fellow-opus' } });
  assert.equal(other.grindSize.setting, '5.9');
  assert.equal(other.recipePreview.grindNormalization, undefined);
  const qualitative = createRecipePreview({ recipe: { ...source, grindSize: { ...source.grindSize, setting: 'medium' } }, dose: 20, configuration: { grinder: 'fellow-ode-gen2' } });
  assert.equal(qualitative.grindSize.setting, 'medium');
  assert.equal(qualitative.recipePreview.grindNormalization, undefined);
  const sourceExact = createRecipePreview({ recipe: { ...source, grindSize: { ...source.grindSize, setting: '5.9', sourceExact: true } }, dose: 20, configuration: { grinder: 'fellow-ode-gen2' } });
  assert.equal(sourceExact.grindSize.setting, '5.9');
  assert.equal(sourceExact.recipePreview.grindNormalization, undefined);
  for (const setting of [null, '', 0, 11.2, 99]) {
    const unchanged = createRecipePreview({ recipe: { ...source, grindSize: { ...source.grindSize, setting } }, dose: 20, configuration: { grinder: 'fellow-ode-gen2' } });
    assert.equal(unchanged.grindSize.setting, setting);
    assert.equal(unchanged.recipePreview.grindNormalization, undefined);
  }
}

// A forged/unknown source lineage cannot unlock a cross-profile regeneration,
// even if the rest of the recipe looks like a standard V60.
{
  const source = generateV60Recipe({}, { dose: 20 });
  const unknown = { ...source, sourceLineage: { ...source.sourceLineage, sourceIds: ['unregistered-source-v1'] } };
  assert.throws(
    () => createRecipePreview({ recipe: unknown, dose: 30 }),
    (error) => error instanceof RecipePreviewError
      && error.code === 'unsupported-dose-profile'
      && /choose.*source-backed V60 technique/i.test(error.message),
  );
  const customized = { ...source, steps: source.steps.map((step, index) => index === 1 ? { ...step, action: `${step.action} Custom pour` } : step) };
  assert.throws(
    () => createRecipePreview({ recipe: customized, dose: 30 }),
    (error) => error instanceof RecipePreviewError
      && error.code === 'technique-conflict'
      && /customized pours/i.test(error.message),
  );
  const customSplit = { ...source, steps: source.steps.map((step, index) => index === 1 ? { ...step, waterTotal: step.waterTotal - 8 } : index === 2 ? { ...step, waterTotal: step.waterTotal - 8 } : step) };
  assert.throws(
    () => createRecipePreview({ recipe: customSplit, dose: 30 }),
    (error) => error instanceof RecipePreviewError
      && error.code === 'technique-conflict'
      && /customized pours/i.test(error.message),
  );
  const exact = createRecipePreview({ recipe: source, dose: 20 });
  assert.equal(exact.sourceLineage.status, source.sourceLineage.status);
  assert.deepEqual(exact.sourceLineage.sourceIds, source.sourceLineage.sourceIds);
}

// An explicit large-batch family keeps its source-backed explanation through
// a same-profile reviewed-dose preview, and the adaptation label follows the
// displayed dose rather than the proposal's 20g example.
{
  const selected = generateV60TechniqueOption('hoffmann-large-batch', {}, { dose: 20 }).recipe;
  const preview = createRecipePreview({ recipe: selected, dose: 21 });

  assert.equal(preview.coffeeGrams, 21);
  assert.equal(preview.waterGrams, 350);
  assert.equal(preview.steps[0].waterTotal, 42);
  assert.match(preview.reasoning, /^The selected family uses the dedicated large-batch cadence/i);
  assert.doesNotMatch(preview.reasoning, /\b20g\b/i);
  assert.doesNotMatch(preview.reasoning, /balanced small-dose pulse/i);
  assert.match(preview.sourceLineage.adaptation, /scaled to 21g/i);
  assert.doesNotMatch(preview.sourceLineage.adaptation, /scaled to 20g/i);
}

// A regenerated Switch profile retains fixed grind controls from the reviewed
// source when no new grinder configuration was explicitly selected.
{
  const source = generateV60SwitchRecipe({}, { dose: 20, roast: 'medium', grinder: 'fellow-opus' });
  const preview = createRecipePreview({ recipe: source, dose: 22, configuration: { roast: 'medium' } });
  assert.deepEqual(preview.grindSize, source.grindSize);
  assert.equal(preview.steps.at(-1).waterTotal, preview.waterGrams);
}

// Dose bounds, malformed ratios and incomplete timed sources fail closed.
{
  const source = generateKalitaRecipe({}, { size: '155', dose: 15 });
  assert.throws(() => createRecipePreview({ recipe: source, dose: 21 }), /unsupported-dose/);
  assert.throws(() => createRecipePreview({ recipe: { ...source, ratio: 'not-a-ratio' }, dose: 16 }), /missing-ratio/);
  assert.equal(validateRecipePreview({ ...source, timerReady: false }, { dose: 16 }).valid, false);
}

// Iced V60 keeps total beverage ratio separate from hot extraction water and
// preserves the explicit hot-water + brew-ice accounting.
{
  const source = generateV60IcedRecipe({}, { dose: 20 });
  const preview = createRecipePreview({ recipe: source, dose: 18 });

  assert.equal(preview.finalBeverageWaterTargetGrams, 270);
  assert.equal(preview.hotWaterGrams + preview.initialBrewIceGrams, 270);
  assert.equal(preview.waterGrams, preview.hotWaterGrams);
  assert.equal(preview.steps.at(-1).waterTotal, preview.hotWaterGrams);
  assert.deepEqual(preview.steps.map((step) => step.waterTotal), [54, 108, 180]);
  assert.equal(preview.finalBeverageRatio, '1:15');
}

// Some iced Kalita sources intentionally do not claim a final beverage ratio:
// their ice is added after brewing and complete melt is not assumed. Dose
// review must preserve that source contract, while an explicit ratio remains
// unsupported rather than being invented from hot water plus ice.
{
  const source = generateKalitaIcedRecipe({}, { size: '185', dose: 20 });
  const preview = createRecipePreview({ recipe: source, dose: 20 });
  const resized = createRecipePreview({ recipe: source, dose: 22 });

  assert.equal(source.finalBeverageRatio, null);
  assert.equal(source.ratio, null);
  assert.equal(preview.ratio, null);
  assert.equal(preview.finalBeverageRatio, null);
  assert.equal(preview.hotWaterGrams, 160);
  assert.equal(preview.recipePreview.regenerated, false);
  assert.equal(resized.ratio, null);
  assert.equal(resized.finalBeverageRatio, null);
  assert.equal(resized.hotWaterGrams, 176);
  assert.equal(resized.recipeIceGrams, 176);
  assert.equal(validateRecipePreview(source, { dose: 20 }).valid, true);
  assert.throws(
    () => createRecipePreview({ recipe: source, dose: 20, targetRatio: 15 }),
    /ratio-unsupported-for-iced-kalita/,
  );
}

// A resize is not a retune (AE53 of the held-out eval). On every brewer and
// at every dose the brewer supports, a dose-only preview keeps the saved grind
// and water temperature, whether or not the grinder is known. A dose that
// crosses a profile band rebuilds the pours, which once swapped the saved grind
// for the brewer's default whenever the user's grinder was passed along.
{
  const grinder = 'fellow-ode-gen2';
  const sources = {
    'hot V60': generateV60Recipe({}, { dose: 20, grinder }),
    'hot Kalita 155': generateKalitaRecipe({}, { dose: 15, size: '155', grinder }),
    'hot Kalita 185': generateKalitaRecipe({}, { dose: 20, size: '185', grinder }),
    'hot Switch': generateV60SwitchRecipe({}, { dose: 20, roast: 'medium', grinder }),
    'iced V60': generateV60IcedRecipe({}, { dose: 15, grinder }),
    'iced Kalita 155': generateKalitaIcedRecipe({}, { dose: 15, size: '155', grinder }),
    'iced Kalita 185': generateKalitaIcedRecipe({}, { dose: 20, size: '185', grinder }),
  };
  // The one grind change a resize truly needs: from 31 g the iced Kalita 185
  // is a different published recipe (a large batch) with its own finer grind.
  const largeIcedBatch = (name, dose) => name === 'iced Kalita 185' && dose > 30;
  const largeBatchGrind = generateKalitaIcedRecipe({}, { dose: 32, size: '185', grinder }).grindSize;
  assert.notEqual(largeBatchGrind.setting, sources['iced Kalita 185'].grindSize.setting);
  let largeBatches = 0;
  // What the card shows. The V60 engine also stamps bookkeeping flags on a kept grind.
  const shownGrind = (recipe) => ({ setting: String(recipe.grindSize.setting), microns: recipe.grindSize.microns });
  const regeneratedOn = new Set();
  for (const [name, source] of Object.entries(sources)) {
    // A grind the user dialed in: three clicks finer than the default.
    const setting = moveOdeClicks(Number(source.grindSize.setting), -3);
    assert.notEqual(String(setting), String(source.grindSize.setting));
    assert.ok(isOdeStep(setting), `${name}: ${setting}`);
    const saved = { ...source, grindSize: { ...source.grindSize, setting: String(setting), microns: grinderSettingToMicrons(setting, grinder) } };
    const { minDose, maxDose } = validateRecipePreview(saved, { dose: saved.coffeeGrams }).bounds;
    let previews = 0;
    for (let dose = minDose; dose <= maxDose; dose += 1) {
      for (const configuration of [{ grinder }, {}]) {
        let preview;
        try {
          preview = createRecipePreview({ recipe: saved, dose, configuration });
        } catch (error) {
          // The Switch water cap refuses a dose; it never hands back a retuned recipe.
          assert.ok(error instanceof RecipePreviewError, `${name} at ${dose}g: ${error.message}`);
          continue;
        }
        previews += 1;
        if (preview.recipePreview.regenerated) regeneratedOn.add(name);
        assert.equal(preview.coffeeGrams, dose);
        if (largeIcedBatch(name, dose)) {
          largeBatches += 1;
          assert.deepEqual(shownGrind(preview), shownGrind({ grindSize: largeBatchGrind }), `${name} at ${dose}g must use the large batch grind`);
          continue;
        }
        assert.deepEqual(shownGrind(preview), shownGrind(saved), `${name} at ${dose}g changed the grind`);
        assert.deepEqual(preview.waterTemp, saved.waterTemp, `${name} at ${dose}g changed the temperature`);
      }
    }
    assert.ok(previews > 2, `${name} produced no resized previews`);
  }
  // The rebuilt-pours path is the one that lost the grind; make sure the sweep reached it.
  for (const name of ['hot V60', 'hot Kalita 155', 'hot Kalita 185', 'iced Kalita 155', 'iced Kalita 185']) assert.ok(regeneratedOn.has(name), `${name} never rebuilt its pours`);
  assert.ok(largeBatches > 0, 'the sweep never reached the large iced batch');
  // A saved dose outside the brewer's range (a hand edit) can still be brought back in, grind intact.
  const kalita155 = sources['hot Kalita 155'];
  const oversized = { ...kalita155, coffeeGrams: 22, waterGrams: 352, steps: kalita155.steps.map((step, index) => (index === kalita155.steps.length - 1 ? { ...step, waterTotal: 352 } : step)), grindSize: { ...kalita155.grindSize, setting: '4', microns: grinderSettingToMicrons(4, grinder) } };
  assert.deepEqual(shownGrind(createRecipePreview({ recipe: oversized, dose: 18, configuration: { grinder } })), shownGrind(oversized));
  // A reviewed temperature change also rebuilds the pours and must leave the grind alone.
  const kalita = { ...sources['hot Kalita 185'], grindSize: { ...sources['hot Kalita 185'].grindSize, setting: '4', microns: grinderSettingToMicrons(4, grinder) } };
  const cooler = createRecipePreview({ recipe: kalita, dose: kalita.coffeeGrams, intent: { targetTemperatureC: 94 }, configuration: { grinder } });
  assert.equal(cooler.waterTemp.celsius, 94);
  assert.deepEqual(shownGrind(cooler), shownGrind(kalita));
}

console.log('Ruphus recipe preview passed');
