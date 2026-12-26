import { shopForWaveSource, waveSourceForShop } from '../data/waveSchedules.js';
import { generateKalitaRecipe, normalizeKalitaConfiguration } from './kalitaAdapter.js';
import { activeHandBrewChoice } from './handBrewCachePolicy.js';
import { isLightRoast } from './recipeEvidence.js';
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
    || recipe.sourceProjection || recipe.recipePreview || recipe.sourceLineage || recipe.ratioIntent
    || activeHandBrewChoice(bean, 'kalita') || !usesGlitchWave(intent, evidence)) return false;
  const expected = generateKalitaRecipe(intent, {
    size: recipe.kalitaSize, dose: recipe.coffeeGrams, grinder: recipe.grinder,
  });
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
