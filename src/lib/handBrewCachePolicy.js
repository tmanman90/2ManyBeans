import { kalitaDoseBounds } from '../data/kalitaConfiguration.js';
import { V60_SWITCH_DOSE_BOUNDS } from '../data/v60SwitchConfiguration.js';
import { SD1_CONFIGURATION } from '../data/sd1Configuration.js';

// Older Ruphus proposals did not carry the client cache metadata. Only
// accept that omission for the currently applied revision of this slot.
export function activeHandBrewChoice(bean, device) {
  const slot = device + '_hot';
  const provenance = bean?.recipeProvenance?.[slot];
  return ['apply', 'promote'].includes(provenance?.source)
    && !!provenance.revisionId && provenance.revisionId === bean.activeRevisionIds?.[slot];
}

// Classic and Switch share a storage slot. Opening a signed-off recipe
// should not turn a preference from a different bean into a replacement.
// An explicit tap on Classic or Switch always takes precedence.
export function v60VariantForOpen(bean, preference, override) {
  if (override === 'classic' || override === 'switch') return override;
  const saved = bean.handBrewRecipes?.v60;
  if (saved && activeHandBrewChoice(bean, 'v60')) {
    return saved.variant === 'switch' ? 'switch' : 'classic';
  }
  return preference === 'switch' ? 'switch' : 'classic';
}

export function handBrewDose(bean, device, variant, override) {
  const saved = bean.handBrewRecipes?.[device];
  const matches = device !== 'v60' || (saved?.variant || 'classic') === variant;
  return override ?? Number((matches && (saved?.userCoffeeGrams || saved?.coffeeGrams)) || bean.userCoffeeGrams);
}

export function canUseCachedHotRecipe({ forceRegenerate, cachedRecipe, cachedGrinder, activeGrinder }) {
  return !forceRegenerate && Boolean(cachedRecipe) && cachedGrinder === activeGrinder;
}

export function resolveIcedRetryConfiguration({ recipe, bean, preferences }) {
  const preferredMethod = preferences?.brewMethod;
  const preferenceDevice = !preferredMethod || preferredMethod === 'aiden' || preferredMethod === 'handbrew'
    ? 'v60'
    : preferredMethod;
  const device = recipe?.device || preferenceDevice;
  const size = recipe?.kalitaSize || preferences?.kalitaSize || '185';
  const requestedDose = Number(recipe?.coffeeGrams || bean?.userCoffeeGrams);
  const defaultDose = device === 'kalita' ? kalitaDefaultDose(size) : 15;
  return {
    device,
    size,
    // Iced Switch is out of scope (plan Scope Boundaries) — iced retry always
    // targets the classic V60 iced engine regardless of the hot variant
    // preference, so this field is informational only until iced Switch
    // ships. Omitted for non-v60 devices to keep the existing kalita/legacy
    // shape byte-identical (handbrew-cache-policy.test.mjs deepEqual gate).
    ...(device === 'v60' ? { variant: recipe?.variant || preferences?.v60Variant || 'classic' } : {}),
    dose: Number.isFinite(requestedDose) && requestedDose > 0 ? requestedDose : defaultDose,
    grinder: recipe?.grinder || preferences?.grinder || 'fellow-ode-gen2',
  };
}
export const kalitaDefaultDose = (size) => kalitaDoseBounds(size).defaultDose;
export const v60SwitchDefaultDose = () => V60_SWITCH_DOSE_BOUNDS.defaultDose;
// The SD1 opens at the requested dose when it is inside 10-22g, else at
// Koffee Mameya's 10g.
export function sd1DoseForRequest(requestedDose) {
  const dose = Number(requestedDose);
  return Number.isFinite(dose) && dose >= SD1_CONFIGURATION.minDose && dose <= SD1_CONFIGURATION.maxDose
    ? dose
    : SD1_CONFIGURATION.defaultDose;
}
