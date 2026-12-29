import { brewKey, brewerName, cupFacts, journalSlot, reviewForBrew } from '../../src/lib/brewJournal.js';
import { canonicalHash } from '../../src/lib/ruphus/contracts.js';
import { cupLabels, MAX_CUPS, flightCard } from '../../src/lib/ruphus/tastingFlight.js';
import { readBrew, validKey } from './brewJournal.js';
import { localDate, readBrewJournal } from './ruphusHistory.js';
import { applyRuphusTastingState } from '../ruphus-tasting.js';

const method = brew => brew.device === 'v60' && brew.v60Variant === 'switch' ? 'switch' : brew.device;
const identity = (event, name) => canonicalHash({
  key: brewKey(event), name, brewer: brewerName(event), time: event.createdAt, dose: event.doseGrams,
  grind: event.actualGrind || null, plan: event.plan || null, attempt: event.attemptId || null,
});

// The model never selects a journal entry. The owner picks from this fixed
// list, in cup order. Even a perfect match is shown before it is attached.
export async function brewChoices(input, draft, { recent = false, methods = [], beanId, day } = {}) {
  const { beans, entries, reviews } = await readBrewJournal(input, beanId);
  const names = new Map(beans.map(bean => [bean.id, String(bean.name || 'Coffee').slice(0, 140)]));
  const eligible = entries.filter(brew => validKey(brew.beanId) && validKey(brew.sessionId)
    && Number.isFinite(brew.createdAt) && (!day || localDate(brew.createdAt, input.timeZone) === day));
  const requested = draft.cups.length;
  const proposed = methods.length ? methods.map(key => eligible.find(brew => method(brew) === key))
    : recent ? eligible.slice(0, requested) : [];
  const complete = requested && proposed.length === requested && proposed.every(Boolean)
    && new Set(proposed.map(brewKey)).size === requested;
  const shortlist = [...new Set([...(complete ? proposed : []), ...eligible])].slice(0, 12);
  const choices = shortlist.map(brew => ({
    beanId: brew.beanId, sessionId: brew.sessionId, at: brew.createdAt, name: names.get(brew.beanId),
    brewer: brewerName(brew), dose: brew.doseGrams, stamp: identity(brew, names.get(brew.beanId)),
    reviewed: !!reviewForBrew(brew, reviews),
  }));
  return { ...draft, choices, phase: 'choose',
    proposed: complete && !choices.slice(0, requested).some(c => c.reviewed) ? proposed.map((_, i) => i + 1) : [] };
}

export async function matchBrews(owner, draft, order) {
  if (!order.length || order.length > MAX_CUPS || new Set(order).size !== order.length
    || (draft.cups.length && order.length !== draft.cups.length)) return null;
  const choices = order.map(index => draft.choices[index - 1]);
  if (choices.some(c => !c || c.reviewed)) return null;
  const cups = await Promise.all(choices.map(async (choice, index) => {
    const { beanId, sessionId, stamp, name } = choice;
    const { event, bean } = await readBrew(owner, beanId, sessionId);
    if (identity(event, String(bean.name || 'Coffee').slice(0, 140)) !== stamp) return null;
    return { ...draft.cups[index], label: cupLabels[index], name, beanId,
      link: { sessionId, stamp, at: event.createdAt, facts: cupFacts(event) } };
  }));
  return cups.every(Boolean) ? cups : null;
}

// A cup with neither a rating nor a note would create an empty review.
export const readyCup = cup => Boolean(cup.rating || (cup.skipped && cup.notes?.trim()));

// A receipt is a snapshot, not a second copy of the review. Read the
// journal again so edits in Tasting are reflected in the next conversation.
export async function recallFlight({ db, uid, userText, previousTurn, timeZone, now = Date.now() }) {
  const last = previousTurn?.flight;
  const aboutCups = /\b(?:these|those|cups?|them|one|coffees|tasting|takeaway|palate|flight|winner|won|favou?rite|prefer|like best)\b/i.test(userText)
    || /\b[A-F]\b/.test(userText);
  const here = last?.phase === 'saved' && aboutCups
    && /\b(?:which|winner|won|favou?rite|prefer|compare|rank|better|like best|how did|what did|remind me|why|takeaway|palate|explain|different|difference|what do(?:es)?|what can (?:i|we) learn)\b/i.test(userText);
  const explicit = /\b(?:last|previous|yesterday['’]?s?|latest|recent|saved|earlier|today['’]?s?)\b.*\b(?:flight|cupping|comparative tasting|comparison|side.by.side)\b|\b(?:flight|cupping|comparison)\b.*\b(?:yesterday|earlier|last night|did i|did we|we did)\b/i.test(userText);
  if ((!here && !explicit) || /\b(?:log|change|update|save|edit|delete|recreate|recipe|new flight|new tasting)\b/i.test(userText)) return null;
  const tastings = db.collection('users').doc(uid).collection('tastings');
  const previous = !explicit && here && last.cups?.[0]?.id;
  let group;
  if (previous && /^review_[a-f0-9]{16}$/.test(previous)) {
    group = (await tastings.doc(previous).get()).data()?.flight?.id;
  } else {
    const all = await tastings.where('reviewType', '==', 'flight').select('createdAt', 'flight').get();
    const today = localDate(now, timeZone);
    const date = /\byesterday/i.test(userText) ? new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
      : /\btoday/i.test(userText) ? today : null;
    const venue = userText.match(/\b(?:glitch|mameya|leaves|philocoffea)\b/i)?.[0]?.toLowerCase();
    const entries = all.docs.map(d => d.data()).filter(r => r.flight && Number.isFinite(Date.parse(r.createdAt))
      && (!date || date === localDate(Date.parse(r.createdAt), timeZone))
      && (!venue || String(r.flight.venue || '').toLowerCase().includes(venue))
      && (!/\bhome\b/i.test(userText) || r.flight.kind === 'home')
      && (!/\b(?:caf[eé]|cupping)\b/i.test(userText) || r.flight.kind === 'cafe'));
    group = entries.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]?.flight?.id;
  }
  if (!validKey(group)) return { text: 'I couldn’t find that saved tasting. Open Tasting and choose Reviews to check your journal.' };
  const records = await tastings.where('flight.id', '==', group).limit(MAX_CUPS + 1).get();
  const rows = records.docs.map(doc => ({ ...doc.data(), id: doc.id }))
    .sort((a, b) => String(a.flight.label).localeCompare(String(b.flight.label)));
  if (!rows.length || rows.length > MAX_CUPS || rows.some((t, i) => t.flight.count !== rows.length
    || t.flight.label !== cupLabels[i] || !/^review_[a-f0-9]{16}$/.test(t.id))) {
    return { text: 'That tasting is incomplete. I won’t rank it from partial reviews. You can find the remaining cups in Tasting under Reviews.' };
  }
  const { kind, venue } = rows[0].flight;
  const flight = flightCard({ phase: 'saved', kind, venue, showNotes: true,
    cups: rows.map(r => ({ ...r.flight, id: r.id, linked: !!r.beanId, notes: r.notes, rating: r.rating })) });
  const best = Math.max(...flight.cups.map(c => c.rating || 0));
  const top = flight.cups.filter(c => c.rating === best).map(c => c.label + (c.brewer || c.name ? ' (' + (c.brewer || c.name) + ')' : ''));
  const text = !best ? 'You saved notes without ratings.' : flight.cups.length === 1 ? 'You rated it ' + best + '/5.'
    : flight.cups.some(c => !c.rating) ? 'You left some cups unrated. Here are the scores and notes you saved.'
      : top.length > 1 ? 'You tied ' + top.join(' and ') + ' at ' + best + '/5.'
        : 'Your highest rating was ' + best + '/5 for ' + top[0] + '.';
  return { text, flight };
}

// Preflight every write inside one transaction, including the trial updates.
// A stale or already-reviewed cup must leave ALL the other cups untouched.
export async function saveFlight(tx, owner, draft, now) {
  const at = new Date(now).toISOString();
  if (!draft.cups.length || !draft.cups.every(readyCup)) return { error: 'Give each cup a rating or a tasting note first.' };
  const writes = [];
  const ids = new Set();
  const reviews = new Map();
  for (const cup of draft.cups) {
    const { label, link, beanId, rating, notes, name } = cup;
    const stale = { error: 'Cup ' + label + ' changed. Check the brew matches again.' };
    let event = null;
    if (link) {
      const found = await readBrew(owner, beanId, link.sessionId, tx).catch(error => {
        if (error.status === 404) return null;
        throw error;
      });
      if (!found || identity(found.event, String(found.bean.name || 'Coffee').slice(0, 140)) !== link.stamp) return stale;
      event = found.event;
      if (!reviews.has(beanId)) {
        const rows = await tx.get(owner.collection('tastings').where('beanId', '==', beanId));
        reviews.set(beanId, rows.docs.map(doc => doc.data()));
      }
      if (reviewForBrew(event, reviews.get(beanId))) return { error: 'Cup ' + label + ' already has a review. Choose its replacement or edit the existing review.' };
    } else if (beanId) {
      const bean = (await tx.get(owner.collection('beans').doc(beanId))).data();
      if (!bean || bean.name !== name) return stale;
    }
    const key = event ? brewKey(event) : draft.id + '_' + label;
    const tastingId = 'review_' + canonicalHash({ key }).slice(0, 32);
    const ref = owner.collection('tastings').doc(tastingId);
    if (ids.has(tastingId) || (await tx.get(ref)).exists) return { error: 'That cup already has a review.' };
    ids.add(tastingId);
    const slot = event && journalSlot(event);
    const session = event ? { brewSessionId: event.sessionId } : {};
    let tasting = {
      beanId: beanId || null, ...session, date: event ? localDate(event.createdAt, draft.timeZone) : draft.date,
      cupContext: { version: 1, method: slot || 'unknown', ...session },
      source: 'ruphus_chat', reviewType: 'flight', createdAt: at, updatedAt: at,
      flight: { id: draft.id, kind: draft.kind, label, count: draft.cups.length, name: name || '',
        venue: draft.venue || '', brewer: event ? brewerName(event) : (cup.brewer || ''), blind: !!draft.wasBlind },
      ...(notes ? { notes } : {}), ...(rating ? { rating } : {}),
    };
    if (event?.attemptId) {
      const attemptRef = owner.collection('brewAttempts').doc(event.attemptId);
      const attempt = (await tx.get(attemptRef)).data();
      if (attempt?.ownerId !== owner.id || attempt.coffeeId !== beanId || attempt.id !== event.attemptId
        || attempt.slotKey !== slot || attempt.status !== 'completed' || (attempt.sessionId || attempt.id) !== event.sessionId) return stale;
      const change = applyRuphusTastingState({ attempt, tastingId, coffeeId: beanId, sensory: tasting, now: at });
      tasting = change.tasting;
      writes.push(() => tx.update(attemptRef, change.attempt));
    }
    writes.push(() => tx.create(ref, tasting));
  }
  writes.forEach(write => write());
  return { ids: [...ids] };
}
