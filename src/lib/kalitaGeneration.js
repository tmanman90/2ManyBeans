import { shopForWaveSource, waveSourceForShop } from '../data/waveSchedules.js';
import { generateKalitaRecipe, normalizeKalitaConfiguration } from './kalitaAdapter.js';
import { generateManualSourceTechniqueOption } from './ruphus/techniqueOptions.js';
import { roasterCardTechnique } from './v60Adapter.js';

// Shared by Brew and a first Ruphus draft. A resize of a saved or reviewed
// recipe uses its existing technique instead of looking up the roaster again.
export function generateKalitaHotForBean({ intent, configuration, evidence, selectedSourceId }) {
  const pickedShop = shopForWaveSource(selectedSourceId);
  const glitch = roasterCardTechnique(evidence?.roaster)?.id === 'glitch-v60-guide';
  if (!pickedShop && !glitch) return generateKalitaRecipe(intent, configuration);
  const { size, dose } = normalizeKalitaConfiguration(configuration);
  const sourceId = waveSourceForShop(pickedShop || 'glitch', size);
  return generateManualSourceTechniqueOption(sourceId, intent, {
    ...configuration, device: 'kalita', mode: 'hot', size, dose,
  }).recipe;
}
