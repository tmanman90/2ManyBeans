import { matchingTimingEvents, timingContextFromRecipe } from '../../src/lib/brewTimingMemory.js';
import { brewGrind, brewKey, cupFacts, isBrewed, journalSlot, recipePlan, recipeWithGrind, validGrind } from '../../src/lib/brewJournal.js';
import { normalizeTimingHistory } from '../../src/lib/brewTimingMemory.js';
import { comparePace } from '../../src/lib/scale/pourReview.js';

// Compare the same pour on matching schedules only. Count distinct
// measured brews including this one, skipping interrupted or unknown traces.
function paceHistory(cup, candidates) {
  const cue = cup.pourPractice;
  if (!cue || !cup.planned?.name || !cup.planned?.pours) return null;
  const signature = plan => JSON.stringify([plan.name, plan.pours, plan.liftGuide]);
  const schedule = signature(cup.planned);
  const seen = new Set();
  const recent = [cue.pace];
  for (const { cup: prior, sessionId } of candidates) {
    if (!sessionId || seen.has(sessionId) || prior.brewer !== cup.brewer || prior.doseGrams !== cup.doseGrams ||
      !prior.planned || signature(prior.planned) !== schedule) continue;
    const pace = comparePace(prior.pours?.[cue.pour - 1]?.middleFlowGps, cue.aimGps);
    if (!pace) continue;
    seen.add(sessionId);
    recent.push(pace);
    if (recent.length === 5) break;
  }
  if (recent.length < 3) return null;
  return { pour: cue.pour, samePlanBrewsIncludingThis: recent.length,
    faster: recent.filter(v => v === 'faster').length, slower: recent.filter(v => v === 'slower').length };
}

// Prioritize a like-for-like cup. If the only comparison is a different
// size or variant, show that difference without offering it as the current
// recipe or feeding it to the recipe editor.
export function priorCupComparison(current, rows) {
  const cup = current?.cup;
  if (!cup || !current.completed || !current.coffeeId || !cup.brewer) return null;
  const candidates = rows.filter(row => row.completed && row.coffeeId === current.coffeeId && row.cup?.brewer
    && row.sessionId !== current.sessionId && Date.parse(row.cup.brewedAt) < Date.parse(cup.brewedAt))
    .sort((a, b) => Date.parse(b.cup.brewedAt) - Date.parse(a.cup.brewedAt));
  const prior = candidates.find(row => row.cup.brewer === cup.brewer && row.cup.doseGrams === cup.doseGrams)
    || candidates.find(row => row.cup.brewer === cup.brewer)
    || candidates.find(row => current.slotKey && row.slotKey === current.slotKey)
    || candidates.find(row => current.device && row.device === current.device);
  if (!prior) return null;
  const describe = row => {
    const { brewer, doseGrams, planned, reportedGrind, elapsedSeconds, pouredGrams } = row.cup;
    const dial = brewGrind({ actualGrind: reportedGrind, plan: planned });
    return { brewer, doseGrams, elapsedSeconds, pouredGrams,
      ...(dial ? { dial, grinder: planned?.grinder } : {}),
      ...(planned?.name ? { recipe: planned.name } : {}),
      ...(planned?.waterG ? { recipeWaterG: planned.waterG } : {}),
      ...(row.cup.pours?.length ? { pours: row.cup.pours.length } : {}) };
  };
  const pace = paceHistory(cup, candidates);
  return { current: describe(current), earlier: describe(prior), ...(pace ? { paceHistory: pace } : {}),
    earlierTasting: prior.feedback?.[0]?.slice(0, 240) || null };
}

// The dated chat and the external reader compare the same bounded slice.
// Exclude the selected cup and every later brew, even when asking tomorrow.
export async function comparisonBefore(user, event, cup) {
  const earlier = await user.collection('brewHistory').where('createdAt', '<', event.createdAt)
    .orderBy('createdAt', 'desc').limit(30).get();
  const row = (e, facts) => ({ coffeeId: e.beanId, completed: true, sessionId: e.sessionId, device: e.device, cup: facts });
  return priorCupComparison(row(event, cup), earlier.docs.flatMap(doc => {
    const e = doc.data();
    return e.sessionId === doc.id && e.beanId === event.beanId && isBrewed(e) ? [row(e, cupFacts(e))] : [];
  }));
}

// Keep the timer plan out of the measured values, including when the
// earlier cup happened to use today's suggested setting.
export function cupEvidence(cup, previous) {
  const { planned, pourPractice, ...measured } = cup;
  const observed = { ...measured, pouredGrams: cup.pouredGrams ?? null, reportedGrind: cup.reportedGrind ?? null };
  const result = { observed, ...(planned ? { planAtStart: planned } : {}), ...(pourPractice ? { pourPractice } : {}) };
  if (cup.brewer && cup.brewer === previous?.brewer && Date.parse(cup.brewedAt) > Date.parse(previous.brewedAt)) {
    const both = key => Number.isFinite(cup[key]) && Number.isFinite(previous[key]);
    result.changeFromPreviousCup = {
      elapsedSecondsDelta: both('elapsedSeconds') ? cup.elapsedSeconds - previous.elapsedSeconds : 'unknown',
      pouredGramsDelta: both('pouredGrams') ? +(cup.pouredGrams - previous.pouredGrams).toFixed(1) : 'unknown',
      grind: cup.reportedGrind && previous.reportedGrind
        ? { from: previous.reportedGrind, to: cup.reportedGrind } : 'unknown',
    };
  }
  return result;
}

// Hydrate only this owner's coffee. A real attempt remains the authority for
// the trial. A timer entry may add measurements but cannot fabricate a trial.
export function includeTimerBrews(coffeeId, attempts, journal, memory) {
  const rows = new Map();
  for (const entry of [...normalizeTimingHistory(memory), ...journal]) {
    if (!isBrewed(entry) || entry.beanId !== coffeeId) continue;
    rows.set(brewKey(entry), entry);
  }
  const joined = attempts.map(attempt => {
    const event = rows.get(brewKey({ beanId: coffeeId, sessionId: attempt.sessionId || attempt.id }));
    if (!event || event.attemptId !== attempt.id || journalSlot(event) !== attempt.slotKey) return attempt;
    rows.delete(brewKey(event));
    if (!['completed', 'tasted'].includes(attempt.status)) return attempt;
    return { ...attempt, timer: event };
  });
  for (const event of rows.values()) {
    if (event.attemptId) continue;
    const snapshot = typeof event.snapshot === 'string' ? JSON.parse(event.snapshot) : null;
    const createdAt = new Date(event.createdAt).toISOString();
    joined.push({ id: event.sessionId, coffeeId, slotKey: journalSlot(event), device: event.device, status: 'completed',
      createdAt, completedAt: createdAt, timer: event, snapshot });
  }
  return joined;
}

function journalEvidence(attempt, tastings) {
  const { timer, ...row } = attempt;
  const feedback = tastings.filter(review => review?.beanId === timer.beanId &&
    ((review.brewSessionId || review.cupContext?.brewSessionId) === timer.sessionId ||
      (!review.brewSessionId && !review.cupContext?.brewSessionId && timer.attemptId && review.attemptId === timer.attemptId)))
    .slice(0, 3).map(review => [review.rating > 0 && review.rating + '/5', review.notes, review.aroma, review.firstSip,
      review.acidity, review.sweetness, review.body, review.finish, review.oneWord,
      review.changeTomorrow && 'Next time: ' + review.changeTomorrow].filter(Boolean).join(' · ').slice(0, 600)).filter(Boolean);
  const snapshot = row.snapshot && timer.actualGrind && validGrind(timer.actualGrind, timer.plan?.grinder)
    ? recipeWithGrind(row.snapshot, timer.actualGrind, timer.plan?.grinder, { forSave: false }) : row.snapshot;
  const plan = timer.plan || (row.snapshot && row.snapshot.coffeeGrams === timer.doseGrams ? recipePlan(row.snapshot) : null);
  const cup = cupFacts({ ...timer, plan });
  return { ...row, snapshot, completed: true, dose: timer.doseGrams,
    water: cup.pouredGrams, grind: timer.actualGrind, actualElapsedMs: timer.actualElapsedMs,
    sessionId: timer.sessionId, cup, feedback, notes: feedback.join(' | ') };
}

// Read-time projection only. Attempt.dose binds the saved source for optimistic
// concurrency; snapshot is the recipe executed after a Brew once dose resize.
const finite = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const date = row => Date.parse(row.completedAt || row.createdAt || row.date || '') || 0;
export function projectBrewEvidence(attempts = [], timingMemory = [], tastings = []) {
  timingMemory = Array.isArray(timingMemory) ? timingMemory : [];
  tastings = Array.isArray(tastings) ? tastings : [];
  return attempts.filter(attempt => attempt && typeof attempt === 'object').map(attempt => {
    if (attempt.timer) return journalEvidence(attempt, tastings);
    const recipe = attempt.snapshot && typeof attempt.snapshot === 'object' && !Array.isArray(attempt.snapshot) ? attempt.snapshot : null;
    if (!recipe) return { ...attempt }; // Historical flat records remain descriptive, never executable.
    const dose = recipe.coffeeGrams ?? recipe.userCoffeeGrams ?? recipe.dose;
    const water = recipe.waterGrams ?? recipe.water;
    const timingContext = timingContextFromRecipe({ beanId: attempt.coffeeId, recipe, mode: recipe.mode || (recipe.isIced ? 'iced' : 'hot') });
    // Reuse the timer's source/configuration/clock contract, then require the
    // exact attempt and session. Validate separately so duplicate sessions
    // with conflicting elapsed times remain ambiguous rather than deduped.
    const timing = timingMemory.filter(event =>
      event && attempt.id && event.attemptId === attempt.id
      && (!attempt.sessionId || event.sessionId === attempt.sessionId)
      && (!attempt.revisionId || event.revisionId === attempt.revisionId)
      && event.doseGrams === dose
      && finite(event.actualElapsedMs)
      && matchingTimingEvents([event], timingContext).length === 1);
    // Conflicting measurements are ambiguous: do not pick one by array order.
    const elapsed = timing.length && new Set(timing.map(event => event.actualElapsedMs)).size === 1 ? timing[0].actualElapsedMs : null;
    const feedback = tastings.filter(item => item && attempt.id && item.attemptId === attempt.id)
      .map(item => item.notes || item.note).filter(value => typeof value === 'string').slice(0, 3);
    const completed = attempt.status === 'completed' || attempt.status === 'tasted';
    return { ...attempt, dose, water, grind: recipe.grindSize?.setting ?? recipe.grind,
      temperature: recipe.waterTemp?.celsius ?? recipe.temperature,
      ratio: recipe.ratio, completed,
      actualElapsedMs: completed ? elapsed : null,
      drawdown: completed && elapsed != null ? `measured ${Math.floor(Math.round(elapsed / 1000) / 60)}:${String(Math.round(elapsed / 1000) % 60).padStart(2, '0')}` : null,
      notes: feedback.length ? feedback.join(' | ') : attempt.notes || attempt.note,
      feedback,
    };
  }).sort((a, b) => date(b) - date(a));
}
