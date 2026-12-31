import { hasUnsupportedSensoryInference, SENSORY_UNCERTAINTY_CORRECTION } from './ruphusSensoryConsistency.js';
import { canonicalHash, clone, hasManualSourceProjection, RECIPE_TECHNIQUE_EXPERIMENT_PROTOCOL_VERSION, SLOT_KEYS } from '../../src/lib/ruphus/contracts.js';
import { makeArtifact } from '../../src/lib/ruphus/artifactRegistry.js';
import { HAND_BREW_SLOT_KEYS, SLOT_DISPLAY, TECHNIQUE_SLOT_KEYS, slotDevice, slotForDevice } from '../../src/lib/brewSlots.js';
import { agentSlotsForContext } from './ruphusAgentSlots.js';
import { SD1_CONFIGURATION } from '../../src/data/sd1Configuration.js';
import { generateSd1Recipe } from '../../src/lib/sd1Generation.js';
import { canonicalRecipeSnapshot, validateExecutableRecipe } from '../../src/lib/ruphus/legacyRecipeResolver.js';
import { absentRecipeSourceHash } from '../../src/lib/ruphus/recipeSourceState.js';
import { resolveCoffeeReference } from '../../src/lib/ruphus/referenceResolver.js';
import { APP_ACTION_CAPABILITY } from '../../src/lib/ruphus/appActions.js';
import { CONTROL_TOOL, controlDefinition, prepareControl } from './ruphusAppAction.js';
import { equipmentClarificationAnswer, explicitKalitaSizeFromText, explicitMethodFromText, explicitMethodVariantFromText, resolveMethod } from '../../src/lib/ruphus/methodResolver.js';
import { generateV60Recipe, generateV60RecipeForTechnique, isTimedShopCard, mameyaTechniqueFor, usesShopDoseSchedule, V60_ADAPTATION_RULE_ID, V60_REVIEWED_RATIO_BOUNDS, V60_REVIEWED_TEMPERATURE_BOUNDS } from '../../src/lib/v60Adapter.js';
import { V60_TECHNIQUES } from '../../src/data/v60SourceRegistry.js';
import { generateKasuyaSwitch, generateV60SwitchRecipe, KASUYA_HYBRID, resizeSwitchHybrid, switchBeanConfiguration } from '../../src/lib/v60SwitchAdapter.js';
import { generateV60IcedRecipe } from '../../src/lib/v60IcedAdapter.js';
import { generateKalitaHotForBean } from '../../src/lib/kalitaGeneration.js';
import { kalitaDefaultDose } from '../../src/lib/handBrewCachePolicy.js';
import { generateKalitaRecipe, withKalitaDoseFinish } from '../../src/lib/kalitaAdapter.js';
import { generateKalitaIcedRecipe } from '../../src/lib/kalitaIcedAdapter.js';
import {
  generateManualSourceTechniqueOption,
  generateV60TechniqueOption,
  adaptedDoseBounds,
  listManualSourceTechniqueOptions,
  kasuyaSwitchOption,
  listV60SwitchTechniqueReferences,
  listV60TechniqueOptions,
} from '../../src/lib/ruphus/techniqueOptions.js';
import { createRecipePreview, normalizePreviewGrind, validateRecipePreview, v60PreviewProfile } from '../../src/lib/ruphus/recipePreview.js';
import { toAidenProfile } from '../../src/lib/aidenProfileValidation.js';
import { AIDEN_PROFILE_FIELDS, AIDEN_SYSTEM_PROMPT, repairAidenProfile } from '../../src/lib/aidenCore.js';
import { createAidenProfilePreview } from '../../src/lib/ruphus/aidenProfilePreview.js';
import { appendLedger, coffeePlacement, ledgerEntryFromEvidence, MAX_LEDGER_BYTES, publicEvidence, readCoffeeEvidence } from './ruphusEvidence.js';
import { cupEvidence, priorCupComparison } from './ruphusBrewEvidence.js';
import { answeredSensoryClarifier, hasBodyAndFadingFlavor } from './ruphusSensoryAnswer.js';
import { isAlternativeRequest, sameRecipeReview } from '../../src/lib/ruphus/proposalContinuity.js';
import { recipeCardMetadata } from '../../src/lib/ruphus/recipeCardMetadata.js';
import { isTechniqueExplorationRequest, requestedMameyaPourCount, shopForTurn } from '../../src/lib/ruphus/conversationContract.js';
import { ODE_GEN2_STEPS, isOdeStep, grinderSettingToMicrons, descriptorForMicrons } from '../../src/lib/brewMethods.js';
import { RUPHUS_OPENAI_MODEL } from './ruphusProviders/openai.js';
import { V60_ICED_RULES } from '../../src/data/v60IcedSourceRegistry.js';
import { KALITA_ICED_RULES } from '../../src/data/kalitaIcedSourceRegistry.js';
import { manualSourceRecipeView, sourceTemperatureGuidance } from '../../src/lib/manualSourceRecipeView.js';
import { waveGrindAdvice } from '../../src/lib/pourOverCoaching.js';
import { shopForWaveSource } from '../../src/data/waveSchedules.js';
import { glitchWaveTemperatureRange, manualSourceGrindGuidance, sourceGrindBaseline } from '../../src/lib/manualSourceProjection.js';
import { normalizeRecipeEvidence } from '../../src/lib/recipeEvidence.js';
import { buildExtractionIntent } from '../../src/lib/extractionIntent.js';
import { espressoRecipeFingerprint, editEspressoRecipe, resolveEspressoRecipe, validateEspressoRecipe, espressoSetupKey } from '../../src/lib/espressoRecipes.js';

// Keep the command service out of the eager tools import graph. The command
// service imports rollout gates, which import the tool-name registry; loading
// it lazily preserves that existing boundary while still using the real
// authenticated transaction path for espresso mutations.
const executeRecipeCommand = async (input) => {
  const module = await import('./ruphusCommandService.js');
  return module.executeRecipeCommand(input);
};

function sourceGrinderGuidance(recipe, setup) {
  if (!hasManualSourceProjection(recipe)) {
    const setting = recipe?.grindSize?.setting ?? recipe?.grind;
    if (setup?.grinder !== 'fellow-ode-gen2' || !isOdeStep(setting)) return null;
    const index = ODE_GEN2_STEPS.indexOf(Number(setting));
    return { grinderKey: setup.grinder, setting, controlUnit: 'physical_setting', oneClickFiner: ODE_GEN2_STEPS[index - 1] ?? null, oneClickCoarser: ODE_GEN2_STEPS[index + 1] ?? null };
  }
  const rawPersonalizedMicrons = recipe.sourceLineage?.grindAdaptation?.targetMicrons;
  const personalizedMicrons = rawPersonalizedMicrons == null ? null : Number(rawPersonalizedMicrons);
  const guidance = manualSourceGrindGuidance(Number.isFinite(personalizedMicrons)
    ? { microns: personalizedMicrons, description: recipe.grindSize?.description || recipe.sourceProjection.grind?.description }
    : recipe.sourceProjection.grind, setup);
  if (guidance.grinderKey !== 'fellow-ode-gen2' || !isOdeStep(guidance.setting)) return guidance;
  const index = ODE_GEN2_STEPS.indexOf(Number(guidance.setting));
  return { ...guidance, controlUnit: 'physical_setting',
    oneClickFiner: ODE_GEN2_STEPS[index - 1] ?? null,
    oneClickCoarser: ODE_GEN2_STEPS[index + 1] ?? null };
}

function sourceGrindControl(recipe, value, setup) {
  const number = Number(value);
  if (setup?.grinder !== 'fellow-ode-gen2') return value;
  const guidance = sourceGrinderGuidance(recipe, setup);
  // Existing source controls use microns; accept the selected Ode's physical
  // notation too, without interpreting its .2/.6 labels as decimal intervals.
  if (number < 300) {
    if (!isOdeStep(value)) throw Object.assign(new Error('Use a physical Ode setting: whole, .2 or .6.'), { code: 'invalid_grind_step' });
    if (String(number) === guidance.setting) throw Object.assign(new Error('That is the current Ode setting. Choose a different physical click.'), { code: 'unchanged_grind_step' });
    return grinderSettingToMicrons(number, setup.grinder);
  }
  const next = manualSourceGrindGuidance({ microns: number }, setup);
  if (next.setting === guidance.setting) throw Object.assign(new Error(`That change stays on Ode ${guidance.setting}. Use a different physical click.`), { code: 'unchanged_grind_step' });
  return value;
}

export const RUPHUS_READ_TOOL_NAMES = Object.freeze(['resolve_coffee', 'read_coffee_evidence', 'read_recipe', 'read_technique_options', 'review_trial_recipe', 'propose_recipe_change']);
export const RUPHUS_ESPRESSO_TOOL_NAMES = Object.freeze(['save_espresso_recipe', 'undo_espresso_recipe']);
export const RUPHUS_FORBIDDEN_TOOL_NAMES = Object.freeze(['apply_proposal', 'brew_once', 'keep_current', 'start_attempt', 'complete_attempt', 'prepare_attempt', 'undo_revision', 'promote_attempt', 'create_receipt', 'fellow_prepare', 'claim_physical_success']);
const ESPRESSO_RETRY_TTL_MS = 10 * 60 * 1000;
const RETRYABLE_ESPRESSO_FAILURES = new Set(['injected_persistence_failure', 'aborted', 'unavailable', 'deadline-exceeded', 'internal']);
export function isExplicitEspressoRetryRequest(value = '') {
  const text = String(value || '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
  if (!text) return false;
  const suffix = '(?:please|pls)?[.!?]*';
  const action = '(?:(?:save|saving|apply|applying|update|updating)\\s+)?';
  const target = '(?:(?:(?:it|that|this)\\s+)?(?:again|once more)|(?:it|that|this))';
  return new RegExp(`^(?:(?:(?:it|that|this)\\s+)?didn['’]?t\\s+work[?!.,;\\s]*(?:please|pls)?[?!.,;\\s]*)?(?:try|retry)\\s+${action}${target}\\s*${suffix}$`, 'i').test(text)
    || new RegExp(`^(?:please|pls)\\s+(?:try|retry)\\s+${action}${target}\\s*${suffix}$`, 'i').test(text)
    || /^(?:(?:please|pls)\s+)?retry\s+(?:that|this|the)\s+save\s*[.!?]*$/i.test(text);
}

export function isExplicitEspressoUndoRequest(value = '') {
  const text = String(value || '').replace(/[‘’]/g, "'").trim();
  if (!text) return false;
  const undoPhrase = '(?:undo|revert|reverse|put\\s+(?:it|that)\\s+back|back\\s+how\\s+it\\s+was|take\\s+(?:it|that)\\s+back)';
  if (new RegExp(`\\b(?:don't|do\\s+not|never|without|no|not)\\b[\\s\\S]{0,40}\\b${undoPhrase}\\b`, 'i').test(text)) return false;
  if (/\b(?:if|whether|unless|or)\b/i.test(text)) return false;
  const directPatterns = [
    new RegExp(`^\\s*(?:(?:nah|please)\\s+)*${undoPhrase}\\b`, 'i'),
    new RegExp(`^\\s*(?:can|could|would)\\s+you\\s+(?:please\\s+)?${undoPhrase}\\b`, 'i'),
    new RegExp(`\\bplease\\s+${undoPhrase}\\b`, 'i'),
  ];
  return directPatterns.some((pattern) => pattern.test(text));
}
const nullable = (schema) => ({ anyOf: [schema, { type: 'null' }] });
const strictObject = (properties) => ({ type: 'object', properties: Object.fromEntries(Object.entries(properties).map(([key, schema]) => [key, nullable(schema)])), required: Object.keys(properties), additionalProperties: false });
const RECIPE_STEP = strictObject({ time: { type: 'string' }, timeSeconds: { type: 'number' }, action: { type: 'string' }, waterTotal: { type: 'number' }, name: { type: 'string' }, phase: { type: 'string' }, untimed: { type: 'boolean' } });
const RECIPE_PROPERTIES = Object.freeze({ method: { type: 'string' }, device: { type: 'string' }, mode: { type: 'string' }, variant: { type: 'string' }, v60Variant: { type: 'string' }, v60Size: { type: 'string' }, kalitaSize: { type: 'string' }, configurationKey: { type: 'string' }, doseProfile: { type: 'string' }, coffeeGrams: { type: 'number' }, userCoffeeGrams: { type: 'number' }, dose: { type: 'number' }, waterGrams: { type: 'number' }, waterMilliliters: { type: 'number' }, water: { type: 'number' }, ratio: { anyOf: [{ type: 'number' }, { type: 'string' }] }, isIced: { type: 'boolean' }, hotWaterGrams: { type: 'number' }, recipeIceGrams: { type: 'number' }, iceGrams: { type: 'number' }, initialBrewIceGrams: { type: 'number' }, postBrewIceGrams: { type: 'number' }, finalBeverageWaterTargetGrams: { type: 'number' }, hotExtractionRatio: { anyOf: [{ type: 'number' }, { type: 'string' }] }, finalBeverageRatio: { anyOf: [{ type: 'number' }, { type: 'string' }] }, requiresCompleteMelt: { type: 'boolean' }, servingIceExcluded: { type: 'boolean' }, measuredMeltedIceGrams: { type: 'number' }, actualFinalBeverageMassGrams: { type: 'number' }, actualFinalTemperatureC: { type: 'number' }, icePlacement: { type: 'string' }, iceTiming: { type: 'string' }, temperature: { anyOf: [{ type: 'number' }, { type: 'object' }] }, temperatureC: { type: 'number' }, grind: { anyOf: [{ type: 'string' }, { type: 'object' }] }, technique: { type: 'string' }, techniqueLabel: { type: 'string' }, techniqueInstruction: { type: 'string' }, chillingMethod: { type: 'string' }, recommendedChillingMethod: { type: 'string' }, chillingMethodOverrideApplied: { type: 'boolean' }, icedModeLabel: { type: 'string' }, icedEntryLabel: { type: 'string' }, personalizationApplied: { type: 'boolean' }, steps: { type: 'array', items: RECIPE_STEP }, stages: { type: 'array', items: { type: 'object' } }, prepSteps: { type: 'array', items: RECIPE_STEP }, postBrewSteps: { type: 'array', items: RECIPE_STEP }, aftercare: { type: 'array', items: { type: 'string' } }, applicability: { type: 'object' }, finish: { type: 'object' }, sourceId: { type: 'string' }, sourceRevision: { type: 'number' }, sourceNativeWaterUnit: { type: 'string' }, sourceFormatVersion: { type: 'string' }, sourceConfiguration: { type: 'object' }, sourceLineage: { type: 'object' }, sourceProjection: { type: 'object' }, waterTemp: strictObject({ celsius: { type: 'number' }, fahrenheit: { type: 'number' } }), grindSize: strictObject({ setting: { anyOf: [{ type: 'number' }, { type: 'string' }] }, microns: { type: 'number' }, description: { type: 'string' }, grinderSpecific: { type: 'boolean' }, sourceExact: { type: 'boolean' } }), totalBrewTimeSeconds: { type: 'number' }, totalBrewTime: { type: 'string' }, guideTargetSeconds: { type: 'number' }, guideRangeSeconds: { type: 'array', items: { type: 'number' } }, timerReady: { type: 'boolean' }, phaseContractVersion: { type: 'number' }, candidate: { type: 'boolean' }, doseTimingPolicy: { type: 'string' }, timingProfile: { type: 'string' }, sourceRegistryVersion: { type: 'string' }, engineVersion: { type: 'string' }, rulesVersion: { type: 'string' }, reasonCodes: { type: 'array', items: { type: 'string' } }, fallback: { type: 'boolean' }, generationStatus: { type: 'string' }, reasoning: { type: 'string' }, tips: { type: 'string' }, title: { type: 'string' } });
const AIDEN_DRAFT_SCHEMA = {
  type: 'object',
  properties: {
    profileType: { type: 'number' }, title: { type: 'string' }, ratio: { type: 'number' },
    bloomEnabled: { type: 'boolean' }, bloomRatio: { type: 'number' }, bloomDuration: { type: 'number' }, bloomTemperature: { type: 'number' },
    ssPulsesEnabled: { type: 'boolean' }, ssPulsesNumber: { type: 'number' }, ssPulsesInterval: { type: 'number' }, ssPulseTemperatures: { type: 'array', items: { type: 'number' } },
    batchPulsesEnabled: { type: 'boolean' }, batchPulsesNumber: { type: 'number' }, batchPulsesInterval: { type: 'number' }, batchPulseTemperatures: { type: 'array', items: { type: 'number' } },
    grindRecommendation: { type: 'object', properties: { singleServe: { type: 'number' }, batch: { type: 'number' } }, required: ['singleServe', 'batch'], additionalProperties: false },
  },
  required: [...AIDEN_PROFILE_FIELDS],
  additionalProperties: false,
};
const PROPOSAL_CONTROLS = Object.freeze(['dose', 'water', 'grind', 'temperature', 'ratio']);
const FIRST_RECIPE_CONTROLS = Object.freeze(['dose', 'ratio', 'temperature']);
const safeProposalExplanation = (value) => {
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text || text.length > 280 || /[<>`]/.test(text)) return null;
  return text;
};
const AIDEN_BEAN_CONTEXT_FIELDS = Object.freeze(['name', 'roaster', 'origin', 'region', 'process', 'variety', 'roastLevel', 'notes', 'bagNotes', 'altitude', 'jarSlot']);
const safeAidenContextValue = (value) => {
  if (typeof value === 'string') return value.trim().slice(0, 240);
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.filter((item) => typeof item === 'string').map((item) => item.trim().slice(0, 80)).filter(Boolean).slice(0, 12);
  return null;
};
const safeAidenBeanContext = (coffee) => Object.fromEntries(AIDEN_BEAN_CONTEXT_FIELDS
  .map((key) => [key, safeAidenContextValue(coffee?.[key])])
  .filter(([, value]) => value != null && value !== '' && (!Array.isArray(value) || value.length)));
const cleanInventory = (coffee) => ({
  ...Object.fromEntries(['refKey', ...AIDEN_BEAN_CONTEXT_FIELDS.filter((key) => key !== 'jarSlot'), 'status', 'jarSlot', 'recipes']
    .filter((key) => Object.hasOwn(coffee || {}, key))
    .map((key) => [key, key === 'jarSlot' ? coffee[key] : clone(coffee[key])])),
  ...(coffeePlacement(coffee).inRotation ? {} : { inRotation: false }),
});
const isCurrentCoffeeReference = (value) => /^(?:this|current)(?:\s+(?:coffee|bean|one))?$/i.test(String(value || '').trim());
const displaySlot = (slot) => SLOT_DISPLAY[slot] || slot;
const detailedMethodDisplay = (value) => /^(?:hot|iced) Switch (?:02|03)$/.test(String(value || '').trim())
  || /^(?:hot|iced) Kalita (?:155|185)$/.test(String(value || '').trim());
const methodBindingCarriesIdentity = (value) => detailedMethodDisplay(value)
  || /^(?:hot|iced) Switch$/.test(String(value || '').trim());
// M2 carries only a family/mode binding (for example "iced Kalita") while
// an authenticated review may include its trusted size ("iced Kalita 185").
// Permit that refinement, but keep an explicit detailed binding exact so a
// 155/185 or Switch/classic correction cannot silently cross the boundary.
const methodBindingMatchesRecipe = (slot, displayName, recipe) => {
  const bound = String(displayName || '').trim();
  if (!bound) return true;
  const actual = methodDisplayForRecipe(slot, recipe);
  if (bound === actual) return true;
  const genericFamily = bound === displaySlot(slot)
    || (/^hot Switch$/.test(bound) && slot === 'v60_hot');
  return genericFamily && actual.startsWith(`${bound} `);
};
const methodDisplayForRecipe = (slot, recipe) => {
  const mode = slot.endsWith('_iced') ? 'iced' : 'hot';
  const variant = String(recipe?.variant || recipe?.v60Variant || '').toLowerCase();
  const switchSize = recipe?.v60Size || recipe?.size;
  if (slot === 'v60_hot' && variant === 'switch' && String(switchSize || '03') === '03') return `${mode} Switch 03`;
  if (slot.startsWith('kalita') && ['155', '185'].includes(String(recipe?.kalitaSize || recipe?.size))) return `${mode} Kalita ${recipe.kalitaSize || recipe.size}`;
  return displaySlot(slot);
};
const methodDisplayForContext = (context, slot, recipe = null) => {
  const bound = context?.methodBinding?.slot === slot ? context.methodBinding.displayName : null;
  if (methodBindingCarriesIdentity(bound)) return bound;
  // Context construction already scopes carried focus to the current coffee
  // and resolves corrections. Do not bypass that decision with old ledger text.
  return methodDisplayForRecipe(slot, recipe);
};
const requestedKalitaSize = (text) => {
  const value = String(text || '');
  // Keep the recovery bound to an explicit size in this turn. The second
  // branch covers corrections such as “Actually I mean the 185”, where the
  // brewer name is carried by the prior turn rather than repeated here.
  return explicitKalitaSizeFromText(value)
    || value.match(/\b(?:actually|mean|meant|want|use|for)\b[\s\S]{0,30}\b(155|185)\b(?!\s*(?:g|grams?|ml|papers?|filters?)\b)/i)?.[1]
    || value.match(/^\s*(155|185)[.!]?\s*$/)?.[1]
    || null;
};
const missingRecipeSummary = (slotKey, available = []) => {
  const otherSlots = available.filter((slot) => slot !== slotKey).map(displaySlot);
  const summary = `This coffee has no ${displaySlot(slotKey)} recipe${otherSlots.length ? `; it has ${otherSlots.join(' and ')}` : ''}.`;
  return slotKey === 'aiden'
    ? `${summary} A verified empty slot can receive a complete unsaved Aiden profile in chat; nothing was saved.`
    : `${summary} A new source-backed manual recipe can be prepared here in chat. Nothing was saved.`;
};
const firstRecipeCreation = (slotKey, coffee = null) => {
  if (slotKey === 'aiden') {
    return {
      available: true,
      allowedControls: ['profile'],
      configurations: [{ method: 'aiden', mode: 'hot', profileType: 0 }],
      generation: {
        argument: 'aidenProfile',
        requiredFields: [...AIDEN_PROFILE_FIELDS],
        instructions: AIDEN_SYSTEM_PROMPT,
        beanContext: safeAidenBeanContext(coffee),
      },
    };
  }
  if (!HAND_BREW_SLOT_KEYS.includes(slotKey)) return null;
  // The first SD1 recipe is Koffee Mameya's source recipe; only its dose moves.
  if (slotKey === 'sd1_hot') {
    return {
      available: true,
      allowedControls: ['dose'],
      configurations: [{ model: SD1_CONFIGURATION.model, filter: SD1_CONFIGURATION.filter, bounds: { doseGrams: [SD1_CONFIGURATION.minDose, SD1_CONFIGURATION.maxDose] } }],
    };
  }
  const allowedControls = slotKey === 'kalita_iced' ? ['dose'] : [...FIRST_RECIPE_CONTROLS];
  const configurations = slotKey === 'v60_hot'
    ? [{ variant: 'classic', size: '02' }, { variant: 'switch', size: '03' }]
    : slotKey.startsWith('kalita')
      ? [{ size: '155' }, { size: '185' }]
      : [{ variant: 'classic', size: '02' }];
  const configurationMetadata = slotKey === 'v60_hot'
    ? configurations.map((configuration, index) => index === 0
      ? { ...configuration, bounds: { ratio: [...V60_REVIEWED_RATIO_BOUNDS], temperatureC: [...V60_REVIEWED_TEMPERATURE_BOUNDS] } }
      : configuration)
    : configurations;
  return {
    available: true,
    allowedControls,
    configurations: configurationMetadata,
  };
};
const sourceControlAvailability = (recipe) => {
  if (!hasManualSourceProjection(recipe)) return null;
  const projection = recipe.sourceProjection;
  const allowedControls = [];
  if (Number.isFinite(projection.coffeeGrams) && Number.isFinite(projection.water?.value)) allowedControls.push('ratio');
  const temperatureRange = glitchWaveTemperatureRange(projection.sourceSnapshot);
  if (Number.isFinite(projection.temperature?.value) || temperatureRange) allowedControls.push('temperature');
  // Older saved cards put the grind on the projection. SD1 and GLITCH
  // can also use an app estimate when the source gives no dial mark.
  if (Number.isFinite(projection.grind?.microns) || Number.isFinite(sourceGrindBaseline(projection.sourceSnapshot))) allowedControls.push('grind');
  const doseBounds = adaptedDoseBounds(projection.sourceSnapshot);
  if (Number.isFinite(projection.coffeeGrams) && doseBounds) allowedControls.push('servingDoseGrams');
  if (!allowedControls.length) return null;
  // Temperature changes are entered in the exact native unit shown by the
  // source. Keep the legacy C-facing result shape for Celsius sources while
  // making a Fahrenheit source's unit explicit to the model and callers.
  const temperatureUnit = String(projection.temperature?.unit || '').toUpperCase();
  return {
    allowedControls,
    ...(doseBounds && allowedControls.includes('servingDoseGrams') ? { servingDoseGrams: [...doseBounds] } : {}),
    ...(temperatureRange ? { temperatureC: temperatureRange } : {}),
    ...(allowedControls.includes('temperature') && temperatureUnit === 'F' ? { temperatureUnit: 'F' } : {}),
  };
};

// Source projections have their own native-control contract. Legacy
// executable recipes still need a truthful review contract so the model can
// continue an authenticated card (especially iced grind/dose edits) without
// being sent back to technique discovery. Bounds come from the same preview
// validator that proposal creation uses.
const editableReviewControlAvailability = (recipe) => {
  const sourceControls = sourceControlAvailability(recipe);
  if (sourceControls) return sourceControls;
  if (!recipe || recipe.method === 'aiden' || recipe.device === 'aiden') {
    return recipe?.method === 'aiden' || recipe?.device === 'aiden'
      ? { allowedControls: ['ratio', 'temperature'] }
      : null;
  }
  const allowedControls = [];
  const dose = Number(recipe.coffeeGrams ?? recipe.userCoffeeGrams ?? recipe.dose);
  let servingDoseGrams;
  try {
    const checked = validateRecipePreview(recipe, { dose });
    if (checked.bounds && Number.isFinite(checked.bounds.minDose) && Number.isFinite(checked.bounds.maxDose) && Number.isFinite(dose)) {
      servingDoseGrams = [checked.bounds.minDose, checked.bounds.maxDose];
    }
  } catch {
    // A malformed/unavailable recipe is never granted an edit capability.
  }
  if (servingDoseGrams) allowedControls.push('servingDoseGrams');
  if (recipe.grindSize || recipe.grind) allowedControls.push('grind');
  if (recipe.temperature != null || recipe.temperatureC != null || recipe.waterTemp != null) allowedControls.push('temperature');
  const iced = recipe.isIced === true || recipe.mode === 'iced';
  if (!iced && Number.isFinite(recipeRatio(recipe))) allowedControls.push('ratio');
  if (!allowedControls.length) return null;
  return {
    allowedControls,
    ...(servingDoseGrams ? { servingDoseGrams } : {}),
  };
};

function sourceTemperatureControlCelsius(recipe, value) {
  const unit = String(recipe?.sourceProjection?.temperature?.unit || '').toUpperCase();
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || !['C', 'F'].includes(unit)) {
    throw Object.assign(new Error('This source does not expose a supported native temperature unit.'), { code: 'invalid_source_temperature_unit' });
  }
  const celsius = unit === 'F' ? (numeric - 32) * 5 / 9 : numeric;
  return Math.round(celsius * 100) / 100;
}

function forbidOwner(args) { if (args?.uid || args?.ownerId || args?.userId) throw Object.assign(new Error('owner identity is server-bound'), { code: 'forged_owner' }); }
function requireRef(args) { forbidOwner(args); if (!args?.coffeeRef || typeof args.coffeeRef !== 'string') throw Object.assign(new Error('coffee reference is required'), { code: 'coffee_required' }); }
function changedPaths(before, after, prefix = '') {
  if (Object.is(before, after)) return [];
  if (Array.isArray(before) || Array.isArray(after)) return Array.isArray(before) && Array.isArray(after) && canonicalHash(before) === canonicalHash(after) ? [] : [prefix];
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return [prefix];
  const present = new Set(Object.keys(after));
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) => present.has(key) ? changedPaths(before[key], after[key], prefix ? `${prefix}.${key}` : key) : []);
}
export function recipeControl(path = '') {
  const root = String(path).split('.')[0];
  if (['coffeeGrams', 'userCoffeeGrams', 'dose'].includes(root)) return 'dose';
  if (['waterGrams', 'water'].includes(root)) return 'water';
  if (['grind', 'grindSize'].includes(root)) return 'grind';
  if (['temperature', 'temperatureC', 'waterTemp'].includes(root)) return 'temperature';
  return root;
}
function recipeSourceHash(recipe, slotKey) {
  if (!recipe) return absentRecipeSourceHash(slotKey);
  if (recipe?.selectedHash) return recipe.selectedHash;
  if (recipe?.recipeHash) return recipe.recipeHash;
  return canonicalRecipeSnapshot(recipe, slotKey).recipeHash;
}
function mergeRecipePatch(before, patch) {
  const result = clone(before);
  const merge = (target, source) => {
    for (const [key, value] of Object.entries(source || {})) {
      if (value == null) continue;
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) target[key] = {};
        merge(target[key], value);
      } else target[key] = clone(value);
    }
  };
  merge(result, patch);
  return result;
}
function patchForChange(before, change) {
  const control = change?.control;
  const value = change?.value;
  if (!PROPOSAL_CONTROLS.includes(control) || !['string', 'number'].includes(typeof value) || (typeof value === 'number' && !Number.isFinite(value))) return null;
  if (control === 'dose') return { [Object.hasOwn(before, 'coffeeGrams') ? 'coffeeGrams' : 'dose']: Number(value) };
  if (control === 'water') {
    const water = Number(value);
    if (!Number.isFinite(water) || water <= 0) return null;
    if (before.mode === 'hot' && before.isIced !== true) {
      const previousWater = Number(before.waterGrams ?? before.water);
      const dose = Number(before.coffeeGrams ?? before.dose);
      const patch = { [Object.hasOwn(before, 'waterGrams') ? 'waterGrams' : 'water']: water };
      for (const key of ['waterGrams', 'water']) if (Object.hasOwn(before, key)) patch[key] = water;
      if (Number.isFinite(dose) && dose > 0) {
        const ratio = Math.round(water / dose * 10) / 10;
        patch.ratio = typeof before.ratio === 'number' ? ratio : `1:${ratio}`;
      }
      // Reduce the final pour, not the bloom or earlier pulse schedule. Keep
      // cumulative-water instructions consistent with the timer's numbers.
      if (Array.isArray(before.steps)) patch.steps = before.steps.map((step) => step.waterTotal === previousWater ? {
        ...step,
        waterTotal: water,
        ...(typeof step.action === 'string' ? { action: step.action.replace(/\b(\d+(?:\.\d+)?)\s*g\b/gi, (match, amount) => Number(amount) === previousWater ? `${water}g` : match) } : {}),
      } : step);
      return patch;
    }
    const steps = Array.isArray(before.steps) && before.steps.length ? before.steps.map((step, index) => index === before.steps.length - 1 ? { ...step, waterTotal: water } : step) : undefined;
    return { [Object.hasOwn(before, 'waterGrams') ? 'waterGrams' : 'water']: water, ...(steps ? { steps } : {}) };
  }
  if (control === 'grind') {
    const setting = typeof value === 'string' ? value.match(/\d+(?:\.\d+)?/)?.[0] || value : value;
    return before.grindSize ? { grindSize: { setting } } : { grind: value };
  }
  if (control === 'temperature') {
    const celsius = Number(value);
    return before.waterTemp ? { waterTemp: { celsius, fahrenheit: Math.round(celsius * 9 / 5 + 32) } } : { temperature: celsius };
  }
  return { ratio: value };
}
function ratioNumber(value) {
  if (Number.isFinite(Number(value))) return Number(value);
  const match = String(value || '').match(/(?:1\s*[:/]\s*)?([0-9]+(?:\.[0-9]+)?)/);
  return match ? Number(match[1]) : null;
}
function doseRecipeIntent(before, dose) {
  const water = Number(before.waterGrams ?? before.water ?? before.finalBeverageWaterTargetGrams);
  const fixedWaterRatio = Number.isFinite(water) && water > 0 && Number.isFinite(dose) && dose > 0 ? water / dose : null;
  return {
    ...((fixedWaterRatio ?? ratioNumber(before.ratio)) != null ? { targetRatio: fixedWaterRatio ?? ratioNumber(before.ratio) } : {}),
    ...(Number.isFinite(before.waterTemp?.celsius) ? { targetTemperatureC: before.waterTemp.celsius } : {}),
  };
}

export function isBriefRecipeAcceptance(text) {
  const reply = String(text || '').trim().toLowerCase().replace(/[,.!?]+/g, '').replace(/\s+/g, ' ');
  return /^(?:(?:ok(?:ay)?|ya|yeah|yes|please|sure) )*(?:(?:(?:can|could|would|will) you )?(?:make|prepare|do|try|update|apply|save|change) (?:it|this|that|the)(?: (?:recipe|change|one|card))?|go ahead|yes|sure|ok(?:ay)?|ya|yeah)(?: for me)?(?: please)?$/.test(reply);
}

// An assistant message cannot select the target, authorize a change or
// supply tool arguments. It can veto a card that contradicts the single
// weight pair the user just agreed to. A new instruction takes precedence.
function conflictsWithStrengthOffer(context, after) {
  if (!isBriefRecipeAcceptance(context.userText)) return false;
  const prior = context.conversation?.at(-1);
  if (prior?.role !== 'assistant' || typeof prior.content !== 'string') return false;
  const pairs = [...prior.content.replaceAll('*', '').matchAll(/\b(?:try|test|use|recommend|suggest|aim for)\s+(\d+(?:\.\d+)?)\s*g(?:rams?)?(?: (?:of )?coffee)?\s+(?:to|with|and|in)\s+(?:(?:the )?same\s+)?(\d+(?:\.\d+)?)\s*g(?:rams?)?\b/gi)];
  if (pairs.length !== 1) return false;
  const dose = Number(pairs[0][1]);
  const water = Number(pairs[0][2]);
  if (water < dose * 8 || water > dose * 25) return false;
  return after.coffeeGrams !== dose || after.waterGrams !== water;
}

function requestsServingResize(text) {
  return /\b(?:resiz\w*|scal(?:e|ing)\b|same ratio|preserve (?:the )?ratio|keep (?:the )?ratio)\b/i.test(text)
    && !/\b(?:(?:same|fixed) (?:amount of )?water|water (?:fixed|constant|unchanged)|(?:keep|hold|leave) (?:the )?(?:water|\d+\s*g (?:of )?water))\b/i.test(text);
}
function scaleBrewWaterCopy(value, scale) {
  return String(value || '').replace(/\b(\d+(?:\.\d+)?)\s*g\b/gi, (_match, amount) => `${Math.round(Number(amount) * scale)}g`);
}
function generatedDoseRecipe(before, slotKey, dose) {
  const intent = doseRecipeIntent(before, dose);
  if (slotKey === 'v60_hot' && before.variant === 'switch' && before.reasonCodes?.includes('SWITCH_HYBRID_DEFAULT')) {
    return resizeSwitchHybrid(before, dose, intent.targetRatio);
  }
  const configuration = {
    dose,
    size: before.kalitaSize || before.size,
    kalitaSize: before.kalitaSize || before.size,
    roast: before.roast || 'medium',
    process: before.process || '',
    chillingMethod: before.chillingMethod || before.selectedChillingMethod,
  };
  // A resize keeps the saved V60 method (a shop card stays that shop's card);
  // without this the adapter re-picked a method with no coffee evidence. The
  // method is generated at its own ratio (a fixed-water resize is rescaled
  // below), so the saved water/dose ratio cannot push it out of bounds; if it
  // still cannot be built, fall back to the ordinary adapter.
  const savedV60Technique = Object.values(V60_TECHNIQUES).some((technique) => technique.id === before.technique) ? before.technique : null;
  const savedTechniqueRecipe = () => {
    try {
      return generateV60RecipeForTechnique(savedV60Technique, {}, configuration);
    } catch {
      return generateV60Recipe(intent, configuration);
    }
  };
  let generated;
  try {
    generated = slotKey === 'v60_hot'
      ? (String(before.variant || before.v60Variant || '').toLowerCase() === 'switch' ? generateV60SwitchRecipe(intent, configuration)
        : savedV60Technique ? savedTechniqueRecipe() : generateV60Recipe(intent, configuration))
      : slotKey === 'v60_iced' ? generateV60IcedRecipe(intent, configuration)
        : slotKey === 'kalita_hot' ? generateKalitaRecipe(intent, configuration)
          : slotKey === 'kalita_iced' ? generateKalitaIcedRecipe(intent, configuration)
            : null;
  } catch {
    return null;
  }
  if (!generated) return null;
  const result = { ...clone(before), ...clone(generated) };
  // Dose is the only user-facing control. Preserve the existing grinder and
  // temperature choices while replacing every dose/water alias and generated
  // timed instruction from the canonical adapter output.
  for (const key of ['grind', 'grindSize', 'temperature', 'temperatureC', 'waterTemp', 'waterTemp2']) {
    if (Object.hasOwn(before, key)) result[key] = clone(before[key]);
  }
  for (const key of ['coffeeGrams', 'userCoffeeGrams', 'dose']) if (Object.hasOwn(before, key)) result[key] = dose;
  const waterAliases = {
    waterGrams: generated.waterGrams,
    water: generated.waterGrams,
    hotWaterGrams: generated.hotWaterGrams,
    recipeIceGrams: generated.recipeIceGrams,
    iceGrams: generated.iceGrams,
    initialBrewIceGrams: generated.initialBrewIceGrams,
    postBrewIceGrams: generated.postBrewIceGrams,
    finalBeverageWaterTargetGrams: generated.finalBeverageWaterTargetGrams,
  };
  for (const [key, value] of Object.entries(waterAliases)) if (Object.hasOwn(before, key) && value != null) result[key] = value;
  const fixedWater = Number(before.waterGrams ?? before.water);
  const generatedWater = Number(generated.waterGrams);
  if (Number.isFinite(fixedWater) && fixedWater > 0 && Number.isFinite(generatedWater) && generatedWater > 0 && !slotKey.endsWith('_iced')) {
    const waterScale = fixedWater / generatedWater;
    result.waterGrams = fixedWater;
    if (Object.hasOwn(before, 'water')) result.water = fixedWater;
    result.ratio = `1:${Math.round((fixedWater / dose) * 10) / 10}`;
    result.steps = (generated.steps || []).map((step, index, steps) => ({
      ...step,
      ...(Number.isFinite(step.waterTotal) ? { waterTotal: index === steps.length - 1 ? fixedWater : Math.round(step.waterTotal * waterScale) } : {}),
      ...(typeof step.action === 'string' ? { action: scaleBrewWaterCopy(step.action, waterScale) } : {}),
    }));
  }
  return result;
}

function generatedFirstRecipe(context, slotKey, change, servingDose, extraction = null) {
  const text = String(context.userText || '');
  const explicitDose = text.match(/\b(\d+(?:\.\d+)?)\s*(?:g|grams)\s+(?:of\s+)?coffee\b/i)?.[1];
  // A verified absent slot has no executable source schedule to scale. Keep
  // first-recipe creation on the reviewed legacy envelope; the broader
  // app-authored ratio experiment is reserved for an existing source-backed
  // recipe/draft where cumulative pours can be replayed deterministically.
  // This reviewed 15–18.5 restriction belongs only to the ordinary classic
  // V60 starter. Kalita and iced adapters own their ratio semantics, while a
  // Switch starter has its separate native configuration contract.
  const starterDisplay = String(context.methodBinding?.displayName || '');
  const classicV60Starter = slotKey === 'v60_hot' && !/\bswitch\b/i.test(starterDisplay) && !explicitMethodVariantFromText(text);
  if (change?.control === 'ratio' && classicV60Starter) {
    const requestedRatio = ratioNumber(change.value);
    if (!Number.isFinite(requestedRatio) || requestedRatio < V60_REVIEWED_RATIO_BOUNDS[0] || requestedRatio > V60_REVIEWED_RATIO_BOUNDS[1]) {
      throw Object.assign(new Error(`Explicit V60 reviewed ratio must be between ${V60_REVIEWED_RATIO_BOUNDS[0]} and ${V60_REVIEWED_RATIO_BOUNDS[1]}`), { code: 'invalid_ratio_preview', bounds: { ratio: [...V60_REVIEWED_RATIO_BOUNDS] } });
    }
  }
  const binding = context.methodBinding?.slot === slotKey ? context.methodBinding : null;
  const equipmentAnswer = context.equipmentAnswer?.slot === slotKey ? context.equipmentAnswer : null;
  const boundDisplay = String(equipmentAnswer?.displayName || binding?.displayName || '');
  const boundVariant = equipmentAnswer?.variant
    || (/\bswitch\b/i.test(boundDisplay) || explicitMethodVariantFromText(text) ? 'switch' : null);
  const boundSwitchSize = equipmentAnswer?.variant === 'switch' ? equipmentAnswer.size
    : boundDisplay.match(/\bswitch\s*(0?[23])\b/i)?.[1]?.padStart(2, '0')
      || text.match(/\bswitch\s*(0?[23])\b/i)?.[1]?.padStart(2, '0') || null;
  const boundKalitaSize = equipmentAnswer?.size
    || boundDisplay.match(/\b(?:kalita|wave)\s*(155|185)\b/i)?.[1]
    || requestedKalitaSize(text) || (context.__ruphusServerSnapshot || context.rotationSnapshot)?.setup?.kalitaSize || null;
  const defaultDose = slotKey === 'sd1_hot' ? SD1_CONFIGURATION.defaultDose
    : slotKey === 'kalita_hot' && boundKalitaSize ? kalitaDefaultDose(boundKalitaSize) : 15;
  const dose = servingDose ?? (change?.control === 'dose' ? Number(change.value) : explicitDose ? Number(explicitDose) : defaultDose);
  if (slotKey === 'v60_hot' && boundVariant === 'switch' && boundSwitchSize && boundSwitchSize !== '03') {
    throw Object.assign(new Error('The supported first Switch recipe is for size 03; I will not substitute a 03 schedule for another size.'), { code: 'unsupported_switch_size' });
  }
  if (slotKey === 'kalita_iced' && change?.control !== 'dose' && change?.control != null) {
    throw Object.assign(new Error('The iced Kalita starter uses its validated size recipe; choose a serving dose or review the recipe before changing another control.'), { code: 'unsupported_first_recipe_control' });
  }
  if (slotKey === 'sd1_hot') {
    if (change?.control !== 'dose' && change?.control != null) {
      throw Object.assign(new Error('The first SD1 recipe is Koffee Mameya\'s source recipe; choose a serving dose, or review it before changing another control.'), { code: 'unsupported_first_recipe_control' });
    }
    const grinder = context.rotationSnapshot?.setup?.grinder || context.__ruphusServerSnapshot?.setup?.grinder;
    return generateSd1Recipe({ dose, ...(grinder ? { grinder } : {}) });
  }
  const intent = {};
  if (change?.control === 'ratio') intent.targetRatio = ratioNumber(change.value);
  if (change?.control === 'temperature') intent.targetTemperatureC = Number(change.value);
  const grinder = context.rotationSnapshot?.setup?.grinder || context.__ruphusServerSnapshot?.setup?.grinder;
  const configuration = {
    dose,
    ...(grinder ? { grinder } : {}),
    ...(slotKey === 'kalita_hot' || slotKey === 'kalita_iced') && boundKalitaSize ? { size: boundKalitaSize } : {},
    ...(slotKey === 'v60_hot' && boundVariant === 'switch' ? { variant: 'switch', size: boundSwitchSize || '03' } : {}),
  };
  let recipe;
  if (slotKey === 'v60_iced') recipe = generateV60IcedRecipe(intent, configuration);
  else if (slotKey === 'kalita_iced') recipe = generateKalitaIcedRecipe(intent, configuration);
  else if (slotKey === 'kalita_hot') {
    recipe = generateKalitaHotForBean({
      intent: { ...extraction?.intent, ...intent },
      configuration: {
        ...configuration,
        ...(change?.control === 'temperature' ? { sourceControls: { temperatureC: intent.targetTemperatureC } } : {}),
      },
      evidence: extraction?.evidence,
    });
  }
  else if (slotKey === 'v60_hot') {
    const switchRequested = boundVariant === 'switch';
    // Same evidence as the Brew button (useHandBrew): the full bean with its
    // research (roaster, "sourced by", roast, cup family, a scanned roaster
    // recipe) picks the method, so a Glitch, Leaves or Koffee Mameya coffee
    // gets that shop's recipe here too.
    const evidence = extraction?.evidence || null;
    recipe = switchRequested ? generateKasuyaSwitch(extraction?.intent, {
      ...switchBeanConfiguration(configuration, evidence),
      reviewedRatio: intent.targetRatio, reviewedTemperatureC: intent.targetTemperatureC,
    })
      : generateV60Recipe(evidence ? { ...extraction.intent, ...intent } : intent, configuration, evidence);
  } else {
    throw Object.assign(new Error(`No first recipe is available for ${displaySlot(slotKey)}.`), { code: 'unsupported_first_recipe_slot' });
  }
  // Iced adapters own their separate hot-water/ice accounting; use the
  // existing preview reconciler for an explicit ratio without changing that
  // accounting contract. Other controls are already adapter inputs.
  if (change?.control === 'ratio' && recipe) {
    return createRecipePreview({ recipe, dose, ratio: change.value, configuration: grinder ? { grinder } : {}, allowIced: true });
  }
  return recipe;
}

function unsavedDraftForTarget(context, { coffeeId, slotKey } = {}) {
  return (Array.isArray(context?.__ruphusPriorProposals) ? context.__ruphusPriorProposals : [])
    .slice()
    .reverse()
    .find((proposal) => proposal?.type === 'recipe_proposal'
      && proposal.coffeeId === coffeeId
      && proposal.slotKey === slotKey
      && proposal.sourceState === 'absent'
      && proposal.before === null
      && proposal.sourceHash === absentRecipeSourceHash(slotKey)
      && proposal.after && typeof proposal.after === 'object'
      && !Array.isArray(proposal.after)
      && !['applied', 'kept', 'attempt_created', 'stale', 'superseded', 'undone'].includes(proposal.status))
    || null;
}

const EDITABLE_REVIEW_STATUSES = new Set(['proposed', 'ready', 'prepared']);
function recipeConfigurationIdentity(recipe, slotKey) {
  const mode = recipe?.mode || (slotKey?.endsWith('_iced') ? 'iced' : 'hot');
  const variant = slotKey?.startsWith('v60') ? String(recipe?.variant || recipe?.v60Variant || 'classic').toLowerCase() : null;
  const size = slotKey?.startsWith('v60')
    ? String(recipe?.v60Size || recipe?.size || (variant === 'switch' ? '03' : '02'))
    : slotKey?.startsWith('kalita') ? String(recipe?.kalitaSize || recipe?.size || '') : null;
  return { mode, variant, size };
}
function validRecipeConfiguration(recipe, slotKey) {
  const identity = recipeConfigurationIdentity(recipe, slotKey);
  if (identity.mode !== (slotKey?.endsWith('_iced') ? 'iced' : 'hot')) return false;
  if (slotKey?.startsWith('v60')) return (identity.variant === 'classic' && identity.size === '02')
    || (slotKey === 'v60_hot' && identity.variant === 'switch' && identity.size === '03');
  if (slotKey?.startsWith('kalita')) return ['155', '185'].includes(identity.size);
  if (slotKey === 'sd1_hot') return recipe?.device === 'sd1';
  return slotKey === 'aiden';
}
function needsConfigurationDraft(context, recipe, slotKey) {
  if (slotKey === 'aiden' || !validRecipeConfiguration(recipe, slotKey)) return false;
  const binding = context.methodBinding?.slot === slotKey ? context.methodBinding : null;
  const answer = context.equipmentAnswer?.slot === slotKey ? context.equipmentAnswer : null;
  if (!answer && binding?.source !== 'M1' && !methodBindingCarriesIdentity(binding?.displayName)) return false;
  const display = answer?.displayName || binding?.displayName;
  const creation = firstRecipeCreation(slotKey);
  const supported = creation?.available && creation.configurations?.some(config => methodBindingMatchesRecipe(slotKey, display, { variant: config.variant, v60Size: config.size, kalitaSize: config.size }));
  return Boolean(display && supported && !methodBindingMatchesRecipe(slotKey, display, recipe));
}
function publicCurrentReview(review) {
  if (!review) return null;
  const identity = recipeConfigurationIdentity(review.after, review.slotKey);
  const sourceControls = editableReviewControlAvailability(review.after);
  const aidenReview = review.slotKey === 'aiden' || review.after?.method === 'aiden' || review.after?.device === 'aiden';
  const manualSourceReview = hasManualSourceProjection(review.after);
  const sourceTemperatureUnit = String(review.after?.sourceProjection?.temperature?.unit || '').toUpperCase();
  const temperatureBoundsC = manualSourceReview
    ? (sourceControls?.temperatureC || [90, 100])
    : review.slotKey === 'v60_hot'
    ? [...V60_REVIEWED_TEMPERATURE_BOUNDS]
    : review.slotKey === 'v60_iced'
      ? [...(V60_ICED_RULES['v60-iced-temperature-bounds-v1']?.bounds?.temperatureC || [91, 100])]
      : review.slotKey === 'kalita_iced'
        ? [...(KALITA_ICED_RULES['kalita-iced-temperature-range-v1']?.bounds?.temperatureC || [90, 96])]
        : [90, 100];
  const sourceBounds = sourceControls ? {
    ...(sourceControls.allowedControls.includes('ratio') ? { ratio: aidenReview ? [14, 20] : [10, 25] } : {}),
    ...(sourceControls.allowedControls.includes('temperature') ? {
      temperature: aidenReview ? [50, 99] : sourceTemperatureUnit === 'F' ? [194, 212] : temperatureBoundsC,
      temperatureC: aidenReview ? [50, 99] : temperatureBoundsC,
    } : {}),
    ...(sourceControls.allowedControls.includes('grind') ? { grindMicrons: [300, 1200] } : {}),
    ...(sourceControls.allowedControls.includes('servingDoseGrams') && sourceControls.servingDoseGrams ? { servingDoseGrams: [...sourceControls.servingDoseGrams] } : {}),
  } : null;
  return {
    editable: true,
    status: review.status,
    sourceState: review.sourceState || 'present',
    slot: review.slotKey,
    mode: identity.mode,
    ...(identity.variant ? { variant: identity.variant } : {}),
    ...(identity.size ? { size: identity.size } : {}),
    // The saved recipe remains the separate selectedRecipe value. Expose the
    // authenticated editable review as a provider-safe projection too, so a
    // follow-up control is expressed in the review's native units and bounds.
    recipe: modelRecipe(review.after),
    ...(sourceControls ? { sourceControls } : {}),
    ...(sourceBounds && Object.keys(sourceBounds).length ? { bounds: sourceBounds } : {}),
  };
}
function activeReviewForTarget(context, { coffeeId, slotKey, sourceHash } = {}) {
  const bound = context?.methodBinding;
  return (Array.isArray(context?.__ruphusPriorProposals) ? context.__ruphusPriorProposals : [])
    .slice().reverse().find((proposal) => {
      if (proposal?.type !== 'recipe_proposal' || proposal.coffeeId !== coffeeId || proposal.slotKey !== slotKey
        || !EDITABLE_REVIEW_STATUSES.has(proposal.status) || !proposal.after || typeof proposal.after !== 'object' || Array.isArray(proposal.after)) return false;
      if (sourceHash && proposal.sourceHash !== sourceHash) return false;
      if (proposal.sourceState === 'absent' && proposal.before !== null) return false;
      if (proposal.sourceState !== 'absent' && (!proposal.before || typeof proposal.before !== 'object' || Array.isArray(proposal.before))) return false;
      if (!validRecipeConfiguration(proposal.after, slotKey)) return false;
      if (bound && bound.slot !== slotKey) return false;
      if (!bound || !bound.displayName) return true;
      return methodBindingMatchesRecipe(slotKey, bound.displayName, proposal.after);
    }) || null;
}

function draftMatchesBoundMethod(context, draft, slotKey) {
  const bound = context?.methodBinding;
  if (!validRecipeConfiguration(draft?.after, slotKey)) return false;
  if (bound && bound.slot !== slotKey) return false;
  if (!bound || !bound.displayName) return true;
  return methodBindingMatchesRecipe(slotKey, bound.displayName, draft.after);
}

// Water and temperature are embedded in the timer and source metadata.
// Use the same preview as a ratio edit, including on an unsaved review.
function needsSchedulePreview(recipe, control) {
  if (hasManualSourceProjection(recipe)) return ['temperature', 'grind', 'water'].includes(control);
  if (recipe?.technique === KASUYA_HYBRID) return control === 'temperature' || control === 'water';
  return control === 'water' && (usesShopDoseSchedule(recipe) || isTimedShopCard(recipe));
}

function previewScheduleChange(recipe, change, dose, setup) {
  const configuration = setup?.grinder ? { grinder: setup.grinder } : {};
  const params = { recipe, dose, configuration };
  if (change.control === 'water') {
    if (recipe.sourceProjection?.water?.unit === 'mL' || recipe.isIced) {
      throw Object.assign(new Error('Use a ratio change to keep this recipe’s original water units.'), { code: 'unsupported_water_control' });
    }
    params.ratio = Number(change.value) / dose;
  } else if (hasManualSourceProjection(recipe)) {
    configuration.sourceControls = change.control === 'temperature'
      ? { temperatureC: sourceTemperatureControlCelsius(recipe, change.value) }
      : { grind: sourceGrindControl(recipe, change.value, setup) };
  } else {
    params.intent = { targetTemperatureC: Number(change.value) };
  }
  const preview = createRecipePreview(params);
  if (change.control === 'water' && preview.waterGrams !== Number(change.value)) {
    throw Object.assign(new Error('This water target cannot be represented by the selected recipe.'), { code: 'invalid_water_target' });
  }
  return preview;
}

function continueUnsavedDraft(context, draft, change, servingDose) {
  const control = change?.control || null;
  if (!draft?.after) return null;
  if (!control && servingDose == null) {
    throw Object.assign(new Error('An unsaved recipe draft needs one bounded change before it can be continued.'), { code: 'draft_change_required' });
  }
  const before = draft.after;
  const dose = servingDose ?? (control === 'dose' ? Number(change.value) : Number(before.coffeeGrams ?? before.userCoffeeGrams ?? before.dose));
  const grinder = context.rotationSnapshot?.setup?.grinder || context.__ruphusServerSnapshot?.setup?.grinder;
  if (!Number.isFinite(dose) || dose <= 0) throw Object.assign(new Error('The draft dose is not available for a safe continuation.'), { code: 'invalid_draft_base' });
  const configuration = grinder ? { grinder } : {};
  if (needsSchedulePreview(before, control)) return previewScheduleChange(before, change, dose, { grinder });
  if (control === 'ratio') return createRecipePreview({ recipe: before, dose, ratio: change.value, configuration, allowIced: true });
  if (control === 'temperature') return createRecipePreview({ recipe: before, dose, intent: { targetTemperatureC: Number(change.value) }, configuration, allowIced: true });
  if (servingDose != null) {
    const resized = createRecipePreview({ recipe: before, dose, configuration, allowIced: true });
    if (!control) return resized;
    return mergeRecipePatch(resized, patchForChange(resized, change));
  }
  if (control === 'dose') return createRecipePreview({ recipe: before, dose, configuration, allowIced: true });
  // Grind and water are ordinary bounded controls on the existing executable
  // draft. Reuse the same patch path as saved-recipe proposals; do not invent
  // a source-control configuration shape for adapters that do not support it.
  if (control === 'grind' || control === 'water') return mergeRecipePatch(before, patchForChange(before, change));
  return null;
}

function continueUnsavedAidenDraft(draft, change, servingDose) {
  if (!draft?.after) return null;
  if (!change) {
    throw Object.assign(new Error('An unsaved Aiden draft needs one bounded change before it can be continued.'), { code: 'draft_change_required' });
  }
  return createAidenProfilePreview(draft.after, change, { servingDoseGrams: servingDose });
}

function generatedFirstAidenProfile(coffee, candidate) {
  const profile = repairAidenProfile(coffee || {}, candidate);
  return {
    method: 'aiden',
    device: 'aiden',
    mode: 'hot',
    ...profile,
    sourceContextHash: canonicalHash(safeAidenBeanContext(coffee)),
    generationProvenance: { kind: 'ruphus-chat', sourceState: 'verified-absent', model: RUPHUS_OPENAI_MODEL },
  };
}
function completeDosePreview(before, preview, dose) {
  const result = { ...clone(before), ...clone(preview) };
  for (const key of ['coffeeGrams', 'userCoffeeGrams', 'dose']) if (Object.hasOwn(before, key)) result[key] = dose;
  const waterAliases = {
    waterGrams: preview.waterGrams,
    water: preview.waterGrams,
    hotWaterGrams: preview.hotWaterGrams,
    recipeIceGrams: preview.recipeIceGrams,
    iceGrams: preview.iceGrams,
    initialBrewIceGrams: preview.initialBrewIceGrams,
    postBrewIceGrams: preview.postBrewIceGrams,
    finalBeverageWaterTargetGrams: preview.finalBeverageWaterTargetGrams,
  };
  for (const [key, value] of Object.entries(waterAliases)) if (Object.hasOwn(before, key) && value != null) result[key] = value;
  return result;
}
function conditionalSensoryClarification(state) {
  const diagnosis = state?.diagnosis || {};
  const condition = [state?.conditionalOn, state?.diagnosisConditionalOn, diagnosis.conditionalOn, diagnosis.condition].filter(Boolean).join(' ');
  const pending = [state?.pendingSensoryClarification, diagnosis.pendingSensoryClarification, state?.pendingClarification, diagnosis.pendingClarification, state?.pendingQuestion, diagnosis.pendingQuestion].filter(Boolean);
  const pendingText = pending.map((value) => typeof value === 'string' ? value : JSON.stringify(value)).join(' ');
  const sensory = state?.sensoryClarificationPending === true || diagnosis.sensoryClarificationPending === true || /sensory|taste|tasting|flavo[u]?r|cup/i.test(`${condition} ${pendingText}`);
  const conditional = state?.diagnosisConditional === true || diagnosis.conditional === true || diagnosis.status === 'conditional' || /conditional|pending|until|if/i.test(condition);
  return conditional && sensory && pending.length > 0;
}
function modelRecipe(recipe) {
  if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe)) return null;
  const result = {};
  if (recipe.variant === 'switch') {
    for (const key of ['roastPreset', 'process', 'waterTemp2', 'sourceIds', 'confidence', 'evidenceHash']) if (Object.hasOwn(recipe, key)) result[key] = clone(recipe[key]);
  }
  for (const key of Object.keys(RECIPE_PROPERTIES)) if (Object.hasOwn(recipe, key)) result[key] = clone(recipe[key]);
  if (recipe.slotKey === 'espresso' || recipe.method === 'espresso') {
    for (const key of ['schemaVersion', 'engine', 'slotKey', 'coffeeId', 'setup', 'setupKey', 'setupDescription', 'recipeKind', 'doseBasis', 'doseGrams', 'yieldGrams', 'ratio', 'timeRangeSeconds', 'timeBasis', 'grindGuidance', 'grinderSetting', 'temperature', 'preparation', 'roastLevel', 'source', 'provenance', 'originalProvenance', 'userAdjustedFields', 'fingerprint']) {
      if (Object.hasOwn(recipe, key)) result[key] = clone(recipe[key]);
    }
  }
  if (recipe.method === 'aiden' || recipe.device === 'aiden' || recipe.slotKey === 'aiden') Object.assign(result, clone(toAidenProfile(recipe)));
  return result;
}
// The saved recipe as the app shows it. The saved copy, and its hash, keep the
// finish they were stored with. Brew history stays as brewed.
const savedModelRecipe = (recipe) => modelRecipe(withKalitaDoseFinish(recipe));

// The projection also contains the unscaled reference and several copies
// of the stages. Give the coach just the schedule for this cup. Commands
// and validation continue to use the full, privately held snapshot.
function recipeForAdvice(recipe, temperatureGuidance) {
  const projection = recipe?.sourceProjection;
  if (!projection?.sourceExecution || !shopForWaveSource(projection.sourceId)) return recipe;
  const result = { ...recipe };
  delete result.sourceProjection;
  delete result.sourceLineage;
  if (temperatureGuidance?.setting) {
    result.kettleSetting = temperatureGuidance.setting;
    // The printed range is already labelled on temperatureGuidance.
    // Keep a single explicit user setting intact on the saved card.
    if (temperatureGuidance.recommended && result.temperature?.value?.min != null) delete result.temperature;
  }
  result.adaptation = recipe.sourceLineage?.adaptation || projection.adaptation?.disclosure || null;
  return result;
}
function withoutMethodFocus(ledger) {
  if (!Array.isArray(ledger?.entries)) return ledger;
  return { ...ledger, entries: ledger.entries.filter((entry) => entry?.kind !== 'method_focus') };
}
function methodFocusForCoffee(ledger, snapshot, coffeeRef, verifiedCoffeeName = null) {
  const coffee = snapshot?.coffees?.find((item) => item.refKey === coffeeRef);
  const name = String(coffee?.name || verifiedCoffeeName || '').trim().toLocaleLowerCase();
  if (!name) return null;
  const entry = (Array.isArray(ledger?.entries) ? ledger.entries : []).slice().reverse().find((item) => item?.kind === 'method_focus' && item?.status === 'available' && Array.isArray(item.namedCoffees) && item.namedCoffees.some((value) => String(value).trim().toLocaleLowerCase() === name));
  return entry?.methodFocus?.displayName ? { displayName: entry.methodFocus.displayName } : null;
}
function recipeSlotKey(recipe) {
  const raw = recipe?.slotKey || recipe?.slot || recipe?.method;
  if (SLOT_KEYS.includes(raw)) return raw;
  const device = [raw, recipe?.method, recipe?.device].find((value) => HAND_BREW_SLOT_KEYS.some((key) => slotDevice(key) === value));
  if (!device) return null;
  try { return slotForDevice(device, recipe?.mode === 'iced' ? 'iced' : 'hot'); } catch { return null; }
}

function recipeRatio(recipe) {
  const value = recipe?.ratio ?? recipe?.finalBeverageRatio;
  if (Number.isFinite(Number(value))) return Number(value);
  const match = String(value || '').match(/(?:1\s*[:/]\s*)?([0-9]+(?:\.[0-9]+)?)/);
  return match ? Number(match[1]) : null;
}

function recipeWaterSummary(recipe = {}) {
  const native = recipe.sourceProjection?.water;
  if (native && ['g', 'mL'].includes(native.unit) && native.value != null) {
    const value = typeof native.value === 'object'
      ? `${native.value.min ?? '?'}–${native.value.max ?? '?'}`
      : native.value;
    return `${value}${native.unit}`;
  }
  if (Number.isFinite(recipe.waterMilliliters)) return `${recipe.waterMilliliters}mL`;
  const grams = recipe.waterGrams ?? recipe.water;
  return grams == null ? '?' : `${grams}g`;
}

function trialDisplaySlot(slotKey, recipe = {}) {
  const projection = recipe.sourceProjection;
  const configuration = projection?.sourceConfiguration || projection?.equipment || {};
  const size = configuration.size || recipe.v60Size || recipe.kalitaSize || null;
  const switchRecipe = configuration.brewer === 'switch'
    || (configuration.device === 'v60' && configuration.variant === 'switch')
    || recipe.variant === 'switch';
  if (switchRecipe) return `Switch${size ? ` ${size}` : ''}`;
  if (configuration.brewer === 'kalita' || recipe.device === 'kalita') return `Kalita${size ? ` ${size}` : ''}`;
  if (configuration.brewer === 'v60' || recipe.device === 'v60') return `V60${size ? ` ${size}` : ''}`;
  return displaySlot(slotKey);
}

function techniqueIdentity(recipe = {}) {
  return {
    currentFamilyId: recipe.sourceLineage?.familyId || recipe.sourceLineage?.technique || recipe.technique || null,
    currentTechniqueId: recipe.sourceLineage?.technique || recipe.technique || null,
    currentSourceId: recipe.sourceProjection?.sourceId || recipe.sourceLineage?.sourceIds?.[0] || recipe.sourceId || null,
  };
}

function techniqueKey(coffeeRef, slotKey) { return `${coffeeRef}:${slotKey}`; }

// The endpoint projects the current session's recipe-proposal artifacts before
// the tools resolve an off-rotation coffee. Once that coffee is owner-verified,
// merge only the matching bounded proposals into the in-memory selection map.
// This keeps the contextual "another one" gate target-bound without treating
// arbitrary prose as technique history.
function hydrateTechniqueSelection(context, { coffeeRef, coffeeId, slotKey } = {}) {
  if (!context || !coffeeRef || !coffeeId || !TECHNIQUE_SLOT_KEYS.includes(slotKey)) return null;
  if (!(context.__ruphusTechniqueSelections instanceof Map)) {
    Object.defineProperty(context, '__ruphusTechniqueSelections', { value: new Map(), enumerable: false, writable: true, configurable: true });
  }
  const key = techniqueKey(coffeeRef, slotKey);
  const prior = context.__ruphusTechniqueSelections.get(key) || { selectedIds: [], proposalIds: [] };
  const proposals = Array.isArray(context.__ruphusPriorProposals) ? context.__ruphusPriorProposals : [];
  const retained = proposals.filter((proposal) => proposal?.type === 'recipe_proposal'
    && proposal.coffeeId === coffeeId
    && proposal.slotKey === slotKey
    && ['v60_technique', 'manual_source_technique'].includes(proposal.techniqueExperiment?.kind));
  if (!retained.length) return prior;
  const selectedIds = [...new Set([
    ...(Array.isArray(prior.selectedIds) ? prior.selectedIds : []),
    ...retained.flatMap((proposal) => [
      proposal.techniqueExperiment?.techniqueId,
      proposal.techniqueExperiment?.familyId,
      proposal.techniqueExperiment?.sourceId,
    ]).filter(Boolean),
  ])];
  const proposalIds = [...new Set([
    ...(Array.isArray(prior.proposalIds) ? prior.proposalIds : []),
    ...retained.map((proposal) => typeof proposal.id === 'string' ? proposal.id.trim() : '').filter(Boolean),
  ])];
  const hydrated = { ...prior, selectedIds, proposalIds };
  context.__ruphusTechniqueSelections.set(key, hydrated);
  return hydrated;
}

function safeTechniqueAdaptation(value) {
  return String(value || '').replace(/\s+through\s+v60-dose-scaling-v1\.?/i, ' through the app’s supported dose range.');
}

function sourceConfigurationForRecipe(recipe = {}) {
  const projectionConfiguration = recipe.sourceProjection?.sourceConfiguration || recipe.sourceConfiguration || {};
  const configurationKey = String(recipe.configurationKey || '');
  const kalitaKey = configurationKey.match(/^kalita:(155|185):wave-paper:hot$/i);
  const switchKey = configurationKey.match(/^v60:(02|03):standard-paper:switch:hot$/i);
  const size = projectionConfiguration.size
    || recipe.v60Size
    || recipe.kalitaSize
    || recipe.size
    || kalitaKey?.[1]
    || switchKey?.[1];
  const defaults = recipe.device === 'kalita' && kalitaKey
    ? { model: 'Wave', filter: `wave-${kalitaKey[1]}` }
    : recipe.device === 'v60' && (recipe.variant || recipe.v60Variant) === 'switch' && switchKey
      ? { model: 'V60 Switch', filter: `v60-${switchKey[1]}-paper` }
      : {};
  return {
    ...projectionConfiguration,
    device: projectionConfiguration.device || recipe.device,
    variant: projectionConfiguration.variant || recipe.variant || recipe.v60Variant,
    mode: projectionConfiguration.mode || recipe.mode || (recipe.isIced ? 'iced' : 'hot'),
    size,
    ...(defaults.model && !projectionConfiguration.model && !recipe.model ? { model: defaults.model } : {}),
    ...(defaults.filter && !projectionConfiguration.filter && !recipe.filter ? { filter: defaults.filter } : {}),
    ...(Number.isFinite(recipe.coffeeGrams) ? { dose: recipe.coffeeGrams } : {}),
    ...(recipe.sourceProjection?.sourceRevision != null ? { sourceRevision: recipe.sourceProjection.sourceRevision } : {}),
  };
}

function sourceFormatSupported(context) {
  // Direct tool tests and internal callers predate the client capability field;
  // the authenticated endpoint installs an explicit boolean for every request.
  return context?.__ruphusSourceFormatCapability !== false;
}

export function isExplicitTechniqueReuseRequest(value = '') {
  const text = String(value || '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
  if (!text) return false;
  const reference = /\b(?:first|1st|second|2nd|third|3rd|last|that|those|kurasu|fuglen|foundation|vibrant|onyx|ozone|hario|matt)\b/i.test(text);
  const explicitVerb = /\b(?:use|try|brew|prepare|make|pick|choose|revisit|repeat)\b/i.test(text);
  const namedRepeat = /\bshow\b[\s\S]*\b(?:again|back|repeat)\b/i.test(text)
    && !/\b(?:first|1st|second|2nd|third|3rd|last|that|those)\b/i.test(text);
  return reference && (explicitVerb || namedRepeat);
}

const CONTEXTUAL_TECHNIQUE_FOLLOWUP = /^(?:show|give)\s+me\s+(?:another|a\s+different)\s+(?:one|option)[.!?]?$/i;

// A bare alternative request is actionable only when the authenticated
// session contains a delivered source-backed card for the exact target. This
// keeps "Show me another one" out of the global classifier while allowing a
// same-conversation continuation to reuse the target and choose a fresh
// option. The endpoint installs this map from owner-scoped session artifacts.
export function isContextualTechniqueFollowupRequest(value = '', context = {}, target = {}) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!CONTEXTUAL_TECHNIQUE_FOLLOWUP.test(text)) return false;
  const coffeeRef = target?.coffeeRef || target?.coffeeRefKey || context?.proposalState?.target?.coffeeRef || null;
  const slot = target?.slot || target?.slotKey || context?.proposalState?.target?.slot || context?.proposalState?.target?.slotKey || null;
  if (!coffeeRef || !TECHNIQUE_SLOT_KEYS.includes(slot)) return false;
  const selection = context?.__ruphusTechniqueSelections instanceof Map
    ? context.__ruphusTechniqueSelections.get(`${coffeeRef}:${slot}`)
    : null;
  return Array.isArray(selection?.selectedIds) && selection.selectedIds.length > 0
    && Array.isArray(selection?.proposalIds) && selection.proposalIds.length > 0;
}

function sourceRouteForRecipe(recipe = {}, slotKey) {
  if (!TECHNIQUE_SLOT_KEYS.includes(slotKey) || !recipe || typeof recipe !== 'object') return null;
  const configuration = sourceConfigurationForRecipe(recipe);
  const device = String(configuration.device || recipe.device || '').toLowerCase();
  const mode = String(configuration.mode || recipe.mode || (recipe.isIced ? 'iced' : 'hot')).toLowerCase();
  const variant = String(configuration.variant || recipe.variant || recipe.v60Variant || 'classic').toLowerCase();
  const size = String(configuration.size || '');
  const configurationKey = String(recipe.configurationKey || '');
  if (slotKey === 'kalita_hot' && device === 'kalita' && mode === 'hot' && recipe.isIced !== true) {
    const expectedKey = `kalita:${size}:wave-paper:hot`;
    const supportedSize = ['155', '185'].includes(size);
    const exactFilter = configuration.filter == null || configuration.filter === `wave-${size}`;
    const exactModel = configuration.model == null || configuration.model === 'Wave';
    const keyMatches = recipe.sourceProjection?.projectionVersion
      ? true
      : !configurationKey || configurationKey === expectedKey;
    return { kind: 'manual_source_technique', supported: supportedSize && exactFilter && exactModel && keyMatches, configuration, reason: supportedSize ? 'This saved Kalita recipe is not an exact Wave 155/185 configuration.' : 'Source alternatives are available only for an exact hot Kalita Wave 155 or 185 configuration.' };
  }
  if (slotKey === 'v60_hot' && device === 'v60' && variant === 'switch' && mode === 'hot' && recipe.isIced !== true) {
    const expectedKey = `v60:${size}:standard-paper:switch:hot`;
    const supportedSize = size === '03';
    const exactFilter = configuration.filter == null || configuration.filter === `v60-${size}-paper`;
    const exactModel = configuration.model == null || configuration.model === 'V60 Switch';
    const keyMatches = recipe.sourceProjection?.projectionVersion
      ? true
      : !configurationKey || configurationKey === expectedKey;
    return { kind: 'manual_source_technique', supported: supportedSize && exactFilter && exactModel && keyMatches, configuration, reason: supportedSize ? 'This saved Switch recipe is not an exact ribbed Switch 03 configuration.' : 'Source alternatives are available only for the exact ribbed Switch 03 configuration.' };
  }
  if (slotKey === 'sd1_hot' && device === 'sd1' && mode === 'hot' && recipe.isIced !== true) {
    const exactModel = configuration.model == null || configuration.model === SD1_CONFIGURATION.model;
    const exactFilter = configuration.filter == null || configuration.filter === SD1_CONFIGURATION.filter;
    return { kind: 'manual_source_technique', supported: exactModel && exactFilter, configuration, reason: 'Source alternatives are available only for the Suprima SD1 with conical 02 paper.' };
  }
  return null;
}

function capabilityGatedSourceOptions(options, supported) {
  if (supported) return options;
  return options.map((option) => ({
    ...option,
    executable: false,
    timerReady: false,
    referenceOnly: true,
    capabilityRequired: 'technique_experiment_v1',
    reason: [option.reason, 'Update the app before starting this source-backed schedule.'].filter(Boolean).join('; '),
  }));
}

const sourceReferenceOrdinal = (text) => {
  const value = String(text || '').toLowerCase();
  if (/\b(?:first|1st)\b/.test(value)) return 0;
  if (/\b(?:second|2nd)\b/.test(value)) return 1;
  if (/\b(?:third|3rd)\b/.test(value)) return 2;
  if (/\blast\b/.test(value)) return -1;
  return null;
};

// Ordinal inspection is a read-only history affordance. Keep it separate from
// explicit use/try/brew language, which may earn a fresh current-base proposal.
const TECHNIQUE_HISTORY_INSPECTION = /^(?:(?:show|give|tell|describe|inspect|review|open)\s+(?:me\s+)?)*(?:the\s+)?(?:first|1st|second|2nd|third|3rd|last)\s+(?:one|option|technique|method|card|recipe)(?:\s+(?:again|back|repeat))?[.!?]?$/i;

export function isHistoricalTechniqueInspectionRequest(value = '') {
  const text = String(value || '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
  return TECHNIQUE_HISTORY_INSPECTION.test(text);
}

const TECHNIQUE_REFERENCE_FILLERS = new Set(['a', 'an', 'the', 'try', 'use', 'brew', 'prepare', 'make', 'pick', 'choose', 'revisit', 'repeat', 'show', 'me', 'technique', 'method', 'recipe', 'source', 'for', 'with', 'on', 'using', 'switch', 'v60', 'kalita', 'hario', 'hot', 'iced', 'cold', 'full']);
const techniqueReferenceTokens = (value) => String(value || '').toLocaleLowerCase().match(/[a-z0-9]+/g) || [];
const reviewHasNamedTechniqueToken = (text, review) => {
  const requested = new Set(techniqueReferenceTokens(text));
  const reviewed = techniqueReferenceTokens([review?.name, review?.sourceId, review?.familyId].filter(Boolean).join(' '));
  return reviewed.some((token) => token.length > 2 && !TECHNIQUE_REFERENCE_FILLERS.has(token) && requested.has(token));
};
const hasUnmatchedTechniqueDescription = (text) => /\b(?:immersion|hybrid|bloom|pulse(?:s|d)?|continuous|steep(?:ing)?|batch|pour(?:s|ing)?|drain|release|valve)\b/i.test(text);

function explicitSourceReference(context, slotKey, coffeeRef = null) {
  const text = String(context?.userText || '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
  if (!text || !isExplicitTechniqueReuseRequest(text)) return null;
  const reviews = (Array.isArray(context?.proposalReviews) ? context.proposalReviews : [])
    .filter((review) => review?.slot === slotKey && typeof review?.sourceId === 'string' && review.sourceId);
  const ordinal = sourceReferenceOrdinal(text);
  const scopedReviews = coffeeRef ? reviews.filter((review) => review.coffeeRef === coffeeRef) : reviews;
  if (ordinal != null && !coffeeRef) {
    const reviewByCoffee = [...new Set(reviews.map((review) => review.coffeeRef).filter(Boolean))]
      .map((ref) => {
        const perCoffee = reviews.filter((review) => review.coffeeRef === ref);
        return ordinal === -1 ? perCoffee.at(-1) : perCoffee[ordinal];
      })
      .filter(Boolean);
    if (reviewByCoffee.length > 1) return { status: 'ambiguous', candidates: reviewByCoffee.map((review) => ({ coffeeRef: review.coffeeRef, name: review.name || review.sourceId, ordinal: review.ordinal })) };
  }
  const namedRepeat = /\b(?:again|back|repeat)\b/i.test(text);
  let candidates = ordinal == null
    ? scopedReviews.filter((review) => {
      const firstWord = String(review.name || '').trim().split(/\s+/)[0];
      const firstWordMatch = firstWord && new RegExp(`\\b${firstWord.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}\\b`, 'i').test(text);
      return reviewHasNamedTechniqueToken(text, review) || (namedRepeat && firstWordMatch);
    })
    : [ordinal === -1 ? scopedReviews.at(-1) : scopedReviews[ordinal]].filter(Boolean);
  candidates = candidates.filter((review) => review.coffeeRef && review.sourceId);
  const coffeeRefs = [...new Set(candidates.map((review) => review.coffeeRef))];
  if (coffeeRefs.length > 1) return { status: 'ambiguous', candidates: candidates.map((review) => ({ coffeeRef: review.coffeeRef, name: review.name || review.sourceId, ordinal: review.ordinal })) };
  const review = candidates.at(-1);
  // A descriptive technique name can identify a different catalog option even
  // when its vendor (for example HARIO) is also the first word of an earlier
  // delivered card. Let the current source-option reader handle that request;
  // ordinal and explicit repeat requests retain historical-card semantics.
  if (!review && ordinal == null && !namedRepeat && hasUnmatchedTechniqueDescription(text)) return null;
  return review ? {
    status: 'matched',
    sourceId: review.sourceId,
    sourceRevision: review.sourceRevision,
    familyId: review.familyId || review.techniqueExperiment?.familyId || null,
    proposalId: review.proposalId || review.artifactId || null,
    name: review.name || review.sourceId,
    coffeeRef: review.coffeeRef,
  } : { status: 'missing' };
}

function historicalInspectionArtifact(context, { coffeeRef, coffeeId, slotKey } = {}) {
  if (!isHistoricalTechniqueInspectionRequest(context?.userText)
    || !coffeeRef || !coffeeId || !TECHNIQUE_SLOT_KEYS.includes(slotKey)) return null;
  const reviews = (Array.isArray(context?.proposalReviews) ? context.proposalReviews : [])
    .filter((review) => review?.coffeeRef === coffeeRef
      && review?.slot === slotKey
      && (review?.sourceId || ['v60_technique', 'manual_source_technique'].includes(review?.techniqueExperiment?.kind))
      && (review?.proposalId || review?.artifactId));
  const ordinal = sourceReferenceOrdinal(context.userText);
  const review = ordinal === -1 ? reviews.at(-1) : ordinal == null ? null : reviews[ordinal];
  if (!review) return { status: 'missing' };
  const proposalId = review.proposalId || review.artifactId;
  const proposals = Array.isArray(context?.__ruphusPriorProposals) ? context.__ruphusPriorProposals : [];
  const artifact = proposals.find((candidate) => candidate?.type === 'recipe_proposal'
    && candidate.id === proposalId
    && candidate.coffeeId === coffeeId
    && candidate.slotKey === slotKey
    && ['v60_technique', 'manual_source_technique'].includes(candidate.techniqueExperiment?.kind)
    && ((candidate.sourceState === 'absent' && candidate.before === null) || (candidate.before && typeof candidate.before === 'object' && !Array.isArray(candidate.before)))
    && candidate.after && typeof candidate.after === 'object' && !Array.isArray(candidate.after));
  if (!artifact) return { status: 'missing' };
  const sourceIds = [
    artifact.techniqueExperiment?.sourceId,
    artifact.after?.sourceId,
    artifact.after?.sourceLineage?.sourceId,
    artifact.after?.sourceProjection?.sourceId,
  ].filter((value) => typeof value === 'string' && value);
  if (review.sourceId && !sourceIds.includes(review.sourceId)) return { status: 'missing' };
  return {
    status: 'matched',
    review,
    // Re-emit the authenticated original by ID, but make this copy inert so
    // the existing card renderer opens HistoricalRecipeInspector instead of a
    // mutable preview. The persisted source artifact remains untouched.
    artifact: { ...clone(artifact), status: 'superseded', historyOnly: true, actions: [] },
  };
}

export function diagnosticRecommendationReady(text = '', conversation = []) {
  const value = String(text || '');
  if (/\b(?:don't|do not|not yet|wait|instead|what if|explain|why)\b/i.test(value)) return false;
  const weakness = /\b(?:watery|weak|flat|hollow|thin|diluted|washed out)\b/i.test(value);
  const weaknessAnswer = /^\s*(?:it\s+(?:was|is)\s+)?(?:watery|weak|flat|hollow|thin|diluted|washed out)\s*[.!?]?\s*$/i.test(value);
  const sensory = /\b(?:sweet|clean|sour|sharp|muted|bitter|harsh|dry|astringent)\b/i.test(value);
  const directControl = /\b(?:dose|ratio|water|grind|temperature|heat)\b[^.!?]{0,60}\b(?:change|adjust|increase|decrease|try|test|use|move|raise|lower|more|less|finer|coarser)\b/i.test(value);
  const priorClarifier = [...(Array.isArray(conversation) ? conversation : [])].reverse().find((message) => message?.role === 'assistant')?.content || '';
  const reviewFollowup = /\b(?:show|view|open|prepare|update)\b[^.!?]{0,40}\brecipe\b/i.test(value)
    && /\b(?:finer|coarser|increase|decrease|reduce|raise|lower|change|try)\b/i.test(priorClarifier)
    && /\d/.test(priorClarifier);
  const extractionReport = /\b(?:sour|sharp|bitter|harsh|dry|astringent)\b/i.test(value)
    && !/\?|\b(?:if|might|maybe|usually|sometimes)\b/i.test(value);
  const askedSensoryClarifier = /\?/.test(priorClarifier) && /\b(?:thin|sweet|clean|sour|sharp|muted|bitter|harsh|flat|watery|weak|hollow)\b/i.test(priorClarifier);
  return reviewFollowup || extractionReport || hasBodyAndFadingFlavor(value) || (weakness && sensory) || directControl || (weaknessAnswer && !sensory && askedSensoryClarifier) || answeredSensoryClarifier(value, conversation);
}

function setPreviewReadiness(context, { coffeeRef, slotKey, recipe } = {}) {
  if (!context?.proposalState || !recipe || !coffeeRef || !(slotKey === 'aiden' || HAND_BREW_SLOT_KEYS.includes(slotKey))) return;
  // Technique exploration is a separate typed experiment. Listing source
  // options must not masquerade as an ordinary diagnostic preview, because a
  // catalog with no selected option is not a card-ready proposal.
  if (diagnosticRecommendationReady(context.userText, context.conversation) && !isTechniqueExplorationRequest(context.userText)) {
    context.proposalState.previewReady = true;
    context.proposalState.diagnosisReady = true;
    context.proposalState.userAgreed = true;
    context.proposalState.target = context.proposalState.target || { coffeeRef, slot: slotKey };
  }
}

function setTechniqueReadiness(context, { coffeeRef, slotKey, recipe, sourceRecipe = recipe, configurationRequested = false, options = [], kind = 'v60_technique', intent = null } = {}) {
  // A source-backed preview is not a save. Let the model interpret ordinary
  // requests semantically; keep source/target validation here. Legacy callers
  // and trusted equipment continuations can still omit intent.
  if (intent === 'information') return;
  const techniqueIntent = intent === 'recipe_preview' || isTechniqueExplorationRequest(context?.userText)
    || Boolean(context?.equipmentAnswer?.slot === slotKey)
    || isExplicitTechniqueReuseRequest(context?.userText)
    || isContextualTechniqueFollowupRequest(context?.userText, context, { coffeeRef, slot: slotKey })
    || (configurationRequested && /\b(?:try|show|give|make|prepare|brew|use|instead|actually|mean|meant|want)\b|^\s*(?:155|185|0?[23])[.!]?\s*$/i.test(context?.userText || ''));
  if (!context?.proposalState || !recipe || !coffeeRef || !TECHNIQUE_SLOT_KEYS.includes(slotKey)
    || !techniqueIntent
    || !options.length) return;
  const sourceHash = recipeSourceHash(sourceRecipe, slotKey);
  const optionIds = options.flatMap((option) => [option.id, option.familyId, option.sourceId]).filter(Boolean);
  context.proposalState.techniqueReady = { coffeeRef, slot: slotKey, sourceHash, kind, optionIds: [...new Set(optionIds)] };
  context.proposalState.target = { coffeeRef, slot: slotKey };
}

// Equipment for the draft is not the saved recipe's lineage. A corrected
// brewer may use a complete audited source without rewriting the before-state.
function techniqueDraftRecipe(context, saved, slotKey, coffeeId) {
  const text = String(context.userText || '');
  const equipmentAnswer = context.equipmentAnswer || equipmentClarificationAnswer(text, context.conversation || []);
  const sizeAnswer = equipmentAnswer?.variant === 'switch';
  const prior = (context.__ruphusPriorProposals || []).filter(item => item.coffeeId === coffeeId && item.slotKey === slotKey && item.after && item.techniqueExperiment).at(-1)?.after;
  // Once an exact read has established an authenticated editable review,
  // ordinary controls must use that review as their base. Otherwise this
  // reader synthesizes a generic classic V60 and drops source-native
  // Switch/Kalita identity. Explicit technique/configuration requests remain
  // exploration and are allowed to choose a new source.
  const activeReview = context.currentReview?.editable === true
    && context.currentReview.slot === slotKey
    && context.currentReview.recipe
    ? context.currentReview
    : null;
  const explicitConfiguration = Boolean(
    equipmentAnswer?.slot === slotKey
    || (slotKey === 'v60_hot' && (explicitMethodVariantFromText(text) || text.match(/\b(?:switch|v60)\s*0?[123]\b/i)))
    || (slotKey === 'kalita_hot' && requestedKalitaSize(text)),
  );
  const ordinaryReviewFollowup = Boolean(activeReview
    && !explicitConfiguration
    && !isTechniqueExplorationRequest(text)
    && !isExplicitTechniqueReuseRequest(text));
  const followup = ordinaryReviewFollowup || isAlternativeRequest(text) || isContextualTechniqueFollowupRequest(text, context, { slot: slotKey });
  const current = followup && prior ? prior : saved;
  const explicitDose = text.match(/\b(\d+(?:\.\d+)?)\s*(?:g|grams)\s+(?:of\s+)?coffee\b/i)?.[1];
  if (slotKey === 'kalita_hot') {
    const requestedSize = equipmentAnswer?.slot === 'kalita_hot' ? equipmentAnswer.size : requestedKalitaSize(text);
    const size = requestedSize || current?.kalitaSize || current?.size
      || (context.methodBinding?.slot === slotKey && context.methodBinding.displayName?.match(/Kalita (155|185)$/)?.[1])
      || (context.__ruphusServerSnapshot || context.rotationSnapshot)?.setup?.kalitaSize;
    if (!size) return { needsSize: true, message: 'Which Kalita Wave are you using, the 155 or the 185?' };
    if (current && String(current.kalitaSize || current.size) === String(size)) return { recipe: current, configurationRequested: Boolean(requestedSize) };
    return { recipe: { device: 'kalita', method: 'kalita', mode: 'hot', isIced: false, kalitaSize: String(size), configurationKey: `kalita:${size}:wave-paper:hot`, ...(explicitDose ? { coffeeGrams: Number(explicitDose) } : {}) }, configurationRequested: Boolean(requestedSize) };
  }
  if (slotKey === 'sd1_hot') {
    if (current?.device === 'sd1') return { recipe: current, configurationRequested: false };
    return { recipe: { device: 'sd1', method: 'sd1', mode: 'hot', isIced: false, variant: 'standard', model: SD1_CONFIGURATION.model, filter: SD1_CONFIGURATION.filter, ...(explicitDose ? { coffeeGrams: Number(explicitDose) } : {}) }, configurationRequested: false };
  }
  if (slotKey !== 'v60_hot') return { message: offersSd1(context) ? 'Technique options are available for a hot V60, Kalita Wave, ribbed Switch or Suprima SD1.' : 'Technique options are available for a hot V60, Kalita Wave or ribbed Switch.' };
  // This is methodResolver's fixed protocol label, not localized UI copy.
  // Context and source-discovery regressions pin the explicit classic binding.
  const recommendedSwitch = context.methodBinding?.source === 'shop-default' && /switch/i.test(context.methodBinding.displayName);
  const explicitClassic = (context.methodBinding?.source === 'shop-default' && !recommendedSwitch)
    || context.methodBinding?.source === 'M1'
    && context.methodBinding.slot === slotKey && context.methodBinding.displayName === 'hot V60'
    && explicitMethodFromText(text) === slotKey;
  const requestedVariant = sizeAnswer || recommendedSwitch ? 'switch' : explicitMethodVariantFromText(text) || (explicitClassic ? 'classic' : null);
  const variant = requestedVariant || (current?.variant === 'switch' || current?.v60Variant === 'switch' ? 'switch' : 'classic');
  const currentVariant = current?.variant === 'switch' || current?.v60Variant === 'switch' ? 'switch' : 'classic';
  const namedSize = sizeAnswer ? equipmentAnswer.size : (recommendedSwitch ? context.methodBinding.displayName : text).match(/\b(?:switch|v60)\s*(0?[123])\b/i)?.[1];
  const size = namedSize ? namedSize.padStart(2, '0') : current && currentVariant === variant ? current.v60Size || '02' : variant === 'classic' ? '02' : null;
  if (!size) return { needsSize: true, message: 'Which Switch size are you using, 02 or 03?' };
  if (current && currentVariant === variant && String(current.v60Size || '02') === size) return { recipe: current, configurationRequested: Boolean(requestedVariant || namedSize) };
  return { recipe: { device: 'v60', method: 'v60', mode: 'hot', isIced: false, variant, v60Size: size, configurationKey: variant === 'switch' ? `v60:${size}:standard-paper:switch:hot` : `v60:${size}:standard-paper`, ...(explicitDose ? { coffeeGrams: Number(explicitDose) } : {}) }, configurationRequested: Boolean(requestedVariant || namedSize) };
}

// The SD1 is named only to a request that can see the SD1 slot; every other
// request keeps the pre-SD1 wording.
const offersSd1 = (context) => agentSlotsForContext(context).includes('sd1_hot');

function techniqueReadinessMatches(context, { coffeeRef, slotKey, target = null, kind = null } = {}) {
  const ready = context?.proposalState?.techniqueReady;
  return Boolean(ready?.coffeeRef === coffeeRef
    && ready?.slot === slotKey
    && (!kind || !ready.kind || ready.kind === kind)
    && (!target?.sourceHash || !ready.sourceHash || ready.sourceHash === target.sourceHash));
}

export function createRuphusTools({ uid, context, readers = {}, proposalStore, canPropose = true, proposalActions = [], db = null, previous = null } = {}) {
  if (!uid || !context) throw new Error('tools require owner and context');
  if (!(context.__ruphusResolvedTargets instanceof Map)) Object.defineProperty(context, '__ruphusResolvedTargets', { value: new Map(), enumerable: false, writable: true, configurable: true });
  if (!(context.__ruphusEspressoOperations instanceof Map)) Object.defineProperty(context, '__ruphusEspressoOperations', { value: new Map(), enumerable: false, writable: true, configurable: true });
  if (!(context.__ruphusEspressoReceipts instanceof Map)) Object.defineProperty(context, '__ruphusEspressoReceipts', { value: new Map(), enumerable: false, writable: true, configurable: true });
  for (const receipt of Array.isArray(context.__ruphusPriorEspressoReceipts) ? context.__ruphusPriorEspressoReceipts : []) {
    const setupKey = receipt?.setupKey || receipt?.recipe?.setupKey || null;
    if (receipt?.coffeeId && receipt?.revisionId && setupKey) {
      context.__ruphusEspressoReceipts.set(`${receipt.coffeeId}:${setupKey}`, { ...receipt, setupKey });
    }
  }
  const brewBaselines = new Map();
  const rememberBrews = (evidence, coffeeRef, slotKey) => {
    const selected = context.selectedBrew?.coffeeRef === coffeeRef ? context.__ruphusLaunchContext?.launchItem?.ref : null;
    const isSelected = row => Boolean(selected && row.sessionId === selected);
    // Reading an older cup should still compare it with the preceding
    // brew, even when four newer brews would normally occupy the budget.
    const selectedAt = Date.parse(context.selectedBrew?.brewedAt);
    const priority = row => {
      if (!selected) return 0;
      if (isSelected(row)) return 2;
      return row.completed && row.cup?.brewer === context.selectedBrew.brewer
        && Date.parse(row.cup?.brewedAt || row.completedAt) < selectedAt ? 1 : 0;
    };
    const records = evidence.brews?.projectedRecords || evidence.brews?.records || [];
    const rows = records
      .filter(row => slotKey ? row.slotKey === slotKey
        && (!row.snapshot || !context.methodBinding?.displayName || methodBindingMatchesRecipe(slotKey, context.methodBinding.displayName, row.snapshot))
        : selected && !row.slotKey && row.cup?.brewer === context.selectedBrew.brewer)
      .sort((a, b) => priority(b) - priority(a))
      .slice(0, 4);
    const preceding = selected ? rows.find(row => priority(row) === 1)?.cup : null;
    const current = selected ? rows.find(isSelected) : rows.find(row => row.completed && row.cup);
    const comparison = priorCupComparison(current, records);
    const completed = new Map();
    const result = rows.map(row => {
      const brewRef = `brew-${canonicalHash({ id: row.id, snapshot: row.snapshot }).slice(0, 12)}`;
      const recipe = modelRecipe(row.snapshot);
      if (slotKey && row.completed && recipe && validateExecutableRecipe(recipe, slotKey).valid && (!context.methodBinding?.displayName || methodBindingMatchesRecipe(slotKey, context.methodBinding.displayName, recipe))) completed.set(brewRef, recipe);
      const publicRecipe = recipeForAdvice(clone(recipe));
      if (completed.has(brewRef) && shopForWaveSource(recipe.sourceProjection?.sourceId)) {
        publicRecipe.plannedFinish = manualSourceRecipeView(recipe).sourceFinishLabel;
      }
      // A planned timer duration is not a measurement of this completed cup.
      // Keep the exact snapshot privately for proposal construction.
      if (publicRecipe) for (const key of ['totalBrewTime', 'totalBrewTimeSeconds', 'guideTargetSeconds', 'drawdownTarget']) delete publicRecipe[key];
      const brewSetup = row.cup?.planned?.grinder ? { ...snapshot.setup, grinder: row.cup.planned.grinder } : snapshot.setup;
      return { brewRef, status: row.completed ? 'completed' : row.snapshot ? 'not_completed' : 'unknown', completedAt: row.completedAt || null, recipe: publicRecipe, grinderGuidance: sourceGrinderGuidance(recipe, brewSetup), actualElapsedMs: row.actualElapsedMs ?? null,
        timing: { measuredElapsedSeconds: row.actualElapsedMs == null ? null : Math.round(row.actualElapsedMs / 1000), plannedTargetSeconds: recipe?.guideTargetSeconds ?? recipe?.totalBrewTimeSeconds ?? null, measurementStatus: row.actualElapsedMs == null ? 'unknown' : 'recorded', guidance: 'Only measuredElapsedSeconds describes how long this brew took. Planned target is not observed finish time.' },
        ...(row.cup ? { ...cupEvidence(row.cup, isSelected(row) ? preceding : null), selected: isSelected(row) } : {}),
        ...(comparison && row === current ? { comparison } : {}),
        ...(isSelected(row) && context.currentCupReport ? { userReportThisTurn: {
          grind: context.currentCupReport, brewer: row.cup?.brewer,
          guidance: 'The current message describes this cup only. Do not attribute that taste to a different brew. Give one test on this brewer. The app handles the grind log separately.',
        } } : {}),
        feedback: row.feedback || [],
        ...(row.completed && row.feedback?.length ? { feedbackSource: 'Tasting linked to this completed brew by the app.' } : {}),
      };
    });
    brewBaselines.set(`${coffeeRef}:${slotKey}`, completed);
    return result;
  };
  const snapshot = context.__ruphusServerSnapshot || context.rotationSnapshot || { coffees: [], refs: {} };
  // Built per request: the SD1 slot only for a capable app bundle and an SD1
  // conversation, so older bundles never receive an SD1 recipe.
  const ownerSlots = agentSlotsForContext(context);
  const ownerTechniqueSlots = TECHNIQUE_SLOT_KEYS.filter((key) => ownerSlots.includes(key));
  const refs = context.__ruphusRefs ? { ...context.__ruphusRefs } : { ...(snapshot.refs || {}) };
  const resolveId = (coffeeRef) => refs[coffeeRef] || null;
  const rememberTarget = (target, savedRecipe = null) => {
    const key = `${target.coffeeRef}:${target.slotKey}`;
    const previous = context.__ruphusResolvedTargets.get(key);
    // Independent reads can complete in either order. Preserve enrichment
    // only for the identical owner-bound recipe snapshot, never across drift.
    const sameSource = previous?.coffeeId === target.coffeeId && previous?.sourceHash === target.sourceHash;
    context.__ruphusResolvedTargets.set(key, {
      ...target,
      // Read-only hint for opening the exact saved card in this turn.
      readRevision: savedRecipe?.selectedPath?.match(/^recipeRevisions\/([^/]+)$/)?.[1] || null,
      ...(sameSource && previous.discoveryRecipe && !target.discoveryRecipe ? { discoveryRecipe: previous.discoveryRecipe } : {}),
      ...(sameSource && previous.techniqueOptions && !target.techniqueOptions
        ? { techniqueOptions: previous.techniqueOptions } : {}),
    });
  };
  const list = async () => {
    const coffees = typeof readers.listCoffees === 'function' ? await readers.listCoffees({ uid }) : snapshot.coffees || [];
    return Array.isArray(coffees) ? coffees : [];
  };
  const requestedShop = shopForTurn(context);
  const readRecipe = async (coffeeId, slotKey, coffeeRef, { historical = slotKey !== 'espresso' } = {}) => {
    if (!SLOT_KEYS.includes(slotKey)) return null;
    const item = context.__ruphusLaunchContext?.launchItem;
    const launchItem = historical && context.launchCoffeeId === coffeeRef
      && item?.kind === 'recipe'
      && item.method === slotKey
      ? item
      : null;
    if (typeof readers.readRecipe === 'function') {
      const recipe = await readers.readRecipe({ uid, coffeeId, slotKey, launchItem });
      // A malformed canonical/legacy snapshot is still present lineage, not
      // an absent slot. Convert the reader's private validity annotation into
      // a safe tool marker so it cannot become a proposal target.
      if (recipe?.validationStatus === 'invalid') return { code: 'recipe_invalid', slotKey, sourceState: 'present' };
      if (slotKey === 'espresso' && recipe?.code === 'recipe_missing' && typeof readers.readCoffee === 'function') {
        const bean = await readers.readCoffee({ uid, coffeeId });
        const resolved = bean ? resolveEspressoRecipe({ bean, setup: snapshot.setup || {} }) : null;
        if (resolved?.ok) return { ...resolved.recipe, ...(resolved.setupMismatch ? { setupMismatch: true, previousRecipe: resolved.previousRecipe } : {}) };
      }
      return recipe;
    }
    return null;
  };
  const trustedExtraction = async (coffeeId, coffeeRef) => {
    const fallback = snapshot.coffees?.find((coffee) => coffee.refKey === coffeeRef) || {};
    const coffee = typeof readers.readCoffee === 'function'
      ? await readers.readCoffee({ uid, coffeeId })
      : fallback;
    const bean = coffee && typeof coffee === 'object' && !Array.isArray(coffee) ? coffee : fallback;
    const evidence = normalizeRecipeEvidence(bean, bean.beanResearch || null);
    return { evidence, intent: buildExtractionIntent(evidence) };
  };
  const guidanceForRead = async (recipe, coffeeId, coffeeRef, readBean) => {
    const projection = recipe?.sourceProjection;
    const isWaveLesson = projection?.sourceExecution?.waveSchedule === 'mameya-six';
    if (!isWaveLesson && !projection?.sourceSnapshot?.temperature?.value?.min) return {};
    const coffee = snapshot.coffees?.find(item => item.refKey === coffeeRef);
    // The diagnosis already read the coffee. Never retry an unavailable
    // coffee reader outside its timeout just to label a kettle setting.
    const roast = coffee?.roastLevel || (readBean === undefined
      ? (await trustedExtraction(coffeeId, coffeeRef)).intent.softPriors.roast
      : buildExtractionIntent(normalizeRecipeEvidence(readBean || {}, readBean?.beanResearch)).softPriors.roast);
    const temperatureGuidance = sourceTemperatureGuidance(projection, roast);
    const guidance = temperatureGuidance ? { temperatureGuidance } : {};
    if (isWaveLesson || projection.sourceId?.startsWith('glitch-origami-wave-')) {
      const view = manualSourceRecipeView(recipe, { roastLevel: roast });
      const beanAdvice = waveGrindAdvice(recipe);
      guidance.brewGuidance = {
        ...(beanAdvice ? { beanAdvice } : {}),
        pours: view.steps.filter(step => step.kind === 'pour').map(step => `${step.time} · ${step.action}`),
        finish: view.sourceFinishLabel,
        ...(view.tips ? { tips: view.tips } : {}),
      };
    }
    return guidance;
  };
  const espressoRecipeForCommand = (recipe) => {
    const next = clone(recipe || {});
    // Reader provenance paths are authority metadata, not editable recipe
    // fields. The command service validates the resulting canonical snapshot.
    delete next.selectedPath;
    delete next.selectedHash;
    delete next.validationStatus;
    delete next.setupMismatch;
    delete next.previousRecipe;
    return next;
  };
  // This is model-facing status only; the undo command still rechecks owner,
  // setup, and active revision inside the command transaction.  Expose the
  // status only when the live recipe is the exact recipe in an authenticated
  // current-session receipt, so a stale launch recipe can never advertise an
  // undo path.
  const currentEspressoUndoReceipt = async (coffeeId, recipe) => {
    if (!recipe || recipe.code || recipe.slotKey !== 'espresso') return null;
    const setupKey = recipe.setupKey || espressoSetupKey(recipe.setup || {});
    if (!setupKey || !(context.__ruphusEspressoReceipts instanceof Map)) return null;
    const coffee = typeof readers.readCoffee === 'function'
      ? await readers.readCoffee({ uid, coffeeId })
      : snapshot.coffees?.find((item) => item.id === coffeeId) || null;
    const activeRevisionId = coffee?.activeRevisionIds?.espresso || null;
    if (!activeRevisionId) return null;
    const current = espressoRecipeForCommand(recipe);
    return [...context.__ruphusEspressoReceipts.values()].reverse().find((receipt) =>
      receipt?.status === 'succeeded'
      && receipt?.undoAvailable !== false
      && receipt?.coffeeId === coffeeId
      && receipt?.setupKey === setupKey
      && receipt?.revisionId === activeRevisionId
      && receipt?.recipe
      && espressoRecipeFingerprint(espressoRecipeForCommand(receipt.recipe)) === espressoRecipeFingerprint(current)) || null;
  };
  // The authenticated turn ID gives one deterministic operation namespace per
  // request. Cross-turn response loss is recovered from the persisted receipt;
  // the command service still rejects a same-turn input mismatch.
  const espressoActionId = (mode, coffeeId, payload = {}) => `ruphus_espresso_${canonicalHash({
    uid,
    sessionId: context.sessionId || 'agent-session',
    mode,
    coffeeId,
    payload: payload?.recipe
      ? { ...payload, recipe: undefined, recipeFingerprint: espressoRecipeFingerprint(payload.recipe) }
      : payload,
  })}`;
  const existingEspressoOperation = ({ mode, coffeeId, setupKey, recipe = null, expectedRevisionId = null, expectedRevisionHash = null, receiptId = null } = {}) => [...context.__ruphusEspressoOperations.values()].reverse().find((operation) =>
    operation?.mode === mode
    && operation?.coffeeId === coffeeId
    && operation?.slotKey === 'espresso'
    && (!setupKey || operation?.recipe?.setupKey === setupKey || operation?.setupKey === setupKey)
    && (recipe == null || espressoRecipeFingerprint(espressoRecipeForCommand(operation.recipe)) === espressoRecipeFingerprint(espressoRecipeForCommand(recipe)))
    && (expectedRevisionId == null ? operation?.expectedRevisionId == null : operation?.expectedRevisionId === expectedRevisionId)
    && (expectedRevisionHash == null ? operation?.expectedRevisionHash == null : operation?.expectedRevisionHash === expectedRevisionHash)
    && (!receiptId || operation?.receiptId === receiptId));
  const readPersistedEspressoAction = async (actionId) => {
    if (!db?.runTransaction || !db?.collection || !actionId) return null;
    try {
      return await db.runTransaction(async (tx) => {
        const actionRef = db.collection('users').doc(uid).collection('actions').doc(actionId);
        const snapshot = await tx.get(actionRef);
        return snapshot?.exists ? snapshot.data() : null;
      });
    } catch {
      return null;
    }
  };
  const retryRef = () => db?.collection?.('users')?.doc(uid)?.collection?.('chatSessions')?.doc('espresso-retry') || null;
  const readPersistedEspressoRetry = async () => {
    const ref = retryRef();
    if (!db?.runTransaction || !ref) return null;
    try {
      const record = await db.runTransaction(async (tx) => {
        const snapshot = await tx.get(ref);
        return snapshot?.exists ? snapshot.data() : null;
      });
      if (record?.ownerId !== uid || record.status !== 'retryable' || record.slotKey !== 'espresso') return null;
      if (!Number.isFinite(Number(record.expiresAt)) || Number(record.expiresAt) <= Date.now()) return null;
      return record;
    } catch {
      return null;
    }
  };
  const writePersistedEspressoRetry = async (record) => {
    const ref = retryRef();
    if (!db?.runTransaction || !ref || !record) return false;
    try {
      await db.runTransaction(async (tx) => {
        const snapshot = await tx.get(ref);
        const current = snapshot?.exists ? snapshot.data() : null;
        // One retry candidate is authoritative. The operation start is frozen
        // before command execution, so a delayed failure from an older action
        // cannot replace a newer candidate. A closed record for the same
        // operation must never be reopened, while a newer authorized operation
        // may replace an older closed tombstone.
        if (current?.ownerId !== uid && current) return;
        if (current?.actionId === record.actionId && current.status !== 'retryable') return;
        const currentStart = Number(current?.operationStartedAt ?? current?.createdAt);
        const incomingStart = Number(record.operationStartedAt ?? record.createdAt);
        if (current && Number.isFinite(currentStart) && Number.isFinite(incomingStart)
          && (incomingStart < currentStart || (incomingStart === currentStart && current.actionId !== record.actionId))) return;
        tx.set(ref, { ...clone(record), ownerId: uid, updatedAt: Date.now() }, { merge: true });
      });
      return true;
    } catch {
      return false;
    }
  };
  const invalidatePersistedEspressoRetry = async (record = null, reason = 'invalidated') => {
    const ref = retryRef();
    if (!db?.runTransaction || !ref) return false;
    try {
      await db.runTransaction(async (tx) => {
        const snapshot = await tx.get(ref);
        const current = snapshot?.exists ? snapshot.data() : null;
        if (!current || current.ownerId !== uid || current.status !== 'retryable' || (record?.actionId && current.actionId !== record.actionId)) return;
        tx.set(ref, { ownerId: uid, status: reason, invalidatedAt: Date.now(), updatedAt: Date.now() }, { merge: true });
      });
      return true;
    } catch {
      return false;
    }
  };
  const explicitEspressoRequest = (kind, args = {}, { retryRecord = null } = {}) => {
    const text = String(context.userText || '').trim();
    if (!text) return false;
    const negated = /\b(?:don't|do not|never|not|without)\b[\s\S]{0,28}\b(?:save|apply|set|change|update|make|undo|revert|reverse)\b/i.test(text);
    if (negated) return false;
    if (kind === 'undo') return isExplicitEspressoUndoRequest(text);
    // A model-provided field is not a substitute for an unresolved user
    // choice. Require clarification for alternatives such as “finer grind or
    // more output—save that”, even when the provider guesses one field.
    const unresolvedAlternative = /\b(?:either|one\s+of)\b[\s\S]{0,80}\bor\b/i.test(text)
      || /\b(?:finer|coarser|more|less|higher|lower|increase|decrease)\s+(?:grind|output|dose|temperature|water)\b[\s\S]{0,64}\bor\b/i.test(text);
    if (unresolvedAlternative) return false;
    const concrete = ['doseGrams', 'yieldGrams', 'grinderValue', 'temperatureOffsetF'].some((key) => args[key] != null);
    const assent = /^(?:yes|do it|go ahead|make that change|make the change)$/i.test(text)
      && /\b(?:save|apply|set|change|dose|output|grind|temperature|ratio|recipe)\b/i.test(String(context.conversation?.at(-1)?.content || context.conversation?.at(-1)?.text || ''));
    const retry = /\b(?:try|retry|attempt)\b[\s\S]{0,24}\b(?:save|saving|apply|update)\b[\s\S]{0,24}\b(?:again|once\s+more)\b/i.test(text)
      || /\b(?:again|once\s+more)\b[\s\S]{0,24}\b(?:save|saving|apply|update)\b/i.test(text);
    const hypothetical = /\b(?:would|could|should|what if|if|wondering|hypothetical)\b[\s\S]{0,36}\b(?:help|work|be|taste|better|worse)\b/i.test(text);
    if (hypothetical) return false;
    return Boolean(retryRecord && isExplicitEspressoRetryRequest(text))
      || retry || assent || (concrete && /\b(?:save|saving|apply|set|change|update|make)\b/i.test(text));
  };
  const espressoReceiptArtifact = (result, { mode, coffeeId, slotKey = 'espresso', recipe = null, coffeeName = null } = {}) => {
    const receipt = result?.receipt || {};
    return makeArtifact(mode === 'undo_revision' ? 'undo_receipt' : 'action_receipt', {
      id: receipt.id,
      // Chat receipt cards and session recovery use the command-service
      // status vocabulary. `applied` is a proposal/artifact state, while a
      // successful command receipt is `succeeded` and therefore exposes Undo.
      status: receipt.status === 'succeeded' ? 'succeeded' : 'failed',
      mode: receipt.mode || mode,
      actionId: receipt.actionId,
      coffeeId,
      slotKey,
      revisionId: receipt.revisionId || null,
      parentRevisionId: receipt.parentRevisionId || null,
      undoneRevisionId: receipt.undoneRevisionId || null,
      restoredRevisionId: receipt.restoredRevisionId || null,
      restoredSourceState: receipt.restoredSourceState || null,
      undoAvailable: receipt.undoAvailable === true,
      sourceState: receipt.sourceState || null,
      ...(coffeeName ? { coffeeName } : {}),
      ...(recipe ? { recipe: modelRecipe(recipe) } : {}),
      message: mode === 'undo_revision' ? 'The espresso recipe was undone and the prior saved setup was restored.' : 'The espresso recipe was saved to this bean.',
    });
  };
  const allowAppControls = context.__ruphusClientCapabilities?.includes(APP_ACTION_CAPABILITY);
  let offered = null;
  const offer = (card, recipeLink) => {
    if (offered) return false;
    offered = { card, recipeLink };
    return true;
  };
  const call = async (name, args = {}) => {
    if (allowAppControls && name === CONTROL_TOOL) {
      forbidOwner(args);
      if (context.currentCupReport && args.action === 'record_grind') {
        return { ok: false, code: 'cup_report', message: 'The app is handling this dial report. Answer the tasting feedback directly.' };
      }
      return prepareControl({ args, context, uid, db, readers, resolveId, ownerSlots, previous, offer });
    }
    if (!RUPHUS_READ_TOOL_NAMES.includes(name) && !RUPHUS_ESPRESSO_TOOL_NAMES.includes(name)) throw Object.assign(new Error(`tool unavailable: ${name}`), { code: 'tool_unavailable' });
    forbidOwner(args);
    const requestedSlot = args.slot ?? args.slotKey;
    if (SLOT_KEYS.includes(requestedSlot) && !ownerSlots.includes(requestedSlot)) {
      return { ok: false, actionable: false, code: 'unsupported_brewer', message: `${displaySlot(requestedSlot)} recipes need the latest app version.` };
    }
    if (name === 'resolve_coffee') {
      if (typeof args.reference !== 'string' || !args.reference.trim()) throw Object.assign(new Error('reference is required'), { code: 'invalid_tool_input' });
      const binding = context.__ruphusTurnBinding;
      if (binding?.status === 'locked' && binding.coffeeRef && binding.coffee?.id && refs[binding.coffeeRef] === binding.coffee.id) {
        const coffee = cleanInventory({ ...binding.coffee, refKey: binding.coffeeRef });
        return { ok: true, coffeeRef: binding.coffeeRef, coffee, match: 'turn_binding' };
      }
      if (binding?.status === 'ambiguous') {
        return { ok: false, reason: 'ambiguous', candidates: (binding.candidates || []).map((item) => ({ name: item.coffeeName, refKey: item.coffeeRef })) };
      }
      const inventory = await list();
      const lastNamedCoffee = Array.isArray(context.ledger?.namedCoffees) ? context.ledger.namedCoffees.at(-1) : null;
      const contextualReference = isCurrentCoffeeReference(args.reference)
        ? (typeof lastNamedCoffee === 'string' ? lastNamedCoffee : lastNamedCoffee?.name) || refs[context.launchCoffeeId] || context.launchCoffeeId
        : args.reference;
      const result = resolveCoffeeReference({ reference: contextualReference, coffees: inventory, ledger: context.ledger });
      if (!result.ok) return { ok: false, reason: result.reason, candidates: (result.candidates || []).map((item) => cleanInventory(item.coffee)) };
      const resolvedRef = Object.entries(refs).find(([, id]) => id === result.coffee?.id)?.[0] || result.ref;
      if (result.coffee?.id && !refs[resolvedRef]) refs[resolvedRef] = result.coffee.id;
      // A successful resolver call is authoritative focus evidence even when
      // the model answers without reading the composite evidence tool. Keep
      // only owner-inventory fields in the replay ledger so the next turn's
      // pronouns follow the latest confirmed coffee without persisting refs.
      const resolvedCoffee = cleanInventory({ ...result.coffee, refKey: resolvedRef });
      context.ledger = appendLedger(context.ledger, {
        kind: 'coffee_focus',
        status: 'available',
        namedCoffees: resolvedCoffee.name ? [resolvedCoffee.name] : [],
        ...(resolvedCoffee.name ? { coffee: resolvedCoffee } : {}),
      }, { maxBytes: Math.min(context.__ruphusEvidenceByteCap || MAX_LEDGER_BYTES, MAX_LEDGER_BYTES) });
      if (context.launchCoffeeId && resolvedRef !== context.launchCoffeeId) context.__ruphusLaunchHintConsumed = true;
      return { ok: true, coffeeRef: resolvedRef, coffee: resolvedCoffee, match: result.source };
    }
    requireRef(args);
    const coffeeId = resolveId(args.coffeeRef);
    if (!coffeeId) throw Object.assign(new Error('coffee reference is outside the current owner-scoped context'), { code: 'cross_owner_or_context' });
    // Switch and classic share a storage slot. An unsupported size cannot
    // inherit the saved classic card's numbers, label or edit permissions.
    if (context.methodBinding?.slot === 'v60_hot'
      && context.methodBinding.displayName === 'hot Switch 02'
      && (name === 'read_coffee_evidence' || (requestedSlot === 'v60_hot'
        && ['read_recipe', 'read_technique_options', 'propose_recipe_change'].includes(name)))) {
      return { ok: false, actionable: false, coffeeRef: args.coffeeRef, slot: 'v60_hot',
        code: 'unsupported_switch_size', options: [],
        message: 'Only the ribbed Switch 03 has a runnable Switch recipe here. A Switch 02 can be discussed, but no saved recipe for that size has been verified. Never substitute a classic V60 or a Switch 03.' };
    }
    if (name === 'read_coffee_evidence') {
      const verifiedLaunchItem = context.launchCoffeeId === args.coffeeRef ? context.__ruphusLaunchContext?.launchItem || null : null;
      const launchItem = context.__ruphusLaunchHintConsumed ? null : verifiedLaunchItem;
      const trustedWiden = context.historyWidened === true || context.__ruphusHistoryWidened === true;
      const evidence = await readCoffeeEvidence({ uid, coffeeId, launchItem: verifiedLaunchItem, readers, windowDays: trustedWiden ? null : args.windowDays, now: args.now, timeoutMs: args.timeoutMs });
      // A journal cup such as AeroPress has no editable recipe slot. Keep
      // advice on that cup even if the bean has a V60 or Kalita saved.
      if (verifiedLaunchItem?.kind === 'brew' && !verifiedLaunchItem.method && context.selectedBrew?.coffeeRef === args.coffeeRef) {
        const cupOnly = { ...evidence, recipe: null };
        const maxBytes = Math.min(context.__ruphusEvidenceByteCap || MAX_LEDGER_BYTES, MAX_LEDGER_BYTES);
        context.ledger = appendLedger(withoutMethodFocus(context.ledger), ledgerEntryFromEvidence(cupOnly), { maxBytes });
        return { ...publicEvidence(cupOnly), coffeeRef: args.coffeeRef, method: { displayName: context.selectedBrew.brewer },
          recentBrews: rememberBrews(cupOnly, args.coffeeRef, null), selectedRecipe: null };
      }
      const snapshotCoffee = snapshot.coffees?.find((coffee) => coffee.refKey === args.coffeeRef);
      const methodCorrected = /\b(?:actually|no[, ]|correction|instead|i (?:meant|brewed|used)|it was)\b[\s\S]*\b(?:aiden|v60|kalita|hot|iced)\b/i.test(context.userText || '');
      if (methodCorrected) context.__ruphusLaunchHintConsumed = true;
      const methodFocus = methodFocusForCoffee(context.ledger, snapshot, args.coffeeRef, evidence.coffee?.coffee?.name);
      let method = resolveMethod({
        userText: context.userText || '',
        explicitSlot: context.equipmentAnswer?.slot,
        launchItem,
        launchCoffeeRef: context.launchCoffeeId,
        coffeeRef: args.coffeeRef,
        recipeSlots: snapshotCoffee?.recipes || [],
        recipes: evidence.recipe?.records || [],
        brews: evidence.brews?.records || [],
        tastings: evidence.tastings?.records || [],
        defaultMethod: snapshot.setup?.defaultMethod,
        now: args.now,
        historyDays: evidence.windowDays,
        launchHintConsumed: methodCorrected || context.__ruphusLaunchHintConsumed === true,
        methodCorrected,
        // Launch origin is not the previous conversational focus. A verified
        // same-coffee method memory survives subsequent turns after a switch.
        focusChanged: Boolean(!methodFocus && context.launchCoffeeId && context.launchCoffeeId !== args.coffeeRef),
        methodFocus,
        methodFocusCoffeeRef: methodFocus ? args.coffeeRef : null,
      });
      // The agent can select the intended brewer semantically (including
      // ordinary spelling and references), without overriding an explicit
      // current app/user binding. This is a read, never mutation authority.
      if (args.slot != null && !SLOT_KEYS.includes(args.slot)) throw Object.assign(new Error('unsupported recipe slot'), { code: 'slot_required' });
      const carriesDetailedMethod = args.slot
        && context.methodBinding?.slot === args.slot
        && methodBindingCarriesIdentity(context.methodBinding.displayName);
      if (args.slot && (!context.methodBinding?.slot || context.methodBinding.source === 'M2' && !carriesDetailedMethod)) {
        method = { slot: args.slot, displayName: displaySlot(args.slot), tier: 'M2' };
        context.methodBinding = { status: 'locked', slot: args.slot, displayName: displaySlot(args.slot), source: 'M2' };
      }
      // Re-resolving a shared slot after opening a brew loses the variant
      // and the Wave size. Carry the owner-verified binding to the next turn.
      if (method?.slot && method.slot === context.methodBinding?.slot && context.selectedBrew?.coffeeRef === args.coffeeRef
        && methodBindingCarriesIdentity(context.methodBinding.displayName)) {
        method = { ...method, displayName: context.methodBinding.displayName };
      }
      if (launchItem) context.__ruphusLaunchHintConsumed = true;
      const ledgerBytes = Math.min(context.__ruphusEvidenceByteCap || MAX_LEDGER_BYTES, MAX_LEDGER_BYTES);
      context.ledger = appendLedger(withoutMethodFocus(context.ledger), ledgerEntryFromEvidence(evidence, { coffee: evidence.coffee?.coffee }), { maxBytes: ledgerBytes });
      if (method?.slot && method?.displayName) {
        context.ledger = appendLedger(context.ledger, {
          kind: 'method_focus',
          status: 'available',
          namedCoffees: evidence.coffee?.coffee?.name ? [evidence.coffee.coffee.name] : snapshotCoffee?.name ? [snapshotCoffee.name] : [],
          methodFocus: { displayName: method.displayName },
        }, { maxBytes: ledgerBytes });
      }
      const unavailableRecipeSlots = new Set((evidence.recipe?.unavailableSlots || []).map((item) => item?.slotKey || item?.slot).filter(Boolean));
      const invalidRecipeSlots = new Set((evidence.recipe?.invalidSlots || []).map((item) => item?.slotKey || item?.slot).filter(Boolean));
      const target = method?.slot && !unavailableRecipeSlots.has(method.slot) && !invalidRecipeSlots.has(method.slot)
        ? evidence.recipe?.records?.find((item) => recipeSlotKey(item) === method.slot)
        : null;
      // Composite evidence is bounded to a short summary, so a missing item
      // is not proof of absence (for example, a fifth recipe can be omitted).
      // Reuse the exact reader for the selected slot before binding either a
      // present recipe or a verified-null first-recipe target. This also lets
      // an unrelated unavailable slot coexist with an exact valid/missing
      // result without weakening invalid/unavailable protections.
      let exactRecipe = target;
      if (!exactRecipe && method?.slot) {
        try {
          exactRecipe = await readRecipe(coffeeId, method.slot, args.coffeeRef);
        } catch {
          exactRecipe = { code: 'read_failed', slotKey: method.slot };
        }
      }
      // A reader that ignores its slot argument must not let another brewer's
      // recipe satisfy this exact request. Recipes without a slot marker are
      // accepted only because the call above was already slot-scoped.
      if (exactRecipe && !exactRecipe.code && recipeSlotKey(exactRecipe) && recipeSlotKey(exactRecipe) !== method?.slot) {
        exactRecipe = { code: 'wrong_recipe_slot', slotKey: method?.slot };
      }
      const exactTarget = exactRecipe && !exactRecipe.code ? exactRecipe : null;
      const absentCreation = exactRecipe?.code === 'recipe_missing' && method?.slot
        ? firstRecipeCreation(method.slot, snapshotCoffee)
        : null;
      const draft = exactRecipe?.code === 'recipe_missing' && method?.slot
        ? unsavedDraftForTarget(context, { coffeeId, slotKey: method.slot }) : null;
      const compatibleDraft = draft && draftMatchesBoundMethod(context, draft, method.slot) ? draft : null;
      const currentReview = method?.slot
        ? activeReviewForTarget(context, {
          coffeeId,
          slotKey: method.slot,
          sourceHash: exactRecipe?.code === 'recipe_missing' ? absentRecipeSourceHash(method.slot) : exactTarget ? recipeSourceHash(exactTarget, method.slot) : null,
        })
        : null;
      if (currentReview) context.currentReview = publicCurrentReview(currentReview);
      if (absentCreation && context.__ruphusResolvedTargets instanceof Map) {
        rememberTarget({ coffeeRef: args.coffeeRef, coffeeId, slotKey: method.slot, before: null, sourceHash: absentRecipeSourceHash(method.slot), sourceState: 'absent' });
        if (context.proposalState && !context.proposalState.proposalIssued && (!context.proposalState.target || context.methodBinding?.source === 'M2')) {
          context.proposalState.target = { coffeeRef: args.coffeeRef, slot: method.slot };
        }
      }
      if (exactTarget && context.__ruphusResolvedTargets instanceof Map) {
        const slotKey = recipeSlotKey(exactTarget) || method.slot;
        rememberTarget({ coffeeRef: args.coffeeRef, coffeeId, slotKey, before: savedModelRecipe(exactTarget), sourceHash: recipeSourceHash(exactTarget, slotKey) }, exactTarget);
        if (context.proposalState && !context.proposalState.proposalIssued && (!context.proposalState.target || context.methodBinding?.source === 'M2')) context.proposalState.target = { coffeeRef: args.coffeeRef, slot: slotKey };
        setPreviewReadiness(context, { coffeeRef: args.coffeeRef, slotKey, recipe: exactTarget });
      }
      // Diagnosis needs the same canonical numbers and pours as proposal creation.
      // Keep only the resolved brewer's allowlisted recipe in this ephemeral tool
      // result; raw records and source authority remain server-only, not in memory.
      const otherBrewer = exactTarget && needsConfigurationDraft(context, exactTarget, method?.slot);
      const sourceControls = otherBrewer ? null : editableReviewControlAvailability(exactTarget);
      // Keep the saved card, untried review and completed cups distinct.
      // Never borrow settings from the other hardware sharing this slot.
      const saved = !otherBrewer && exactTarget;
      const grinderGuidance = saved && sourceGrinderGuidance(saved, snapshot.setup);
      const savedGuidance = saved
        ? await guidanceForRead(saved, coffeeId, args.coffeeRef, evidence.coffee?.coffee || null) : {};
      return { ...publicEvidence(evidence), recentBrews: rememberBrews(evidence, args.coffeeRef, method?.slot), method, coffeeRef: args.coffeeRef,
        selectedRecipe: otherBrewer ? null : recipeForAdvice(savedModelRecipe(exactTarget), savedGuidance.temperatureGuidance),
        ...savedGuidance, ...(grinderGuidance ? { grinderGuidance } : {}), ...(otherBrewer ? { preparingNewConfiguration: true, equipmentMessage: 'The saved recipe uses a different brewer. Use the user’s brew description for advice. Do not infer settings from that saved recipe.' } : {}), ...(sourceControls ? { sourceControls } : currentReview?.sourceControls ? { sourceControls: currentReview.sourceControls } : {}), ...(currentReview ? { currentReview: publicCurrentReview(currentReview) } : {}), ...(absentCreation ? { sourceState: 'absent' } : {}), ...(absentCreation && !compatibleDraft && !currentReview ? { creation: absentCreation } : {}), ...(compatibleDraft ? { draft: { sourceState: 'absent', recipe: modelRecipe(compatibleDraft.after) } } : {}) };
    }
    if (name === 'save_espresso_recipe') {
      if (!db?.runTransaction) return { ok: false, code: 'espresso_mutation_unavailable', message: 'Espresso saving is unavailable in this session. Your saved recipe is unchanged.' };
      if (args.slot !== 'espresso') return { ok: false, code: 'slot_required', message: 'This save is only available for espresso.' };
      const retryRecord = await readPersistedEspressoRetry();
      const retryRequested = isExplicitEspressoRetryRequest(context.userText);
      if (retryRecord && /\b(?:don't|do not|never|not)\b[\s\S]{0,32}\b(?:try|retry)\b/i.test(String(context.userText || ''))) {
        await invalidatePersistedEspressoRetry(retryRecord, 'negated');
      }
      if (!explicitEspressoRequest('save', args, { retryRecord })) return { ok: false, code: 'espresso_save_requires_explicit_request', message: 'I can explain or suggest an espresso change, but I only save it after a direct request.' };
      const setup = context.rotationSnapshot?.setup || {};
      const bean = typeof readers.readCoffee === 'function' ? await readers.readCoffee({ uid, coffeeId }) : null;
      // Sealed shelf refs widen the set of valid targets, so a save must land
      // on the coffee this message resolved to, and a sealed bag only when
      // this message names it.
      const saveBinding = context.__ruphusTurnBinding || context.turnBinding;
      const boundCoffeeId = saveBinding?.status === 'locked' ? resolveId(saveBinding.coffeeRef) : null;
      if (boundCoffeeId && boundCoffeeId !== coffeeId) return { ok: false, code: 'save_target_mismatch', message: 'That save pointed at a different coffee than the one you named. Nothing was saved.' };
      if (bean?.status === 'SEALED' && boundCoffeeId !== coffeeId) return { ok: false, code: 'sealed_save_requires_named_bag', message: 'Name the sealed bag you want this saved to. Nothing was saved.' };
      const activeRevisionId = bean?.activeRevisionIds?.espresso || null;
      const setupKey = espressoSetupKey(setup);
      // A receipt created by this authenticated session is the only authority
      // that may advance a recipe opened from a historical launch card. If an
      // external edit has moved the live revision, fall back to the historical
      // read so the launch stale guard still rejects the overwrite.
      const trustedReceipt = activeRevisionId
        ? [...context.__ruphusEspressoReceipts.values()].reverse().find((receipt) => receipt?.coffeeId === coffeeId && receipt?.setupKey === setupKey && receipt?.revisionId === activeRevisionId && receipt?.recipe)
        : null;
      // Save validation may inspect the launch revision to reject a stale
      // modal baseline; ordinary espresso reads deliberately use the live
      // owner revision so a prior chat save is visible on the next turn.
      const currentRead = await readRecipe(coffeeId, 'espresso', args.coffeeRef, { historical: !trustedReceipt });
      const selectedRevisionId = trustedReceipt
        ? activeRevisionId
        : String(currentRead?.selectedPath || '').match(/recipeRevisions\/([^/]+)/)?.[1]
        || (context.launchCoffeeId === args.coffeeRef && context.__ruphusLaunchContext?.launchItem?.method === 'espresso'
          ? context.__ruphusLaunchContext.launchItem.ref
          : null);
      // A launch item is a historical baseline, not permission to overwrite
      // whatever is live now. Compare present and absent states explicitly;
      // after Undo removes the first saved recipe there is no active revision
      // to compare against, but the old launch revision must still be stale.
      const revisionMismatch = Boolean(selectedRevisionId && selectedRevisionId !== (bean?.activeRevisionIds?.espresso || null));
      let current = currentRead && !currentRead.code && currentRead.validationStatus !== 'invalid' ? espressoRecipeForCommand(currentRead) : null;
      if (!current && currentRead?.code === 'recipe_missing' && bean) {
        const baseline = resolveEspressoRecipe({ bean, setup });
        if (baseline.ok) current = espressoRecipeForCommand(baseline.recipe);
      }
      if (!current) return { ok: false, code: currentRead?.code || 'recipe_unavailable', message: 'I could not verify the current espresso recipe. Nothing was changed.' };
      if (current.doseGrams == null && args.doseGrams == null) return { ok: false, code: 'espresso_dose_required', message: 'What coffee dose does your basket use? I need that before saving an output target; your recipe is unchanged.' };
      let next = current;
      if (args.doseGrams != null || args.yieldGrams != null) {
        const edited = editEspressoRecipe(current, { ...(args.doseGrams == null ? {} : { doseGrams: args.doseGrams }), ...((args.yieldGrams ?? current.yieldGrams) == null ? {} : { yieldGrams: args.yieldGrams ?? current.yieldGrams }) });
        if (!edited.ok) {
          if (retryRequested && retryRecord) await invalidatePersistedEspressoRetry(retryRecord, 'stale');
          return { ok: false, code: edited.code || 'invalid_recipe', message: 'Those espresso targets need a positive basket-appropriate dose and matching output ratio; nothing was saved.' };
        }
        next = edited.recipe;
      } else next = { ...current, source: 'user_saved', originalProvenance: current.originalProvenance || current.provenance || null, provenance: { kind: 'user_saved', label: 'Saved recipe' }, userAdjustedFields: [...new Set(current.userAdjustedFields || [])] };
      if (args.grinderValue != null) {
        next.grinderSetting = { ...next.grinderSetting, value: args.grinderValue, source: 'user_saved' };
        next.userAdjustedFields = [...new Set([...(next.userAdjustedFields || []), 'grinderSetting'])];
      }
      if (args.temperatureOffsetF != null) {
        next.temperature = { ...next.temperature, offsetF: args.temperatureOffsetF };
        next.userAdjustedFields = [...new Set([...(next.userAdjustedFields || []), 'temperature'])];
      }
      next.source = 'user_saved';
      next.originalProvenance = next.originalProvenance || next.provenance || null;
      next.provenance = { kind: 'user_saved', label: 'Saved recipe' };
      next.fingerprint = espressoRecipeFingerprint(next);
      const validation = validateEspressoRecipe(next, { setup, coffeeId });
      if (!validation.valid) {
        if (retryRequested && retryRecord) await invalidatePersistedEspressoRetry(retryRecord, 'stale');
        return { ok: false, code: 'invalid_recipe', errors: validation.errors, message: 'That espresso change did not pass setup validation. Nothing was saved.' };
      }
      const currentBinding = context.__ruphusTurnBinding || context.turnBinding;
      const currentMethodBinding = context.__ruphusMethodBinding || context.methodBinding;
      const liveRevisionId = bean?.activeRevisionIds?.espresso || null;
      const retryRevisionMatches = retryRecord
        && (retryRecord.expectedRevisionId || null) === liveRevisionId
        && (liveRevisionId || retryRecord.expectedRevisionHash === absentRecipeSourceHash('espresso'));
      const retryTargetMatches = Boolean(retryRequested
        && retryRecord
        && retryRecord.actionId
        && retryRecord.coffeeId === coffeeId
        && retryRecord.setupKey === setupKey
        && retryRecord.slotKey === 'espresso'
        && retryRecord.boundaryIndex === Number(context.sessionState?.boundaryIndex || 0)
        && currentBinding?.status === 'locked'
        && currentBinding.coffeeRef === args.coffeeRef
        && currentMethodBinding?.slot === 'espresso'
        && retryRevisionMatches
        && retryRecord.recipeFingerprint === espressoRecipeFingerprint(next)
        && retryRecord.recipe
        && espressoRecipeFingerprint(espressoRecipeForCommand(retryRecord.recipe)) === espressoRecipeFingerprint(next));
      const generatedActionId = espressoActionId('save', coffeeId, { recipe: next });
      const actionId = retryRecord?.actionId && retryRequested ? retryRecord.actionId : generatedActionId;
      const retryPersistedAction = retryRequested && retryRecord?.actionId
        ? await readPersistedEspressoAction(retryRecord.actionId)
        : null;
      const retryPersistedResult = retryPersistedAction?.status === 'succeeded' ? retryPersistedAction.result : null;
      const retryPersistedReceipt = retryPersistedResult?.receipt;
      const retryPersistedRecipe = retryPersistedResult?.revision?.snapshot || retryPersistedResult?.bean?.espressoRecipe || null;
      const retryCommitted = Boolean(
        retryRequested
        && retryRecord?.actionId
        && retryPersistedAction?.actionId === retryRecord.actionId
        && retryPersistedReceipt?.status === 'succeeded'
        && retryPersistedReceipt?.mode === 'replace_active_recipe'
        && retryPersistedReceipt?.coffeeId === coffeeId
        && retryPersistedReceipt?.slotKey === 'espresso'
        && retryPersistedRecipe?.coffeeId === coffeeId
        && retryPersistedRecipe?.setupKey === next.setupKey
        && bean?.activeRevisionIds?.espresso === retryPersistedReceipt.revisionId
        && bean?.espressoRecipe
        && espressoRecipeFingerprint(espressoRecipeForCommand(retryPersistedRecipe)) === espressoRecipeFingerprint(next)
        && espressoRecipeFingerprint(espressoRecipeForCommand(bean.espressoRecipe)) === espressoRecipeFingerprint(retryPersistedRecipe));
      if (retryRequested && retryRecord && !retryTargetMatches && !retryCommitted) {
        await invalidatePersistedEspressoRetry(retryRecord, 'stale');
        return { ok: false, code: 'espresso_retry_stale', message: 'That failed espresso save is no longer bound to this coffee, setup, or current recipe. Make a fresh explicit save request.' };
      }
      // A response-loss replay is identified by the exact authenticated
      // receipt still being the live revision with the same canonical recipe,
      // not by retry wording. If another operation created a new revision,
      // the revision mismatch deliberately earns a new action instead.
      const priorReceipt = [...context.__ruphusEspressoReceipts.values()].reverse().find((receipt) =>
        receipt?.status === 'succeeded'
        && receipt?.coffeeId === coffeeId
        && receipt?.setupKey === next.setupKey
        && receipt?.revisionId === bean?.activeRevisionIds?.espresso
        && receipt?.recipe
        && espressoRecipeFingerprint(espressoRecipeForCommand(receipt.recipe)) === espressoRecipeFingerprint(next));
      if (priorReceipt) {
        // The prior turn may have committed before its response was lost. A
        // matching live revision and immutable receipt is a replay of that
        // result, not a new save operation.
        const replayReceipt = {
          ...clone(priorReceipt),
          status: 'succeeded',
          mode: 'replace_active_recipe',
          undoAvailable: priorReceipt.undoAvailable !== false,
        };
        const artifact = espressoReceiptArtifact({ receipt: replayReceipt }, { mode: 'replace_active_recipe', coffeeId, recipe: next, coffeeName: bean?.name || null });
        return { ok: true, coffeeRef: args.coffeeRef, slot: 'espresso', recipe: modelRecipe(next), receipt: replayReceipt, artifact, replayed: true };
      }
      // A response can be lost after the transaction commits but before the
      // active chat session stores its receipt. Recover the original result
      // from the owner-scoped action journal before constructing a new write.
      // The action path alone is not authority: every canonical bean/setup /
      // live-revision and recipe fingerprint check below must match.
      const persistedAction = await readPersistedEspressoAction(actionId);
      const persistedResult = persistedAction?.status === 'succeeded' ? persistedAction.result : null;
      const persistedReceipt = persistedResult?.receipt;
      const persistedRecipe = persistedResult?.revision?.snapshot || persistedResult?.bean?.espressoRecipe || null;
      const persistedMatches = Boolean(
        persistedAction?.actionId === actionId
        && persistedReceipt?.status === 'succeeded'
        && persistedReceipt?.mode === 'replace_active_recipe'
        && persistedReceipt?.coffeeId === coffeeId
        && persistedReceipt?.slotKey === 'espresso'
        && persistedReceipt?.revisionId === bean?.activeRevisionIds?.espresso
        && persistedRecipe?.coffeeId === coffeeId
        && persistedRecipe?.setupKey === next.setupKey
        && bean?.espressoRecipe
        && espressoRecipeFingerprint(espressoRecipeForCommand(persistedRecipe)) === espressoRecipeFingerprint(next)
        && espressoRecipeFingerprint(espressoRecipeForCommand(bean.espressoRecipe)) === espressoRecipeFingerprint(espressoRecipeForCommand(persistedRecipe))
      );
      if (persistedMatches) {
        if (retryRecord) await invalidatePersistedEspressoRetry(retryRecord, 'succeeded');
        const replayReceipt = clone(persistedReceipt);
        const artifact = espressoReceiptArtifact({ receipt: replayReceipt }, { mode: 'replace_active_recipe', coffeeId, recipe: next, coffeeName: bean?.name || null });
        context.__ruphusEspressoReceipts.set(`${coffeeId}:${next.setupKey}`, { ...clone(replayReceipt), coffeeId, setupKey: next.setupKey, recipe: clone(next) });
        return { ok: true, coffeeRef: args.coffeeRef, slot: 'espresso', recipe: modelRecipe(next), receipt: replayReceipt, artifact, replayed: true };
      }
      if (revisionMismatch && !retryTargetMatches && !retryCommitted) {
        return { ok: false, code: 'recipe_stale', message: 'The opened espresso recipe is stale; refresh before saving so your newer saved change is preserved.' };
      }
      const expectedRevisionId = bean?.activeRevisionIds?.espresso || null;
      const expectedRevisionHash = expectedRevisionId ? null : absentRecipeSourceHash('espresso');
      const reusedRetry = retryRequested && retryRecord?.actionId === actionId ? retryRecord : null;
      const operationStartedAt = Number(reusedRetry?.operationStartedAt);
      const frozenOperationStartedAt = Number.isFinite(operationStartedAt) ? operationStartedAt : Date.now();
      const priorOperation = existingEspressoOperation({
        mode: 'replace_active_recipe',
        coffeeId,
        setupKey: next.setupKey,
        recipe: next,
        expectedRevisionId,
        expectedRevisionHash,
      });
      const operation = priorOperation || {
        actionId,
        mode: 'replace_active_recipe',
        coffeeId,
        slotKey: 'espresso',
        setupKey: next.setupKey,
        recipe: clone(next),
        patch: { espressoRecipe: clone(next) },
        expectedRevisionId: expectedRevisionId || undefined,
        expectedRevisionHash: expectedRevisionHash || undefined,
        operationStartedAt: frozenOperationStartedAt,
      };
      context.__ruphusEspressoOperations.set(operation.actionId, operation);
      try {
        const result = await executeRecipeCommand({ db, uid, ...operation });
        if (retryRecord) await invalidatePersistedEspressoRetry(retryRecord, 'succeeded');
        const artifact = espressoReceiptArtifact(result, { mode: 'replace_active_recipe', coffeeId, recipe: next, coffeeName: bean?.name || null });
        const receipt = result?.receipt;
        if (receipt?.revisionId) context.__ruphusEspressoReceipts.set(`${coffeeId}:${next.setupKey}`, { ...clone(receipt), coffeeId, setupKey: next.setupKey, recipe: clone(next) });
        return { ok: true, coffeeRef: args.coffeeRef, slot: 'espresso', recipe: modelRecipe(result.revision?.snapshot || next), receipt: result.receipt, artifact };
      } catch (error) {
        if (RETRYABLE_ESPRESSO_FAILURES.has(String(error?.code || ''))) {
          await writePersistedEspressoRetry({
            ownerId: uid,
            kind: 'espresso_save_retry',
            status: 'retryable',
            slotKey: 'espresso',
            actionId,
            originalTurnId: reusedRetry?.originalTurnId || context.sessionId || null,
            boundaryIndex: Number(context.sessionState?.boundaryIndex || 0),
            coffeeId,
            setupKey: next.setupKey,
            expectedRevisionId: expectedRevisionId || null,
            expectedRevisionHash: expectedRevisionHash || null,
            recipe: clone(next),
            recipeFingerprint: espressoRecipeFingerprint(next),
            operationStartedAt: operation.operationStartedAt || frozenOperationStartedAt,
            createdAt: reusedRetry?.createdAt || operation.operationStartedAt || frozenOperationStartedAt,
            attempts: Number(reusedRetry?.attempts || 0) + 1,
            expiresAt: Date.now() + ESPRESSO_RETRY_TTL_MS,
          });
        }
        return { ok: false, code: error.code || 'espresso_save_failed', message: error.message || 'The espresso save failed. Your saved recipe is unchanged.' };
      }
    }
    if (name === 'undo_espresso_recipe') {
      if (!db?.runTransaction) return { ok: false, code: 'espresso_mutation_unavailable', message: 'Espresso Undo is unavailable in this session. Your saved recipe is unchanged.' };
      if (args.slot !== 'espresso') return { ok: false, code: 'slot_required', message: 'This Undo is only available for espresso.' };
      if (!explicitEspressoRequest('undo')) return { ok: false, code: 'espresso_undo_requires_explicit_request', message: 'I can only Undo an espresso save after a direct Undo request.' };
      const setup = context.rotationSnapshot?.setup || {};
      const setupKey = espressoSetupKey(setup);
      const retryRecord = await readPersistedEspressoRetry();
      const savedReceipt = context.__ruphusEspressoReceipts.get(`${coffeeId}:${setupKey}`)
        || [...context.__ruphusEspressoReceipts.values()].reverse().find((item) => item?.coffeeId === coffeeId && item?.setupKey === setupKey);
      if (!savedReceipt?.revisionId) return { ok: false, code: 'nothing_to_undo', message: 'There is no saved espresso change to undo.' };
      const bean = typeof readers.readCoffee === 'function' ? await readers.readCoffee({ uid, coffeeId }) : null;
      const persistedUndoRevisionId = savedReceipt.undoReceipt?.revisionId || savedReceipt.undoRevisionId || null;
      const undoArtifact = savedReceipt.undoArtifact || savedReceipt.undoReceipt || null;
      const undoSucceeded = undoArtifact?.status === 'succeeded' && undoArtifact?.mode === 'undo_revision';
      const restoredSourceState = savedReceipt.restoredSourceState
        || undoArtifact?.restoredSourceState
        || (savedReceipt.restoredRecipe || undoArtifact?.recipe ? 'present' : null);
      const restoredRecipe = savedReceipt.restoredRecipe || undoArtifact?.recipe || null;
      const liveRecipe = bean?.espressoRecipe ? espressoRecipeForCommand(bean.espressoRecipe) : null;
      const presentReplay = Boolean(persistedUndoRevisionId
        && bean?.activeRevisionIds?.espresso === persistedUndoRevisionId
        && restoredRecipe
        && liveRecipe
        && espressoRecipeFingerprint(liveRecipe) === espressoRecipeFingerprint(espressoRecipeForCommand(restoredRecipe)));
      const absentReplay = Boolean(restoredSourceState === 'absent'
        && !bean?.activeRevisionIds?.espresso
        && !bean?.espressoRecipe);
      if (savedReceipt.status === 'undone' && undoSucceeded && (presentReplay || absentReplay)) {
        const replayReceipt = savedReceipt.undoResultReceipt
          ? clone(savedReceipt.undoResultReceipt)
          : savedReceipt.undoReceipt?.type === 'undo_receipt'
            ? clone(savedReceipt.undoReceipt)
            : {
              id: `${savedReceipt.id || savedReceipt.actionId}-undo`,
              actionId: `${savedReceipt.actionId || savedReceipt.id}-undo`,
              mode: 'undo_revision',
              status: 'succeeded',
              coffeeId,
              slotKey: 'espresso',
              revisionId: persistedUndoRevisionId,
              undoneRevisionId: savedReceipt.revisionId,
              restoredRevisionId: savedReceipt.restoredRevisionId || null,
              restoredSourceState: savedReceipt.restoredSourceState || (savedReceipt.restoredRecipe ? 'present' : 'absent'),
              undoAvailable: false,
            };
        const replayArtifact = savedReceipt.undoArtifact
          ? clone(savedReceipt.undoArtifact)
          : savedReceipt.undoReceipt?.type === 'undo_receipt'
            ? clone(savedReceipt.undoReceipt)
            : espressoReceiptArtifact({ receipt: replayReceipt }, { mode: 'undo_revision', coffeeId, recipe: savedReceipt.restoredRecipe, coffeeName: bean?.name || null });
        return { ok: true, coffeeRef: args.coffeeRef, slot: 'espresso', recipe: restoredRecipe ? modelRecipe(restoredRecipe) : null, receipt: replayReceipt, artifact: replayArtifact, replayed: true, sourceState: restoredSourceState };
      }
      const expectedRevisionId = savedReceipt.revisionId;
      if (bean?.activeRevisionIds?.espresso !== expectedRevisionId) return { ok: false, code: 'recipe_stale', message: 'That espresso save is no longer the current recipe, so Undo is unavailable.' };
      const receiptId = savedReceipt.id || savedReceipt.actionId;
      const priorOperation = existingEspressoOperation({ mode: 'undo_revision', coffeeId, setupKey, expectedRevisionId, receiptId });
      const operation = priorOperation || {
        actionId: espressoActionId('undo', coffeeId, { receiptId, revisionId: expectedRevisionId }),
        mode: 'undo_revision',
        clientIntent: 'espresso_direct_undo',
        coffeeId,
        slotKey: 'espresso',
        setupKey,
        expectedRevisionId,
        receiptId,
      };
      context.__ruphusEspressoOperations.set(operation.actionId, operation);
      try {
        const result = await executeRecipeCommand({ db, uid, ...operation });
        if (retryRecord) await invalidatePersistedEspressoRetry(retryRecord, 'undone');
        const restored = result.revision?.snapshot ? espressoRecipeForCommand(result.revision.snapshot) : null;
        const artifact = espressoReceiptArtifact(result, { mode: 'undo_revision', coffeeId, recipe: restored, coffeeName: bean?.name || null });
        for (const [key, candidate] of context.__ruphusEspressoOperations.entries()) {
          if (candidate?.mode === 'replace_active_recipe' && candidate?.coffeeId === coffeeId && candidate?.setupKey === setupKey) context.__ruphusEspressoOperations.delete(key);
        }
        context.__ruphusEspressoReceipts.set(`${coffeeId}:${setupKey}`, {
          ...clone(savedReceipt),
          status: 'undone',
          undoAvailable: false,
          undoRevisionId: result.receipt?.revisionId || null,
          restoredRevisionId: result.receipt?.restoredRevisionId || null,
          restoredSourceState: result.receipt?.restoredSourceState || (restored ? 'present' : 'absent'),
          restoredRecipe: restored ? clone(restored) : null,
          undoResultReceipt: clone(result.receipt),
          undoArtifact: clone(artifact),
          undoReceipt: clone(artifact),
        });
        return { ok: true, coffeeRef: args.coffeeRef, slot: 'espresso', recipe: restored ? modelRecipe(restored) : null, receipt: result.receipt, artifact };
      } catch (error) {
        return { ok: false, code: error.code || 'espresso_undo_failed', message: error.message || 'The espresso Undo failed. Your saved recipe is unchanged.' };
      }
    }
    const slotKey = args.slot || args.slotKey;
    const shop = slotKey === 'sd1_hot' && requestedShop === 'mameya'
      && context.methodBinding?.source !== 'shop-default' ? null : requestedShop;
    const shopOptions = options => shop ? options.filter(option => option.sourceId.startsWith(shop + '-')) : options;
    if (requestedShop && ['read_technique_options', 'propose_recipe_change'].includes(name)) {
      const bound = context.turnBinding;
      const method = context.methodBinding;
      if ((bound?.status === 'locked' && args.coffeeRef !== bound.coffeeRef)
        || (method?.status === 'locked' && method.source !== 'M2' && method.slot !== slotKey)) {
        return { ok: false, code: 'recipe_subject_mismatch', message: 'Use the requested coffee and brewer for this shop recipe.' };
      }
      if (shop && name === 'propose_recipe_change' && !args.experiment) {
        return { ok: false, code: 'technique_option_required', message: 'Read the named shop options for this brewer. Do not substitute a starter recipe.' };
      }
    }
    // The original God/Devil is a read-only source. Neither an unrelated
    // alternative nor an ordinary starter can stand in for that request.
    const godDevil = slotKey === 'v60_hot'
      && /\b(?:god\s*(?:and|&|\/|or|[- ])\s*devil|devil(?:’s|'s)? (?:recipe|method))\b/i.test(context.userText)
      && !/\b(?:compare|versus|vs|instead of|rather than|not|avoid|except|another|different|without)\b/i.test(context.userText);
    if (godDevil && name === 'propose_recipe_change') {
      return { ok: false, code: 'reference_only', message: 'God/Devil is for discussion only. Do not prepare a substitute recipe.' };
    }
    if (name === 'propose_recipe_change' && slotKey === 'espresso') {
      return { ok: false, code: 'espresso_save_requires_explicit_tool', message: 'Espresso advice is read-only until the user explicitly asks to save a concrete change; use save_espresso_recipe for that request.' };
    }
    if (name === 'read_technique_options') {
      if (args.intent != null && !['recipe_preview', 'information'].includes(args.intent)) return { ok: false, actionable: false, code: 'invalid_recipe_intent', message: 'I could not determine whether to explain this technique or prepare a recipe.' };
      if (context.currentReview?.editable === true
        && context.currentReview.slot !== slotKey
        && !shop && !isTechniqueExplorationRequest(context.userText)) {
        return { ok: false, actionable: false, code: 'active_review_target_required', options: [], message: 'An unsaved recipe review is active; read that exact brewer before proposing an ordinary adjustment.' };
      }
      if (!TECHNIQUE_SLOT_KEYS.includes(slotKey)) return { ok: false, actionable: false, code: 'unsupported_technique_brewer', message: offersSd1(context) ? 'Technique exploration is available for a saved hot V60, Kalita, Switch or Suprima SD1 recipe.' : 'Technique exploration is available for a saved hot V60, Kalita, or Switch recipe.' };
      const historical = historicalInspectionArtifact(context, { coffeeRef: args.coffeeRef, coffeeId, slotKey });
      if (historical?.status === 'matched') {
        return {
          ok: true,
          actionable: false,
          historical: true,
          sourceOptions: true,
          coffeeRef: args.coffeeRef,
          slot: slotKey,
          options: [],
          artifact: historical.artifact,
          message: `Here’s ${historical.review.name || 'that earlier technique'} as a read-only recipe.`,
        };
      }
      if (historical?.status === 'missing') {
        return {
          ok: true,
          actionable: false,
          historical: true,
          sourceOptions: true,
          coffeeRef: args.coffeeRef,
          slot: slotKey,
          options: [],
          message: 'I could not reopen that earlier technique from this conversation.',
        };
      }
      const read = await readRecipe(coffeeId, slotKey, args.coffeeRef);
      if (read?.code && read.code !== 'recipe_missing') return { ok: false, actionable: false, code: read.code, options: [], message: 'I could not verify the saved recipe right now. Nothing was changed.' };
      const savedRecipe = read?.code ? null : read;
      const draft = techniqueDraftRecipe(context, savedRecipe, slotKey, coffeeId);
      if (!draft.recipe) return { ok: true, actionable: false, sourceOptions: true, coffeeRef: args.coffeeRef, slot: slotKey, current: null, options: [], needsSize: draft.needsSize === true, message: draft.message };
      const recipe = draft.recipe;
      hydrateTechniqueSelection(context, { coffeeRef: args.coffeeRef, coffeeId, slotKey });
      const requestedVariant = slotKey === 'v60_hot' ? explicitMethodVariantFromText(context.userText) : null;
      const savedVariant = String(recipe.variant || recipe.v60Variant || '').toLowerCase() === 'switch' ? 'switch' : 'classic';
      if (requestedVariant === 'switch' && /\b(?:iced|cold)\b/i.test(context.userText || '')) {
        return {
          ok: true,
          actionable: false,
          sourceOptions: true,
          current: { ...techniqueIdentity(recipe), variant: savedVariant, configuration: clone(sourceConfigurationForRecipe(recipe)) },
          options: [],
          references: listV60SwitchTechniqueReferences(),
          message: 'The saved Switch guidance is hot-only, so I will not turn this iced request into a hot experiment.',
        };
      }
      if (godDevil) {
        return { ok: true, coffeeRef: args.coffeeRef, slot: slotKey, actionable: false, options: [],
          references: listV60SwitchTechniqueReferences(),
          message: 'Explain the original God/Devil reference. It has no runnable card. Do not substitute another method.' };
      }
      const sourceRoute = sourceRouteForRecipe(recipe, slotKey);
      const sourceProjection = recipe.sourceProjection?.projectionVersion ? recipe.sourceProjection : null;
      const sourceProjectionBrewer = sourceProjection?.equipment?.brewer;
      const projectedForSlot = sourceProjection
        && recipe.mode === 'hot'
        && recipe.isIced !== true
        && ((slotKey === 'kalita_hot' && sourceProjectionBrewer === 'kalita')
          || (slotKey === 'sd1_hot' && sourceProjectionBrewer === 'sd1')
          || (slotKey === 'v60_hot' && ['v60', 'switch'].includes(sourceProjectionBrewer) && recipe.device === 'v60'));
      const manualRoute = sourceRoute?.supported || projectedForSlot;
      if (sourceRoute && !sourceRoute.supported) {
        return { ok: true, actionable: false, sourceOptions: true, current: { ...techniqueIdentity(recipe), configuration: clone(sourceRoute.configuration) }, options: [], message: sourceRoute.reason };
      }
      if (slotKey === 'kalita_hot' && !manualRoute) {
        return { ok: true, actionable: false, sourceOptions: true, current: { ...techniqueIdentity(recipe), configuration: clone(sourceConfigurationForRecipe(recipe)) }, options: [], message: 'I can discuss source-backed hot Kalita techniques only for the saved recipe’s exact Wave 155 or 185 configuration.' };
      }
      if (slotKey === 'sd1_hot' && !manualRoute) {
        return { ok: true, actionable: false, sourceOptions: true, current: { ...techniqueIdentity(recipe), configuration: clone(sourceConfigurationForRecipe(recipe)) }, options: [], message: 'I can show SD1 source recipes only for the Suprima SD1 with conical 02 paper.' };
      }
      // A selected versioned source owns its hardware, native units and
      // timing. Keep this path separate from the legacy V60 catalog so a
      // Switch 03 source cannot be replaced by the generic V60/Switch engine.
      const switchStarter = !shop && args.intent === 'recipe_preview'
        && !sourceProjection && !context.currentReview?.editable
        && (!savedRecipe || savedRecipe.variant !== 'switch')
        && !isTechniqueExplorationRequest(context.userText)
        && !isExplicitTechniqueReuseRequest(context.userText)
        && !/\b(?:immersion|single[- ]temperature|open[- ]bloom|god|devil|winton|tokyo|filmed|video|another|different|other)\b/i.test(context.userText);
      if (slotKey === 'v60_hot' && savedVariant === 'switch' && sourceRoute?.supported
        && (shop === 'kasuya' || switchStarter)) {
        // This adapter owns a native V60 schedule like the classic V60
        // catalog. Preserve the saved source for review and stale checks.
        const options = [kasuyaSwitchOption()];
        rememberTarget({ coffeeRef: args.coffeeRef, coffeeId, slotKey, before: savedModelRecipe(savedRecipe),
          discoveryRecipe: savedModelRecipe(recipe), sourceHash: recipeSourceHash(savedRecipe, slotKey), techniqueOptions: options });
        setTechniqueReadiness(context, { coffeeRef: args.coffeeRef, slotKey, recipe, sourceRecipe: savedRecipe,
          configurationRequested: draft.configurationRequested, options, intent: args.intent });
        return { ok: true, actionable: true, coffeeRef: args.coffeeRef, slot: slotKey, options,
          sourceState: savedRecipe ? 'present' : 'absent', preparingNewConfiguration: recipe !== savedRecipe,
          message: 'Kasuya’s 2025 Hybrid uses v60_technique on the hot Switch 03.' };
      }
      if (manualRoute) {
        const key = techniqueKey(args.coffeeRef, slotKey);
        const prior = context.__ruphusTechniqueSelections?.get(key);
        const historical = explicitSourceReference(context, slotKey, args.coffeeRef);
        if (historical?.status === 'ambiguous') {
          return { ok: false, actionable: false, code: 'ambiguous_historical_technique', candidates: historical.candidates, message: 'Which coffee’s earlier technique do you want to use?' };
        }
        if (historical?.status === 'missing') {
          return { ok: false, actionable: false, code: 'historical_technique_not_found', options: [], message: 'I could not match that earlier technique to a delivered card in this chat.' };
        }
        const currentSourceId = sourceProjection?.sourceId || techniqueIdentity(recipe).currentSourceId;
        const historicalIds = historical?.status === 'matched'
          ? [historical.sourceId, historical.familyId].filter(Boolean)
          : [];
        const excludedIds = historical?.status === 'matched'
          ? (prior?.selectedIds || []).filter((id) => !historicalIds.includes(id))
          : (prior?.selectedIds || []);
        const listedOptions = shopOptions(listManualSourceTechniqueOptions({
          ...(sourceRoute?.configuration || sourceConfigurationForRecipe(recipe)),
          currentSourceId: shop || historical?.status === 'matched' ? null : currentSourceId,
          excludeIds: shop ? [] : excludedIds,
        }, { includeReferenceOnly: true })).map((option) => ({ ...option, adaptation: safeTechniqueAdaptation(option.adaptation) }));
        const selectedOptions = historical?.status === 'matched'
          ? listedOptions.filter((option) => [option.id, option.familyId, option.sourceId].includes(historical.sourceId)
            && (historical.sourceRevision == null || Number(option.sourceRevision) === Number(historical.sourceRevision)))
          : listedOptions;
        const options = capabilityGatedSourceOptions(selectedOptions, sourceFormatSupported(context));
        if (!(context.__ruphusTechniqueSelections instanceof Map)) Object.defineProperty(context, '__ruphusTechniqueSelections', { value: new Map(), enumerable: false, writable: true, configurable: true });
        context.__ruphusTechniqueSelections.set(key, {
          current: techniqueIdentity(recipe),
          offeredIds: options.flatMap((option) => [option.id, option.familyId, option.sourceId]),
          selectedIds: prior?.selectedIds || [],
          proposalIds: prior?.proposalIds || [],
        });
        const executableOptions = options.filter((option) => option.executable === true);
        rememberTarget({ coffeeRef: args.coffeeRef, coffeeId, slotKey, before: savedModelRecipe(savedRecipe), discoveryRecipe: savedModelRecipe(recipe), sourceHash: recipeSourceHash(savedRecipe, slotKey), techniqueOptions: options });
        setTechniqueReadiness(context, { coffeeRef: args.coffeeRef, slotKey, recipe, sourceRecipe: savedRecipe, configurationRequested: draft.configurationRequested, options: executableOptions, kind: 'manual_source_technique', intent: args.intent });
        return {
          ok: true,
          actionable: executableOptions.length > 0,
          coffeeRef: args.coffeeRef,
          slot: slotKey,
          sourceState: savedRecipe ? 'present' : 'absent',
          savedConfiguration: savedRecipe ? clone(sourceConfigurationForRecipe(savedRecipe)) : null,
          preparingNewConfiguration: recipe !== savedRecipe,
          current: { ...techniqueIdentity(recipe), configuration: clone(sourceRoute?.configuration || sourceConfigurationForRecipe(recipe)), sourceProjection: clone(recipe.sourceProjection) },
          options,
          ...(slotKey === 'v60_hot' ? { references: listV60SwitchTechniqueReferences() } : {}),
          sourceOptions: true,
          sourceFormatCapability: 'technique_experiment_v1',
          sourceFormatSupported: sourceFormatSupported(context),
          ...(historical?.status === 'matched' ? { reusedProposalId: historical.proposalId, reusedSourceId: historical.sourceId } : {}),
          ...(executableOptions.length ? {} : { message: sourceFormatSupported(context) ? 'There is no other executable source-backed technique for this exact hardware configuration; reference-only research remains readable.' : 'These source schedules are readable, but this app version needs an update before a source-backed schedule can be started.' }),
        };
      }
      if (recipe.device !== 'v60' || recipe.mode !== 'hot' || recipe.isIced === true) {
        return { ok: true, actionable: false, current: null, options: [], message: 'Technique exploration needs the saved hot recipe for this exact brewer.' };
      }
      const variant = String(recipe.variant || recipe.v60Variant || '').toLowerCase();
      const nonStandard = variant === 'switch' || (recipe.v60Size != null && String(recipe.v60Size) !== '02') || (recipe.configurationKey != null && recipe.configurationKey !== 'v60:02:standard-paper');
      if (nonStandard) {
        return { ok: true, actionable: false, current: { technique: recipe.technique || null, variant: variant || null }, options: listV60TechniqueOptions().map((option) => ({ ...option, adaptation: safeTechniqueAdaptation(option.adaptation) })), message: 'I can discuss standard hot V60 techniques, but this saved recipe is a different unsupported configuration, so I will not prepare a timer-ready experiment from it.' };
      }
      const key = techniqueKey(args.coffeeRef, slotKey);
      const prior = context.__ruphusTechniqueSelections?.get(key);
      let options = shopOptions(listV60TechniqueOptions(shop ? {} : { ...techniqueIdentity(recipe), excludeIds: prior?.selectedIds || [] })).map((option) => ({ ...option, adaptation: safeTechniqueAdaptation(option.adaptation) }));
      if (shop === 'mameya' && (args.intent === 'recipe_preview' || context.__ruphusMameyaCorrection || requestedMameyaPourCount(context.userText))) {
        const count = context.__ruphusMameyaCorrection?.count || requestedMameyaPourCount(context.userText);
        const preferred = count
          ? { 3: 'mameya-three-pour', 5: 'mameya-card-five', 6: 'mameya-card-six' }[count]
          : mameyaTechniqueFor((await trustedExtraction(coffeeId, args.coffeeRef)).intent).id;
        options = options.filter(option => option.id === preferred);
      }
      if (!(context.__ruphusTechniqueSelections instanceof Map)) Object.defineProperty(context, '__ruphusTechniqueSelections', { value: new Map(), enumerable: false, writable: true, configurable: true });
      context.__ruphusTechniqueSelections.set(key, {
        current: techniqueIdentity(recipe),
        offeredIds: options.flatMap((option) => [option.id, option.familyId, option.sourceId]),
        selectedIds: prior?.selectedIds || [],
        proposalIds: prior?.proposalIds || [],
      });
      rememberTarget({ coffeeRef: args.coffeeRef, coffeeId, slotKey, before: savedModelRecipe(savedRecipe), discoveryRecipe: savedModelRecipe(recipe), sourceHash: recipeSourceHash(savedRecipe, slotKey), techniqueOptions: options });
      setTechniqueReadiness(context, { coffeeRef: args.coffeeRef, slotKey, recipe, sourceRecipe: savedRecipe, configurationRequested: draft.configurationRequested, options, kind: 'v60_technique', intent: args.intent });
      return { ok: true, actionable: options.length > 0, coffeeRef: args.coffeeRef, slot: slotKey, sourceState: savedRecipe ? 'present' : 'absent', preparingNewConfiguration: recipe !== savedRecipe, current: { technique: recipe.technique || null, sourceLineage: clone(recipe.sourceLineage || null) }, options,
        ...(options.length ? {} : { message: 'There is no other supported source-backed hot V60 technique available for this recipe right now.' }) };
    }
    if (name === 'review_trial_recipe') {
      if (!SLOT_KEYS.includes(slotKey)) throw Object.assign(new Error('resolved recipe slot is required'), { code: 'slot_required' });
      if (typeof readers.readAttempts !== 'function' || typeof readers.readTrialReceipt !== 'function') return { ok: false, message: 'I could not check your trial recipe right now.' };
      const attempts = (await readers.readAttempts({ uid, coffeeId })).filter(item => item.ownerId === uid && item.coffeeId === coffeeId && item.slotKey === slotKey && item.proposalId && ['created', 'timer_started', 'profile_prepared', 'completed', 'tasted', 'promoted'].includes(item.status));
      const trialRef = item => `trial-${canonicalHash({ uid, id: item.id }).slice(0, 16)}`;
      const conversationReceipt = (context.__ruphusTrialReceipts || []).filter(item => item.coffeeId === coffeeId && item.slotKey === slotKey).at(-1);
      const selected = args.trialRef ? attempts.filter(item => trialRef(item) === args.trialRef)
        : conversationReceipt ? attempts.filter(item => item.id === conversationReceipt.attemptId) : attempts;
      if (selected.length !== 1) return { ok: false, candidates: attempts.map(item => ({ trialRef: trialRef(item), createdAt: item.createdAt || null, recipe: modelRecipe(item.snapshot) })), message: attempts.length ? 'Ask which of these trial dates or adjustments the user means, then call again with its trialRef. Do not choose for them.' : 'There is no unsaved trial for this coffee and brewer that I can recover.' };
      const attempt = selected[0];
      const wasPreviouslyPromoted = Boolean(attempt.promotedRevisionId);
      const savedReceipt = await readers.readTrialReceipt({ uid, attemptId: attempt.id });
      if (!args.trialRef && conversationReceipt && savedReceipt?.id !== conversationReceipt.id) return { ok: false, message: 'I could not verify the trial from this conversation.' };
      if (!savedReceipt || savedReceipt.ownerId !== uid || savedReceipt.mode !== 'brew_once' || savedReceipt.attemptId !== attempt.id || savedReceipt.coffeeId !== coffeeId || savedReceipt.slotKey !== slotKey) return { ok: false, message: 'I could not recover the confirmation for this trial.' };
      const coffeeName = snapshot.coffees?.find(item => item.refKey === args.coffeeRef)?.name || context.turnBinding?.coffeeName || 'This coffee';
      const artifact = makeArtifact('action_receipt', { id: savedReceipt.id, status: 'ready', mode: 'brew_once', actionId: savedReceipt.actionId, attemptId: attempt.id, proposalId: attempt.proposalId, coffeeId, slotKey, revisionId: attempt.revisionId, sourceHash: attempt.sourceHash, promoteAvailable: !wasPreviouslyPromoted && proposalActions.includes('apply_proposal'), title: `${coffeeName} · ${trialDisplaySlot(slotKey, attempt.snapshot)}`, message: wasPreviouslyPromoted ? 'This trial was previously saved. Review it below; recovering this card does not change your saved recipe.' : 'Review your trial recipe below. Recovering this card does not change your saved recipe.', recipe: modelRecipe(attempt.snapshot) });
      return { ok: true, summary: artifact.promoteAvailable ? 'Recovered the existing trial. The save button requires the user’s tap; no recipe was changed.' : 'Recovered the exact trial for review only. No save control is available and no recipe was changed.', artifact };
    }
    if (name === 'read_recipe') {
      if (!SLOT_KEYS.includes(slotKey)) throw Object.assign(new Error('resolved recipe slot is required'), { code: 'slot_required' });
      const recipe = await readRecipe(coffeeId, slotKey, args.coffeeRef);
      // Resolving the requested brewer and finding a saved recipe are separate
      // facts. A missing profile must not leave follow-ups on the prior brewer.
      const lockedMethod = context.methodBinding?.status === 'locked' && context.methodBinding.source !== 'M2' ? context.methodBinding.slot : null;
      const preservesDetailedMethod = context.methodBinding?.slot === slotKey && methodBindingCarriesIdentity(context.methodBinding.displayName);
      if ((!lockedMethod || lockedMethod === slotKey) && !context.proposalState?.proposalIssued && (!recipe?.code || recipe.code === 'recipe_missing')) {
        if (!lockedMethod && !preservesDetailedMethod) context.methodBinding = { status: 'locked', slot: slotKey, displayName: displaySlot(slotKey), source: 'M2' };
        const coffeeName = snapshot.coffees?.find(coffee => coffee.refKey === args.coffeeRef)?.name;
        if (coffeeName) context.ledger = appendLedger(withoutMethodFocus(context.ledger), { kind: 'method_focus', status: 'available', namedCoffees: [coffeeName], methodFocus: { displayName: methodDisplayForContext(context, slotKey) } }, { maxBytes: Math.min(context.__ruphusEvidenceByteCap || MAX_LEDGER_BYTES, MAX_LEDGER_BYTES) });
        const ordinaryFirstRecipe = recipe?.code === 'recipe_missing'
          && (slotKey === 'aiden' || HAND_BREW_SLOT_KEYS.includes(slotKey));
        if (ordinaryFirstRecipe) {
          rememberTarget({ coffeeRef: args.coffeeRef, coffeeId, slotKey, before: null, sourceHash: absentRecipeSourceHash(slotKey), sourceState: 'absent' });
          if (context.proposalState) context.proposalState.target = { coffeeRef: args.coffeeRef, slot: slotKey };
        } else if ((!recipe || recipe.code) && context.proposalState) {
          Object.assign(context.proposalState, { target: null, previewReady: false, diagnosisReady: false, userAgreed: false });
        }
      }
      if (!recipe || recipe.code) {
        const invalid = recipe?.code === 'recipe_invalid' || recipe?.code === 'legacy_recipe_ambiguous';
        const unavailable = Boolean(recipe?.code && recipe.code !== 'recipe_missing' && !invalid);
        const absentCreation = recipe?.code === 'recipe_missing' ? firstRecipeCreation(slotKey, snapshot.coffees?.find((coffee) => coffee.refKey === args.coffeeRef)) : null;
        const draft = recipe?.code === 'recipe_missing' ? unsavedDraftForTarget(context, { coffeeId, slotKey }) : null;
        const compatibleDraft = draft && draftMatchesBoundMethod(context, draft, slotKey) ? draft : null;
        const currentReview = activeReviewForTarget(context, {
          coffeeId,
          slotKey,
          sourceHash: recipe?.code === 'recipe_missing' ? absentRecipeSourceHash(slotKey) : null,
        });
        if (currentReview) context.currentReview = publicCurrentReview(currentReview);
        return {
          ok: true,
          coffeeRef: args.coffeeRef,
          slot: slotKey,
          displayName: methodDisplayForContext(context, slotKey, null),
          ...(invalid ? { status: 'invalid', sourceState: 'present' } : {}),
          ...(unavailable ? { status: 'unavailable', sourceState: 'unavailable' } : {}),
          ...(absentCreation ? { sourceState: 'absent' } : {}),
          ...(absentCreation && !compatibleDraft && !currentReview ? { creation: absentCreation } : {}),
          ...(compatibleDraft ? { draft: { sourceState: 'absent', recipe: modelRecipe(compatibleDraft.after) } } : {}),
          ...await guidanceForRead(currentReview?.after || compatibleDraft?.after, coffeeId, args.coffeeRef),
          ...(currentReview ? { currentReview: publicCurrentReview(currentReview) } : {}),
          summary: recipe?.code && recipe.code !== 'recipe_missing' ? `I could not load the saved ${displaySlot(slotKey)} recipe right now. Your recipe is unchanged; try again to review it.` : missingRecipeSummary(slotKey, snapshot.coffees?.find((coffee) => coffee.refKey === args.coffeeRef)?.recipes || []),
          recipe: null,
        };
      }
      const brewEvidence = await readCoffeeEvidence({ uid, coffeeId, readers: { ...readers, readRecipe: undefined }, now: args.now, windowDays: context.historyWidened || context.__ruphusHistoryWidened ? null : undefined });
      const recentBrews = rememberBrews(brewEvidence, args.coffeeRef, slotKey);
      const currentReview = activeReviewForTarget(context, { coffeeId, slotKey, sourceHash: recipeSourceHash(recipe, slotKey) });
      if (currentReview) context.currentReview = publicCurrentReview(currentReview);
      rememberTarget({ coffeeRef: args.coffeeRef, coffeeId, slotKey, before: savedModelRecipe(recipe), sourceHash: recipeSourceHash(recipe, slotKey) }, recipe);
      // Evidence may select a recent/default brewer before the agent asks for
      // the exact recipe needed by the conversation. That fallback must not
      // cage a later verified read. An explicit trusted brewer remains locked.
      if (context.proposalState && !context.proposalState.proposalIssued && (!lockedMethod || lockedMethod === slotKey)) {
        context.proposalState.target = { coffeeRef: args.coffeeRef, slot: slotKey };
        if (!lockedMethod && !preservesDetailedMethod) context.methodBinding = { status: 'locked', slot: slotKey, displayName: displaySlot(slotKey), source: 'M2' };
        const coffeeName = snapshot.coffees?.find(coffee => coffee.refKey === args.coffeeRef)?.name;
        if (coffeeName) context.ledger = appendLedger(withoutMethodFocus(context.ledger), { kind: 'method_focus', status: 'available', namedCoffees: [coffeeName], methodFocus: { displayName: methodDisplayForContext(context, slotKey, recipe) } }, { maxBytes: Math.min(context.__ruphusEvidenceByteCap || MAX_LEDGER_BYTES, MAX_LEDGER_BYTES) });
      }
      setPreviewReadiness(context, { coffeeRef: args.coffeeRef, slotKey, recipe });
      const availableSourceControls = editableReviewControlAvailability(recipe);
      const displayName = methodDisplayForContext(context, slotKey, recipe);
      const grinderGuidance = sourceGrinderGuidance(currentReview?.after || recipe, snapshot.setup);
      const reversibleReceipt = slotKey === 'espresso'
        ? await currentEspressoUndoReceipt(coffeeId, recipe)
        : null;
      const recipeSummary = slotKey === 'espresso'
        ? recipe.doseGrams == null ? `general espresso starting point at 1:${recipe.ratio}; coffee dose and output mass are not selected. Ask for the basket’s recommended or usual dose before choosing an absolute mass; equipment can remain unknown` : `${recipe.doseGrams}g in to ${recipe.yieldGrams}g out`
        : `${recipe.dose ?? recipe.coffeeGrams ?? '?'}g coffee to ${recipeWaterSummary(recipe)} water`;
      if (!currentReview && needsConfigurationDraft(context, recipe, slotKey)) {
        return { ok: true, coffeeRef: args.coffeeRef, slot: slotKey, displayName, sourceState: 'present', recipe: modelRecipe(recipe), creation: firstRecipeCreation(slotKey), preparingNewConfiguration: true,
          summary: `The saved recipe is for ${methodDisplayForRecipe(slotKey, recipe)}. If the user wants a recipe, the requested ${displayName} can be prepared here with propose_recipe_change, intent recipe_preview and servingDoseGrams. For an informational question, answer without proposing. The saved recipe remains unchanged until confirmation.` };
      }
      const guidance = await guidanceForRead(currentReview?.after || recipe, coffeeId, args.coffeeRef);
      return { ok: true, coffeeRef: args.coffeeRef, slot: slotKey, displayName, recentBrews,
        ...guidance,
        ...(recipe.setupMismatch ? { setupMismatch: true, previousRecipe: modelRecipe(recipe.previousRecipe), equipmentMessage: 'The prior saved recipe belongs to different equipment and remains unchanged. This is a new starting point for the current equipment.' } : {}), ...(grinderGuidance ? { grinderGuidance } : {}), ...(availableSourceControls ? { sourceControls: availableSourceControls } : {}), ...(currentReview ? { currentReview: publicCurrentReview(currentReview) } : {}), ...(reversibleReceipt ? { undoAvailable: true, reversibleAction: { action: 'undo_espresso_recipe', message: 'An authenticated current espresso save receipt is available. If the user explicitly asks to undo or put this save back, call undo_espresso_recipe for this coffee and setup.' } } : {}), summary: slotKey === 'aiden' ? `Aiden profile at 1:${recipe.ratio}; serving size is chosen on Aiden. The complete bloom and pulse settings are included.` : `${displayName} recipe: ${recipeSummary}.${reversibleReceipt ? ' An authenticated current espresso save receipt is available; an explicit undo request can use undo_espresso_recipe.' : ''}`, recipe: recipeForAdvice(savedModelRecipe(recipe), currentReview ? undefined : guidance.temperatureGuidance) };
    }
    const experiment = args.experiment && typeof args.experiment === 'object' && !Array.isArray(args.experiment) ? args.experiment : null;
    const experimentHasSelection = Boolean(experiment?.techniqueId || experiment?.familyId || experiment?.sourceId);
    const techniqueExperiment = experiment?.kind === 'v60_technique' || experiment?.kind === 'manual_source_technique';
    const manualSourceExperiment = experiment?.kind === 'manual_source_technique';
    if (experimentHasSelection && !techniqueExperiment) return { ok: false, code: 'invalid_proposal_intent', message: 'Technique experiments must use a supported source-backed technique intent.' };
    if (techniqueExperiment && args.change) return { ok: false, code: 'invalid_proposal_intent', message: 'Choose either one recipe adjustment or one technique experiment, not both.' };
    if (!SLOT_KEYS.includes(slotKey)) throw Object.assign(new Error('resolved recipe slot is required'), { code: 'slot_required' });
    if (techniqueExperiment && (manualSourceExperiment ? !TECHNIQUE_SLOT_KEYS.includes(slotKey) : slotKey !== 'v60_hot')) return { ok: false, code: 'unsupported_technique_brewer', message: manualSourceExperiment ? (offersSd1(context) ? 'Source-backed technique experiments support hot V60, Switch 03, Kalita Wave and Suprima SD1.' : 'Source-backed technique experiments support hot V60, Switch 03, and Kalita Wave.') : 'V60 technique experiments support hot V60.' };
    if (manualSourceExperiment && !sourceFormatSupported(context)) return { ok: false, code: 'source_format_unsupported', message: 'Update the app before starting a source-backed schedule; this version can still read the source details.' };
    const resolvedTarget = context.__ruphusResolvedTargets instanceof Map ? context.__ruphusResolvedTargets.get(`${args.coffeeRef}:${slotKey}`) : null;
    const activeReview = resolvedTarget
      ? activeReviewForTarget(context, { coffeeId, slotKey, sourceHash: resolvedTarget.sourceHash })
      : null;
    // A missing saved slot can still have a live, unsaved proposal from this
    // session. Use that proposal as the next immutable draft base while
    // retaining the saved-source absence hash and before:null lineage.
    const draft = resolvedTarget?.before === null && resolvedTarget?.sourceState === 'absent'
      ? unsavedDraftForTarget(context, { coffeeId, slotKey }) : null;
    const compatibleDraft = draft && draftMatchesBoundMethod(context, draft, slotKey) ? draft : null;
    const reviewDraft = activeReview && activeReview.sourceState === 'absent' && activeReview.before === null ? activeReview : null;
    const compatibleReview = activeReview && draftMatchesBoundMethod(context, activeReview, slotKey) ? activeReview : null;
    const completedBaselines = brewBaselines.get(`${args.coffeeRef}:${slotKey}`);
    const completedRecipe = completedBaselines?.get(args.baseline);
    if (args.baseline != null && !['saved_recipe', 'current_review'].includes(args.baseline) && !completedRecipe) return { ok: false, code: 'brew_baseline_unavailable', message: 'Read the completed brew evidence and choose a verified brewRef, or clarify which cup was tasted.' };
    if (completedBaselines?.size && args.baseline == null && !techniqueExperiment) return { ok: false, code: 'brew_baseline_required', message: 'Choose baseline explicitly: a completed brewRef for a tasted-cup experiment, current_review for an untried draft edit, or saved_recipe. If the tasted cup is ambiguous, clarify first.' };
    if (args.baseline === 'current_review' && !compatibleReview) return { ok: false, code: 'review_baseline_unavailable', message: 'There is no compatible active review.' };
    const target = completedRecipe ? { ...resolvedTarget, before: clone(completedRecipe) }
      : args.baseline === 'saved_recipe' ? resolvedTarget
      : compatibleDraft
      ? { ...resolvedTarget, draftRecipe: clone(compatibleDraft.after), draftProposalId: compatibleDraft.id }
      : reviewDraft && compatibleReview
        ? { ...resolvedTarget, draftRecipe: clone(compatibleReview.after), draftProposalId: compatibleReview.id }
        : compatibleReview
          ? { ...resolvedTarget, before: clone(compatibleReview.after), activeReviewId: compatibleReview.id }
          : resolvedTarget;
    if (techniqueExperiment && !techniqueReadinessMatches(context, { coffeeRef: args.coffeeRef, slotKey, target, kind: manualSourceExperiment ? 'manual_source_technique' : 'v60_technique' })) {
      return { ok: false, code: 'technique_option_required', message: 'Choose one of the supported techniques I just showed you.' };
    }
    const reviewContinuation = Boolean(compatibleReview && args.intent !== 'information' && (args.change || args.servingDoseGrams != null));
    const typedPreview = args.intent === 'recipe_preview' || reviewContinuation;
    // The model can echo the dose when asked to keep the tasted cup.
    // Only an exact match to the verified trial is a no-op, never a resize.
    const sameBrewDose = completedRecipe && args.change && args.change.control !== 'dose'
      && Number.isFinite(args.servingDoseGrams) && args.servingDoseGrams === completedRecipe.coffeeGrams;
    const servingDose = sameBrewDose ? null : args.servingDoseGrams;
    if (completedRecipe && args.change && servingDose != null) return { ok: false, code: 'one_change_required', message: 'Keep the completed brew dose fixed for a one-control experiment; resize separately.' };
    if (servingDose != null && (!Number.isFinite(servingDose) || servingDose <= 0)) {
      return { ok: false, code: 'invalid_serving_dose', message: 'The serving dose must be a positive number within this brewer’s supported range.' };
    }
    if (servingDose != null && args.change?.control === 'dose') {
      return { ok: false, code: 'invalid_proposal_intent', message: 'Use either the dose control or servingDoseGrams, not both.' };
    }
    if (!techniqueExperiment && args.intent === 'information') {
      return { ok: false, code: 'proposal_timing', message: 'Explanations and comparisons are answered in text; this tool only prepares a review card.' };
    }
    if (!target || target.coffeeId !== coffeeId || target.coffeeRef !== args.coffeeRef) return { ok: false, code: 'proposal_target_required', message: 'Read the exact coffee and recipe before suggesting a change.' };
    if (context.proposalState?.target && (context.proposalState.target.coffeeRef !== args.coffeeRef || context.proposalState.target.slot !== slotKey)) return { ok: false, code: 'proposal_target_mismatch', message: 'That suggestion is bound to a different coffee and recipe.' };
    if (!canPropose
      || (!techniqueExperiment && !typedPreview && context.proposalState && context.proposalState.previewReady !== true && (context.proposalState.diagnosisReady !== true || context.proposalState.userAgreed !== true))
      || (!techniqueExperiment && conditionalSensoryClarification(context.proposalState))) {
      return { ok: false, code: 'proposal_timing', message: 'A card is not earned yet: finish the diagnosis with the user before preparing one.' };
    }
    let experimentMetadata = null;
    const firstRecipe = target.before === null && target.sourceState === 'absent' && !techniqueExperiment;
    const configurationDraft = !techniqueExperiment && !compatibleReview && needsConfigurationDraft(context, target.before, slotKey);
    const rebuildSchedule = !techniqueExperiment && !firstRecipe && !configurationDraft
      && needsSchedulePreview(target.before, args.change?.control);
    let requestedPatch = firstRecipe || rebuildSchedule ? null : args.change ? patchForChange(target.before || {}, args.change) : args.afterRecipe;
    if (servingDose != null && !techniqueExperiment && !firstRecipe && args.change && !['ratio', 'water', 'grind', 'temperature'].includes(args.change.control)) {
      return { ok: false, code: 'invalid_proposal_intent', message: 'A serving dose can stand alone or accompany one recipe control or technique experiment; do not send a second dose control.' };
    }
    if (firstRecipe || configurationDraft) {
      try {
        const draftBase = target.draftRecipe && { after: target.draftRecipe };
        requestedPatch = slotKey === 'aiden'
          ? draftBase
            ? continueUnsavedAidenDraft(draftBase, args.change, servingDose)
            : generatedFirstAidenProfile(snapshot.coffees?.find((coffee) => coffee.refKey === args.coffeeRef), args.aidenProfile)
          : draftBase
            ? continueUnsavedDraft(context, draftBase, args.change, servingDose)
            : generatedFirstRecipe(context, slotKey, args.change, servingDose, slotKey === 'v60_hot' || (slotKey === 'kalita_hot' && sourceFormatSupported(context))
              ? await trustedExtraction(coffeeId, args.coffeeRef) : null);
      } catch (error) {
        return { ok: false, code: error.code || 'first_recipe_generation_failed', message: error.message };
      }
    } else if (slotKey === 'aiden') {
      try {
        requestedPatch = createAidenProfilePreview(target.before, args.change, { servingDoseGrams: servingDose });
      } catch (error) {
        return { ok: false, code: error.code || 'invalid_aiden_change', message: error.message, allowedControls: ['ratio', 'temperature'] };
      }
    } else if (rebuildSchedule) {
      try {
        const dose = servingDose ?? Number(target.before.coffeeGrams ?? target.before.userCoffeeGrams ?? target.before.dose);
        requestedPatch = previewScheduleChange(target.before, args.change, dose, snapshot.setup);
      } catch (error) {
        return { ok: false, code: error.code || 'invalid_source_control', message: error.message };
      }
    } else if (args.change?.control === 'ratio') {
      try {
        const beforeRecipe = target.before || {};
        const dose = servingDose ?? Number(beforeRecipe.coffeeGrams ?? beforeRecipe.userCoffeeGrams ?? beforeRecipe.dose);
        requestedPatch = createRecipePreview({ recipe: beforeRecipe, dose, ratio: args.change.value, configuration: { grinder: snapshot.setup?.grinder }, allowIced: true });
      } catch (error) {
        return { ok: false, code: error.code || 'invalid_ratio_preview', message: error.message };
      }
    }
    if (servingDose != null && !techniqueExperiment && args.change?.control !== 'ratio'
      && !firstRecipe && !configurationDraft && !rebuildSchedule) {
      try {
        // Resize the complete executable recipe first, then apply the one
        // requested diagnostic control to that derived serving. This keeps
        // pours, aliases, and timing coherent without treating serving size
        // as a second diagnostic control.
        const resized = createRecipePreview({ recipe: target.before || {}, dose: servingDose, configuration: { grinder: snapshot.setup?.grinder }, allowIced: true });
        requestedPatch = mergeRecipePatch(resized, patchForChange(resized, args.change));
      } catch (error) {
        return { ok: false, code: error.code || 'invalid_serving_dose', message: error.message };
      }
    }
    if (techniqueExperiment) {
      const selectedId = experiment.techniqueId || experiment.familyId || experiment.sourceId;
      const selected = context.proposalState?.techniqueReady?.optionIds?.includes(selectedId)
        ? (target.techniqueOptions || []).find((option) => [option.id, option.familyId, option.sourceId].includes(selectedId))
        : null;
      if (!selected) return { ok: false, code: 'technique_option_required', message: 'Choose one of the supported techniques I just showed you.' };
        const before = target.before || {};
        const discovery = target.discoveryRecipe || before;
        const dose = Number(discovery.coffeeGrams ?? discovery.userCoffeeGrams ?? discovery.dose ?? selected.sourceDoseGrams);
        const selectedDose = servingDose ?? (manualSourceExperiment && Number.isFinite(selected.targetDoseGrams) ? selected.targetDoseGrams : dose);
        try {
          const extraction = await trustedExtraction(coffeeId, args.coffeeRef);
          // The first selection is a complete source-backed experiment. Do not
          // copy the current family's controls into it; later dose previews use
          // this selected recipe as their reviewed source of truth.
          // The bean's default ratio is not a reviewed ratio edit: a picked
          // technique keeps its own source ratio, as the automatic V60 path does.
          const techniqueIntent = { ...extraction.intent };
          delete techniqueIntent.targetRatio;
          const generated = manualSourceExperiment
            ? generateManualSourceTechniqueOption(selected.sourceId, extraction.intent, { ...(selected.sourceConfiguration || {}), sourceRevision: selected.sourceRevision, dose: selectedDose, grinder: snapshot.setup?.grinder }, extraction.evidence)
            : selected.id === KASUYA_HYBRID
              ? { recipe: generateKasuyaSwitch(techniqueIntent, switchBeanConfiguration({ dose: selectedDose, grinder: snapshot.setup?.grinder }, extraction.evidence)) }
              : generateV60TechniqueOption(selected.id, techniqueIntent, { dose: selectedDose, grinder: snapshot.setup?.grinder }, extraction.evidence);
          generated.recipe.techniqueLabel = selected.name;
          const preview = manualSourceExperiment
            ? createRecipePreview({ recipe: generated.recipe, dose: selectedDose })
            : createRecipePreview({ recipe: generated.recipe, dose: selectedDose, ratio: recipeRatio(generated.recipe) });
          requestedPatch = preview;
          experimentMetadata = {
            protocolVersion: RECIPE_TECHNIQUE_EXPERIMENT_PROTOCOL_VERSION,
            kind: manualSourceExperiment ? 'manual_source_technique' : 'v60_technique', techniqueId: selected.id, familyId: selected.familyId, sourceId: selected.sourceId,
            name: selected.name, differences: clone(selected.differences), adaptation: safeTechniqueAdaptation(selected.adaptation),
            attribution: clone(selected.attribution), sourceRegistryVersion: selected.sourceRegistryVersion,
            ...(manualSourceExperiment ? { sourceRevision: selected.sourceRevision, sourceOptionsVersion: selected.sourceOptionsVersion, sourceNativeWaterUnit: selected.sourceWater?.unit || null, sourceDoseGrams: selected.sourceDoseGrams, targetDoseGrams: selectedDose } : {}),
            currentTechnique: before.technique || before.sourceLineage?.technique || null,
          };
      } catch (error) {
        return { ok: false, code: error.code || 'technique_generation_failed', message: error.message };
      }
    }
    if (!requestedPatch || typeof requestedPatch !== 'object' || Array.isArray(requestedPatch)) return { ok: false, code: 'invalid_proposal', message: 'Choose one recipe control and a concrete value.' };
    if (context.proposalState?.target && (context.proposalState.target.coffeeRef !== args.coffeeRef || context.proposalState.target.slot !== slotKey)) return { ok: false, code: 'proposal_target_mismatch', message: 'That suggestion is bound to a different coffee and recipe.' };
    const recipeRead = await readRecipe(coffeeId, slotKey, args.coffeeRef);
    const recipe = recipeRead?.code === 'recipe_missing' ? null : recipeRead;
    if ((!recipe || recipe.code)
      && !(techniqueExperiment && target.before === null && !recipe)
      && !(target.before === null && target.sourceState === 'absent' && !techniqueExperiment)) {
      return { ok: true, coffeeRef: args.coffeeRef, slot: slotKey, summary: recipe?.code ? 'I could not verify the saved recipe right now. Nothing was changed.' : missingRecipeSummary(slotKey, snapshot.coffees?.find((coffee) => coffee.refKey === args.coffeeRef)?.recipes || []), recipe: null };
    }
    const before = clone(target.before);
    // Keep trusted app provenance and the separate grinder display through a
    // profile edit. These fields are never accepted from model arguments.
    if (slotKey === 'aiden') {
      for (const key of ['sourceContextHash', 'generatedAt', 'grindRecommendation']) {
        if (recipe?.[key] !== undefined) before[key] = clone(recipe[key]);
      }
    }
    // A source-selected experiment is a complete native recipe envelope. Do
    // not merge it into the legacy adapter snapshot: that would retain
    // incompatible water aliases (notably Switch mL plus old grams) and
    // would let the generic preview shape erase the source contract.
    // A resize can clear a Switch drain estimate or replace the Wave
    // drop-spacing cue with a clock. Merging revives obsolete finish fields.
    const completeSchedule = (requestedPatch?.technique === KASUYA_HYBRID || hasManualSourceProjection(requestedPatch))
      && (servingDose != null || args.change?.control === 'ratio');
    let after = techniqueExperiment || firstRecipe || configurationDraft || rebuildSchedule || completeSchedule
      ? clone(requestedPatch)
      : mergeRecipePatch(before, requestedPatch);
    // A first recipe, including an unsaved continuation, was already built
    // at this dose. Only a saved recipe has a base to resize a second time.
    if (args.change?.control === 'dose' && !configurationDraft && !firstRecipe) {
      try {
        const requestedDose = Number(args.change.value);
        const sourceDose = Number(before.coffeeGrams ?? before.userCoffeeGrams ?? before.dose);
        const v60ProfileChanged = slotKey === 'v60_hot'
          && String(before.variant || before.v60Variant || '').toLowerCase() !== 'switch'
          && v60PreviewProfile(before, sourceDose) !== v60PreviewProfile(before, requestedDose);
        after = hasManualSourceProjection(before)
          ? createRecipePreview({ recipe: before, dose: requestedDose })
          : v60ProfileChanged || (TECHNIQUE_SLOT_KEYS.includes(slotKey) && requestsServingResize(context.userText))
            ? completeDosePreview(before, createRecipePreview({ recipe: before, dose: requestedDose, configuration: { grinder: snapshot.setup?.grinder } }), requestedDose)
            : generatedDoseRecipe(before, slotKey, requestedDose) || after;
      } catch (error) {
        return { ok: false, code: error.code || 'invalid_dose_preview', message: error.message };
      }
    }
    // The recipe sheet reopens at userCoffeeGrams. A preview generated
    // from the saved object can carry that old marker even when every
    // stage has resized. Keep the source dose on before for stale checks.
    const requestedDose = servingDose ?? (args.change?.control === 'dose' ? Number(args.change.value) : null);
    if (requestedDose != null && TECHNIQUE_SLOT_KEYS.includes(slotKey) && after.coffeeGrams != null) {
      if (after.coffeeGrams !== requestedDose) {
        return { ok: false, code: 'invalid_serving_dose', message: 'The recipe could not be resized to the requested dose.' };
      }
      if (after.userCoffeeGrams != null || before?.userCoffeeGrams != null) after.userCoffeeGrams = requestedDose;
      if (typeof after.dose === 'number') after.dose = requestedDose;
    }
    if (!techniqueExperiment && TECHNIQUE_SLOT_KEYS.includes(slotKey)
      && (servingDose != null || ['dose', 'ratio', 'water'].includes(args.change?.control))
      && Number.isFinite(after.waterGrams) && conflictsWithStrengthOffer(context, after)) {
      return { ok: false, code: 'strength_offer_mismatch',
        message: 'The coffee or water differs from the agreed test. Preserve both gram amounts, not just the ratio. Use the agreed water grams with the water control and servingDoseGrams for a changed dose. If unclear, ask which weights to use.' };
    }
    const grinder = snapshot.setup?.grinder;
    // An invalid setting supplied as the requested grind is a user control
    // error and must remain rejected. Normalize only inherited legacy values
    // on another control's derived preview.
    const explicitGrindRequest = args.change?.control === 'grind'
      || Object.hasOwn(args.afterRecipe || {}, 'grind')
      || Object.hasOwn(args.afterRecipe?.grindSize || {}, 'setting');
    const normalizedPreview = explicitGrindRequest
      ? { recipe: after, normalization: null }
      : normalizePreviewGrind(after, { grinder });
    after = normalizedPreview.recipe;
    if (normalizedPreview.normalization) {
      after.recipePreview = {
        ...(after.recipePreview || {}),
        grindNormalization: normalizedPreview.normalization,
      };
    }
    // A legacy generated V60 source marked original must not continue to
    // claim source-exact grind after a user control changes it. Preserve the
    // source identity, but record the bounded app adaptation explicitly.
    if (args.change?.control === 'grind'
      && after.sourceLineage?.method === 'v60'
      && after.sourceLineage.status === 'original'
      && after.sourceLineage.structuredSource !== true) {
      after.sourceLineage = {
        ...after.sourceLineage,
        status: 'adapted',
        changedFields: [...new Set([...(after.sourceLineage.changedFields || []), 'grind'])],
        parameterSources: { ...(after.sourceLineage.parameterSources || {}), grind: V60_ADAPTATION_RULE_ID },
        adaptation: `${after.sourceLineage.adaptation || 'Published V60 source.'} App-authored physical grind adjustment; source timing and water remain unchanged.`,
      };
    }
    const previousGrind = before?.grindSize?.setting ?? before?.grind;
    const nextGrind = after.grindSize?.setting ?? after.grind;
    // A source-backed manual experiment owns its native grind descriptor. It
    // may be qualitative or expressed for another grinder, so it must not be
    // translated into the user's Ode setting or rejected as a non-click. Keep
    // the exception structural so a numeric app-Ode envelope cannot bypass
    // the physical-click check merely by declaring a manual experiment.
    const sourceNativeGrind = (manualSourceExperiment
      && after.sourceProjection?.grind
      && typeof after.sourceProjection.grind === 'object'
      && !Array.isArray(after.sourceProjection.grind)
      && ['description', 'microns', 'native'].some((key) => Object.hasOwn(after.sourceProjection.grind, key)))
      || (hasManualSourceProjection(after) && after.sourceProjection?.adaptation?.controls?.grindMicrons != null);
    if (grinder === 'fellow-ode-gen2' && !sourceNativeGrind) {
      if (String(previousGrind) !== String(nextGrind) && !isOdeStep(nextGrind)) {
        const current = Number(previousGrind);
        const finer = ODE_GEN2_STEPS.filter(step => step < current).at(-1);
        const coarser = ODE_GEN2_STEPS.find(step => step > current);
        return { ok: false, code: 'physical_grind_required', message: 'The Ode has physical clicks labelled whole number, .2, .6. Choose a real click, not a decimal adjustment. Nothing was saved.', validNearbySettings: { finer, coarser } };
      }
      if (after.grindSize && isOdeStep(nextGrind)) {
        const microns = grinderSettingToMicrons(nextGrind, grinder);
        after.grindSize = { ...after.grindSize, setting: String(nextGrind), microns, description: descriptorForMicrons(microns) };
      }
    }
    if (isAlternativeRequest(context.userText) && (context.__ruphusPriorProposals || []).some(item => item.coffeeId === coffeeId && item.slotKey === slotKey && sameRecipeReview(item.after, after))) {
      return { ok: false, code: 'duplicate_alternative', message: 'You already offered that recipe. Choose a genuinely different supported adjustment, or explain why no other supported option is appropriate. Do not present the same recipe as new.' };
    }
    if (canonicalHash(before) === canonicalHash(after)) return { ok: false, code: 'no_recipe_change', message: 'That is already the current recipe. Choose a genuinely different adjustment or explain why you would keep it.' };
    const allPaths = changedPaths(before, after)
      .filter(Boolean)
      .filter(path => !path.startsWith('recipePreview') && !path.startsWith('ratioIntent'));
    const mechanicalPaths = allPaths.filter(path => ['grind', 'grindSize'].includes(String(path).split('.')[0]));
    const paths = configurationDraft ? ['configuration', ...allPaths] : firstRecipe
      ? [args.change?.control || 'recipe']
      : args.change?.control === 'dose'
      ? [...new Set(['dose', ...mechanicalPaths])]
      : args.change?.control === 'ratio' || rebuildSchedule
        ? [...new Set([args.change.control, ...allPaths])]
        : allPaths;
    const controls = configurationDraft ? ['configuration'] : firstRecipe
      ? [args.change?.control || 'recipe']
      : techniqueExperiment ? ['technique'] : args.change ? [args.change.control]
        : servingDose != null ? ['dose']
          : [...new Set(paths.map(recipeControl))];
    if (recipeSourceHash(recipe, slotKey) !== target.sourceHash) return { ok: false, code: 'proposal_target_stale', message: 'That recipe changed; read it again before suggesting a change.' };
    if (!firstRecipe && !techniqueExperiment && (controls.length !== 1 || ['method', 'device', 'mode'].includes(controls[0]))) return { ok: false, code: 'one_change_required', message: 'A proposal must change exactly one supported control.' };
    const validationRecipe = after.sourceLineage || configurationDraft ? after : recipe?.sourceLineage ? { ...after, sourceLineage: clone(recipe.sourceLineage) } : after;
    const validation = validateExecutableRecipe(validationRecipe, slotKey);
    if (!validation.valid) return { ok: false, code: 'invalid_recipe', errors: validation.errors };
    const coffeeName = snapshot.coffees?.find((item) => item.refKey === args.coffeeRef)?.name
      || (context.turnBinding?.coffeeRef === args.coffeeRef ? context.turnBinding.coffeeName : null);
    const explanation = safeProposalExplanation(args.explanation);
    if (hasUnsupportedSensoryInference(explanation)) return { ok: false, code: 'sensory_claim_uncertain', message: SENSORY_UNCERTAINTY_CORRECTION };
    const artifact = makeArtifact('recipe_proposal', { id: args.proposalId || `proposal-${canonicalHash({ uid, coffeeId, slotKey, after, sessionId: context.sessionId || 'agent-session' }).slice(0, 16)}`, status: 'proposed', coffeeId, ...(coffeeName ? { coffeeName } : {}), slotKey, before: clone(before), after: clone(after), changedPaths: techniqueExperiment ? ['technique', ...paths] : paths, ...(experimentMetadata ? { techniqueExperiment: experimentMetadata } : {}), ...(explanation ? { explanation } : { explanation: null }), actions: [], recipeHash: canonicalHash(after), sourceHash: target.sourceHash });
    const proposal = typeof proposalStore === 'function' ? await proposalStore({
      uid, coffeeId, slotKey, sessionId: context.sessionId || context.launchContext?.sessionId || context.context?.sessionId || 'agent-session',
      after: validationRecipe, proposalId: artifact.id,
      // A review or tasted trial may be a different dose. Compare the
      // persisted serving to the saved read, never to that working copy.
      ...(hasManualSourceProjection(resolvedTarget.before) ? { expectedDose: resolvedTarget.before.userCoffeeGrams ?? null } : {}),
    }) : artifact;
    if (context.proposalState) {
      context.proposalState.proposalIssued = true;
      if (techniqueExperiment) {
        context.proposalState.previewReady = true;
        context.proposalState.diagnosisReady = true;
        context.proposalState.userAgreed = true;
      }
    }
    if (techniqueExperiment && context.__ruphusTechniqueSelections instanceof Map) {
      const state = context.__ruphusTechniqueSelections.get(techniqueKey(args.coffeeRef, slotKey));
      if (state) state.selectedIds = [...new Set([...(state.selectedIds || []), experimentMetadata.techniqueId, experimentMetadata.familyId, experimentMetadata.sourceId])];
    }
    const actions = typeof proposalStore === 'function' && proposal?.status === 'proposed' && (proposal?.sourceRevisionId || proposal?.sourceState === 'absent')
      ? ['apply_proposal', 'brew_once', 'keep_current'].filter((mode) => proposalActions.includes(mode))
      : [];
    return { ok: true, proposal: clone(proposal), artifact: clone({ ...artifact, actions, ...(reviewContinuation && proposal?.before ? { savedBrewer: recipeCardMetadata(proposal.before, slotKey).brewerLabel } : {}), sourceState: proposal?.sourceState || (before ? 'present' : 'absent'), ...(proposal?.sourceHash ? { sourceHash: proposal.sourceHash } : {}), ...(proposal?.sourceRevisionId ? { sourceRevisionId: proposal.sourceRevisionId } : {}), ...(proposal?.sessionId ? { sessionId: proposal.sessionId } : {}) }) };
  };
  const definitions = RUPHUS_READ_TOOL_NAMES.filter((name) => (name !== 'resolve_coffee' || context.turnBinding?.status !== 'locked')
    && (context.methodBinding?.slot !== 'espresso' || !['propose_recipe_change', 'read_technique_options'].includes(name))).map((name) => {
    if (name === 'review_trial_recipe') return { type: 'function', name, description: 'Recover an existing Brew once trial when the user asks to keep it, make it permanent, or save that trial. This reads the actual trial and displays its save control; it never saves or requires tasting. Use instead of generating a new recipe from conversation prose. Use null trialRef initially; if several trials are returned, clarify using their dates or adjustments, then pass the chosen trialRef.', strict: true, parameters: { type: 'object', properties: { coffeeRef: { type: 'string' }, slot: { type: 'string', enum: ownerSlots }, trialRef: nullable({ type: 'string' }) }, required: ['coffeeRef', 'slot', 'trialRef'], additionalProperties: false } };
    if (name === 'resolve_coffee') return { type: 'function', name, description: 'Resolve a coffee reference such as a jar, name, roaster, origin, or pronoun. Call once for a reference, then keep the returned coffeeRef for later tools in this turn.', strict: true, parameters: { type: 'object', properties: { reference: { type: 'string' } }, required: ['reference'], additionalProperties: false } };
    if (name === 'read_coffee_evidence') return { type: 'function', name, description: 'Read recipe, recent brews, and tastings for one resolved coffee in parallel. Set slot to the brewer the user means in this conversation, interpreting ordinary spelling and follow-ups. Null means genuinely unspecified. A selected recipe for another brewer does not establish whether the requested one exists.', strict: true, parameters: { type: 'object', properties: { coffeeRef: { type: 'string' }, windowDays: nullable({ type: 'number' }), slot: nullable({ type: 'string', enum: ownerSlots }) }, required: ['coffeeRef', 'windowDays', 'slot'], additionalProperties: false } };
    if (name === 'read_recipe') return { type: 'function', name, description: 'Read one exact recipe slot when its source data is needed. Reuse read_coffee_evidence.selectedRecipe only when it matches the requested brewer. If it is absent or for another brewer, read the requested slot before concluding its recipe is unavailable. A verified absent manual slot returns the available first-recipe configurations and controls; invalid or unavailable slots never authorize creation.', strict: true, parameters: { type: 'object', properties: { coffeeRef: { type: 'string' }, slot: { type: 'string', enum: ownerSlots } }, required: ['coffeeRef', 'slot'], additionalProperties: false } };
    if (name === 'read_technique_options') return { type: 'function', name, description: 'Read source-backed hot V60, Kalita Wave, or ribbed Switch recipes for this coffee. Interpret the user’s conversational intent, not keywords: recipe_preview means they want something to brew, a recipe suggestion, an alternative, or a corrected-equipment recipe; information means explanation or comparison only. A preview does not save or start anything and needs no extra yes. For recipe_preview, select an exact executable option and call propose_recipe_change in this turn. Use the requested equipment; no matching saved recipe is required. Reference-only sources remain discussion-only.', strict: true, parameters: { type: 'object', properties: { coffeeRef: { type: 'string' }, slot: { type: 'string', enum: ownerTechniqueSlots }, intent: { type: 'string', enum: ['recipe_preview', 'information'] } }, required: ['coffeeRef', 'slot', 'intent'], additionalProperties: false } };
    return { type: 'function', name, description: 'Prepare one review card: either one bounded recipe-control change, one servingDoseGrams-only resize (or one serving size paired with one control/technique), one explicitly selected source-backed technique experiment, or a complete Aiden profile for a verified absent Aiden slot. The optional aidenProfile must be a complete profile when creating that first Aiden draft; never send a partial profile or manual pour-over fields. Allowed recipe controls are dose, water, grind, temperature, and ratio, except an Aiden profile: it accepts only ratio (1:14 to 1:20 in 0.5 steps) or temperature (the curve stays within 50 to 99 C), with servingDoseGrams null, because dose and water are chosen on the machine; a verified absent manual slot separately reports which first-recipe controls/configurations are available. For an exact grounded diagnosis, set intent to recipe_preview after reading the exact recipe; this prepares a review card only and never saves or brews. If the user names a serving size together with a ratio or technique, put that positive numeric dose in servingDoseGrams rather than inventing a second change; the server validates the brewer bounds. Include a brief explanation only when it helps answer why a corrected method or technique fits; do not repeat card values. For an explanation or comparison, answer in text and do not call this tool. These are proposals only; never claim a save or brew.', strict: true, parameters: { type: 'object', properties: { coffeeRef: { type: 'string' }, slot: { type: 'string', enum: ownerSlots }, intent: { type: 'string', enum: ['recipe_preview'] }, baseline: nullable({ type: 'string', description: 'A verified recentBrews brewRef for an experiment on a completed cup; current_review for editing an untried draft; saved_recipe for the saved recipe. Required when completed brews exist. Never treat an untried proposal as tasted.' }), change: nullable({ type: 'object', properties: { control: { type: 'string', enum: PROPOSAL_CONTROLS }, value: { anyOf: [{ type: 'number' }, { type: 'string' }] } }, required: ['control', 'value'], additionalProperties: false }), servingDoseGrams: nullable({ type: 'number' }), aidenProfile: nullable(AIDEN_DRAFT_SCHEMA), experiment: nullable(strictObject({ kind: { type: 'string', enum: ['v60_technique', 'manual_source_technique'] }, techniqueId: { type: 'string' }, familyId: { type: 'string' }, sourceId: { type: 'string' } })), explanation: nullable({ type: 'string', maxLength: 280, description: 'Brief reason for this test, within 280 characters so it can be shown with the card. Distinguish measured time from planned time and acknowledge uncertainty.' }) }, required: ['coffeeRef', 'slot', 'intent', 'baseline', 'change', 'servingDoseGrams', 'aidenProfile', 'experiment', 'explanation'], additionalProperties: false } };
  });
  definitions.push(
    { type: 'function', name: 'save_espresso_recipe', description: 'Save one explicit espresso recipe adjustment after reading the exact current espresso recipe or general framework. Missing equipment is valid; a concrete positive basket-appropriate dose is required. A dose on an incomplete general framework derives output from its ratio. Generic recipes do not use Breville temperature offsets, and unknown/preground grinders never receive invented settings. This is the only conversational save tool: use it only when the user explicitly asks to save, apply, or make the change. Preserve every field not requested. Provide exact saved fields in the response; do not save observations or a shot log. Use null for untouched fields.', strict: true, parameters: { type: 'object', properties: { coffeeRef: { type: 'string' }, slot: { type: 'string', enum: ['espresso'] }, doseGrams: nullable({ type: 'number' }), yieldGrams: nullable({ type: 'number' }), grinderValue: nullable({ anyOf: [{ type: 'number' }, { type: 'string' }] }), temperatureOffsetF: nullable({ type: 'integer', enum: [-4, -2, 0, 2, 4] }) }, required: ['coffeeRef', 'slot', 'doseGrams', 'yieldGrams', 'grinderValue', 'temperatureOffsetF'], additionalProperties: false } },
    { type: 'function', name: 'undo_espresso_recipe', description: 'Undo the latest explicit espresso save for the exact coffee and setup when the user explicitly asks to undo it. Use only after a saved espresso action receipt; never undo another brewer or a stale revision.', strict: true, parameters: { type: 'object', properties: { coffeeRef: { type: 'string' }, slot: { type: 'string', enum: ['espresso'] } }, required: ['coffeeRef', 'slot'], additionalProperties: false } },
  );
  if (allowAppControls) definitions.push(controlDefinition);
  return Object.freeze({ names: Object.freeze([...RUPHUS_READ_TOOL_NAMES, ...RUPHUS_ESPRESSO_TOOL_NAMES, ...(allowAppControls ? [CONTROL_TOOL] : [])]),
    definitions, call, get offeredControl() { return offered; } });
}
