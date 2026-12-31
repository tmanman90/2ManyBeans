import {
  APP_CONTROLS, BAG_ACTIONS, CUP_ACTIONS, GENERAL_ACTIONS, HISTORY_ACTIONS, RECIPE_ACTIONS, REVIEW_ACTIONS,
  appControl, appControlLabel, bagActionAllowed, machineRecipeHash, grindControlVersion,
} from '../../src/lib/ruphus/appActions.js';
import { HAND_BREW_SLOT_KEYS, SLOT_KEYS } from '../../src/lib/brewSlots.js';
import { reviewForBrew, validGrind } from '../../src/lib/brewJournal.js';
import { resolveChatRecipe } from '../../src/lib/ruphus/chatNavigation.js';
import { readBrew, validKey } from './brewJournal.js';
import { sameBrewRequest } from './ruphusJournalTarget.js';

export const CONTROL_TOOL = 'prepare_app_control';
export const controlDefinition = {
  type: 'function', name: CONTROL_TOOL, strict: true,
  description: 'Offer one button in chat to open a real app control. Use for navigation, changing a bag or jar, equipment, or opening the selected cup, existing review, saved recipe or timer. A grind correction for a completed cup uses record_grind. No edits or navigation happen until the user taps. Never use for advice, history questions, new recipes, changing saved recipes, or changing a recipe draft.',
  parameters: {
    type: 'object', additionalProperties: false, required: ['action', 'coffeeRef', 'method', 'grind'],
    properties: {
      action: { type: 'string', enum: Object.keys(APP_CONTROLS),
        description: 'Use choose_jar to move a sealed bag from inventory into a jar, return_bag to take it out of rotation, finish_bag to archive it and restore_bag to undo a finish. Use edit_bean for details the user wants to change.' },
      coffeeRef: { type: ['string', 'null'], description: 'Exact coffee reference in context. Null for general screens.' },
      method: { type: ['string', 'null'], enum: [...SLOT_KEYS, null], description: 'Only for opening an existing recipe or timer.' },
      grind: { type: ['string', 'null'], description: 'Only the actual grinder mark reported by the user for record_grind, otherwise null.' },
    },
  },
};

const miss = message => ({ ok: false, message });
const choose = 'Ask which coffee the user means, by jar or name.';
const unavailable = 'I couldn’t verify this entry. Ask the user to open the cup in Tasting.';

// These are invitations. A successful tool result means the button is ready.
// Navigation and any required confirmation still belong to the user.
export const controlInstructions = Object.freeze({
  rotation: 'See which coffees are open in your jars.',
  inventory: 'Check your bags and choose the next coffee to open.',
  archive: 'Find finished coffees and bring a bag back into inventory.',
  tasting: 'Start a tasting or look back at your brews and reviews.',
  settings: 'You can change your preferences here.',
  equipment: 'Choose your grinder and brewers here.',
  add_bean: 'Enter the details from your bag.',
  scan_bag: 'Take a photo of the label, then check the details before saving.',
  quick_recipe: 'Try a recipe without adding the coffee to inventory.',
  brew_history: 'Choose a cup to see how you brewed it.',
  reviews: 'Choose a review to see your notes and rating.',
  bean_details: 'Here’s the coffee you asked about.',
  edit_bean: 'Change the details you want, then tap Save Changes.',
  choose_jar: 'Pick an empty jar. The other coffees will stay where they are.',
  return_bag: 'Returning this bag frees up its jar and clears its open date.',
  finish_bag: 'After you confirm, the coffee moves to Archive with all its brews and reviews.',
  restore_bag: 'Confirm to put the bag back in inventory with its history.',
  freeze_bag: 'Confirm to pause the freshness clock. The coffee stays where it is.',
  thaw_bag: 'Confirm to restart the freshness clock. Days in the freezer won’t count.',
  guided_tasting: 'I’ll guide you through the cup one step at a time.',
  manual_tasting: 'Add your own tasting notes and rating here.',
  view_review: 'Here’s the review for this coffee.',
  edit_review: 'You can change your notes or rating here.',
  view_brew: 'Check the plan against what you actually brewed.',
  record_grind: 'Enter the setting you used. You can keep the change just for this brew.',
  repeat_brew: 'Start from this cup’s recipe, including any grind correction you logged.',
  open_recipe: 'Review the saved recipe for this coffee.',
  open_timer: 'Check the stages before you start pouring.',
});

// This tool cannot apply a change. It may hand back one reviewed native
// destination. The model only sees its label, never a document path or ID.
export async function prepareControl({ args, context, uid, db, readers, resolveId, ownerSlots, previous, offer }) {
  const { action, coffeeRef, method, grind } = args;
  let kind = action;
  if (typeof kind !== 'string' || !Object.hasOwn(APP_CONTROLS, kind)) return miss('That control is unavailable.');
  const present = (target, recipeLink) => {
    const card = appControl({ ...target, kind, recipeLink });
    if (!card) return miss(unavailable);
    if (!offer(card, recipeLink)) return miss('Only one control can be shown at a time.');
    return { ok: true, label: appControlLabel(card), ...(card.name ? { coffee: card.name } : {}),
      message: 'The app will display the button. Give one short sentence about what comes next. Skip generic disclaimers and repeating its label. Nothing has been opened or changed yet. Bag changes require a separate confirmation.' };
  };
  const text = context.userText || '';
  // In "put the bag in jar 2 back in inventory", jar 2 identifies
  // the coffee. Only the last destination describes the requested move.
  if (['bean_details', 'edit_bean', 'inventory', 'rotation', 'return_bag', 'choose_jar'].includes(kind)
    && /\b(?:put|move|assign|transfer|return)\b|\bopen\b.*\b(?:into|in an? (?:empty |free )?jar)\b/i.test(text)
    && !/\b(?:not|don['’]?t|keep|leave|if|instead|which|compare|how)\b/i.test(text)
    && (coffeeRef || context.turnBinding?.status === 'locked')) {
    const destination = [...text.matchAll(/\b(?:to|in|into) (?:an? |the |my )?(?:empty |free )?(jar|inventory)\b/gi)].at(-1);
    if (destination && !/\b(?:and|or|then|from|out of)\b/i.test(text.slice(destination.index))) {
      kind = destination[1].toLowerCase() === 'jar' ? 'choose_jar' : 'return_bag';
    }
  }
  if (GENERAL_ACTIONS.includes(kind)) return present({});
  if (context.turnBinding?.status === 'ambiguous') return miss(choose);
  const locked = context.turnBinding?.status === 'locked' ? context.turnBinding.coffeeRef : null;
  if (locked && coffeeRef && coffeeRef !== locked) return miss(choose);
  const ref = locked || coffeeRef || context.launchCoffeeId;
  if (!ref && HISTORY_ACTIONS.includes(kind)) return present({});
  const beanId = resolveId(ref);
  if (!validKey(beanId)) return miss(choose);
  const bean = await readers.readCoffee({ uid, coffeeId: beanId });
  if (!bean || bean.id !== beanId) return miss(choose);
  const target = { beanId, name: bean.name, status: bean.status, frozen: Boolean(bean.frozenAt), jarSlot: bean.jarSlot };
  if (BAG_ACTIONS.includes(kind) && !bagActionAllowed(kind, bean)) return miss('That action does not match this bag’s current state. Offer its coffee details.');
  if (RECIPE_ACTIONS.includes(kind)) {
    const slot = context.methodBinding?.slot || method;
    if (!ownerSlots.includes(slot) || method && method !== slot) return miss('Ask which brewer and mode to open.');
    if (bean.status === 'FINISHED') return miss('Archived coffees can be viewed in the archive.');
    if (!HAND_BREW_SLOT_KEYS.includes(slot)) {
      if (kind !== 'open_recipe') return miss('Hand brew timers are available for pour-over recipes.');
      const machineHash = machineRecipeHash(bean, slot, context.rotationSnapshot?.setup);
      return machineHash ? present({ ...target, slot, machineHash })
        : miss('There is no saved recipe for that machine. Offer to prepare one for review.');
    }
    const saved = await readers.readRecipe({ uid, coffeeId: beanId, slotKey: slot });
    const link = { coffeeId: beanId, slotKey: slot, sourceHash: saved?.selectedHash,
      revisionId: saved?.selectedPath?.match(/^recipeRevisions\/([^/]+)$/)?.[1] || null, dose: saved?.userCoffeeGrams ?? saved?.coffeeGrams };
    const current = resolveChatRecipe(link, [bean]);
    if (!current) return miss('I couldn’t verify a current recipe for this brewer. Offer to prepare a recipe for review instead.');
    if (/\bswitch\b/i.test(text) && slot === 'v60_hot' && current.recipe.variant !== 'switch'
      || /\bclassic\b/i.test(text) && current.recipe.variant === 'switch'
      || /\b(?:155|185)\b/.test(text) && slot.startsWith('kalita') && !text.includes(String(current.recipe.kalitaSize))) {
      return miss('The saved brewer configuration is different. Offer a recipe preview for the requested brewer.');
    }
    return present({ ...target, slot }, link);
  }
  const item = context.__ruphusLaunchContext?.launchItem;
  const selected = context.selectedBrew?.coffeeRef === ref && item?.kind === 'brew' ? item.ref : null;
  const match = previous?.matches?.length === 1 && previous.matches[0].beanId === beanId ? previous.matches[0] : null;
  const sessionId = selected || match?.sessionId;
  const tasting = ['guided_tasting', 'manual_tasting'].includes(kind);
  if (REVIEW_ACTIONS.includes(kind) || CUP_ACTIONS.includes(kind) || tasting) {
    const reviewId = item?.kind === 'tasting' ? item.ref : previous?.tastingId;
    if (REVIEW_ACTIONS.includes(kind) && !sessionId && validKey(reviewId)) {
      const doc = await db.collection('users').doc(uid).collection('tastings').doc(reviewId).get();
      if (doc.data()?.beanId === beanId) return present({ ...target, tastingId: reviewId });
    }
    if (!sessionId) {
      const refersToCup = /\b(?:this|that|same|latest|last|previous|today's|yesterday's) (?:exact )?(?:cup|brew|one)\b/i.test(text);
      if (tasting && bean.status !== 'FINISHED' && !refersToCup && item?.kind !== 'brew') return present(target);
      return miss('Use brew_history or reviews to let the user choose the exact cup.');
    }
    const user = db.collection('users').doc(uid);
    const cup = await readBrew(user, beanId, sessionId).catch(error => {
      if (error.status !== 404) throw error;
      return null;
    });
    if (!cup || !sameBrewRequest(text, cup.event)) return miss(unavailable);
    if (REVIEW_ACTIONS.includes(kind) || tasting) {
      const reviews = (await readers.readTastings({ uid, coffeeId: beanId })).filter(t => reviewForBrew(cup.event, [t]));
      if (REVIEW_ACTIONS.includes(kind)) return reviews.length === 1
        ? present({ ...target, tastingId: reviews[0].id }) : miss('Choose a review from Tasting. This cup has no single linked review.');
      if (reviews.length) return miss('There is already a review for this cup. Offer edit_review.');
      if (bean.status === 'FINISHED') return miss('This bag is archived. You can still review a completed cup by chat.');
    }
    if (kind === 'repeat_brew' && !cup.event.snapshot) return miss('This brew has no saved recipe snapshot. Offer to view the brew.');
    const used = typeof grind === 'string' && validGrind(grind, cup.event.plan?.grinder)
      && (context.userText || '').split(/[^\d.]+/).includes(grind) ? grind : null;
    return present({ ...target, sessionId, grind: used, grindVersion: grindControlVersion(cup.event) });
  }
  return present(target);
}

// An unchanged replay is navigation. A recipe proposal would require a
// change, and could silently substitute the bean's current recipe.
export async function repeatSelectedCup(context, tools) {
  const cup = context.selectedBrew;
  if (!cup || !tools.names.includes(CONTROL_TOOL)) return null;
  const text = context.userText.trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/^(?:(?:can|could|would) (?:you|we|i) |please |let['’]?s )+/, '')
    .replace(/[, ]+(?:as logged|using (?:this|the) (?:log|brew log)|as is|with the same settings)[.?!]*$/, '')
    .replace(/[.?!]+$/, '');
  const repeat = /^(?:repeat|re-?brew|recreate|brew|make) (?:this|that|it)(?: (?:exact |same )?(?:cup|brew|one))?(?: again)?$/.test(text);
  const ready = /^(?:get|set up|prepare) (?:this|that) (?:exact |same )?(?:cup|brew)(?: ready)? (?:so i can |to )(?:re-?brew|brew|make)(?: it)? again$/.test(text);
  if (!ready && !(repeat && /repeat|re-?brew|recreate|again|exact|same/.test(text))) return null;
  const result = await tools.call(CONTROL_TOOL, { action: 'repeat_brew', coffeeRef: cup.coffeeRef, method: null, grind: null });
  if (!result.ok || tools.offeredControl?.card?.kind !== 'repeat_brew') return null;
  return { text: controlInstructions.repeat_brew, appAction: tools.offeredControl.card };
}
