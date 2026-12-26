import { canonicalHash } from './ruphus/contracts.js';
import { HAND_BREW_SLOT_KEYS } from './brewSlots.js';

// Only a direct instruction about the single card just delivered in this
// chat can stand in for its button. Questions and edits go to the coach.
export function latestBrewProposal(message, liveTurnId) {
  if (!liveTurnId || message?.role !== 'assistant' || message.turnId !== liveTurnId || message.artifacts?.length !== 1) return null;
  const [artifact] = message.artifacts;
  if (artifact?.type !== 'recipe_proposal' || artifact.status !== 'proposed'
    || !HAND_BREW_SLOT_KEYS.includes(artifact.slotKey) || artifact.sessionId !== liveTurnId
    || !artifact.id || !artifact.coffeeId || !artifact.after || !artifact.sourceHash
    || (!artifact.sourceRevisionId && artifact.sourceState !== 'absent')) return null;
  return artifact;
}

export function latestBrewAction(text, message, liveTurnId) {
  const artifact = latestBrewProposal(message, liveTurnId);
  if (!artifact) return null;
  const command = String(text || '').toLowerCase().trim().replace(/’/g, "'").replace(/\s+/g, ' ').replace(/[.!]+$/, '');
  const mode = /^(?:please )?save (?:that|it|this)(?: one| recipe| change| as my recipe)?(?: please)?$/.test(command) ? 'apply_proposal'
    : /^(?:please |let's |lets )?(?:brew (?:it|this|that)(?: one| once| now)?|try (?:it|this|that)(?: recipe)? (?:once|for one brew))(?: please)?$/.test(command) ? 'brew_once' : null;
  if (!mode || !artifact.actions?.includes(mode)) return null;
  return { mode, artifact };
}

export function resolveRuphusActionRequest({ uid = null, mode, artifact, storage = null, idFactory = () => crypto.randomUUID() } = {}) {
  if (!mode || !artifact) return null;
  const identity = artifact.id || artifact.proposalId || artifact.attemptId || artifact.coffeeId;
  const identityKey = uid && identity ? `ruphus-action-identity:${uid}:${identity}:${mode}` : null;
  const read = (key) => {
    if (!storage || !key) return null;
    try { return storage.getItem(key); } catch { return null; }
  };
  let recoveredActionId = null;
  const stored = read(identityKey);
  if (stored) {
    try { recoveredActionId = JSON.parse(stored).actionId || stored; } catch { recoveredActionId = stored; }
  }
  if (!recoveredActionId && artifact.actionId && uid) {
    const pending = read(`ruphus-action-outbox:${uid}:${artifact.actionId}`);
    if (pending) {
      try { recoveredActionId = JSON.parse(pending).actionId || artifact.actionId; } catch { recoveredActionId = artifact.actionId; }
    }
  }
  const actionId = artifact.actionId && artifact.mode === mode ? artifact.actionId : recoveredActionId || idFactory();
  const request = { actionId, mode, coffeeId: artifact.coffeeId, slotKey: artifact.slotKey, proposalId: artifact.proposalId || (artifact.type === 'recipe_proposal' ? artifact.id : undefined), attemptId: artifact.attemptId, expectedRevisionId: artifact.sourceRevisionId || artifact.revisionId, expectedRevisionHash: artifact.sourceHash };
  // Ordinary receipts keep their existing action contract. Espresso Undo is a
  // separate, narrowly authorized command path and must carry its explicit
  // intent so the server can apply the espresso-only Pro guard without
  // enabling the generic mutation rollout.
  if (mode === 'undo_revision' && artifact.type === 'action_receipt' && artifact.slotKey === 'espresso') {
    request.clientIntent = 'espresso_direct_undo';
  }
  if (identityKey && !recoveredActionId && storage) {
    try { storage.setItem(identityKey, JSON.stringify({ actionId, fingerprint: canonicalHash(request) })); } catch { /* best effort */ }
  }
  return { request, identityKey, outboxKey: uid ? `ruphus-action-outbox:${uid}:${actionId}` : null };
}
