import { HAND_BREW_SLOT_KEYS } from '../brewSlots.js';
import { retainActionReceipt } from './session.js';

// Reconcile persisted recipe cards with their owner-scoped server proposals.
// The exact IDs come from the persisted chat, while the server remains the
// authority for session, coffee, slot, and source identity.
export async function reconcileProposalArtifacts({ session, loadBySession, loadById, loadByTurns, loadReceipts } = {}) {
  const byId = new Map();
  const visible = (session?.messages || []).slice(session?.boundaryIndex || 0)
    .flatMap(message => message?.artifacts || []);
  const cards = visible.filter(artifact => artifact?.type === 'recipe_proposal' && typeof artifact.id === 'string');
  // A proposal's session is the issuing turn. Its dose previews share
  // that turn, even when the parent chat session has a different ID.
  const turns = [...new Set(cards.map(item => item.sessionId).filter(id => typeof id === 'string' && id))];
  const sessionId = session?.contextRef?.sessionId;
  if (turns.length && loadByTurns) {
    for (const item of await loadByTurns(turns)) if (item?.id) byId.set(item.id, item);
  } else if (cards.length && sessionId && typeof loadBySession === 'function') {
    const records = await loadBySession(sessionId);
    for (const item of records || []) if (item?.id) byId.set(item.id, item);
  }
  const artifactIds = new Set(cards.map(artifact => artifact.id));
  if (typeof loadById === 'function') {
    await Promise.all([...artifactIds].filter(id => !byId.has(id)).map(async (id) => {
      const item = await loadById(id);
      if (item?.id) byId.set(item.id, item);
    }));
  }
  const records = [...byId.values()];
  if (!loadReceipts) return records;
  const settled = new Set(visible.filter(item => item?.mode === 'apply_proposal' && item.status === 'succeeded')
    .map(item => item.proposalId));
  const missing = records.filter(item => item.status === 'applied' && HAND_BREW_SLOT_KEYS.includes(item.slotKey)
    && !settled.has(item.id) && (artifactIds.has(item.id) || artifactIds.has(item.preview?.sourceProposalId)));
  if (!missing.length) return records;
  const receipts = await loadReceipts(missing.map(item => item.id));
  return records.concat(receipts.filter(item => item.mode === 'apply_proposal' && item.status === 'succeeded'));
}

// Closing the app just after Save can interrupt the separate transcript
// write. Only recover an exact, committed action on the still-active recipe.
export function recoverSavedReviews(messages, records, beans, uid) {
  const byId = new Map(records.map(item => [item.id, item]));
  const visible = messages.flatMap(message => message.artifacts || []);
  let result = messages;
  for (const receipt of records) {
    if (receipt.mode !== 'apply_proposal' || receipt.status !== 'succeeded' || !receipt.id || !receipt.revisionId
      || !uid || receipt.ownerId !== uid || !HAND_BREW_SLOT_KEYS.includes(receipt.slotKey)
      || visible.some(item => item.id === receipt.id || item.undoneRevisionId === receipt.revisionId
        || (item.mode === 'apply_proposal' && item.proposalId === receipt.proposalId && item.status === 'succeeded'))) continue;
    const saved = byId.get(receipt.proposalId);
    const source = byId.get(saved?.preview?.sourceProposalId || saved?.id);
    const matches = item => item?.ownerId === uid && item.coffeeId === receipt.coffeeId && item.slotKey === receipt.slotKey;
    if (!matches(saved) || !matches(source) || !saved.after || saved.status !== 'applied'
      || saved.appliedRevisionId !== receipt.revisionId || !source.sessionId || source.sessionId !== saved.sessionId
      || source.sourceRevisionId !== saved.sourceRevisionId || source.sourceHash !== saved.sourceHash) continue;
    const bean = beans.find(item => item.id === receipt.coffeeId);
    if (bean?.activeRevisionIds?.[receipt.slotKey] !== receipt.revisionId) continue;
    const card = visible.find(item => item.type === 'recipe_proposal' && (item.id === source.id || item.id === saved.id)
      && item.status !== 'undone' && item.coffeeId === receipt.coffeeId && item.slotKey === receipt.slotKey
      && (!item.sessionId || item.sessionId === saved.sessionId));
    if (!card) continue;
    result = retainActionReceipt(result, { ...receipt, type: 'action_receipt' }, 'applied', null,
      { sourceArtifact: card, preparedProposal: saved });
  }
  return result;
}

// History can outlive the active recipe. Keep the original receipt for
// audit, but never offer to start or undo a superseded hand brew.
export function visibleReview(item, beans) {
  if (!HAND_BREW_SLOT_KEYS.includes(item?.slotKey) || !beans) return item;
  const proposal = item.type === 'recipe_proposal' && item.status === 'applied';
  const receipt = item.type === 'action_receipt' && item.status === 'succeeded'
    && ['apply_proposal', 'promote_attempt'].includes(item.mode);
  const revisionId = item.revisionId || item.appliedRevisionId;
  if ((!proposal && !receipt) || !revisionId) return item;
  const bean = beans.find(candidate => candidate.id === item.coffeeId);
  if (bean?.activeRevisionIds?.[item.slotKey] === revisionId) return item;
  if (proposal) return { ...item, status: 'stale' };
  return { ...item, undoAvailable: false, executionAvailable: false, promoteAvailable: false,
    title: 'Previous recipe', message: 'This version is no longer saved for this brewer.' };
}
