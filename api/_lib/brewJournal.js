import { FieldValue } from 'firebase-admin/firestore';
import { reviewScale } from '../../src/lib/scale/pourReview.js';
import { buildTimingEvent, mergeTimingEvent, normalizeTimingHistory, timingContextFromRecipe } from '../../src/lib/brewTimingMemory.js';
import { grindLabel, isBrewed, matchingLiftEvent, recipePlan, sameBrewer, validGrind } from '../../src/lib/brewJournal.js';
import { HAND_BREW_SLOT_KEYS, SLOTLESS_DEVICES, slotForRecipe, slotMode } from '../../src/lib/brewSlots.js';

export const validKey = key => typeof key === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(key);
export const journalError = (message, status = 400) => Object.assign(new Error(message), { status });
const missing = () => journalError('This brew is no longer available.', 404);

function checkKeys(beanId, sessionId) {
  if (!validKey(beanId) || !validKey(sessionId)) throw journalError('Choose a saved brew.');
}

// The recipe as it appeared on the timer is a historical record. It never
// authorizes a save to the current recipe or confers attempt provenance.
function frozenPlan(event, recipe) {
  if (recipe && (typeof recipe !== 'object' || Array.isArray(recipe))) throw journalError('The recipe is invalid.');
  if (!recipe) return {};
  const snapshot = JSON.stringify(recipe);
  if (Buffer.byteLength(snapshot) > 120000) throw journalError('This recipe is too large to save.');
  const context = timingContextFromRecipe({ recipe, beanId: event.beanId, mode: event.mode });
  if ((recipe.mode && recipe.mode !== event.mode) || (recipe.isIced && event.mode !== 'iced')
    || (event.sourceId && context.sourceId !== event.sourceId)
    || (recipe.coffeeGrams != null && recipe.coffeeGrams !== event.doseGrams)
    || context.doseGrams !== event.doseGrams || !sameBrewer(context, event)) throw journalError('The timer and recipe do not match.');
  return { plan: recipePlan(recipe), snapshot };
}

// Only send the history list the fields it renders. The graph and immutable
// recipe are loaded for a single session when opened.
export function journalRow(entry) {
  const { beanId, sessionId, device, mode, kalitaSize, v60Variant, doseGrams, createdAt,
    actualElapsedMs, completionKind, attemptId, revisionId, plan, actualGrind, scaleSummary } = entry;
  return { beanId, sessionId, device, mode, kalitaSize, v60Variant, doseGrams, createdAt,
    actualElapsedMs, completionKind, attemptId, revisionId, plan, actualGrind,
    ...(scaleSummary ? { pouredGrams: reviewScale(scaleSummary, doseGrams).finalWaterG } : {}) };
}

export async function recordBrew(db, user, { event: input, recipe, clientVersion, actualGrind }) {
  const event = buildTimingEvent(input);
  if (!event || !Number.isSafeInteger(input.createdAt) || input.createdAt > Date.now() + 86400000
    || event.doseGrams > 500 || event.actualElapsedMs > 86400000
    || !(SLOTLESS_DEVICES.includes(event.device) || HAND_BREW_SLOT_KEYS.includes(slotForRecipe(event)))
    || (event.attemptId && (!validKey(event.attemptId) || event.attemptId !== event.sessionId))
    || !Number.isSafeInteger(event.createdAt) || event.createdAt <= 0
    || Buffer.byteLength(JSON.stringify(event)) > 66000) throw journalError('The brew timing is incomplete.');
  checkKeys(event.beanId, event.sessionId);
  const beanRef = user.collection('beans').doc(event.beanId);
  const journal = user.collection('brewHistory');
  const entryRef = journal.doc(event.sessionId);
  const extra = frozenPlan(event, recipe);
  if (actualGrind != null) {
    if (!validGrind(actualGrind, extra.plan?.grinder)) throw journalError('Choose a valid grinder setting.');
    extra.actualGrind = grindLabel(actualGrind, extra.plan?.grinder);
  }
  return db.runTransaction(async tx => {
    const [bean, saved] = await Promise.all([tx.get(beanRef), tx.get(entryRef)]);
    if (!bean.exists) throw missing();
    if (saved.exists) {
      if (saved.data().beanId !== event.beanId || saved.data().createdAt !== event.createdAt) {
        throw journalError('This brew was already recorded.', 409);
      }
      return { replay: true };
    }
    if (event.attemptId) {
      const attempt = (await tx.get(user.collection('brewAttempts').doc(event.attemptId))).data();
      if (attempt?.id !== event.attemptId || attempt.ownerId !== user.id || attempt.coffeeId !== event.beanId
        || attempt.slotKey !== slotForRecipe(event) || !['timer_started', 'completed', 'tasted'].includes(attempt.status)
        || (attempt.sessionId && attempt.sessionId !== event.sessionId)) throw missing();
    }
    const previous = normalizeTimingHistory(bean.data().handBrewTimingMemory);
    const existing = previous.find(e => e.sessionId === event.sessionId);
    if (existing && existing.beanId !== event.beanId) throw missing();
    const history = mergeTimingEvent(previous, existing || event);
    // Preserve older, timer-only records before the rolling window evicts them.
    const leaving = previous.filter(e => isBrewed(e) && e.beanId === event.beanId && validKey(e.sessionId)
      && !history.some(item => item.sessionId === e.sessionId));
    if (leaving.length) {
      const docs = await tx.getAll(...leaving.map(old => journal.doc(old.sessionId)));
      docs.forEach((doc, i) => { if (!doc.exists) tx.create(doc.ref, leaving[i]); });
    }
    if (isBrewed(existing || event)) tx.create(entryRef, existing || { ...event, ...extra });
    tx.update(beanRef, {
      handBrewTimingMemory: history,
      ...(typeof clientVersion === 'string' ? { clientVersion: clientVersion.slice(0, 32), clientVersionUpdatedAt: FieldValue.serverTimestamp() } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { replay: false };
  });
}

// Earlier versions persisted Ruphus trials separately. Include a completed
// timer even if its elapsed time has fallen out of the bean's rolling cache.
export function completedTrial(uid, attempt) {
  if (attempt?.ownerId !== uid || !validKey(attempt.id) || !validKey(attempt.coffeeId)
    || !['completed', 'tasted'].includes(attempt.status) || !HAND_BREW_SLOT_KEYS.includes(attempt.slotKey)
    || (attempt.sessionId && attempt.sessionId !== attempt.id)) return null;
  const recipe = attempt.snapshot;
  const createdAt = Date.parse(attempt.completedAt);
  if (!Number.isFinite(createdAt) || !recipe || !(recipe.coffeeGrams > 0)) return null;
  const timer = timingContextFromRecipe({ recipe, beanId: attempt.coffeeId, mode: slotMode(attempt.slotKey) });
  if (slotForRecipe(timer) !== attempt.slotKey) return null;
  return { ...timer, createdAt, sessionId: attempt.id, attemptId: attempt.id, completionKind: 'attemptCompleted',
    actualElapsedMs: null, plan: recipePlan(recipe), snapshot: JSON.stringify(recipe) };
}

export async function readBrew(user, beanId, sessionId, tx = null) {
  checkKeys(beanId, sessionId);
  const read = ref => tx ? tx.get(ref) : ref.get();
  const ref = user.collection('brewHistory').doc(sessionId);
  const [bean, stored] = await Promise.all([read(user.collection('beans').doc(beanId)), read(ref)]);
  let event = stored.exists ? stored.data()
    : normalizeTimingHistory(bean.data()?.handBrewTimingMemory).find(e => e.sessionId === sessionId);
  if (bean.exists && (!event || (event.attemptId && !event.snapshot))) {
    const trial = completedTrial(user.id, (await read(user.collection('brewAttempts').doc(sessionId))).data());
    if (trial?.beanId === beanId && trial.sessionId === sessionId) {
      event = event ? { ...trial, ...event } : trial;
    }
  }
  if (!bean.exists || !isBrewed(event) || event.beanId !== beanId || event.sessionId !== sessionId) throw missing();
  return { ref, event, bean: bean.data(), updated: stored.updateTime };
}

// A chat correction and the editor share the same dial validation and
// optimistic check. Neither path writes into the historical recipe.
export function correctedGrind(event, grind, previousGrind, grinder = event.plan?.grinder) {
  if (!validGrind(grind, grinder)) throw journalError('Choose a valid grinder setting.');
  const actualGrind = grindLabel(grind, grinder);
  if ((event.actualGrind ?? null) !== (previousGrind ?? null) && event.actualGrind !== actualGrind) {
    throw journalError('The grind changed. Reopen this brew before editing.', 409);
  }
  return actualGrind;
}

export async function setBrewGrind(db, user, { beanId, sessionId, grind, previousGrind }) {
  return db.runTransaction(async tx => {
    const { ref, event } = await readBrew(user, beanId, sessionId, tx);
    const actualGrind = correctedGrind(event, grind, previousGrind);
    if (actualGrind !== event.actualGrind) tx.set(ref, { ...event, actualGrind });
    return { actualGrind };
  });
}

// Brew history is server-owned. A client cannot remove it while the bean
// exists, even when a bag is archived or a deletion is retried.
export async function purgeDeletedBeanBrews(db, user, beanId) {
  if (!validKey(beanId)) throw missing();
  const bean = user.collection('beans').doc(beanId);
  const rows = user.collection('brewHistory').where('beanId', '==', beanId).limit(100);
  let removed = 0;
  let count;
  do {
    count = await db.runTransaction(async tx => {
      if ((await tx.get(bean)).exists) throw journalError('That coffee is still in your library.', 409);
      const page = await tx.get(rows);
      page.docs.forEach(doc => tx.delete(doc.ref));
      return page.size;
    });
    removed += count;
  } while (count === 100);
  return { removed };
}

// Only needed when the bean's local timing window is full and has no match.
// Keep graphs, recipe snapshots and unrelated doses out of this lookup.
export async function priorLift(user, context) {
  const { beanId, doseGrams, targetMs } = context || {};
  if (!validKey(beanId) || !Number.isFinite(doseGrams) || doseGrams <= 0 || doseGrams > 500
    || !Number.isSafeInteger(targetMs) || targetMs <= 0 || !context.lineage?.profile
    || typeof context.liftSchedule !== 'string' || !context.liftSchedule || context.liftSchedule.length > 512) {
    throw journalError('Choose a timed recipe.');
  }
  const bean = await user.collection('beans').doc(beanId).get();
  if (!bean.exists) throw missing();
  const { docs } = await user.collection('brewHistory')
    .where('beanId', '==', beanId).where('doseGrams', '==', doseGrams).where('targetMs', '==', targetMs)
    .select('beanId', 'sessionId', 'attemptId', 'createdAt', 'device', 'mode', 'kalitaSize', 'v60Variant',
      'configurationKey', 'lineage', 'doseGrams', 'targetMs', 'actualElapsedMs', 'completionKind', 'liftConfirmed',
      'liftSchedule', 'timingRecordVersion', 'sourceId', 'sourceRevision', 'sourceConfiguration', 'clockOrigin',
      'sourceEvents', 'sourceFinishRangeSeconds', 'adaptationId')
    .get();
  const event = matchingLiftEvent(docs.map(doc => doc.data()), context);
  if (!event) return null;
  return { beanId, sessionId: event.sessionId, attemptId: event.attemptId, doseGrams,
    device: event.device, mode: event.mode, v60Variant: event.v60Variant, kalitaSize: event.kalitaSize,
    actualElapsedMs: event.actualElapsedMs, liftConfirmed: event.liftConfirmed === true };
}

export async function listBrews(user, cursor) {
  const journal = user.collection('brewHistory');
  const pageSize = 75;
  let query = journal.orderBy('createdAt', 'desc');
  if (cursor) {
    if (!validKey(cursor)) throw missing();
    const previous = await journal.doc(cursor).get();
    if (!previous.exists) throw missing();
    query = query.startAfter(previous);
  }
  const [{ docs }, attempts] = await Promise.all([
    query.limit(pageSize + 1).get(),
    cursor ? null : user.collection('brewAttempts').where('status', 'in', ['completed', 'tasted']).get(),
  ]);
  const trials = (attempts?.docs || []).map(doc => completedTrial(user.id, doc.data())).filter(Boolean);
  return { entries: [...trials.map(journalRow), ...docs.slice(0, pageSize).map(doc => journalRow(doc.data()))],
    cursor: docs.length > pageSize ? docs[pageSize - 1].id : null };
}
