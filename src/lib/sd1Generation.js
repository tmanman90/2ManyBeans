import { SD1_CONFIGURATION } from '../data/sd1Configuration.js';
import { generateManualSourceTechniqueOption } from './ruphus/techniqueOptions.js';

// The SD1 runs only from its own source records (src/data/manualSources/sd1.js).
// No heuristic adapter and no model call: the recipe is the source projection
// at the chosen dose, with the app's grind estimate.
export function generateSd1Recipe({ sourceId = SD1_CONFIGURATION.defaultSourceId, intent = {}, dose = SD1_CONFIGURATION.defaultDose, grinder = null } = {}) {
  return generateManualSourceTechniqueOption(sourceId, intent, {
    device: SD1_CONFIGURATION.key,
    dose,
    ...(grinder ? { grinder } : {}),
  }).recipe;
}
