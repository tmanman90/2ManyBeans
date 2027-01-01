import { withCorsAuthPro, getDb } from './_lib/cors-auth.js';
import { logApiUsage } from './_lib/costLogger.js';
import { RATE_LIMIT } from './_lib/claudeShared.js';
import { buildRuphusContext } from './_lib/ruphusContext.js';
import { createRuphusTools } from './_lib/ruphusTools.js';
import { datedPourTurn, historyTurn } from './_lib/ruphusHistory.js';
import { flightTurn } from './_lib/ruphusFlight.js';
import { journalEditTurn, prepareCupReport } from './_lib/ruphusJournalEdit.js';
import { reviewTurn, emitJournalResult } from './_lib/ruphusReview.js';
import { includeTimerBrews } from './_lib/ruphusBrewEvidence.js';
import { repeatSelectedCup } from './_lib/ruphusAppAction.js';
import { readBrew } from './_lib/brewJournal.js';
import { journalSlot, cupFacts } from '../src/lib/brewJournal.js';
import { runRuphusTurn } from './_lib/ruphusOrchestrator.js';
import { createOpenAIProvider, RUPHUS_OPENAI_MODEL, ruphusOutputLimit } from './_lib/ruphusProviders/openai.js';
import { persistProposal } from './_lib/ruphusRepository.js';
import { RUPHUS_SYSTEM_PROMPT } from './_lib/ruphusPrompt.js';
import { priorJournalTurn } from './_lib/ruphusJournalTarget.js';
import { resolveLegacyRecipe, validateExecutableRecipe } from '../src/lib/ruphus/legacyRecipeResolver.js';
import { hasManualSourceProjection, recipeSourceHash, SLOT_KEYS } from '../src/lib/ruphus/contracts.js';
import { hydrateSavedSourceDose } from '../src/lib/savedSourceDose.js';
import { slotForDevice } from '../src/lib/brewSlots.js';
import { recentProposalReviews } from '../src/lib/ruphus/proposalContinuity.js';
import { isAgentAccessAllowed, isMutationAllowed, normalizeTelemetryUsage, persistRuphusTrace } from './_lib/ruphusRollout.js';
import { normalizeAgentSession, prepareSession, sessionAge } from '../src/lib/ruphus/session.js';
import { boundLedger, MAX_LEDGER_BYTES } from './_lib/ruphusEvidence.js';
import { resolveEspressoRecipe, espressoSetupKey } from '../src/lib/espressoRecipes.js';
import { answeredSensoryClarifier as hasSensoryAnswer, hasBodyAndFadingFlavor } from './_lib/ruphusSensoryAnswer.js';

export const allowedAgentUids = () => new Set(String(process.env.RUPHUS_AGENT_V3_UIDS || '').split(',').map((uid) => uid.trim()).filter(Boolean));
function writeFrame(res, frame) { res.write(`${JSON.stringify(frame)}\n`); }
const activeSessionRef = (db, uid) => db.collection('users').doc(uid).collection('chatSessions').doc('active');
async function readActiveSession(db, uid) {
  if (!db || !uid) return null;
  const snap = await activeSessionRef(db, uid).get();
  return snap?.exists ? normalizeAgentSession(snap.data()) : null;
}
async function writeActiveSession(db, uid, session, options = {}) {
  if (!db || !uid || !session) return;
  const normalized = normalizeAgentSession(session, options);
  const ref = activeSessionRef(db, uid);
  // Replace each complete top-level field. A recursive merge can attach
  // the previous recipe's launchItem to a different coffee's bean card.
  const writeOptions = { mergeFields: Object.keys(normalized) };
  if (Number.isInteger(options.expectedBoundaryIndex)) {
    // New chat archives the active suffix transactionally. An older response
    // must not rewind that boundary when it finishes after the reset.
    return db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      const current = snapshot.exists ? normalizeAgentSession(snapshot.data()) : null;
      if ((current?.boundaryIndex || 0) !== options.expectedBoundaryIndex) return false;
      transaction.set(ref, normalized, writeOptions);
      return true;
    });
  }
  await ref.set(normalized, writeOptions);
  return true;
}

const ARTIFACT_FAILURE_MESSAGE = 'I couldn’t complete that safely. Your saved recipe is unchanged.';

// Persist the app-owned artifact even when a runtime validation error has no
// final prose. A failed assistant message is kept out of provider replay, but
// its artifact and safe retry record remain available to the relaunched chat.
export function persistedMessagesForTurn({ priorMessages = [], suppliedMessages = [], turnId, userText, contextRef, startedAt = Date.now(), turnResult } = {}) {
  const artifacts = Array.isArray(turnResult?.artifacts) ? turnResult.artifacts : [];
  const text = typeof turnResult?.text === 'string' && turnResult.text.trim()
    ? turnResult.text.trim()
    : artifacts.length ? ARTIFACT_FAILURE_MESSAGE : '';
  const assistant = text ? {
    id: `${turnId}-assistant`, role: 'assistant', text, createdAt: Date.now(), turnId,
    ...(turnResult?.tastingId ? { tastingId: turnResult.tastingId } : {}),
    ...(turnResult?.askRating ? { askRating: true } : {}),
    ...(turnResult?.flight ? { flight: turnResult.flight } : {}),
    ...(turnResult?.brewMatches ? { brewMatches: turnResult.brewMatches } : {}),
    ...(turnResult?.appAction ? { appAction: turnResult.appAction } : {}),
    ...(turnResult?.journalUndo ? { journalUndo: turnResult.journalUndo } : {}),
    ...(Array.isArray(turnResult?.artifacts) ? { artifacts } : {}),
    ...(!turnResult?.ok ? { errored: true, retry: { kind: 'agent', text: userText, contextRef } } : {}),
  } : null;
  return [
    // The app can have persisted the in-flight question before the server
    // loaded this thread. Pair only this exact turn with its answer.
    ...(priorMessages.at(-1)?.role === 'user' && turnId && priorMessages.at(-1).turnId === turnId
      ? priorMessages.slice(0, -1) : priorMessages),
    ...suppliedMessages,
    { id: `${turnId}-user`, role: 'user', text: userText, createdAt: startedAt, turnId },
    ...(assistant ? [assistant] : []),
  ];
}
export function hasUnavailableEvidence(session) {
  return Boolean(session?.ledger?.entries?.some((entry) => entry.status === 'partial' && entry.evidence?.some((item) => item.status === 'unavailable')));
}
function normalizedCoffeeName(value) {
  return String(value || '').trim().toLocaleLowerCase().replace(/\s+/g, ' ');
}
export function resolveLedgerCoffeeRef(session, context) {
  const entries = Array.isArray(session?.ledger?.entries) ? session.ledger.entries : [];
  if (context?.launchCoffeeId) return context.launchCoffeeId;
  const unavailable = entries.filter((entry) => entry?.status === 'partial' && entry?.evidence?.some((item) => item?.status === 'unavailable'));
  const names = [...unavailable.slice().reverse(), ...entries.slice().reverse()].flatMap((entry) => [entry?.coffee?.name, ...(Array.isArray(entry?.namedCoffees) ? entry.namedCoffees : [])]).map(normalizedCoffeeName).filter(Boolean);
  for (const entry of unavailable) {
    if (context?.__ruphusRefs?.[entry?.coffeeRef]) return entry.coffeeRef;
  }
  const coffees = Array.isArray(context?.rotationSnapshot?.coffees) ? context.rotationSnapshot.coffees : [];
  for (const name of names) {
    const match = coffees.find((coffee) => normalizedCoffeeName(coffee?.name) === name && context?.__ruphusRefs?.[coffee.refKey]);
    if (match?.refKey) return match.refKey;
  }
  return coffees.length === 1 && context?.__ruphusRefs?.[coffees[0]?.refKey] ? coffees[0].refKey : null;
}
export async function retryUnavailableEvidence({ session, context, tools, force = false } = {}) {
  if ((!force && !hasUnavailableEvidence(session)) || !tools?.call) return null;
  const coffeeRef = resolveLedgerCoffeeRef(session, context);
  if (!coffeeRef) return null;
  return tools.call('read_coffee_evidence', { coffeeRef, windowDays: context.historyWidened ? null : 14 });
}
export function sessionConversationForProvider(session, { now = Date.now(), includeStale = false } = {}) {
  if (!session || (!includeStale && sessionAge({ lastActivityAt: session.lastActivityAt, now }).state === 'stale')) return [];
  const messages = (session.messages || []).slice(session.boundaryIndex || 0);
  return messages.filter((message, index) => {
    if (message.errored) return false;
    // A failed send stays visible for retry. Replaying its unanswered
    // instruction on a later turn can trigger an unrelated proposal.
    const next = messages[index + 1];
    if (message.role === 'user' && next?.role === 'assistant' && next.errored
      && next.retry?.text === message.text && !next.artifacts?.length) {
      // A successful retry can follow the error without another user bubble.
      let cursor = index + 2;
      while (messages[cursor]?.errored) cursor++;
      return messages[cursor]?.role === 'assistant';
    }
    return message.role === 'user' || message.role === 'assistant';
  }).map((message) => {
    // A tap on Save has no user text. Do not replay the old invitation to
    // save as though that proposal were still open.
    const applied = message.role === 'assistant' && message.artifacts?.find(item =>
      item.type === 'action_receipt' && item.mode === 'apply_proposal' && item.status === 'succeeded'
      && item.revisionId && message.artifacts.some(card => card.type === 'recipe_proposal'
        && card.status === 'applied' && card.id === item.proposalId && card.revisionId === item.revisionId));
    return { role: message.role, content: applied ? 'The user saved the reviewed recipe. Read the active recipe for its current details.' : message.text };
  });
}
export function trialReceiptsForSession(session, { now = Date.now() } = {}) {
  if (!session || sessionAge({ lastActivityAt: session.lastActivityAt, now }).state === 'stale') return [];
  return (session.messages || []).slice(session.boundaryIndex || 0)
    .flatMap(message => message.artifacts || [])
    .filter(item => item.type === 'action_receipt' && item.mode === 'brew_once' && item.attemptId)
    .map(item => ({ id: item.id, attemptId: item.attemptId, coffeeId: item.coffeeId, slotKey: item.slotKey }));
}

// Espresso conversational Undo is bound to an owner-scoped receipt from the
// active session. Keep only the receipt identity and canonical recipe setup;
// the command service still rechecks the live bean, owner, and revision.
export function espressoReceiptsForSession(session, { now = Date.now() } = {}) {
  if (!session || sessionAge({ lastActivityAt: session.lastActivityAt, now }).state === 'stale') return [];
  const artifacts = (session.messages || []).slice(session.boundaryIndex || 0).flatMap(message => message.artifacts || []);
  const undoReceipts = artifacts.filter(item => item?.type === 'undo_receipt'
    && item?.slotKey === 'espresso'
    && item?.status === 'succeeded'
    && item?.mode === 'undo_revision'
    && item?.undoneRevisionId
    && item?.coffeeId);
  return artifacts
    .filter(item => item?.type === 'action_receipt'
      && item?.slotKey === 'espresso'
      && ['succeeded', 'undone'].includes(item?.status)
      && item?.mode === 'replace_active_recipe'
      && item?.coffeeId
      && item?.revisionId)
    .map(item => ({
      ...(() => {
        const undo = undoReceipts.find(candidate => candidate.undoneRevisionId === item.revisionId
          && candidate.coffeeId === item.coffeeId
          && (!candidate.slotKey || candidate.slotKey === item.slotKey));
        return undo ? {
          status: 'undone',
          undoAvailable: false,
          undoRevisionId: undo.revisionId || null,
          restoredRevisionId: undo.restoredRevisionId || null,
          restoredSourceState: undo.restoredSourceState || (undo.recipe ? 'present' : 'absent'),
          restoredRecipe: undo.recipe || null,
          undoReceipt: undo,
          undoArtifact: undo,
        } : {};
      })(),
      id: item.id,
      actionId: item.actionId,
      coffeeId: item.coffeeId,
      slotKey: item.slotKey,
      status: item.status === 'undone'
        || undoReceipts.some(candidate => candidate.undoneRevisionId === item.revisionId && candidate.coffeeId === item.coffeeId)
        ? 'undone'
        : item.status,
      mode: item.mode,
      revisionId: item.revisionId,
      parentRevisionId: item.parentRevisionId || null,
      ...(item.status !== 'undone' && !undoReceipts.some(candidate => candidate.undoneRevisionId === item.revisionId && candidate.coffeeId === item.coffeeId)
        ? { undoAvailable: item.undoAvailable === true }
        : {}),
      sourceState: item.sourceState || null,
      setupKey: item.recipe?.setupKey || null,
      recipe: item.recipe || null,
      createdAt: item.createdAt || null,
    }));
}

// Technique selections are recovered from the bounded, owner-scoped session
// artifacts rather than prose or the public evidence ledger. This preserves
// the user's previously selected source identity across a fresh request while
// keeping machine identifiers out of provider replay.
export function techniqueSelectionsFromSession(session, refs = {}) {
  const selections = new Map();
  const messages = Array.isArray(session?.messages) ? session.messages.slice(session.boundaryIndex || 0) : [];
  for (const message of messages) {
    for (const artifact of Array.isArray(message?.artifacts) ? message.artifacts : []) {
      const experiment = artifact?.type === 'recipe_proposal' ? artifact.techniqueExperiment : null;
      if (!['v60_technique', 'manual_source_technique'].includes(experiment?.kind) || !artifact.coffeeId || !artifact.slotKey) continue;
      const coffeeRef = Object.entries(refs || {}).find(([, coffeeId]) => coffeeId === artifact.coffeeId)?.[0];
      if (!coffeeRef) continue;
      const key = `${coffeeRef}:${artifact.slotKey}`;
      const prior = selections.get(key) || { selectedIds: [], proposalIds: [] };
      prior.selectedIds = [...new Set([...prior.selectedIds, experiment.techniqueId, experiment.familyId, experiment.sourceId].filter(Boolean))];
      if (typeof artifact.id === 'string' && artifact.id.trim()) prior.proposalIds = [...new Set([...prior.proposalIds, artifact.id.trim()])];
      selections.set(key, prior);
    }
  }
  return selections;
}

// Keep the binder's contextual follow-up input server-only and bounded to the
// active session suffix. The binder validates the artifact shape and target;
// this projection only prevents stale/archived messages from becoming turn
// authority before the first provider request.
export function techniqueProposalsFromSession(session) {
  const messages = Array.isArray(session?.messages) ? session.messages.slice(session.boundaryIndex || 0) : [];
  return messages
    .flatMap((message) => Array.isArray(message?.artifacts) ? message.artifacts : [])
    .filter((artifact) => artifact?.type === 'recipe_proposal');
}
// Keep the transcript visible. Limit evidence, carried reviews and recipe
// references to the sheet that started this conversation. This replay
// boundary must never overwrite the user's New chat archive boundary.
export function recipeReplaySession(session, contextRef, turnId) {
  if (!session || !['recipe_kalita_v60', 'brew_summary'].includes(contextRef?.surface) || !contextRef.sessionId) return session;
  if (turnId === contextRef.sessionId || contextRef.sessionId !== session.contextRef?.sessionId) {
    return { ...session, boundaryIndex: session.messages.length, ledger: null, launchHintConsumed: false };
  }
  const first = session.messages.findIndex((message, index) => index >= (session.boundaryIndex || 0)
    && message.turnId === contextRef.sessionId);
  return first < 0 ? session : { ...session, boundaryIndex: first };
}

export function sessionReplayInputs({ session, conversation, ledger, turnId, continuePrevious = false, now = Date.now() } = {}) {
  const stale = Boolean(session && sessionAge({ lastActivityAt: session.lastActivityAt, now }).state === 'stale');
  if (stale) return { stale: true, resumed: continuePrevious === true, conversation: continuePrevious === true ? staleReplayConversation(session, { now }) : [], ledger: null, referenceLedger: continuePrevious === true ? replayFocusLedger(session?.ledger) : null };
  // When the UI wrote this question first, it is already supplied as
  // userText. Leave the preceding answer last for follow-up resolution.
  const last = session?.messages?.at(-1);
  const history = turnId && last?.role === 'user' && last.turnId === turnId
    ? { ...session, messages: session.messages.slice(0, -1) } : session;
  const storedConversation = sessionConversationForProvider(history, { now });
  const hasStoredTurns = session?.messages?.length > (session?.boundaryIndex || 0);
  return { stale: false, resumed: false, conversation: hasStoredTurns ? storedConversation : Array.isArray(conversation) ? conversation : [], ledger: ledger || session?.ledger || null, referenceLedger: null };
}

export function staleReplayConversation(session, { now = Date.now() } = {}) {
  return sessionConversationForProvider(session, { now, includeStale: true }).filter((message) => message.role === 'user');
}

export function replayFocusLedger(ledger) {
  const entryNames = Array.isArray(ledger?.entries) ? ledger.entries.flatMap((entry) => Array.isArray(entry?.namedCoffees) ? entry.namedCoffees : []) : [];
  const rawNames = entryNames.length ? entryNames : Array.isArray(ledger?.namedCoffees) ? ledger.namedCoffees : [];
  const latestCoffee = rawNames.map((value) => String(value || '').split('').filter((character) => {
    const code = character.charCodeAt(0);
    return code >= 32 && code !== 127;
  }).join('').trim().slice(0, 120)).filter(Boolean).at(-1);
  return latestCoffee ? { version: 1, entries: [{ kind: 'coffee_focus', status: 'available', namedCoffees: [latestCoffee] }] } : null;
}

export function deriveProposalReadiness({ conversation = [], ledger = null, userText = '' } = {}) {
  const previousAssistant = [...conversation].reverse().find((message) => message?.role === 'assistant')?.content || '';
  const entries = Array.isArray(ledger?.entries) ? ledger.entries : [];
  const groundedEvidence = entries.some((entry) => ['available', 'complete', 'partial'].includes(entry?.status));
  const unresolvedSensoryQuestion = previousAssistant.split(/(?<=[.!?])\s+|\n+/u).some((sentence) => /\?/u.test(sentence)
    && /\b(?:thin|sweet|clean|sour|sharp|muted|bitter|harsh|flat|watery|weak|hollow)\b/iu.test(sentence));
  const refusalOrExploration = /\b(?:don['’]t|do not|not yet|hold off|wait|instead|what if|how (?:do|would|can|to)|explain|why|before)\b/i.test(userText);
  const resolvedSensory = /\b(?:watery|weak|flat|hollow|thin|diluted|washed out)\b[^.!?]{0,70}\b(?:sweet|clean|sour|sharp|muted|bitter|harsh|dry|astringent)\b|\b(?:sour|sharp|muted|bitter|harsh)\b[^.!?]{0,70}\b(?:watery|weak|flat|hollow|thin|dry|astringent)\b/i.test(userText);
  const previousRecommendation = /\b(?:try|test|use|make|move|adjust|change|increase|decrease|reduce|aim|set|turn|start|shift|bump|drop|target|recommend|suggest|should|finer|coarser)\b/i.test(previousAssistant)
    && /\b(?:dose|coffee|ratio|water|grind|temperature|heat|extraction)\b/i.test(previousAssistant);
  const explicitRequest = /\b(?:can (?:you|we)|could you|please|would you|will you|go ahead|make|apply|save|update|change|try|test|prepare|propose|suggest)\b[^.!?]{0,100}\b(?:recipe|change|adjust|that|it|one|this|proposal|dose|grind|water|temperature|ratio)\b/i.test(userText)
    || /\b(?:yes|do it|go ahead|make that change|make the change|try that|change it)\b/i.test(userText);
  const weaknessOnly = /^\s*(?:it\s+(?:was|is)\s+)?(?:watery|weak|flat|hollow|thin|diluted|washed out)\s*[.!?]?\s*$/i.test(userText);
  const answeredSensoryClarifier = weaknessOnly && unresolvedSensoryQuestion || hasSensoryAnswer(userText, conversation);
  const diagnosisReady = groundedEvidence && !refusalOrExploration
    && ((resolvedSensory || answeredSensoryClarifier || hasBodyAndFadingFlavor(userText)) || previousRecommendation && explicitRequest);
  const userAgreed = !refusalOrExploration && (explicitRequest || diagnosisReady);
  return { diagnosisReady, userAgreed };
}
export function enabledProposalActions(uid, env = process.env) {
  return ['apply_proposal', 'brew_once', 'keep_current'].filter((mode) => isMutationAllowed({ uid, mode, rawUids: env.RUPHUS_AGENT_V3_MUTATION_UIDS, rawAccessUids: env.RUPHUS_AGENT_V3_UIDS }));
}
export function devReadFaultForRequest({ uid, header, env = process.env } = {}) {
  if (header !== 'tastings_timeout' || env.VERCEL_ENV !== 'preview' || env.TMB_APP_VARIANT !== 'dev' || uid !== env.RUPHUS_DEV_FIXTURE_UID) return null;
  try {
    const projectId = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT || '{}').project_id;
    return /\b(?:dev|development|staging|test)\b/i.test(String(projectId || '')) && !/prod|production|live/i.test(String(projectId || '')) ? header : null;
  } catch { return null; }
}
function firestoreReaders(db) {
  // Keep a malformed owner snapshot present for lineage (it is not an empty
  // slot), while carrying a server-only validity state for evidence/tools to
  // fail closed. Missing or mismatched refs remain the only reader-level
  // `{ code }` failures.
  const withRecipeValidity = (recipe, slotKey, bean) => {
    // Reader provenance markers are trusted selection metadata, not part of
    // the canonical executable snapshot. Validate the bare snapshot first so
    // strict espresso validation cannot reject a valid revision merely because
    // the reader attached its selected path/hash.
    const validationInput = recipe && typeof recipe === 'object'
      ? { ...recipe }
      : recipe;
    if (validationInput && typeof validationInput === 'object') {
      delete validationInput.selectedPath;
      delete validationInput.selectedHash;
      delete validationInput.validationStatus;
    }
    const validation = validateExecutableRecipe(validationInput, slotKey);
    // set_dose writes a serving preference to the bean without replacing
    // the source revision. Rebuild the same card as Brew for active reads
    // only. Proposals remain bound to the original selection and hash.
    if (validation.valid && hasManualSourceProjection(recipe)) {
      const { selectedPath, selectedHash } = recipe;
      let dose = recipe.userCoffeeGrams;
      if (selectedPath?.startsWith('recipeRevisions/')) {
        if (selectedPath !== `recipeRevisions/${bean.activeRevisionIds?.[slotKey]}`) return recipe;
        const live = resolveLegacyRecipe(bean, slotKey);
        if (!live.ok || recipeSourceHash(live.recipe, slotKey) !== selectedHash) return recipe;
        dose = live.recipe.userCoffeeGrams;
      }
      if (dose != null && dose !== recipe.coffeeGrams) {
        try {
          const shown = hydrateSavedSourceDose({ ...recipe, userCoffeeGrams: dose });
          return { ...shown, selectedPath, selectedHash, slotKey };
        } catch {
          return { ...recipe, validationStatus: 'invalid' };
        }
      }
    }
    // Espresso snapshots have a stricter versioned contract than legacy
    // brewer records. Any espresso validation error is a hard read failure;
    // it must never become a writable proposal target through a partial
    // public projection.
    const strict = slotKey === 'espresso' || validation.errors.some((error) => /^recipe (?:dose|water) is required$/i.test(String(error)));
    return validation.valid || !strict ? recipe : { ...recipe, validationStatus: 'invalid' };
  };
  const invalidRecipeMarker = (slotKey) => ({ slotKey, state: 'invalid', code: 'recipe_invalid' });
  const readCoffee = async ({ uid, coffeeId }) => {
    const snap = await db.collection('users').doc(uid).collection('beans').doc(coffeeId).get();
    return snap.exists ? { id: coffeeId, ...snap.data() } : null;
  };
  const readJournal = async ({ uid, coffeeId }) =>
    db.collection('users').doc(uid).collection('brewHistory').where('beanId', '==', coffeeId).get();
  const readAttempts = async ({ uid, coffeeId }) => {
    const snap = await db.collection('users').doc(uid).collection('brewAttempts').where('coffeeId', '==', coffeeId).get();
    return snap.docs.map((item) => ({ id: item.id, ...item.data() }));
  };
  return {
    async listCoffees({ uid }) { const snap = await db.collection('users').doc(uid).collection('beans').get(); return snap.docs.map((item) => ({ id: item.id, ...item.data() })); },
    readCoffee,
    async readRecipe({ uid, coffeeId, slotKey, slot, launchItem }) {
      const bean = await readCoffee({ uid, coffeeId }); if (!bean) return null;
      const requested = slotKey || slot;
      if (requested === 'espresso' && !launchItem) {
        const profile = await db.collection('users').doc(uid).get();
        const preferences = profile?.exists ? profile.data()?.preferences || {} : {};
        const resolved = resolveEspressoRecipe({ bean, setup: preferences });
        const sameActiveSetup = bean.espressoRecipe?.setupKey === espressoSetupKey(preferences);
        // Preserve canonical active revision authority when this setup owns it.
        // A different setup's saved recipe is history, never a silent conversion.
        if (!sameActiveSetup || !bean.activeRevisionIds?.espresso) {
          if (!resolved.ok) return { code: resolved.code };
          return { ...resolved.recipe, ...(resolved.cached ? { selectedPath: `espressoRecipesBySetup.${resolved.recipe.setupKey}`, selectedHash: resolved.recipe.recipeHash || resolved.recipe.fingerprint } : {}), ...(resolved.setupMismatch ? { setupMismatch: true, previousRecipe: resolved.previousRecipe } : {}) };
        }
      }
      const revisionId = launchItem?.kind === 'recipe' ? launchItem.ref : bean.activeRevisionIds?.[requested] || null;
      if (revisionId) {
        const revision = await db.collection('users').doc(uid).collection('recipeRevisions').doc(revisionId).get();
        if (!revision?.exists || revision.data()?.coffeeId !== coffeeId || revision.data()?.slotKey !== requested) return { code: launchItem ? 'launch_item_not_found' : 'active_revision_not_found' };
        const data = revision.data() || {};
        const recipe = { ...(data.snapshot || {}), selectedPath: `recipeRevisions/${revisionId}`, selectedHash: data.snapshotHash || null, slotKey: requested };
        return withRecipeValidity(recipe, requested, bean);
      }
      if (!requested) {
        const activeEntries = await Promise.all(Object.entries(bean.activeRevisionIds || {}).filter(([candidate, id]) => SLOT_KEYS.includes(candidate) && typeof id === 'string' && id).map(async ([candidate, id]) => {
          const revision = await db.collection('users').doc(uid).collection('recipeRevisions').doc(id).get();
          const data = revision?.exists ? revision.data() || {} : null;
          if (!data || data.coffeeId !== coffeeId || data.slotKey !== candidate) return { unavailable: { slotKey: candidate, state: 'unavailable', code: 'active_revision_not_found' } };
          const recipe = withRecipeValidity({ ...(data.snapshot || {}), selectedPath: `recipeRevisions/${id}`, selectedHash: data.snapshotHash || null, slotKey: candidate }, candidate, bean);
          return recipe.validationStatus === 'invalid' ? { invalid: invalidRecipeMarker(candidate) } : { recipe };
        }));
        // A revision for one brewer must not hide legacy recipes for the
        // other brewers. Never fall back beneath a broken active revision.
        const revisedSlots = new Set(Object.keys(bean.activeRevisionIds || {}).filter(candidate => SLOT_KEYS.includes(candidate) && bean.activeRevisionIds[candidate]));
        const legacy = SLOT_KEYS.filter(candidate => !revisedSlots.has(candidate)).map(candidate => {
          const result = resolveLegacyRecipe(bean, candidate);
          if (result.ok) {
            const recipe = withRecipeValidity({ ...result.recipe, selectedPath: result.source, selectedHash: result.hash, slotKey: candidate }, candidate, bean);
            return recipe.validationStatus === 'invalid' ? { invalid: invalidRecipeMarker(candidate) } : { recipe };
          }
          if (result.code === 'legacy_recipe_ambiguous') return { invalid: { slotKey: candidate, state: 'invalid', code: result.code } };
          return {};
        }).filter((entry) => entry.recipe || entry.invalid);
        const records = [...activeEntries.map((entry) => entry.recipe).filter(Boolean), ...legacy.map((entry) => entry.recipe).filter(Boolean)];
        const unavailableSlots = activeEntries.filter((entry) => entry.unavailable).map((entry) => entry.unavailable);
        const invalidSlots = [...activeEntries, ...legacy].filter((entry) => entry.invalid).map((entry) => entry.invalid);
        if (unavailableSlots.length) Object.defineProperty(records, 'unavailableSlots', { value: unavailableSlots, enumerable: false });
        if (invalidSlots.length) Object.defineProperty(records, 'invalidSlots', { value: invalidSlots, enumerable: false });
        return records;
      }
      if (requested) {
        const result = resolveLegacyRecipe(bean, requested);
        if (!result.ok) return { code: result.code };
        return withRecipeValidity({ ...result.recipe, selectedPath: result.source, selectedHash: result.hash, slotKey: requested }, requested, bean);
      }
      return SLOT_KEYS.map((candidate) => { const result = resolveLegacyRecipe(bean, candidate); return result.ok ? { ...result.recipe, selectedPath: result.source, selectedHash: result.hash, slotKey: candidate } : null; }).filter(Boolean);
    },
    async readTastings({ uid, coffeeId }) { const snap = await db.collection('users').doc(uid).collection('tastings').where('beanId', '==', coffeeId).get(); return snap.docs.map((item) => ({ id: item.id, ...item.data() })); },
    readAttempts,
    async readTrialReceipt({ uid, attemptId }) {
      const results = await db.collection('users').doc(uid).collection('receipts').where('attemptId', '==', attemptId).get();
      const receipts = results.docs.map(item => ({ id: item.id, ...item.data() })).filter(item => item.mode === 'brew_once');
      return receipts.length === 1 ? receipts[0] : null;
    },
    async readBrews({ uid, coffeeId }) {
      const [attempts, journal, coffee] = await Promise.all([
        readAttempts({ uid, coffeeId }),
        readJournal({ uid, coffeeId }),
        readCoffee({ uid, coffeeId }),
      ]);
      return includeTimerBrews(coffeeId, attempts, journal.docs.map(item => item.data()), coffee?.handBrewTimingMemory);
    },
    async readSetup({ uid }) {
      const snap = await db.collection('users').doc(uid).get();
      const profile = snap?.exists ? snap.data() || {} : {};
      const preferences = profile.preferences && typeof profile.preferences === 'object' ? profile.preferences : {};
      const rawMethod = preferences.brewMethod || preferences.defaultMethod || profile.brewMethod || profile.defaultMethod || null;
      const defaultMethod = defaultSlotForBrewMethod(rawMethod);
      return { ...(defaultMethod ? { defaultMethod } : {}), kalitaSize: preferences.kalitaSize === '155' ? '155' : '185', ...(preferences.grinderCustomName || preferences.grinder ? { grinder: preferences.grinderCustomName || preferences.grinder } : {}), units: preferences.units || preferences.unitSystem || 'metric', ...(preferences.espressoMachine ? { espressoMachine: preferences.espressoMachine } : {}), ...(preferences.espressoMachineName ? { espressoMachineName: preferences.espressoMachineName } : {}), ...(preferences.espressoBasketDoseGrams != null ? { espressoBasketDoseGrams: preferences.espressoBasketDoseGrams } : {}), ...(preferences.espressoBasket ? { espressoBasket: preferences.espressoBasket } : {}), ...(preferences.espressoGrinder ? { espressoGrinder: preferences.espressoGrinder } : {}), ...(preferences.espressoGrinderModel ? { espressoGrinderModel: preferences.espressoGrinderModel } : {}), ...(preferences.espressoGrinderCustomName ? { espressoGrinderCustomName: preferences.espressoGrinderCustomName } : {}), espressoSetupConfirmed: preferences.espressoSetupConfirmed === true };
    },
    async readLaunchItem({ uid, item, surface, coffeeRef = null, coffees = [] }) {
      if (!item?.kind || !item?.ref) return { ok: false, code: 'invalid_launch_item' };
      if (surface === 'brew_summary' && item.kind === 'brew') {
        const { event } = await readBrew(db.collection('users').doc(uid), coffeeRef, item.ref);
        if (journalSlot(event) !== (item.method || null)) return { ok: false, code: 'cross_owner_or_context' };
        return { ok: true, cup: cupFacts(event) };
      }
      if (item.kind === 'recipe') {
        if (!item.method || !SLOT_KEYS.includes(item.method)) return { ok: false, code: 'slot_required' };
        if (coffeeRef && !coffees.some((coffee) => coffee.id === coffeeRef || coffee.refKey === coffeeRef)) return { ok: false, code: 'cross_owner_or_context' };
        const revision = await db.collection('users').doc(uid).collection('recipeRevisions').doc(item.ref).get();
        const data = revision?.exists ? revision.data() || {} : null;
        if (!data || data.coffeeId !== coffeeRef || data.slotKey !== item.method) return { ok: false, code: 'launch_item_not_found' };
        return { ok: true };
      }
      const collection = item.kind === 'tasting' ? 'tastings' : 'brewAttempts';
      const snap = await db.collection('users').doc(uid).collection(collection).doc(item.ref).get();
      if (!snap?.exists) return { ok: false, code: 'launch_item_not_found' };
      const data = snap.data() || {};
      const linkedCoffee = data.beanId || data.coffeeId || data.beanRef;
      if (coffeeRef && linkedCoffee && linkedCoffee !== coffeeRef) return { ok: false, code: 'cross_owner_or_context' };
      return { ok: true };
    },
  };
}

// The owner's Settings brewer as a recipe slot: 'handbrew' is the old V60
// key; a brewer with no slot (Chemex and the like) has no default.
function defaultSlotForBrewMethod(rawMethod) {
  if (SLOT_KEYS.includes(rawMethod)) return rawMethod;
  if (rawMethod === 'handbrew') return 'v60_hot';
  if (typeof rawMethod !== 'string' || !rawMethod) return null;
  try { return slotForDevice(rawMethod, 'hot'); } catch { return null; }
}

export default withCorsAuthPro(async (req, res, decodedToken) => {
  const uid = decodedToken?.uid; if (!isAgentAccessAllowed({ uid, rawUids: process.env.RUPHUS_AGENT_V3_UIDS })) return res.status(404).json({ error: 'agent_v3_unavailable' });
  const { turnId, contextRef, userText = '', conversation = [], ledger = null, continuePrevious = false, commandCapabilities = [] } = req.body || {};
  if (!uid || typeof turnId !== 'string' || !contextRef || typeof userText !== 'string') return res.status(400).json({ error: 'turnId, contextRef, and userText are required' });
  const startedAt = Date.now();
  let firstFrameAt = null;
  let db; let context; let activeSession; let expectedBoundaryIndex = 0; let effectiveContextRef = contextRef;
  try {
    db = getDb();
    let readers = firestoreReaders(db);
    if (devReadFaultForRequest({ uid, header: req.headers?.['x-ruphus-dev-read-fault'] })) {
      readers = { ...readers, readTastings: async () => { throw Object.assign(new Error('Dev fixture tasting timeout'), { code: 'read_timeout' }); } };
    }
    const storedSession = await readActiveSession(db, uid);
    expectedBoundaryIndex = storedSession?.boundaryIndex || 0;
    const preparedSession = prepareSession(storedSession, { now: startedAt });
    activeSession = continuePrevious ? preparedSession : recipeReplaySession(preparedSession, contextRef, turnId);
    const freshRecipe = activeSession !== preparedSession && activeSession.ledger === null;
    const replay = sessionReplayInputs({ session: activeSession, turnId, conversation: freshRecipe ? [] : conversation, ledger: freshRecipe ? null : ledger, continuePrevious, now: startedAt });
    const suppliedConversation = replay.conversation;
    const replayLedger = replay.ledger;
    effectiveContextRef = replay.resumed ? activeSession?.contextRef || activeSession?.launchContext || contextRef : contextRef;
    const priorText = suppliedConversation.map((message) => message?.content || message?.text || '').join(' ');
    const olderReference = activeSession?.historyWidened === true || /\b(?:older|last month|three weeks?|weeks? ago|before that|historical|earlier)\b/i.test(priorText);
    const correction = /\b(?:actually|correction|instead|not the|i (?:meant|brewed|used)|it was)\b/i.test(`${priorText} ${userText}`);
    const priorTechniqueProposals = replay.stale ? [] : techniqueProposalsFromSession(activeSession);
    context = await buildRuphusContext({ uid, commandCapabilities, contextRef: effectiveContextRef, userText, conversation: suppliedConversation, ledger: replay.referenceLedger || replayLedger, readers, evidenceByteCap: Number(process.env.RUPHUS_AGENT_EVIDENCE_BYTES), priorTechniqueProposals, sessionState: activeSession ? { lastActivityAt: activeSession.lastActivityAt, boundaryIndex: activeSession.boundaryIndex, launchHintConsumed: activeSession.launchHintConsumed, olderReference, correction } : { olderReference, correction } });
    Object.defineProperty(context, '__ruphusSourceFormatCapability', { value: Array.isArray(commandCapabilities) && commandCapabilities.includes('technique_experiment_v1'), enumerable: false, writable: true, configurable: true });
    // What this app bundle can open (an old bundle sends none of the slot capabilities).
    Object.defineProperty(context, '__ruphusClientCapabilities', { value: Array.isArray(commandCapabilities) ? commandCapabilities.filter((item) => typeof item === 'string') : [], enumerable: false, writable: true, configurable: true });
    Object.assign(context.proposalState, deriveProposalReadiness({ conversation: suppliedConversation, ledger: replayLedger, userText }));
    Object.defineProperty(context, '__ruphusTechniqueSelections', { value: techniqueSelectionsFromSession(activeSession, context.__ruphusRefs), enumerable: false, writable: true, configurable: true });
    context.proposalReviews = replay.stale ? [] : recentProposalReviews(activeSession, context.__ruphusRefs, { coffeeRef: context.turnBinding?.status === 'locked' ? context.turnBinding.coffeeRef : null, slot: context.methodBinding?.status === 'locked' ? context.methodBinding.slot : null });
    Object.defineProperty(context, '__ruphusPriorProposals', { value: priorTechniqueProposals, enumerable: false });
    // A conversation reference, not write authority; the tool rechecks the
    // owner-scoped attempt and canonical receipt before displaying anything.
    Object.defineProperty(context, '__ruphusTrialReceipts', { value: trialReceiptsForSession(activeSession, { now: startedAt }), enumerable: false });
    Object.defineProperty(context, '__ruphusPriorEspressoReceipts', { value: espressoReceiptsForSession(activeSession, { now: startedAt }), enumerable: false });
    context.sessionId = turnId;
    context.sessionState.lastActivityAt = activeSession?.lastActivityAt || null;
    context.sessionState.boundaryIndex = activeSession?.boundaryIndex || 0;
    const previous = priorJournalTurn({ priorSession: replay.stale ? null : activeSession, contextRef: effectiveContextRef, replyTo: req.body.replyTo, turnId });
    const tools = createRuphusTools({ uid, context, readers, db, previous, proposalActions: enabledProposalActions(uid), proposalStore: (input) => persistProposal({ db, ...input }) });
    // E5: retry the unavailable active-topic read before allowing a prose-only turn.
    await retryUnavailableEvidence({ session: activeSession, context, tools, force: replay.resumed });
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform' });
    const journalInput = { db, uid, turnId, context, contextRef: effectiveContextRef, userText, conversation: suppliedConversation,
      priorSession: replay.stale ? null : activeSession, previousTurn: previous,
      replyTo: req.body.replyTo, timeZone: req.body.timeZone, canWrite: enabledProposalActions(uid).includes('apply_proposal') };
    let journal = !req.body.hasPhoto && (await flightTurn({ ...journalInput, flightReply: req.body.flightReply, signal: req.signal })
      || await journalEditTurn(journalInput)
      || (!replay.stale && await repeatSelectedCup(context, tools))
      || await historyTurn(journalInput) || await reviewTurn(journalInput) || await datedPourTurn(journalInput));
    const report = !journal && !context.pourForDay && !req.body.hasPhoto && !replay.stale && prepareCupReport(journalInput);
    // A dial-only report needs a receipt. If it comes with tasting feedback,
    // deliver that same receipt alongside the checked coaching response.
    if (report?.standalone) journal = await report.save();
    const directReply = journal && !journal.grindPreview;
    const saveCupReport = report && !report.standalone ? report.save : null;
    if (saveCupReport && context.selectedBrew) context.currentCupReport = report.grind;
    // A day lookup may refer to another jar. Answer from its snapshot
    // without mixing in actions or recipe reads on the old binding.
    const turnTools = context.pourForDay ? { names: [], definitions: [], call: async () => ({ error: 'read_only' }) } : tools;
    const turnResult = directReply ? emitJournalResult(journal, turnId, frame => writeFrame(res, frame))
      : await runRuphusTurn({ turnId, context, userText: context.userText, tools: turnTools, grindPreview: journal?.grindPreview, saveCupReport,
        provider: createOpenAIProvider({ instructions: RUPHUS_SYSTEM_PROMPT, maxOutputTokens: ruphusOutputLimit() }), signal: req.signal,
        emit: (frame) => { if (!firstFrameAt) firstFrameAt = Date.now(); writeFrame(res, frame); } });
    // Streaming failures share HTTP 200 with successful turns. Keep logs
    // useful without copying any coffee, user, provider or message data.
    if (!turnResult.ok && turnResult.code !== 'turn_cancelled') {
      const code = /^[a-z_]{3,60}$/.test(turnResult.code || '') ? turnResult.code : 'turn_failed';
      console.warn('Ruphus stream interrupted', { code });
    }
    const priorMessages = activeSession?.messages || [];
    const suppliedMessages = (replay.resumed || priorMessages.length ? [] : suppliedConversation).filter((message) => message?.role === 'user' || message?.role === 'assistant').map((message) => ({ id: message.id || `replay-${priorMessages.length}`, role: message.role, text: String(message.content || message.text || ''), createdAt: Number(message.createdAt) || startedAt })).filter((message) => message.text);
    const nextMessages = persistedMessagesForTurn({ priorMessages, suppliedMessages, turnId, userText: context.userText, contextRef: effectiveContextRef, startedAt, turnResult });
    const ledgerBytes = Math.min(context.__ruphusEvidenceByteCap || MAX_LEDGER_BYTES, MAX_LEDGER_BYTES);
    await writeActiveSession(db, uid, { protocolVersion: 1, messages: nextMessages, turns: [...(activeSession?.turns || []), { id: turnId, status: turnResult.ok ? 'completed' : 'interrupted' }], contextRef: effectiveContextRef, launchContext: context.launchContext, ledger: boundLedger(context.ledger, { maxBytes: ledgerBytes }), boundaryIndex: expectedBoundaryIndex, lastActivityAt: Date.now(), launchHintConsumed: context.__ruphusLaunchHintConsumed === true, historyWidened: context.historyWidened === true, updatedAt: Date.now() }, { maxBytes: ledgerBytes, expectedBoundaryIndex });
    if (directReply) {
      writeFrame(res, { type: 'usage', usage: null });
      res.end();
      return;
    }
    logApiUsage({ uid, provider: 'openai', model: turnResult.model || RUPHUS_OPENAI_MODEL, feature: 'ruphus-agent-v3', endpoint: '/api/ruphus-agent', usage: turnResult.usage });
    const model = turnResult.model || RUPHUS_OPENAI_MODEL;
    await persistRuphusTrace({ db, uid, event: { provider: 'openai', model, contextHash: context.evidenceHash, requestId: turnResult.requestId, proposalIds: turnResult.proposalIds, feature: 'ruphus-agent-v3', endpoint: '/api/ruphus-agent', toolNames: turnResult.toolNames, trace: { reads: context.trace.reads, toolEvents: context.trace.toolEvents, focusChanges: context.trace.focusChanges.map((item) => ({ from: item.from, to: item.to })), regenerations: context.trace.regenerations.map((item) => ({ triggers: item.triggers, secondFailure: item.secondFailure })) }, totalMs: Date.now() - startedAt, ttffMs: firstFrameAt ? firstFrameAt - startedAt : undefined, retryCount: turnResult.retryCount, ...normalizeTelemetryUsage('openai', model, turnResult.usage), failureCode: turnResult.ok ? undefined : turnResult.code, recovered: false }, retentionRaw: process.env.RUPHUS_AGENT_TRACE_RETENTION_DAYS }).catch(() => {});
    // streamWithAuth uses the shipped terminal usage envelope for retry and
    // completion semantics; transport usage is not a lifecycle frame.
    writeFrame(res, { type: 'usage', usage: turnResult.usage || null });
    res.end();
  } catch (error) {
    if (db && context) await writeActiveSession(db, uid, { protocolVersion: 1, messages: [...(activeSession?.messages || []), { id: `${turnId}-user`, role: 'user', text: context.userText, createdAt: startedAt, turnId }], contextRef: effectiveContextRef, launchContext: context.launchContext, ledger: boundLedger(context.ledger), boundaryIndex: expectedBoundaryIndex, lastActivityAt: Date.now(), launchHintConsumed: context.__ruphusLaunchHintConsumed === true, updatedAt: Date.now() }, { expectedBoundaryIndex }).catch(() => {});
    await persistRuphusTrace({ db, uid, event: { provider: 'openai', model: RUPHUS_OPENAI_MODEL, contextHash: contextRef?.evidenceHash, feature: 'ruphus-agent-v3', endpoint: '/api/ruphus-agent', totalMs: Date.now() - startedAt, failureCode: error.code || 'agent_v3_failed' }, retentionRaw: process.env.RUPHUS_AGENT_TRACE_RETENTION_DAYS }).catch(() => {});
    if (!res.headersSent) return res.status(error.code === 'not_found' ? 404 : 400).json({ error: error.code || 'agent_v3_failed', message: error.message });
    writeFrame(res, { version: 1, protocol: 'ruphus-agent-v3', type: 'turn_failed', turnId, code: error.code || 'agent_v3_failed', message: error.message }); res.end();
  }
}, { rateLimit: RATE_LIMIT });

export { firestoreReaders, writeFrame, RUPHUS_OPENAI_MODEL, readActiveSession, writeActiveSession };
