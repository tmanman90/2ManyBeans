import { brewerName, cupFacts, journalEntries, journalSlot, reviewForBrew } from '../../src/lib/brewJournal.js';
import { completedTrial, journalRow } from './brewJournal.js';
import { currentJar, findDayBrews } from './brewLookup.js';
import { comparisonBefore } from './ruphusBrewEvidence.js';

// "Show my pour-over" opens history. "Show my last pour" needs the
// measurements for that cup, even if a different bean is still open.
const pourQuestion = /\b(?:pour(?![- ]over\b)(?:s|ed|ing)?|lift(?:ed|ing|off)?|pace|flow|reached|halfway|practice|rush(?:ing|ed)?)\b/i;

export function historyRequest(raw) {
  const text = raw.trim().toLowerCase().replace(/^(?:(?:could|can|would) you |please )+/i, '');
  if (pourQuestion.test(text)) return null;
  // In "take me to the manual tasting for this cup", the cup provides
  // context for a different screen. Don't consume the navigation request.
  if (/\b(?:tastings?|reviews?|form|editor|settings|equipment|inventory|archive|details|timer)\b/.test(text)) return null;
  if (/^(?:what|which) was (?!.*\b(?:best|highest[- ]rated|top[- ]rated)\b)/.test(text)
    || /\b(?:grind|time|dose|water|temperature|taste|flavou?r|wrong|using|tasted|changed|different|recommend|versus|compare|rating|review|notes|should|suggest|why|how)\b/.test(text)) return null;
  const repeat = /^(?:recreate|repeat|rebrew|re-brew|make again|make|brew)\b/.test(text);
  if (!repeat && !/^(?:show(?: me)?|open|bring up|pull up|find|take me to|which was|what was)\b/.test(text)) return null;
  if (!/\b(?:cup|brew|brews|one|pour[- ]over|coffee|kalita|v60|switch|wave|aeropress|chemex)\b/.test(text)
      || /\b(?:change|adjust|instead|improve|finer|coarser|stronger|different|tomorrow|new|another|recipe for|week|month)\b/.test(text)) return null;
  // For a read, a dose can narrow the search. A repeat with a dose may
  // instead be asking to resize the recipe, so leave that to the agent.
  const doses = [...text.matchAll(/\b(\d+(?:\.\d+)?)\s*[- ]?\s*(?:g|grams?)\b/g)];
  if (doses.length && (repeat || doses.length !== 1 || /\b(?:recipe|at|to|water)\b/.test(text))) return null;
  const best = /\b(?:best|highest[- ]rated|top[- ]rated)\b/.test(text);
  const when = /\byesterday/.test(text) ? 'yesterday' : /\btoday/.test(text) ? 'today' : null;
  const current = /\b(?:this|that|same) (?:brew|cup|one)\b/.test(text);
  if (!best && !when && !current && !/\b(?:latest|previous|past|last|recent|again)\b/.test(text)) return null;
  const device = /\b(?:kalita|wave)\b/.test(text) ? 'kalita' : /\b(?:v60|switch)\b/.test(text) ? 'v60'
    : text.match(/\b(?:sd1|chemex|aeropress)\b/)?.[0] || (/\bfrench press/.test(text) ? 'french-press' : null);
  return { best, when, repeat, current: current && !best && !when, device, many: /\bbrews\b/.test(text),
    ...(doses.length ? { dose: Number(doses[0][1]) } : {}),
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

// Inherit a cup only for a plain follow-up. Unrecognized words might
// identify a coffee outside the current rotation, including an old bag.
const words = s => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '')
  .toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const pourTerms = new Set((
  'a an and about after again alert at before by did do does am i is it its this that those there these the was were for from to of in on with my me ' +
  'can could you tell show please how when which why what where much many often should long time seconds wait waited between until hit target reached weight settled ' +
  'today yesterday s hot iced v60 switch wave kalita chemex aeropress sd1 french press g gram grams dripper cup cups bean beans coffee brew brews brewed dose ' +
  'first second third fourth last final end off finish finished lift lifted liftoff lifting pace flow pour pours pouring poured practice halfway ' +
  'so too fast faster slow slower rush rushed rushing late early speed pattern usually always habit typical consistently keep comparable including ran'
).split(' '));
const possibleName = w => !pourTerms.has(w) && !/^\d+(?:g|st|nd|rd|th)?$/.test(w);

// A question from ordinary chat can refer to a different day than the
// newest cup. A date match supplies evidence only, never edit authority.
function pourSubject(previous, text) {
  if (typeof text !== 'string') return null;
  const day = /\b(today|yesterday)\b/i;
  const otherIntent = /\b(?:save|edit|update|change|log|instead|compare|versus|tomorrow|recipe|next time|new brew|different)\b/i;
  // A spoken correction can be just the day. Inherit the last question
  // only if the user supplied nothing that might change the cup or task.
  const correction = text.trim().match(/^(?:(?:no|sorry|actually)[,.\s]+)?(?:(?:i meant|it was|i (?:did|brewed|made) (?:it|that|the (?:cup|brew|shot)))\s+)?(today|yesterday)[.!?]*$/i);
  if (correction && previous && pourQuestion.test(previous) && !otherIntent.test(previous)) {
    text = day.test(previous) ? previous.replace(day, correction[1]) : previous + ' ' + correction[1];
  }
  if (otherIntent.test(text)) return null;
  if (!pourQuestion.test(text)) {
    if (previous && /^(?:and |so )?(?:is (?:it|that|this) (?:a )?(?:pattern|habit|typical)|do i (?:usually|always|often) do (?:this|that))[?.!]*$/i.test(text.trim())) return previous;
    return null;
  }
  const sameCup = previous && !day.test(text) && !words(text).some(possibleName) &&
    !/\b(?:jar|latest|recent|other|another|v60|switch|kalita|wave|chemex|aeropress|sd1|french press|hot|iced|\d+\s*(?:g|grams?))\b/i.test(text) &&
    /\b(?:that|it|last pour|those|halfway|practice|how long after|how long until)\b/i.test(text);
  return sameCup ? previous : text;
}

function requestedPour(text, previous) {
  // A short chain of corrections and follow-ups can share the requested
  // day. Other topics and changed brew filters immediately reset it.
  const prior = Array.isArray(previous) ? previous.slice(-3) : [previous];
  return [...prior, text].reduce(pourSubject, null);
}

export function pourDayFilter(text, previous, timeZone) {
  return dayFilter(requestedPour(text, previous), timeZone);
}

function dayFilter(request, timeZone) {
  if (!request || !timeZone) return null;
  const dates = request.match(/\b(today|yesterday)\b/gi);
  if (dates?.length !== 1) return null;
  const jars = [...request.matchAll(/\bjar\s*(?:#|number)?\s*(\d+|one|two|three)\b/gi)];
  const jar = jars[0]?.[1]?.toLowerCase();
  const doses = [...request.matchAll(/\b(\d+(?:\.\d+)?)\s*[- ]?\s*(?:g|grams?)\b/gi)]
    .filter(match => Number(match[1]) <= 60 && !/^\s*(?:of )?water\b/i.test(request.slice(match.index + match[0].length)));
  const size = request.match(/\b(155|185)\b/)?.[1];
  const devices = [/\bswitch\b/i.test(request) ? 'switch' : /\bv60\b/i.test(request) && 'v60',
    /\b(?:kalita|wave)\b/i.test(request) && (size ? 'kalita-' + size : 'kalita'),
    request.match(/\b(sd1|chemex|aeropress|french[- ]press)\b/i)?.[1]?.toLowerCase().replace(' ', '-')].filter(Boolean);
  if (jars.length > 1 || doses.length > 1 || devices.length > 1) return null;
  return { date: dates[0].toLowerCase(), timeZone, brewer: devices[0],
    mode: request.match(/\b(hot|iced)\b/i)?.[1]?.toLowerCase(),
    jar: jar ? ({ one: 1, two: 2, three: 3 }[jar] || Number(jar)) : undefined,
    dose: doses.length ? Number(doses[0][1]) : undefined };
}

// A full name or a distinctive part of a name can resolve a different
// coffee, including one that has left rotation. Preserve ties for the picker.
function coffeeForDay(request, context, matches, requireName = false, jar = null) {
  const terms = words(request);
  const text = ' ' + terms.join(' ') + ' ';
  const identifiers = terms.filter(w => possibleName(w) && (!jar || !['jar','number','one','two','three'].includes(w)));
  const coffees = new Map();
  for (const c of context.rotationSnapshot?.coffees || []) {
    const id = context.__ruphusRefs?.[c.refKey];
    if (id) coffees.set(id, c.name);
  }
  for (const { event, coffee } of matches) coffees.set(event.beanId, coffee);
  const named = new Set();
  const partial = new Set();
  for (const [id, name] of coffees) {
    const tokens = words(name);
    // A shared origin alone cannot match a differently named farm.
    if (!jar && identifiers.some(w => !tokens.includes(w))) continue;
    if (tokens.length && text.includes(' ' + tokens.join(' ') + ' ')) named.add(id);
    else if (tokens.some(w => w.length >= 3 && identifiers.includes(w) && !/^(filter|roast|light|dark|washed|natural|blend|black)$/.test(w))) partial.add(id);
  }
  const ids = named.size ? named : partial;
  // Jar is explicit, so never narrow it using yesterday's chat binding.
  // A conflicting known name needs clarification before quoting a number.
  if (jar) return ids.size && matches.some(m => !ids.has(m.event.beanId)) ? null : matches;
  if (!ids.size && (requireName || identifiers.length)) return null;
  const bound = journalTarget(context).beanId;
  if (!ids.size && bound) ids.add(bound);
  return ids.size ? matches.filter(m => ids.has(m.event.beanId)) : matches;
}

export async function datedPourTurn({ db, uid, userText, context, contextRef, timeZone }) {
  if (contextRef?.surface !== 'direct' || context.selectedBrew) return null;
  const prior = context.conversation?.filter(turn => turn.role === 'user').map(turn => turn.content);
  const request = requestedPour(userText, prior);
  let filter = dayFilter(request, timeZone);
  // A follow-up can name a new coffee without repeating the day. Carry
  // only the date, never the previous coffee, jar, brewer, or dose.
  const switched = !filter && request && !/\b(today|yesterday|jar|latest|recent|other|another)\b/i.test(request)
    && words(request).some(possibleName) && prior?.length;
  if (switched) {
    const last = pourDayFilter(prior.at(-1), prior.slice(0, -1), timeZone);
    if (last) filter = dayFilter(request + ' ' + last.date, timeZone);
  }
  if (!filter) return null;
  try {
    const owner = db.collection('users').doc(uid);
    const { date, matches: all, truncated } = await findDayBrews(owner, filter);
    const matches = coffeeForDay(request, context, all, switched, filter.jar);
    if (!matches) return {
      text: 'I couldn’t identify that coffee for ' + filter.date + '. ' +
        (all.length ? 'Which cup did you mean?' : 'Can you check the date or brewer?'),
      brewMatches: all.slice(0, 3).map(({ event, coffee }) => brewMatch(event, coffee)),
    };
    if (truncated || matches.length > 1) return {
      text: truncated ? 'There are more entries to check. Which brewer and dose did you use?' : 'Which cup did you mean? Tap a brew to check the pours.',
      brewMatches: matches.slice(0, 3).map(({ event, coffee }) => brewMatch(event, coffee)),
    };
    if (!matches.length) {
      const miss = 'I couldn’t find a matching saved timer brew ' + filter.date + '.';
      // A precise request can be off by a day. Offer a card, but never use
      // the other day's measurements until the brewer selects that cup.
      if (filter.date === 'yesterday' && filter.jar && filter.dose && filter.brewer) {
        const today = await findDayBrews(owner, { ...filter, date: 'today' });
        if (!today.truncated && today.matches.length === 1 && coffeeForDay(request, context, today.matches, false, filter.jar)) {
          const [{ event, coffee }] = today.matches;
          return { text: miss + ' I found one today. Tap it if that’s the cup you meant.',
            brewMatches: [brewMatch(event, coffee)] };
        }
      }
      return { text: miss + ' Was it a different day or dose?' };
    }
    const [{ coffee, currentJar, event }] = matches;
    const cup = cupFacts(event);
    context.pourForDay = { date, relativeDay: filter.date, coffee, currentJar, cup };
    if (cup.pourPractice) {
      const comparison = await comparisonBefore(owner, event, cup);
      if (comparison?.paceHistory) context.pourForDay.paceHistory = comparison.paceHistory;
    }
    return null;
  } catch {
    return { text: 'I couldn’t check the brew log for that day. Try opening the cup in Tasting under Brews.' };
  }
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
  if (jar && (beans.length !== 1 || currentJar(beans[0]) !== Number(jar[1]))) {
    return { text: 'I couldn’t match that jar. Which coffee did you mean?' };
  }
  const today = localDate(Date.now(), timeZone);
  const day = request.when === 'yesterday' ? new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10) : today;
  const method = /\b(?:same (?:brewer|method)|this brewer)\b/i.test(userText) && context.methodBinding?.slot;
  const matches = entries.filter(brew =>
    (!method || method === journalSlot(brew)) &&
    (!method || !context.selectedBrew || brewerName(brew) === context.selectedBrew.brewer) &&
    (!request.device || brew.device === request.device) &&
    (request.dose == null || request.dose === brew.doseGrams) &&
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
