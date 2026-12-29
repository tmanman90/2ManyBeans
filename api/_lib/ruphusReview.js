import { canonicalHash, createLifecycleFrame } from '../../src/lib/ruphus/contracts.js';
import { grindLabel, brewKey, journalSlot, reviewForBrew, validGrind } from '../../src/lib/brewJournal.js';
import { correctedGrind, readBrew, validKey } from './brewJournal.js';
import { historyTurn, journalTarget, localDate } from './ruphusHistory.js';
import { applyRuphusTastingState } from '../ruphus-tasting.js';
import { isGrindOnly, reportedGrind } from './ruphusJournalIntent.js';
import { sameBrewRequest } from './ruphusJournalTarget.js';
import { ratingIn } from './ruphusRating.js';

const steps = [
  ['aroma', 'What did you smell before the first sip?'],
  ['firstSip', 'What stood out on that first sip?'],
  ['acidity', 'How did the acidity feel, especially as the cup cooled?'],
  ['sweetness', 'Did you notice sweetness? What did it remind you of?'],
  ['body', 'What was the texture like?'],
  ['finish', 'What lingered after you swallowed?'],
  ['changeTomorrow', 'What would you keep or change next time?'],
  ['rating', 'How would you rate this cup out of 5 beans? Half beans count too. You can also say “skip”.'],
];
const stop = /^(?:please )?(?:cancel|stop|forget it|never ?mind|not now|no thanks|discard|don['’]?t (?:save|log)|do not (?:save|log))(?: (?:it|this|that|the review|this review|the draft|this one))?(?: please)?[. !]*$/i;
const skip = /^(?:skip|pass|next|not sure|no rating|don['’]?t know)[. !]*$/i;
const finish = /^(?:save|log|finish|done)(?: (?:it|that|now|this|review|my review|the review))?[. !]*$/i;
const shortPrompt = 'What should I log about this cup? A few words are enough. A rating out of 5 is optional.';
const fullHint = 'Say “skip” for any question, “save now” to finish early, or “cancel” to discard.';
const promptBean = 'Which coffee is this for? You can tell me the jar number or the bean name.';

// An explicit request opens the review flow. Recipe saves, advice, negation
// and questions about the feature are never instructions to write a review.
export function reviewRequest(raw) {
  const text = String(raw || '').trim();
  if (isGrindOnly(text)) return null;
  if (/\b(?:don['’]?t|do not|never|not yet|without|before you|if (?:you|i)|how (?:do|can|would|should) (?:i|we|you)|should (?:i|we))\b/i.test(text)) return null;
  if (/\b(?:example|hypothetical|instead of logging|test message)\b/i.test(text)) return null;
  const trailing = text.match(/^([^?]+?)[.!]\s+(?:(?:can|could|would) (?:you|u) |please )?(?:log|save|record|add) (?:this|that|it)(?: as (?:a |my )?(?:(?:quick|short) )?(?:review|tasting))?(?: please)?[.?!]*$/i);
  if (trailing && !/\b(?:recipe|profile|setting|inventory|purchase|remind|password)\b/i.test(trailing[1])) {
    return { mode: 'short', previous: false, remainder: trailing[1].trim() };
  }
  const simple = text.replace(/^(?:(?:ok(?:ay)?|yes|yeah|sure|hey ruphus)[, ]+)?(?:(?:can|could|would|will) (?:you|u|we) |let['’]?s |i(?:['’]d| would) like (?:you )?to |i want (?:you )?to )?(?:please )?/i, '').replace(/^(log|record)\s*:\s*/i, '$1 this. ');
  const command = simple.match(/^(?:(?:log|record|write down|jot down|save|create|add|start|take|do|give me|walk me through)\s+)?(?:(?:a|an|my|this|that|the|it|these)(?:\s+as)?\s+)*(?:(quick|short|full|detailed|complete|in[- ]depth)\s+)?(?:tasting(?: notes?| review)?|review|journal entry|cup notes?)\b[:.,!?\s-]*/i);
  const log = simple.match(/^(?:log|record|write down|jot down)\s+(?:(?:this|that|it|my)(?: (?:one|cup|coffee|brew|feedback|notes?))?\b[:.,!?\s-]*)?/i);
  const journal = simple.match(/^(?:save|add|put|write|log) (?:it|this|that|these notes|this cup|this brew|this feedback) (?:to|in|into) (?:my |the )?(?:journal|tasting log|reviews?)\b[:.,!?\s-]*/i);
  const prefix = journal || command || log;
  if (!prefix || /^(?:review|tasting|my review|my tasting|the review|this review|that review)\b/i.test(simple)) return null;
  if (prefix === log && !/^(?:log|record|write down|jot down)\s+(?:(?:this|that|it|my|the|a)(?:\s+(?:last|latest))?\s*(?:one|cup|brew|coffee|notes?|feedback)?\b|jar\s*#?\d+|(?:last|latest) (?:brew|cup))\s*(?:[.:,!?-]|\s|$)/i.test(simple)) return null;
  if (/^(?:log|record|save|add|start|create|take|do)\s+(?:(?:this|that|a|my|the)\s+)?(?:video|image|photo|purchase|account|bag|dose|water|recipe|profile|settings?|coffee beans|appointment|workout|reminder|into|in|out)\b/i.test(simple)) return null;
  let remainder = simple.slice(prefix[0].length).trim();
  if (/^(?:as )?(?:my |a |the |this |that )?(?:recipe|dose|bag|inventory|settings?|timer|profile|subscription|grinder|order|reminder)\b/i.test(remainder)) return null;
  const recent = remainder.match(/^(?:for\s+)?(?:(?:the|my)\s+)?(last|latest|yesterday['’]s|today['’]s)\s+(?:cup|brew)\b[:.,!?\s-]*/i);
  if (recent) remainder = remainder.slice(recent[0].length).trim();
  if (/^(?:a |the |my )?(?:video|picture|song|game|test|run|appointment|payment|call|message|idea|workout|weight|purchase|bag|playlist|password|invoice|file|to do)\b/i.test(remainder)) return null;
  if (/^(?:in|into|to|as|on) (?:the |my |a )?(?:journal|tasting log|reviews?|notes)\b/i.test(remainder)) {
    remainder = remainder.replace(/^(?:in|into|to|as|on) (?:the |my |a )?(?:journal|tasting log|reviews?|notes)\b[:.,!?\s-]*/i, '');
  }
  if (/\b(?:recipe|profile|instead|changes?|settings?|inventory|purchase|new bag|workout|password|sign in)\b/i.test(remainder)
    && !/\b(?:used|ground|grind|rating|out of|taste[ds]?|sweet|flat|sour|bitter|body|aroma|finish)\b/i.test(remainder)) return null;
  if (/^(?:how|what|why|where|when|which|whether|can|should|in|out)\b/i.test(remainder) || /[?]$/.test(remainder) && !/^for\b/i.test(remainder)) return null;
  const previous = /^(?:log|record|write down|save|add|put|jot down) (?:that|these|it|this feedback|those notes)/i.test(simple);
  const mode = /^(?:full|detailed|complete|in[- ]depth)$/i.test(command?.[1] || '') ? 'full' : 'short';
  return { mode, previous, remainder, ...(recent ? { recent: recent[1] } : {}) };
}

const names = { aroma: 'aroma', 'first sip': 'firstSip', acidity: 'acidity', sweetness: 'sweetness', body: 'body',
  finish: 'finish', aftertaste: 'finish', 'next time': 'changeTomorrow', 'change tomorrow': 'changeTomorrow', notes: 'notes', rating: 'rating' };

export function sensoryFromText(text, pending = null) {
  const value = text.trim();
  const rating = ratingIn(value, pending === 'rating');
  const grind = reportedGrind(value);
  const parts = [...value.matchAll(/(?:^|[,;.\n]\s*|\s+)(aroma|first sip|acidity|sweetness|body|finish|aftertaste|next time|change tomorrow|notes|rating)\s*[:=]\s*/gi)];
  const fields = {};
  if (rating) fields.rating = rating.value;
  if (grind) fields.grind = grind;
  for (const [idx, match] of parts.entries()) {
    const name = names[match[1].toLowerCase()];
    let part = value.slice(match.index + match[0].length, parts[idx + 1]?.index ?? value.length).trim();
    // A separate grind sentence after "Aroma: jasmine." belongs to the
    // brew. Preserve anything that also describes taste or a future change.
    if (grind && name !== 'notes' && name !== 'changeTomorrow') {
      part = part.replace(/\s+(?:i )?used (?:a )?\d+(?:[.,]\d+){0,2}(?: on (?:my |the )?ode| instead of \d+(?:[.,]\d+)?)?[.!]?$/i, '');
    }
    if (name !== 'rating' && part) fields[name] = part;
  }
  const rest = value.slice(0, parts[0]?.index ?? value.length).replace(rating?.token || '\0', '').trim()
    .replace(/^(?:for )?(?:this|that|my|the) (?:cup|coffee|brew|one|bean)\b[.,: ]*/i, '')
    .replace(/^(?:please|now|thanks|for me)\b/i, '').replace(/^[\s.,!?-]+|[\s,]+$/g, '').replace(/([.,!?])\s*[.,]/g, '$1');
  if (rest && pending !== 'rating') fields[pending || 'notes'] = rest;
  return fields;
}

const nonEmpty = data => Object.keys(data).some(key => key !== 'grind');
const reply = (text, extra = {}) => ({ text, ...extra });

// A single short-lived draft per owner, bound to the chat, previous turn,
// bean and (where available) the immutable brew. Never replay another reply.
export async function reviewTurn({ db, uid, context, contextRef, userText, turnId, replyTo, timeZone,
  conversation = [], previousTurn, canWrite = false, now = Date.now() }) {
  const text = userText.trim();
  const request = reviewRequest(text);
  if (!request && !replyTo) return null;
  const thread = contextRef?.sessionId;
  if (!thread || !validKey(thread) || !validKey(turnId)) return request ? reply('Open this cup from Brews to log a review.') : null;
  const user = db.collection('users').doc(uid);
  const state = user.collection('reviewThreads').doc('current');
  const identity = canonicalHash({ turnId, thread, text });
  const selected = context.selectedBrew && contextRef.surface === 'brew_summary' ? contextRef.launchItem?.ref : null;
  const { beanId, target } = journalTarget(context);
  const priorBean = context.trace?.focusChanges?.some(change =>
    change.source === 'turn_binding' && change.from === target && change.to === target);
  const recent = request?.recent && beanId && !selected
    ? await historyTurn({ db, uid, context, contextRef, timeZone, userText: 'Show me my ' + request.recent + ' brew' }) : null;
  // "Log that one" after a lookup should review the result, even if a
  // newer cup exists. Only use the immediately preceding server response.
  const referencesResult = request && !request.recent && !selected && previousTurn?.matches?.length
    && /\b(?:this|that) (?:one|cup|brew)\b/i.test(text);
  const matches = referencesResult ? previousTurn.matches : recent?.brewMatches;
  const match = matches?.length === 1 ? matches[0] : null;
  return db.runTransaction(async tx => {
    const previous = (await tx.get(state)).data();
    if (canWrite && previous?.identity === identity) return previous.result;
    const draft = previous?.thread === thread && previous.turnId === replyTo && previous.until > now ? previous.draft : null;
    if (!request && !draft) return null;
    if (!canWrite) return reply('I can help you taste it here. To save a review, use Tasting.');
    const respond = (result, next = null) => {
      tx.set(state, { thread, identity, turnId, until: now + 45 * 60 * 1000, draft: next, result });
      return result;
    };
    if (request?.recent && (selected || recent?.brewMatches?.length !== 1)) {
      return respond(reply('Open the cup you mean in Tasting under Brews. I left the review unsaved.'));
    }
    if (referencesResult && (!match || context.turnBinding?.status === 'ambiguous' || beanId && beanId !== match.beanId)) {
      return respond(reply('Which cup should I review? Open the brew you mean and tap Chat with Ruphus.', { brewMatches: matches }));
    }
    if (stop.test(text)) return respond(reply('I discarded the draft.'));
    if (draft && !request && !finish.test(text) && (/\b(?:don['’]?t (?:save|log)|do not (?:save|log)|cancel (?:my |the )?review)\b/i.test(text)
      || /^(?:hello|hi|help|hey|wait|stop|save|log|add|record|start|delete|remove|forget)\b/i.test(text) || /\?$/.test(text) || /^(?:change|open|brew|show|tell|give me|make|switch|explain|save the recipe)\b/i.test(text))) return null;
    if (text.length > 2400) return respond(reply('That note is long. Can you keep it under 2,400 characters?'), draft);
    if (contextRef.surface === 'brew_summary' && (!selected || beanId !== contextRef.coffeeRef)) {
      return respond(reply('Which cup did you mean? Open it in Tasting under Brews so I can attach the right review.'));
    }
    let next = !request || (draft && finish.test(text)) ? { ...draft } : {
      beanId: beanId || match?.beanId || null, sessionId: selected || match?.sessionId || null, mode: request.mode, fields: {}, pending: null,
      grindAtStart: (selected ? context.selectedBrew.reportedGrind : match?.grind) || null,
      slot: context.methodBinding?.slot || null, skipped: [], start: turnId,
    };
    if (next.beanId && beanId && next.beanId !== beanId || (contextRef.surface === 'brew_summary' && next.sessionId !== selected)) {
      return respond(reply('That looks like a different cup. I left the review unsaved. Open the brew you want to review.'));
    }
    if (next.pending === 'bean') {
      if (!beanId) return respond(reply(promptBean), next);
      next.beanId = beanId;
      next.pending = null;
    } else if (request && !(draft && finish.test(text))) {
      const named = context.rotationSnapshot?.coffees?.find(c => c.refKey === target);
      let note = request.remainder.replace(/^(?:for |on )?(?:my )?jar\s*#?\s*\d+\b[:.,!?\s-]*/i, '');
      if (named?.name && note.toLowerCase().replace(/^(?:for|on) /, '').startsWith(named.name.toLowerCase())) {
        note = note.slice(note.toLowerCase().indexOf(named.name.toLowerCase()) + named.name.length).replace(/^[:.,!?\s-]*/, '');
      }
      const prior = [...conversation].reverse().find(m => m.role === 'user')?.content;
      if (!note && request.previous && typeof prior === 'string' && (selected || (beanId && priorBean && !/\bjar\s*#?\s*\d+/i.test(prior))) && !reviewRequest(prior)
        && !/[?]/.test(prior) && /\b(?:tast\w+|swe\w+|flat|thin|acidity|acidic|aftertaste|finish|flavou?r|chocolate|sour|fruity|bright|rounded?|bitter|dry|smooth)\b/i.test(prior)) note = prior;
      next.fields = sensoryFromText(note);
    } else if (!finish.test(text)) {
      if (skip.test(text)) next.skipped = [...next.skipped, next.pending];
      else {
        const answers = sensoryFromText(text, next.pending);
        if (next.pending === 'rating' && !answers.rating) return respond(reply('Give me a rating from 1 to 5 or say “skip”.', { askRating: true }), next);
        next.fields = { ...next.fields, ...answers };
      }
    }
    if (!next.beanId) return respond(reply(promptBean), { ...next, pending: 'bean' });
    const bean = (await tx.get(user.collection('beans').doc(next.beanId))).data();
    if (!bean) return respond(reply('That coffee is no longer available.'));
    const jar = text.match(/\bjar\s*#?\s*(\d+)\b/i);
    if (jar && Number(jar[1]) !== Number(bean.jarSlot)) return respond(reply(promptBean));
    const cup = next.sessionId ? await readBrew(user, next.beanId, next.sessionId, tx).catch(error => {
      if (error.status === 404) return null;
      throw error;
    }) : null;
    if (next.sessionId && (!cup || referencesResult && !sameBrewRequest(text, cup.event))) {
      return respond(reply('I couldn’t verify this brew. I left the review unsaved.'));
    }
    const sameGrind = cup && (cup.event.actualGrind || null) === next.grindAtStart;
    const existing = cup ? await tx.get(user.collection('tastings').where('beanId', '==', next.beanId)) : null;
    const already = cup && reviewForBrew(cup.event, existing.docs.map(doc => ({ ...doc.data(), id: doc.id })));
    if (already) {
      const grind = next.fields.grind;
      const grinder = cup.event.plan?.grinder || context.rotationSnapshot?.setup?.grinder;
      const canCorrect = selected && sameGrind && validGrind(grind, grinder);
      if (canCorrect) {
        const actualGrind = correctedGrind(cup.event, grind, context.selectedBrew.reportedGrind, grinder);
        tx.set(cup.ref, { ...cup.event, actualGrind });
        return respond(reply('Recorded grind ' + actualGrind + ' for this brew. Your earlier review is intact. To add a note, say “add to my review” followed by your note.', { tastingId: already.id }));
      }
      return respond(reply('This cup already has a review. You can ask me to change the rating or add a note.', { tastingId: already.id }));
    }
    const pending = next.mode === 'full' && !finish.test(text)
      ? steps.find(([field]) => !next.fields[field] && !next.skipped.includes(field)) : null;
    if (pending) return respond(reply((next.pending ? '' : fullHint + ' ') + pending[1],
      pending[0] === 'rating' ? { askRating: true } : {}), { ...next, pending: pending[0] });
    if (!nonEmpty(next.fields)) return respond(reply(shortPrompt), { ...next, pending: 'notes' });

    const { grind, ...sensory } = next.fields;
    const event = cup?.event;
    const slot = event ? journalSlot(event) : next.slot;
    const date = localDate(event?.createdAt || now, timeZone);
    const tastingId = 'review_' + canonicalHash({ key: event ? brewKey(event) : next.start }).slice(0, 32);
    const ref = user.collection('tastings').doc(tastingId);
    if ((await tx.get(ref)).exists) return respond(reply('That review is already saved.', { tastingId }));
    const at = new Date(now).toISOString();
    const cupContext = { version: 1, method: slot || 'unknown', ...(event ? { brewSessionId: event.sessionId } : {}) };
    let tasting = { ...sensory, date, beanId: next.beanId, cupContext, source: 'ruphus_chat', reviewType: next.mode,
      ...(event ? { brewSessionId: event.sessionId } : {}), createdAt: at, updatedAt: at };
    if (event?.attemptId) {
      const ref = user.collection('brewAttempts').doc(event.attemptId);
      const attempt = (await tx.get(ref)).data();
      if (attempt?.coffeeId !== event.beanId || attempt?.slotKey !== slot || attempt?.status !== 'completed'
        || (attempt.sessionId || attempt.id) !== event.sessionId || attempt.id !== event.attemptId) {
        return respond(reply('I couldn’t verify this brew. I left the review unsaved.'));
      }
      const change = applyRuphusTastingState({ attempt, tastingId, coffeeId: event.beanId, sensory: tasting, now: at });
      tasting = change.tasting;
      tx.update(ref, change.attempt);
    }
    const applied = grind && sameGrind && validGrind(grind, event.plan?.grinder);
    if (applied) tx.set(cup.ref, { ...event, actualGrind: grindLabel(grind, event.plan?.grinder) });
    tx.create(ref, tasting);
    const rating = tasting.rating ? ' · ' + tasting.rating + '/5' : '';
    const grindNote = applied ? ' I recorded grind ' + grind + ' for this cup only.' : grind ? ' I left the grind unchanged.' : '';
    return respond(reply('Saved your ' + (next.mode === 'full' ? 'full ' : '') + 'review for ' + bean.name + rating + '.' + grindNote, { tastingId }));
  });
}

export function emitJournalResult(result, turnId, emit) {
  const { text, tastingId, brewMatches, appAction, journalUndo, askRating, flight } = result;
  emit(createLifecycleFrame('turn_accepted', turnId, { protocolVersion: 1 }));
  emit(createLifecycleFrame('context_loading', turnId));
  emit(createLifecycleFrame('text_delta', turnId, { text }));
  emit(createLifecycleFrame('turn_completed', turnId, { state: 'answered', text, ...(tastingId ? { tastingId } : {}),
    ...(askRating ? { askRating } : {}), ...(flight ? { flight } : {}),
    ...(brewMatches ? { brewMatches } : {}), ...(appAction ? { appAction } : {}), ...(journalUndo ? { journalUndo } : {}) }));
  return { ok: true, turnId, ...result, artifacts: [], toolCalls: 0, toolNames: [], proposalIds: [], state: 'answered', intent: brewMatches ? 'history' : 'review' };
}
