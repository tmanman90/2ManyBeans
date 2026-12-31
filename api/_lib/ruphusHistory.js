import { brewerName, journalEntries, journalSlot, reviewForBrew } from '../../src/lib/brewJournal.js';
import { completedTrial, journalRow } from './brewJournal.js';

export function historyRequest(raw) {
  const text = raw.trim().toLowerCase().replace(/^(?:(?:could|can|would) you |please )+/i, '');
  // In "take me to the manual tasting for this cup", the cup provides
  // context for a different screen. Don't consume the navigation request.
  if (/\b(?:tastings?|reviews?|form|editor|settings|equipment|inventory|archive|details|timer)\b/.test(text)) return null;
  if (/^(?:what|which) was (?!.*\b(?:best|highest[- ]rated|top[- ]rated)\b)/.test(text)
    || /\b(?:grind|time|dose|water|temperature|taste|flavou?r|wrong|using|tasted|changed|different|recommend|versus|compare|rating|review|notes|should|suggest|why|how)\b/.test(text)) return null;
  const repeat = /^(?:recreate|repeat|rebrew|re-brew|make again|make|brew)\b/.test(text);
  if (!repeat && !/^(?:show(?: me)?|open|bring up|pull up|find|take me to|which was|what was)\b/.test(text)) return null;
  if (!/\b(?:cup|brew|brews|one|pour over|coffee|kalita|v60|switch|wave|aeropress|chemex)\b/.test(text)
      || /\b(?:change|adjust|instead|improve|finer|coarser|stronger|different|tomorrow|new|another|recipe for|week|month)\b|\d+\s*(?:g|grams)\b/.test(text)) return null;
  const best = /\b(?:best|highest[- ]rated|top[- ]rated)\b/.test(text);
  const when = /\byesterday/.test(text) ? 'yesterday' : /\btoday/.test(text) ? 'today' : null;
  const current = /\b(?:this|that|same) (?:brew|cup|one)\b/.test(text);
  if (!best && !when && !current && !/\b(?:latest|previous|past|last|recent|again)\b/.test(text)) return null;
  const device = /\b(?:kalita|wave)\b/.test(text) ? 'kalita' : /\b(?:v60|switch)\b/.test(text) ? 'v60'
    : text.match(/\b(?:sd1|chemex|aeropress)\b/)?.[0] || (/\bfrench press/.test(text) ? 'french-press' : null);
  return { best, when, repeat, current: current && !best && !when, device, many: /\bbrews\b/.test(text),
    variant: /\bswitch\b/.test(text) ? 'switch' : /\bclassic\b/.test(text) ? 'classic' : null,
    size: text.match(/\b(155|185)\b/)?.[1], mode: text.match(/\b(hot|iced)\b/)?.[1] };
}

export function localDate(instant, timeZone) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant); }
  catch { return new Date(instant).toISOString().slice(0, 10); }
}

export function journalTarget(context) {
  const binding = context.turnBinding;
  const target = binding?.status === 'locked' ? binding.coffeeRef : context.launchCoffeeId;
  return { target, beanId: binding?.status === 'ambiguous' ? null : context.__ruphusRefs?.[target] || null };
}

export function brewMatch(brew, name, rating = 0, repeat = false) {
  return {
    beanId: brew.beanId, sessionId: brew.sessionId, name,
    brewer: brewerName(brew), date: brew.createdAt, dose: brew.doseGrams, rating,
    grind: brew.actualGrind || null, repeat,
    ...(!brew.actualGrind && brew.plan?.grind ? { recipeGrind: brew.plan.grind } : {}),
  };
}

// Tasting and history share the journal, including Switch brews made before
// the user returned to a Classic recipe in the same V60 slot.
export async function readBrewJournal({ db, uid }, beanId) {
  const owner = db.collection('users').doc(uid);
  const scope = (collection, field = 'beanId') => beanId
    ? owner.collection(collection).where(field, '==', beanId) : owner.collection(collection);
  const [beanDocs, records, trials, notes] = await Promise.all([
    beanId ? owner.collection('beans').doc(beanId).get().then(doc => [doc]) : owner.collection('beans').select('name', 'jarSlot', 'status', 'handBrewTimingMemory').get().then(snap => snap.docs),
    scope('brewHistory').select('beanId', 'sessionId', 'createdAt', 'mode', 'device', 'v60Variant', 'kalitaSize',
      'doseGrams', 'completionKind', 'actualGrind', 'attemptId', 'plan').get(),
    scope('brewAttempts', 'coffeeId').get(),
    scope('tastings').select('beanId', 'attemptId', 'brewSessionId', 'cupContext', 'rating').get(),
  ]);
  const beans = beanDocs.filter(doc => doc.exists).map(doc => ({ ...doc.data(), id: doc.id }));
  const rows = [...trials.docs.map(doc => completedTrial(uid, doc.data())).filter(Boolean).map(journalRow), ...records.docs.map(doc => doc.data())];
  const reviews = notes.docs.map(doc => doc.data());
  return { beans, reviews, entries: journalEntries(beans, rows) };
}

// Look up the exact owner's brews. No model-generated document IDs, and no
// recipe substitution when a review is attached to an older version.
export async function historyTurn({ db, uid, userText, context, contextRef, timeZone }) {
  const request = historyRequest(userText);
  if (!request) return null;
  const { beanId } = journalTarget(context);
  const jar = userText.match(/\bjar\s*#?\s*(\d+)\b/i);
  if (!beanId && (context.turnBinding?.status === 'ambiguous' || /\b(?:jar|this bean|this coffee|for|of)\b/i.test(userText))) {
    return { text: 'Which coffee should I look up? Tell me the jar or bean name.' };
  }
  const { beans, reviews, entries } = await readBrewJournal({ db, uid }, beanId);
  if (jar && (beans.length !== 1 || Number(beans[0].jarSlot) !== Number(jar[1]))) {
    return { text: 'I couldn’t match that jar. Which coffee did you mean?' };
  }
  const today = localDate(Date.now(), timeZone);
  const day = request.when === 'yesterday' ? new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10) : today;
  const method = /\b(?:same (?:brewer|method)|this brewer)\b/i.test(userText) && context.methodBinding?.slot;
  const matches = entries.filter(brew =>
    (!method || method === journalSlot(brew)) &&
    (!method || !context.selectedBrew || brewerName(brew) === context.selectedBrew.brewer) &&
    (!request.device || brew.device === request.device) &&
    (!request.mode || brew.mode === request.mode) &&
    (!request.variant || brew.v60Variant === request.variant) &&
    (!request.size || String(brew.kalitaSize) === request.size) &&
    (!request.when || localDate(brew.createdAt, timeZone) === day) &&
    (!request.current || (context.selectedBrew && contextRef.launchItem?.ref === brew.sessionId))
  ).map(brew => ({ brew, rating: Number(reviewForBrew(brew, reviews)?.rating) || 0 }));
  if (!matches.length) return { text: 'I couldn’t find a matching brew. You can check your history in Tasting under Brews.' };
  const top = Math.max(...matches.map(m => m.rating));
  if (request.best && !top) return { text: 'None of those brews has a rating yet. Would you like to see the latest one?' };
  const candidates = request.best ? matches.filter(m => m.rating === top) : matches;
  const count = request.best || request.many || request.when ? 3 : 1;
  const brewMatches = candidates.slice(0, count).map(({ brew, rating }) =>
    brewMatch(brew, beans.find(b => b.id === brew.beanId).name, rating, request.repeat));
  const introduction = request.best ? (candidates.length > 1 ? 'Your highest rating was ' + top + '/5. These cups tied.' : 'You rated this cup ' + top + '/5.')
    : brewMatches.length === 1 ? 'I found this brew.' : 'Here are the matching brews.';
  return { text: introduction + (request.repeat ? ' Open the brew and tap Brew again to use its saved settings.' : ''), brewMatches };
}
