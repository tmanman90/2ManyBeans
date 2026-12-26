import { getAuth } from 'firebase/auth';
import { ruphusApiUrl } from './apiBase.js';
import { RUPHUS_CLIENT_COMMAND_CAPABILITIES, ruphusClientVersion } from './ruphus/census.js';
import { canonicalHash } from './ruphus/contracts.js';
import { unansweredSaveError } from './confirmWrite.js';
import { recipePreviewErrorMessage } from './ruphus/recovery.js';
import { HAND_BREW_SLOT_KEYS, SLOTLESS_DEVICES, slotStoragePath } from './brewSlots.js';

const PROTECTED_KEYS = new Set(['aidenRecipe', 'aidenGrind', 'aidenLink', 'aidenIcedLink', 'aidenUsedRelay', 'aidenIcedUsedRelay', 'aidenLinkRevisionId', 'aidenLinkProfileHash', 'aidenIcedLinkProfileHash', 'activeRevisionIds', 'recipeProvenance', 'handBrewRecipes', 'handBrewIcedRecipes', 'handBrewRecipe', 'espressoRecipe']);

export const isProtectedRecipeUpdate = (updates = {}) => Object.keys(updates).some((key) => PROTECTED_KEYS.has(key) || key.startsWith('handBrewRecipes.') || key.startsWith('handBrewIcedRecipes.') || key.startsWith('handBrewRecipe.') || key.startsWith('espressoRecipe.'));
export const protectedRecipeUpdates = (updates = {}) => Object.fromEntries(
  Object.entries(updates).filter(([key]) => PROTECTED_KEYS.has(key) || key.startsWith('handBrewRecipes.') || key.startsWith('handBrewIcedRecipes.') || key.startsWith('handBrewRecipe.') || key.startsWith('espressoRecipe.'))
);

// The command service only knows recipe slots. A save for a brewer without one
// goes straight to the bean, so return it ready to write, or null when any part
// of it belongs to a slot. The flat field is left alone when it holds the only
// copy of another brewer's recipe. Cloned through JSON like a command body,
// because Firestore refuses undefined values.
export function slotlessRecipeUpdate(bean, updates = {}) {
  const device = SLOTLESS_DEVICES.find((name) => updates[`handBrewRecipes.${name}`]?.device === name);
  if (!device) return null;
  const own = Object.entries(protectedRecipeUpdates(updates)).every(([key, value]) => (
    key === `handBrewRecipes.${device}` || (key === 'handBrewRecipe' && value?.device === device)));
  if (!own) return null;
  const update = JSON.parse(JSON.stringify(updates));
  const flat = bean?.handBrewRecipe;
  if (flat && flat.device !== device && !bean.handBrewRecipes?.[flat.device]) delete update.handBrewRecipe;
  return update;
}

// The command service refuses a grind for a bean without an Aiden recipe. There
// is no recipe to protect then, so the grind is an ordinary bean field.
export function recipelessGrindUpdate(bean, updates = {}) {
  const protectedKeys = Object.keys(protectedRecipeUpdates(updates));
  return bean && !bean.aidenRecipe && protectedKeys.length === 1 && protectedKeys[0] === 'aidenGrind' ? updates : null;
}

// A single editor save can contain hot and iced projections. Each protected
// slot is its own command so a selected-slot patch can never cross-contaminate.
export function splitProtectedRecipeUpdates(updates = {}) {
  const groups = new Map();
  for (const [key, value] of Object.entries(protectedRecipeUpdates(updates))) {
    let group = 'aiden';
    if (key.startsWith('handBrewIcedRecipes.') || key === 'handBrewIcedRecipes') group = 'iced';
    else if (key.startsWith('handBrewRecipes.') || key === 'handBrewRecipes' || key.startsWith('handBrewRecipe.') || key === 'handBrewRecipe') group = 'hot';
    else if (key.startsWith('espressoRecipe') || key === 'espressoRecipe') group = 'espresso';
    if (!groups.has(group)) groups.set(group, {});
    groups.get(group)[key] = value;
  }
  return [...groups.values()];
}

// The server applies one action id once, so a save sent again after a lost reply
// is not applied twice. Only the same content sent again before an answer came
// back is that same save. The same content later is a new one: a dose, grind or
// link change makes no new revision, so going back to an earlier value would
// otherwise look like a repeat and be skipped.
export function createSaveIds() {
  const unanswered = new Map();
  return {
    idFor(target, content) {
      const key = canonicalHash(content);
      const last = unanswered.get(target);
      if (last?.key === key) return last.actionId;
      const actionId = `${target}:${crypto.randomUUID()}`;
      unanswered.set(target, { key, actionId });
      return actionId;
    },
    answered(target, actionId) {
      if (unanswered.get(target)?.actionId === actionId) unanswered.delete(target);
    },
  };
}

export async function executeRecipeCommand(command) {
  const user = getAuth().currentUser;
  if (!user?.uid) throw new Error('Sign in to save recipe changes.');
  // Without this the user reads the phone's own words, such as "Load failed".
  const token = await user.getIdToken().catch((error) => {
    throw error?.code === 'auth/network-request-failed' ? unansweredSaveError() : error;
  });
  const response = await fetch(ruphusApiUrl('/api/recipe-command'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...command, clientVersion: ruphusClientVersion(), commandCapabilities: RUPHUS_CLIENT_COMMAND_CAPABILITIES }),
  }).catch(() => { throw unansweredSaveError(); });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.message || result.error || 'Recipe command failed.'), { code: result.error || 'command_failed', details: result.details });
  return result;
}

// Prepare a server-validated, non-mutating recipe version for the recipe page.
// The server resolves the owner-scoped base recipe; this client helper never
// sends a recipe snapshot as write authority.
export async function prepareRecipePreview({ requestId = crypto.randomUUID(), ...request } = {}) {
  const user = getAuth().currentUser;
  if (!user?.uid) throw new Error('Sign in to prepare a recipe preview.');
  const token = await user.getIdToken();
  const response = await fetch(ruphusApiUrl('/api/ruphus-preview'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...request, requestId, clientVersion: ruphusClientVersion() }),
  }).catch(() => { throw Object.assign(new Error(recipePreviewErrorMessage({ code: 'network_error' })), { code: 'network_error' }); });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const failure = { code: result.error || 'preview_failed', status: response.status, details: result.details };
    throw Object.assign(new Error(recipePreviewErrorMessage(failure)), failure);
  }
  return result;
}

const slotForStorageKey = (key) => HAND_BREW_SLOT_KEYS.find((slot) => slotStoragePath(slot).join('.') === key) || null;

export function commandForBeanUpdate(bean, updates, { actionId = crypto.randomUUID() } = {}) {
  const protectedUpdates = protectedRecipeUpdates(updates);
  const keys = Object.keys(protectedUpdates);
  updates = protectedUpdates;
  if (Object.keys(updates).some((key) => key === 'espressoRecipe' || key.startsWith('espressoRecipe.'))) {
    return { actionId, mode: 'replace_active_recipe', coffeeId: bean.id, slotKey: 'espresso', recipe: updates.espressoRecipe || bean.espressoRecipe, patch: updates, expectedRevisionId: bean.activeRevisionIds?.espresso || undefined };
  }
  if (updates?.aidenGrind !== undefined && keys.every((key) => ['aidenGrind', 'aidenLink', 'aidenIcedLink', 'aidenUsedRelay', 'aidenIcedUsedRelay'].includes(key))) return { actionId, mode: 'set_aiden_grind', coffeeId: bean.id, slotKey: 'aiden', grind: updates.aidenGrind, patch: updates, expectedRevisionId: bean.activeRevisionIds?.aiden || undefined };
  const aidenLinkKeys = new Set(['aidenLink', 'aidenIcedLink', 'aidenUsedRelay', 'aidenIcedUsedRelay']);
  if (Object.keys(updates || {}).length > 0 && Object.keys(updates).every((key) => aidenLinkKeys.has(key))) {
    return { actionId, mode: 'set_aiden_link', coffeeId: bean.id, slotKey: 'aiden', link: updates.aidenLink, icedLink: updates.aidenIcedLink, patch: updates, expectedRevisionId: bean.activeRevisionIds?.aiden || undefined };
  }
  const doseKeys = Object.keys(updates || {}).filter((key) => key.endsWith('.userCoffeeGrams'));
  if (doseKeys.length && doseKeys.length === Object.keys(updates).length) {
    // The keyed path names the brewer. The flat field can hold another one's recipe.
    const doseKey = doseKeys.find((key) => !key.startsWith('handBrewRecipe.')) || doseKeys[0];
    const device = doseKey.startsWith('handBrewRecipe.') ? (bean.handBrewRecipe?.device || 'v60') : doseKey.split('.')[1];
    const slotKey = doseKey.startsWith('handBrewIcedRecipes') ? `${device || 'v60'}_iced` : `${device || 'v60'}_hot`;
    return { actionId, mode: 'set_dose', coffeeId: bean.id, slotKey, dose: updates[doseKey], expectedRevisionId: bean.activeRevisionIds?.[slotKey] || undefined };
  }
  const dottedRecipeEntry = Object.entries(updates || {}).find(([key, value]) => slotForStorageKey(key) && value && typeof value === 'object');
  const recipe = updates.aidenRecipe || updates.handBrewRecipe || updates.handBrewRecipes?.v60 || updates.handBrewRecipes?.kalita || updates.handBrewIcedRecipes?.v60 || updates.handBrewIcedRecipes?.kalita || dottedRecipeEntry?.[1];
  // A dotted slot path names its own slot. Older writes without one carry a
  // flat or nested recipe, and a recipe from before the device field is V60.
  const slotKey = updates.aidenRecipe ? 'aiden' : dottedRecipeEntry ? slotForStorageKey(dottedRecipeEntry[0]) : recipe?.device === 'aiden' ? 'aiden' : recipe?.mode === 'iced' ? `${recipe.device || 'v60'}_iced` : `${recipe?.device || 'v60'}_hot`;
  return { actionId, mode: 'replace_active_recipe', coffeeId: bean.id, slotKey, recipe, patch: updates, expectedRevisionId: bean.activeRevisionIds?.[slotKey] || undefined };
}

export { PROTECTED_KEYS };
