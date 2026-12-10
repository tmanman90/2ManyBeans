// Which recipe slots the agent may name in one request. The SD1 slot needs
// both an app bundle that can open it (the client declares the sd1_hot
// capability; older bundles never see the slot) and a sign that this
// conversation is about an SD1. Without both, the request is exactly the
// measured pre-SD1 request.
import { BREW_SLOTS, agentSlotKeys } from '../../src/lib/brewSlots.js';

const SD1_WORDS = /\b(?:suprima|sd-?1)\b/i;
const SD1_NAMES = new Set(['sd1_hot', BREW_SLOTS.sd1_hot.display]);

function sd1Signal(context) {
  const snapshot = context.__ruphusServerSnapshot || context.rotationSnapshot || {};
  const texts = [context.userText, ...(Array.isArray(context.conversation) ? context.conversation.map((message) => message?.content) : [])];
  return snapshot.setup?.defaultMethod === 'sd1_hot'
    || context.__ruphusSd1Recipes === true
    || (snapshot.coffees || []).some((coffee) => Array.isArray(coffee?.recipes) && coffee.recipes.some((item) => SD1_NAMES.has(item)))
    || texts.some((value) => typeof value === 'string' && SD1_WORDS.test(value))
    || context.methodBinding?.slot === 'sd1_hot'
    || (Array.isArray(context.proposalReviews) ? context.proposalReviews : []).some((review) => review?.slot === 'sd1_hot')
    || (Array.isArray(context.__ruphusPriorProposals) ? context.__ruphusPriorProposals : []).some((proposal) => proposal?.slotKey === 'sd1_hot')
    || (Array.isArray(context.ledger?.entries) ? context.ledger.entries : []).some((entry) => SD1_NAMES.has(entry?.methodFocus?.displayName));
}

export function agentSlotsForContext(context = {}) {
  const capabilities = Array.isArray(context?.__ruphusClientCapabilities) ? context.__ruphusClientCapabilities : [];
  const sd1 = capabilities.includes(BREW_SLOTS.sd1_hot.clientCapability) && sd1Signal(context || {});
  return agentSlotKeys(sd1 ? ['sd1_hot'] : []);
}
