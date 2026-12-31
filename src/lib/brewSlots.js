// The one registry of recipe slots. A slot is one saved recipe per coffee:
// a device, hot or iced, and where its recipe lives on the bean document.
// Pure data and helpers, imported by both the app (src) and the API (api).
// Helpers throw on unknown input: a brewer the registry does not know must
// never be routed down another brewer's path.

export const BREW_SLOTS = Object.freeze({
  aiden: Object.freeze({ path: Object.freeze(['aidenRecipe']), method: 'aiden', device: 'aiden', mode: 'hot', display: 'Aiden', title: 'Aiden' }),
  // legacyFlatMirror: older app versions also keep this slot's recipe in the
  // flat bean.handBrewRecipe field. No newer slot is ever mirrored there.
  v60_hot: Object.freeze({ path: Object.freeze(['handBrewRecipes', 'v60']), method: 'v60', device: 'v60', mode: 'hot', display: 'hot V60', title: 'Hot V60', legacyFlatMirror: true }),
  v60_iced: Object.freeze({ path: Object.freeze(['handBrewIcedRecipes', 'v60']), method: 'v60', device: 'v60', mode: 'iced', display: 'iced V60', title: 'Iced V60' }),
  kalita_hot: Object.freeze({ path: Object.freeze(['handBrewRecipes', 'kalita']), method: 'kalita', device: 'kalita', mode: 'hot', display: 'hot Kalita', title: 'Hot Kalita', legacyFlatMirror: true }),
  kalita_iced: Object.freeze({ path: Object.freeze(['handBrewIcedRecipes', 'kalita']), method: 'kalita', device: 'kalita', mode: 'iced', display: 'iced Kalita', title: 'Iced Kalita' }),
  espresso: Object.freeze({ path: Object.freeze(['espressoRecipe']), method: 'espresso', device: 'espresso', mode: 'hot', display: 'espresso', title: 'Espresso' }),
  // clientCapability: an older app bundle cannot open this slot, so the agent
  // offers it only to a client that declares the capability (agentSlotKeys).
  sd1_hot: Object.freeze({ path: Object.freeze(['handBrewRecipes', 'sd1']), method: 'sd1', device: 'sd1', mode: 'hot', display: 'Suprima SD1', title: 'Suprima SD1', clientCapability: 'sd1_hot' }),
});

// Brewers whose recipe a model writes. They have no slot, so no revisions,
// Undo or Ruphus actions: the app saves their recipe as plain bean data in
// handBrewRecipes[device], with the flat mirror.
export const SLOTLESS_DEVICES = Object.freeze(['chemex', 'aeropress', 'french-press']);

export const SLOT_KEYS = Object.freeze(Object.keys(BREW_SLOTS));

/**
 * Slots the agent may name in one request. A slot that needs a client
 * capability is included only when the request offers it (see
 * api/_lib/ruphusAgentSlots.js).
 */
export function agentSlotKeys(offeredSlots = []) {
  return SLOT_KEYS.filter((key) => !BREW_SLOTS[key].clientCapability || offeredSlots.includes(key));
}

/** Capabilities a current app bundle declares to the agent. */
export const AGENT_SLOT_CAPABILITIES = Object.freeze(SLOT_KEYS.map((key) => BREW_SLOTS[key].clientCapability).filter(Boolean));

/** Slots whose recipe lives in a handBrewRecipes / handBrewIcedRecipes map. */
export const HAND_BREW_SLOT_KEYS = Object.freeze(SLOT_KEYS.filter((key) => /^handBrew(?:Iced)?Recipes$/.test(BREW_SLOTS[key].path[0])));

/** Hot slots the source-backed technique tools serve. */
export const TECHNIQUE_SLOT_KEYS = Object.freeze(HAND_BREW_SLOT_KEYS.filter((key) => BREW_SLOTS[key].mode === 'hot'));

/** Distinct recipe methods, in slot order. */
export const SUPPORTED_METHODS = Object.freeze([...new Set(SLOT_KEYS.map((key) => BREW_SLOTS[key].method))]);

/** Lower-case names used in sentences ("hot V60"). */
export const SLOT_DISPLAY = Object.freeze(Object.fromEntries(SLOT_KEYS.map((key) => [key, BREW_SLOTS[key].display])));

// Method memory is a display hint only. A verified Switch brew need not
// specify a size. Both sides of a chat round trip must keep that distinction.
const methodNames = new Set(Object.values(SLOT_DISPLAY));
export function methodFocusName(value) {
  const name = String(value ?? '').trim();
  return methodNames.has(name)
    || /^(?:hot|iced) (?:Switch(?: 0[23])?|Kalita (?:155|185))$/.test(name)
    ? name : null;
}

export function isSlotKey(value) {
  return typeof value === 'string' && Object.hasOwn(BREW_SLOTS, value);
}

export function slotDefinition(slotKey) {
  if (!isSlotKey(slotKey)) throw new RangeError(`Unknown recipe slot: ${String(slotKey)}`);
  return BREW_SLOTS[slotKey];
}

export const slotDevice = (slotKey) => slotDefinition(slotKey).device;
export const slotMethod = (slotKey) => slotDefinition(slotKey).method;
export const slotMode = (slotKey) => slotDefinition(slotKey).mode;
export const slotStoragePath = (slotKey) => [...slotDefinition(slotKey).path];
export const slotDisplay = (slotKey) => slotDefinition(slotKey).display;
export const slotTitle = (slotKey) => slotDefinition(slotKey).title;

export function slotForDevice(device, mode = 'hot') {
  const key = SLOT_KEYS.find((candidate) => BREW_SLOTS[candidate].device === device && BREW_SLOTS[candidate].mode === mode);
  if (!key) throw new RangeError(`No recipe slot for ${String(device)} (${String(mode)})`);
  return key;
}

// A hand-brew recipe saved before recipes named their device is a V60 recipe.
const PRE_DEVICE_RECIPE_DEVICE = 'v60';

/**
 * The slot a saved recipe belongs to, from its device and mode, or null for a
 * device with no slot (Chemex and the other model-written recipes).
 */
export function slotForRecipe(recipe) {
  const device = recipe?.device || PRE_DEVICE_RECIPE_DEVICE;
  const mode = recipe?.mode === 'iced' ? 'iced' : 'hot';
  return SLOT_KEYS.find((key) => BREW_SLOTS[key].device === device && BREW_SLOTS[key].mode === mode) || null;
}

/**
 * Whether a hand-brew recipe is also kept in the flat bean.handBrewRecipe
 * field: the older slots and slotless model-written recipes are, the SD1
 * never is.
 */
export function keepsFlatRecipe(recipe) {
  const slot = slotForRecipe(recipe);
  return !slot || Boolean(BREW_SLOTS[slot].legacyFlatMirror);
}

// Source-record brewers (src/data/manualSources) and the app device/variant
// each one runs on. A Switch is a V60-family device with its own variant.
const SOURCE_BREWERS = Object.freeze({
  v60: Object.freeze({ device: 'v60', variant: 'classic' }),
  switch: Object.freeze({ device: 'v60', variant: 'switch' }),
  kalita: Object.freeze({ device: 'kalita', variant: 'wave' }),
  sd1: Object.freeze({ device: 'sd1', variant: 'standard' }),
});

export const EXECUTABLE_SOURCE_BREWERS = Object.freeze(Object.keys(SOURCE_BREWERS));

function sourceBrewer(brewer) {
  if (typeof brewer !== 'string' || !Object.hasOwn(SOURCE_BREWERS, brewer)) throw new RangeError(`Unknown source brewer: ${String(brewer)}`);
  return SOURCE_BREWERS[brewer];
}

export const deviceForSourceBrewer = (brewer) => sourceBrewer(brewer).device;
export const variantForSourceBrewer = (brewer) => sourceBrewer(brewer).variant;
