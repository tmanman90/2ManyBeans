import { shopForWaveSource, waveSourceForShop } from '../data/waveSchedules.js';
import { generateKalitaRecipe, normalizeKalitaConfiguration } from './kalitaAdapter.js';
import { activeHandBrewChoice } from './handBrewCachePolicy.js';
import { isLightRoast } from './recipeEvidence.js';
import { buildManualSourceGrindEnvelope, sourceGrindBaseline } from './manualSourceProjection.js';
import { canonicalJson } from './ruphus/contracts.js';
import { generateManualSourceTechniqueOption } from './ruphus/techniqueOptions.js';
import { roasterCardTechnique } from './v60Adapter.js';

function usesGlitchWave(intent, evidence) {
  return isLightRoast(intent?.softPriors?.roast)
    || roasterCardTechnique(evidence?.roaster)?.id === 'glitch-v60-guide';
}

// A cache hit can predate the new default. Upgrade only a reproducible,
// untouched app recipe. Missing provenance is not proof it was untouched.
export function shouldRefreshKalitaDefault(bean, recipe, intent, evidence) {
  if (!recipe?.candidate || !recipe.generatedAt || recipe.device !== 'kalita' || recipe.mode !== 'hot'
    || recipe.recipePreview || recipe.ratioIntent
    || activeHandBrewChoice(bean, 'kalita') || !usesGlitchWave(intent, evidence)) return false;
  const configuration = { size: recipe.kalitaSize, dose: recipe.coffeeGrams, grinder: recipe.grinder };
  let expected;
  if (recipe.sourceProjection || recipe.sourceLineage) {
    const old = recipe.sourceLineage?.grindAdaptation;
    const original = recipe.sourceProjection?.sourceSnapshot;
    if (recipe.sourceId !== waveSourceForShop('glitch', '185') || recipe.kalitaSize !== '185'
      || !old || old.userAdjusted || recipe.sourceProjection?.adaptation?.controls || recipe.steps?.length
      || !Number.isFinite(original?.appGrindMicrons) || old.baselineMicrons !== original.appGrindMicrons
      || old.baselineMicrons === sourceGrindBaseline(original)) return false;
    // Only regenerate a card that exactly reproduces the old app default.
    // Dial edits, Ruphus choices and historical brew snapshots keep their settings.
    try {
      expected = generateKalitaHotForBean({ intent, configuration, evidence });
    } catch {
      // A legacy dose outside today's supported range is still the user's card.
      return false;
    }
    const prior = buildManualSourceGrindEnvelope({
      ...expected.sourceLineage.grindAdaptation, baselineMicrons: original.appGrindMicrons, intent,
    });
    expected.grindSize = prior.grindSize;
    expected.sourceLineage.grindAdaptation = prior.grindAdaptation;
  } else {
    expected = generateKalitaRecipe(intent, configuration);
  }
  return Object.keys(expected).every(key => canonicalJson(expected[key]) === canonicalJson(recipe[key]));
}

// Shared by Brew and a first Ruphus draft. A resize of a saved or reviewed
// recipe uses its existing technique instead of looking up the roaster again.
export function generateKalitaHotForBean({ intent, configuration, evidence, selectedSourceId }) {
  const pickedShop = shopForWaveSource(selectedSourceId);
  if (!pickedShop && !usesGlitchWave(intent, evidence)) return generateKalitaRecipe(intent, configuration);
  const { size, dose } = normalizeKalitaConfiguration(configuration);
  const sourceId = waveSourceForShop(pickedShop || 'glitch', size);
  return generateManualSourceTechniqueOption(sourceId, intent, {
    ...configuration, device: 'kalita', mode: 'hot', size, dose,
  }).recipe;
}
