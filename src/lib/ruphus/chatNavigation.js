import { HAND_BREW_SLOT_KEYS } from '../brewSlots.js';
import { hasManualSourceProjection, recipeSourceHash } from './contracts.js';
import { resolveLegacyRecipe, validateExecutableRecipe } from './legacyRecipeResolver.js';
import { hydrateSavedSourceDose } from '../savedSourceDose.js';
import { withKalitaDoseFinish } from '../kalitaAdapter.js';

// These commands only open the app. A question, new target, proposed
// edit, or reference to more than one place stays with the assistant.
export function chatDestination(text) {
  const value = String(text || '').toLowerCase().trim().replace(/\s+/g, ' ').replace(/[.!]+$/, '')
    .replace(/^please /, '').replace(/ please$/, '');
  if (/^(?:open|go to|take me to|bring up|pull up|show me|where (?:are|is|can i (?:find|see))) (?:my |the )?(?:past brews|brew history|brew log|brews|journal)\??$/.test(value)) return 'brews';
  if (/^(?:open|go to|show me|take me to) (?:my |the )?(?:reviews|tasting logs?|tasting reviews)$/.test(value)) return 'reviews';
  const request = value.match(/^(?:open|go to|take me to|bring up|pull up|show me) (?:(?:my|the) )?(rotation|inventory|archive|tasting|tastings|settings)(?: tab| page| screen)?$/);
  if (request) return request[1] === 'tastings' ? 'tasting' : request[1];
  if (/^(?:open|bring up|pull up|take me to|show me) (?:(?:this|that|the) (?:card|recipe)|it)$/.test(value)) return 'recipe';
  if (/^(?:open|start|bring up|show me) (?:the |my |this |that )?(?:brew )?timer(?: for (?:this|that|the saved) recipe)?$/.test(value)) return 'timer';
  if (/^(?:taste|rate) (?:this|that) (?:cup|coffee|brew)$/.test(value)
    || /^(?:open|start) (?:a )?(?:guided )?tasting for (?:this|that) (?:cup|coffee|brew)$/.test(value)) return 'cup';
  return null;
}

// Check the live local mirror just before showing a saved card. Never run
// the generator, infer from the first jar, or write a replacement here.
export function resolveChatRecipe(link, beans) {
  if (!link?.coffeeId || !link.sourceHash || !HAND_BREW_SLOT_KEYS.includes(link.slotKey)
    || !Number.isFinite(link.dose) || link.dose <= 0) return null;
  const bean = beans?.find(item => item.id === link.coffeeId);
  if (!bean || (bean.activeRevisionIds?.[link.slotKey] || null) !== link.revisionId) return null;
  try {
    const local = resolveLegacyRecipe(bean, link.slotKey);
    if (!local.ok || !local.validation.valid
      || (local.hash !== link.sourceHash && recipeSourceHash(local.recipe, link.slotKey) !== link.sourceHash)) return null;
    const stored = local.recipe;
    const dose = stored.userCoffeeGrams ?? stored.coffeeGrams;
    if (dose !== link.dose) return null;
    const recipe = hasManualSourceProjection(stored) && stored.coffeeGrams !== dose
      ? hydrateSavedSourceDose(stored) : withKalitaDoseFinish(stored);
    if (recipe.coffeeGrams !== dose || !validateExecutableRecipe(recipe, link.slotKey).valid) return null;
    return { bean, recipe, link };
  } catch {
    // An old, invalid or partially synced recipe cannot launch a timer.
    return null;
  }
}
