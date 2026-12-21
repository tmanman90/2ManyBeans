import { canonicalHash, clone, SLOT_KEYS, hasManualSourceProjection, validateManualSourceRecipeSnapshot, validateRecipeSnapshot } from './contracts.js';
import { buildAidenTitle, validateAidenProfile } from '../aidenProfileValidation.js';
import { validateV60Candidate } from '../v60Adapter.js';
import { validateV60SwitchCandidate } from '../v60SwitchAdapter.js';
import { validateV60IcedCandidate } from '../v60IcedAdapter.js';
import { validateKalitaCandidate } from '../kalitaAdapter.js';
import { validateKalitaIcedCandidate } from '../kalitaIcedAdapter.js';
import { validateEspressoRecipe } from '../espressoRecipes.js';

import { BREW_SLOTS as SLOT_DEFINITIONS, SUPPORTED_METHODS, slotForDevice } from '../brewSlots.js';

export { SLOT_DEFINITIONS };
const atPath = (bean, path) => path.reduce((value, key) => (value == null ? undefined : value[key]), bean);
const identity = (recipe) => ({ device: String(recipe?.device || '').toLowerCase(), mode: recipe?.mode || (recipe?.isIced ? 'iced' : 'hot'), variant: String(recipe?.variant || recipe?.v60Variant || 'classic').toLowerCase(), size: String(recipe?.kalitaSize || recipe?.size || '') });
const matches = (recipe, slotKey) => { const def = SLOT_DEFINITIONS[slotKey]; const item = identity(recipe); return Boolean(def && item && item.device === def.device && item.mode === def.mode && !(slotKey === 'v60_iced' && item.variant === 'switch')); };
// A recipe method that also names its device (espresso recipes carry both).
const DEVICE_METHODS = SUPPORTED_METHODS.filter((method) => method !== 'espresso');
const matchesMappedSlot = (recipe, slotKey) => {
  const def = SLOT_DEFINITIONS[slotKey];
  if (!def || !recipe || typeof recipe !== 'object' || Array.isArray(recipe)) return false;
  const methodIdentity = String(recipe.method || '').toLowerCase();
  const declaredDevice = String(recipe.device || (DEVICE_METHODS.includes(methodIdentity) ? methodIdentity : '')).toLowerCase();
  const declaredMode = String(recipe.mode || (recipe.isIced === true ? 'iced' : recipe.isIced === false ? 'hot' : '')).toLowerCase();
  const variant = String(recipe.variant || recipe.v60Variant || 'classic').toLowerCase();
  return (!declaredDevice || declaredDevice === def.device)
    && (!declaredMode || declaredMode === def.mode)
    && !(slotKey === 'v60_iced' && variant === 'switch');
};
const normalize = (recipe, slotKey) => ({ ...clone(recipe), method: SLOT_DEFINITIONS[slotKey].method, device: SLOT_DEFINITIONS[slotKey].device, mode: SLOT_DEFINITIONS[slotKey].mode });
// Recipes without a source projection. An SD1 recipe always runs from a
// source record, so a projection-less SD1 recipe is invalid, never a V60 or
// Kalita candidate.
const LEGACY_VALIDATORS = Object.freeze({
  espresso: validateEspressoRecipe,
  aiden: validateAidenProfile,
  v60_hot: (recipe) => identity(recipe).variant === 'switch' ? validateV60SwitchCandidate(recipe) : validateV60Candidate(recipe),
  v60_iced: validateV60IcedCandidate,
  kalita_hot: validateKalitaCandidate,
  kalita_iced: validateKalitaIcedCandidate,
  sd1_hot: () => ({ valid: false, errors: ['sd1-recipe-requires-source-projection'] }),
});
const legacyValidator = (recipe, slotKey) => Object.hasOwn(LEGACY_VALIDATORS, slotKey)
  ? LEGACY_VALIDATORS[slotKey](recipe)
  : { valid: false, errors: ['unsupported-slot'] };
const validator = (recipe, slotKey) => hasManualSourceProjection(recipe) ? validateManualSourceRecipeSnapshot(recipe) : legacyValidator(recipe, slotKey);

export function canonicalRecipeSnapshot(recipe, slotKey) { const normalized = normalize(recipe, slotKey); const canonical = clone(normalized); delete canonical.userCoffeeGrams; delete canonical.aidenGrind; return { ...normalized, recipeHash: canonicalHash(canonical) }; }
export function validateExecutableRecipe(recipe, slotKey) {
  const normalized = normalize(recipe, slotKey);
  if (slotKey === 'espresso') return validateEspressoRecipe(normalized);
  const generic = validateRecipeSnapshot(normalized);
  if (!generic.valid) return generic;
  // New source projections own their typed stage/clock contract. Calling a
  // legacy adapter here would reject native mL recipes or silently apply a
  // heuristic Kalita/Switch schedule over the selected source.
  if (hasManualSourceProjection(normalized)) return validateManualSourceRecipeSnapshot(normalized);
  return legacyValidator(normalized, slotKey);
}
// Presence only. The recipe reader still verifies the owner, revision and
// executable data before returning settings or authorizing a change.
export function savedRecipeSlots(bean) {
  return SLOT_KEYS.filter(slotKey => {
    const revision = bean?.activeRevisionIds?.[slotKey];
    if (typeof revision === 'string' && revision.trim()) return true;
    const mapped = atPath(bean, SLOT_DEFINITIONS[slotKey].path);
    return mapped ? matchesMappedSlot(mapped, slotKey) : matches(bean?.handBrewRecipe, slotKey);
  });
}

export function resolveLegacyRecipe(bean, slotKey) {
  if (!SLOT_KEYS.includes(slotKey)) return { ok: false, code: 'unsupported_slot', slotKey };
  const def = SLOT_DEFINITIONS[slotKey]; const mapped = atPath(bean, def.path);
  const mappedCandidate = slotKey === 'aiden' && mapped && !mapped.title
    ? { ...mapped, title: buildAidenTitle(bean) }
    : mapped;
  if (mappedCandidate && matchesMappedSlot(mappedCandidate, slotKey)) { const recipe = canonicalRecipeSnapshot(mappedCandidate, slotKey); return { ok: true, source: def.path.join('.'), slotKey, recipe, hash: recipe.recipeHash, validation: validator(recipe, slotKey) }; }
  const legacy = bean?.handBrewRecipe;
  if (!mapped && legacy && matches(legacy, slotKey)) { const recipe = canonicalRecipeSnapshot(legacy, slotKey); return { ok: true, source: 'handBrewRecipe', slotKey, recipe, hash: recipe.recipeHash, validation: validator(recipe, slotKey) }; }
  if (mapped) return { ok: false, code: 'legacy_recipe_ambiguous', source: def.path.join('.'), slotKey, recipe: canonicalRecipeSnapshot(mapped, slotKey), validation: validator(mapped, slotKey) };
  return { ok: false, code: 'recipe_missing', source: null, slotKey, recipe: null, validation: { valid: false, errors: ['recipe missing'] } };
}

export function resolveRequestedRecipe(bean, { slotKey, method, mode = 'hot', v60Variant = 'classic', kalitaSize = '' } = {}) {
  let requested = slotKey;
  if (!requested) {
    try { requested = slotForDevice(method, mode); } catch { return { ok: false, code: 'unsupported_slot', slotKey: null }; }
  }
  const result = resolveLegacyRecipe(bean, requested);
  if (!result.ok) return result;
  const recipe = result.recipe;
  if (method && recipe.method !== method) return { ok: false, code: 'recipe_slot_mismatch', slotKey: requested };
  if (mode && recipe.mode !== mode) return { ok: false, code: 'recipe_slot_mismatch', slotKey: requested };
  if (requested === 'v60_hot' && v60Variant && String(recipe.variant || recipe.v60Variant || 'classic').toLowerCase() !== String(v60Variant).toLowerCase()) return { ok: false, code: 'recipe_variant_mismatch', slotKey: requested };
  if (requested.startsWith('kalita') && kalitaSize && String(recipe.kalitaSize || recipe.size) !== String(kalitaSize)) return { ok: false, code: 'recipe_size_mismatch', slotKey: requested };
  const validation = validateExecutableRecipe(recipe, requested);
  if (!validation.valid) return { ...result, ok: false, code: 'legacy_recipe_ambiguous', validation };
  return { ...result, ok: true, recipe, selectedPath: result.source, selectedHash: result.hash, slotKey: requested, validation };
}

export { identity as candidateIdentity, matches as matchesSlot, validator as validateForSlot };
