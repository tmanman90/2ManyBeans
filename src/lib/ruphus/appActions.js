import { HAND_BREW_SLOT_KEYS, SLOT_KEYS, slotDisplay, slotStoragePath } from '../brewSlots.js';
import { canonicalHash } from './contracts.js';
import { resolveEspressoRecipe } from '../espressoRecipes.js';

// A chat card can only point at a known app control. No URL, free-form
// payload, write permission or arbitrary document path crosses this boundary.
export const APP_ACTION_CAPABILITY = 'app_controls_v1';
export const APP_CONTROLS = Object.freeze({
  rotation: 'View rotation',
  inventory: 'View inventory',
  archive: 'View archive',
  tasting: 'Open Tasting',
  settings: 'Open settings',
  equipment: 'Brewing equipment',
  add_bean: 'Add a coffee',
  scan_bag: 'Scan a bag',
  quick_recipe: 'Quick recipe',
  brew_history: 'View brew history',
  reviews: 'View reviews',
  bean_details: 'View coffee',
  edit_bean: 'Edit coffee',
  choose_jar: 'Choose a jar',
  return_bag: 'Return to inventory',
  restore_bag: 'Restore from archive',
  finish_bag: 'Finish bag',
  freeze_bag: 'Freeze coffee',
  thaw_bag: 'Thaw coffee',
  guided_tasting: 'Start guided tasting',
  manual_tasting: 'Log a tasting',
  view_review: 'View review',
  edit_review: 'Edit review',
  view_brew: 'View brew',
  record_grind: 'Record grind',
  repeat_brew: 'Brew again',
  open_recipe: 'Open recipe',
  open_timer: 'Open timer',
});

export const BAG_ACTIONS = ['choose_jar', 'return_bag', 'restore_bag', 'finish_bag', 'freeze_bag', 'thaw_bag'];
export const GENERAL_ACTIONS = ['rotation', 'inventory', 'archive', 'tasting', 'settings', 'equipment', 'add_bean', 'scan_bag', 'quick_recipe'];
export const CUP_ACTIONS = ['view_brew', 'record_grind', 'repeat_brew'];
export const REVIEW_ACTIONS = ['view_review', 'edit_review'];
export const RECIPE_ACTIONS = ['open_recipe', 'open_timer'];
export const HISTORY_ACTIONS = ['reviews', 'brew_history'];

const validKey = key => typeof key === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(key);
export function grindControlVersion(brew, recipe = null) {
  return canonicalHash({ bean: brew.beanId, cup: brew.sessionId, grind: brew.actualGrind ?? null, recipe });
}

export function machineRecipeHash(bean, slot, setup = {}) {
  if (!SLOT_KEYS.includes(slot) || HAND_BREW_SLOT_KEYS.includes(slot)) return null;
  if (slot === 'espresso') {
    // The espresso sheet prefers the profile saved for the current setup.
    // Never link a generated baseline as if the user had saved it.
    const resolved = resolveEspressoRecipe({ bean, setup });
    return resolved.ok && resolved.cached ? canonicalHash(resolved.recipe) : null;
  }
  const recipe = slotStoragePath(slot).reduce((item, key) => item?.[key], bean);
  return recipe && typeof recipe === 'object' ? canonicalHash(recipe) : null;
}

export function appControl(value) {
  const kind = value?.kind;
  if (typeof kind !== 'string' || !Object.hasOwn(APP_CONTROLS, kind)) return null;
  if (GENERAL_ACTIONS.includes(kind) || (HISTORY_ACTIONS.includes(kind) && !value.beanId)) return { kind };
  const { beanId, name, status, jarSlot, frozen, sessionId, tastingId, slot, grind } = value;
  if (!validKey(beanId) || typeof name !== 'string' || !name.trim() || !['SEALED', 'ACTIVE', 'FINISHED'].includes(status)) return null;
  const card = { kind, beanId, name: name.slice(0, 180), status, jarSlot: Number.isInteger(jarSlot) ? jarSlot : null, frozen: frozen === true };
  if (CUP_ACTIONS.includes(kind) && !validKey(sessionId)) return null;
  if (REVIEW_ACTIONS.includes(kind) && !validKey(tastingId)) return null;
  if (RECIPE_ACTIONS.includes(kind)) {
    if (!SLOT_KEYS.includes(slot) || (kind === 'open_timer' && !HAND_BREW_SLOT_KEYS.includes(slot))) return null;
    card.slot = slot;
    if (HAND_BREW_SLOT_KEYS.includes(slot)) {
      const link = value.recipeLink;
      if (!link || link.coffeeId !== beanId || link.slotKey !== slot || !Number.isFinite(link.dose)
        || link.dose <= 0 || typeof link.sourceHash !== 'string' || !link.sourceHash || link.sourceHash.length > 160
        || (link.revisionId != null && !validKey(link.revisionId))) return null;
      card.recipeLink = { coffeeId: beanId, slotKey: slot, sourceHash: link.sourceHash, revisionId: link.revisionId || null, dose: link.dose };
    } else {
      if (typeof value.machineHash !== 'string' || !/^[0-9a-f]{16}$/.test(value.machineHash)) return null;
      card.machineHash = value.machineHash;
    }
  }
  if (CUP_ACTIONS.includes(kind) || ['guided_tasting', 'manual_tasting'].includes(kind) && sessionId != null) {
    if (!validKey(sessionId)) return null;
    card.sessionId = sessionId;
  }
  if (kind === 'record_grind' && typeof grind === 'string' && /^\d{1,4}(?:\.\d{1,3}){0,2}$/.test(grind)
    && typeof value.grindVersion === 'string' && /^[0-9a-f]{16}$/.test(value.grindVersion)) {
    card.grind = grind;
    card.grindVersion = value.grindVersion;
    if (value.alsoRecipe === true) card.alsoRecipe = true;
  }
  if (REVIEW_ACTIONS.includes(kind)) card.tastingId = tastingId;
  return card;
}

export function appControlLabel(card) {
  if (card.alsoRecipe) return 'Review grind ' + card.grind;
  const suffix = card.slot ? ' · ' + slotDisplay(card.slot) : card.grind ? ' ' + card.grind : '';
  return APP_CONTROLS[card.kind] + suffix;
}

export function currentBeanForControl(card, beans, setup) {
  const bean = beans?.find(item => item.id === card.beanId);
  if (!bean || bean.name?.slice(0, 180) !== card.name || bean.status !== card.status
    || (bean.jarSlot ?? null) !== card.jarSlot || Boolean(bean.frozenAt) !== card.frozen
    || card.machineHash && machineRecipeHash(bean, card.slot, setup) !== card.machineHash) return null;
  return bean;
}

export function bagStatusForOldControl(card, beans) {
  if (!BAG_ACTIONS.includes(card?.kind) || currentBeanForControl(card, beans)) return null;
  const bean = beans?.find(item => item.id === card.beanId);
  if (!bean) return 'Coffee unavailable';
  if (bean.status === 'FINISHED') return 'Now in Archive';
  const place = bean.status === 'ACTIVE' && bean.jarSlot ? 'jar ' + bean.jarSlot : 'inventory';
  return (bean.frozenAt ? 'Frozen in ' : 'Now in ') + place;
}

export function bagActionAllowed(kind, bean) {
  if (kind === 'restore_bag') return bean?.status === 'FINISHED' && bean.jarSlot == null;
  if (!bean || !['ACTIVE', 'SEALED'].includes(bean.status)) return false;
  switch (kind) {
    case 'return_bag': return bean.status === 'ACTIVE';
    case 'choose_jar': return bean.status === 'SEALED' && !bean.frozenAt;
    case 'finish_bag': return true;
    case 'thaw_bag': return Boolean(bean.frozenAt);
    case 'freeze_bag': return !bean.frozenAt;
    default: return false;
  }
}
