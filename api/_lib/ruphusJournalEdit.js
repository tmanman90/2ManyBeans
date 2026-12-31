import { canonicalHash } from '../../src/lib/ruphus/contracts.js';
import { journalSlot, validGrind, brewerName, matchingRecipe, reviewForBrew } from '../../src/lib/brewJournal.js';
import { APP_ACTION_CAPABILITY, appControl, grindControlVersion } from '../../src/lib/ruphus/appActions.js';
import { readBrew, correctedGrind, validKey } from './brewJournal.js';
import { brewMatch, journalTarget } from './ruphusHistory.js';
import { cupGrindReport, grindRequest, reviewCorrection, requestsLoggedGrind } from './ruphusJournalIntent.js';
import { chooseBrew, priorJournalTurn, sameBrewRequest, targetForEdit } from './ruphusJournalTarget.js';
import { cupRating } from './ruphusRating.js';

const stale = { text: 'This entry changed since we looked at it. Open it again to check the latest version.' };
const choose = { text: chooseBrew };
const undo = /^(?:please )?(?:undo|revert)(?: (?:that|it|this|(?:the |my )?(?:last )?(?:(?:grind|review|rating|log) )?(?:change|edit|correction)))?[.! ]*$/i;
const settingOnly = /^(?:it was |i used |(?:grind|ode) (?:at )?)?(\d+(?:\.\d+){0,2})[.! ]*$/i;
const chooser = /^(?:the |use |it was (?:the )?|number |#)?(first|second|third|[123])(?: (?:one|cup|brew))?[.! ]*$/i;
const yes = /^(?:yes|yep|yeah|ya|sure|ok(?:ay)?|do it)(?:[, ]+(?:please|do it|log (?:it|that)))?[.! ]*$/i;

// If the user has already reviewed the cup, only change the named field.
// Never let a recipe proposal, a bean match or the most recent tasting
// substitute for a link to an actual review.
async function editReview({ tx, user, cup, target, correction, prior, before, now, respond }) {
  let doc;
  if (validKey(target.tastingId)) {
    doc = await tx.get(user.collection('tastings').doc(target.tastingId));
    if (!doc.exists || target.beanId && doc.data().beanId !== target.beanId) return choose;
    const beanId = doc.data().beanId;
    if (target.flight) {
      const saved = doc.data();
      const shown = target.flight.cups.find(c => c.id === doc.id);
      if (!shown || saved.reviewType !== 'flight' || saved.flight?.label !== shown.label
        || saved.flight.count !== target.flight.cups.length || (saved.rating || null) !== shown.rating) return stale;
    }
    if (beanId || !target.flight) {
      if (!validKey(beanId) || !(await tx.get(user.collection('beans').doc(beanId))).exists) return choose;
    }
  } else if (cup) {
    const reviews = await tx.get(user.collection('tastings').where('beanId', '==', target.beanId));
    const exact = reviews.docs.filter(item => reviewForBrew(cup.event, [item.data()]));
    if (exact.length > 1) return { text: 'This brew has more than one review. Open the one you want in Tasting.' };
    doc = exact[0];
  }
  if (!doc) return { text: 'I couldn’t find a review for that cup. You can say “log a short review” to start one.' };
  const data = doc.data();
  const { field, value, append } = correction;
  if (prior && !doc.updateTime.isEqual(prior.updateTime)) return stale;
  const updated = { ...data, updatedAt: new Date(now).toISOString() };
  if (prior && !before.present) delete updated[field];
  else updated[field] = prior ? before.value : append && data[field] ? data[field].trimEnd() + '\n' + value : value;
  if (typeof updated[field] === 'string' && updated[field].length > 2400) return { text: 'That would make the note longer than 2,400 characters. Can you shorten it?' };
  if (updated[field] === data[field]) return { text: 'This review already has that value.', tastingId: doc.id };
  tx.set(doc.ref, updated);
  const flight = target.flight && { ...target.flight, cups: target.flight.cups.map(c => c.id === doc.id
    ? { ...c, rating: updated.rating || null, skipped: !updated.rating } : c) };
  const text = prior ? 'Restored your previous review.' : flight ? 'Updated cup ' + data.flight.label + ' to ' + value + '/5.'
    : field === 'rating' ? 'Updated your rating to ' + value + '/5.'
    : append ? 'Added that to your review.' : 'Updated your ' + field.replace('firstSip', 'first sip') + '.';
  return respond(prior ? 'undone' : 'review', { text, ...(flight ? { flight } : { tastingId: doc.id }) }, {
    ...(flight ? { flight } : {}),
    beanId: data.beanId, sessionId: target.sessionId || null, tastingId: doc.id, correction: { field },
    ...(!prior ? { before: { present: field in data, value: data[field] ?? null } } : {}),
  });
}

// A recent brew may itself contain the new setting. Use it only as the
// source of the dial mark. The proposal must start with the saved recipe.
async function copyGrindToRecipe({ db, uid, context, contextRef, userText }, match) {
  const { target, beanId } = journalTarget(context);
  if (!target || match.beanId !== beanId || !validKey(match.sessionId)
    || (contextRef.surface === 'brew_summary' && (!context.selectedBrew || contextRef.launchItem?.ref !== match.sessionId))) return choose;
  const cup = await readBrew(db.collection('users').doc(uid), beanId, match.sessionId).catch(error => {
    if (error.status !== 404) throw error;
    return null;
  });
  if (!cup || cup.event.actualGrind !== match.grind) return stale;
  const slot = journalSlot(cup.event);
  const saved = matchingRecipe({ ...cup.bean, id: beanId }, cup.event);
  if (!sameBrewRequest(userText, cup.event) || (context.methodBinding?.slot && context.methodBinding.slot !== slot)) return choose;
  if (!saved) return { text: 'I couldn’t find a saved recipe for the same brewer and grinder. The brew log is unchanged.' };
  const grinder = context.rotationSnapshot?.setup?.grinder;
  if (!grinder || cup.event.plan?.grinder !== grinder || !validGrind(match.grind, grinder)) return stale;
  if (String(saved.grindSize.setting) === match.grind) return { text: 'The saved recipe already uses grind ' + match.grind + '.' };
  // Other dials can use rotations or clicks. Keep their native units in
  // the matching editor instead of sending a physical mark as microns.
  if (grinder !== 'fellow-ode-gen2' || !slot) {
    const appAction = context.__ruphusClientCapabilities?.includes(APP_ACTION_CAPABILITY) && appControl({
      kind: 'record_grind', name: cup.bean.name, status: cup.bean.status, beanId, sessionId: match.sessionId,
      jarSlot: cup.bean.jarSlot, frozen: Boolean(cup.bean.frozenAt), grind: String(match.grind).replace(/ clicks?$/, ''),
      alsoRecipe: true, grindVersion: grindControlVersion(cup.event, saved),
    });
    return appAction?.grind
      ? { appAction, text: 'Confirm the logged grind of ' + match.grind + ' for your saved recipe.' }
      : { text: 'Open this brew, tap the grind and choose Update brew and saved recipe.', brewMatches: [match] };
  }
  return { grindPreview: { coffeeRef: target, slot, intent: 'recipe_preview', baseline: 'saved_recipe',
    change: { control: 'grind', value: Number(match.grind) } } };
}

// Ordinary tasting feedback still gets a full barista reply. Attach only
// the user's own dial report, to one server-resolved cup, after that reply
// succeeds. An explicit correction goes through the regular editor instead.
export function prepareCupReport(input) {
  const { context, contextRef, userText, canWrite, replyTo } = input;
  if (!canWrite || context.turnBinding?.status === 'ambiguous') return null;
  const report = cupGrindReport(userText, context.selectedBrew);
  if (!report) return null;
  const prior = priorJournalTurn(input);
  if ((replyTo && !prior) || prior?.flight || prior?.tastingId) return null;
  const selected = contextRef.surface === 'brew_summary' && contextRef.launchItem?.kind === 'brew'
    && context.selectedBrew;
  if (selected) {
    if (selected.reportedGrind || journalTarget(context).beanId !== contextRef.coffeeRef
      || prior?.matches?.some(row => row.sessionId !== contextRef.launchItem.ref)) return null;
  } else if (contextRef.surface !== 'direct' || prior?.matches?.length !== 1 || prior.matches[0].grind) return null;
  if (selected && !reportMatchesGrinder(report, selected.planned?.grinder)) return null;
  // An earlier cup may have used the same number. An answer to a question
  // about it is not permission to log the current cup.
  const question = prior?.answer?.split(/(?<=[.!?])\s+/).findLast(s => s.endsWith('?'));
  const referencesOtherCup = /\b(?:earlier|yesterday|previous|other|before|last (?:cup|brew|time))\b/i.test(question || '');
  if (referencesOtherCup && !/\b(?:this (?:one|cup|brew)|this time|today)\b/i.test(userText)) return null;
  return { ...report, save: () => journalEditTurn(input, report) };
}

function reportMatchesGrinder(report, grinder) {
  return Boolean(grinder && validGrind(report.grind, grinder)
    && (!report.grinder || report.grinder === grinder)
    && (!report.clicks || ['1zpresso-jx-pro', 'comandante-c40'].includes(grinder)));
}

// Each receipt belongs to the authenticated owner and one turn. A network
// retry must not replay yesterday's correction over a later manual edit.
export async function journalEditTurn(input, report = null) {
  const { db, uid, context, contextRef, userText, turnId, replyTo, canWrite, now = Date.now() } = input;
  const text = userText.trim();
  const prior = priorJournalTurn(input);
  if (canWrite && prior?.matches?.length === 1 && prior.matches[0].grind && requestsLoggedGrind(text, prior.correctedGrind)) {
    return copyGrindToRecipe(input, prior.matches[0]);
  }
  const accepted = yes.test(text) && /(?:want me to|should i|shall i|like me to) (?:record|save|log) [^?]+\?$/i.test(prior?.answer || '')
    && !/\b(?:review|tasting|recipe|also|and|or)\b/i.test(prior.answer);
  const grindEdit = report || grindRequest(accepted ? 'log that' : text, context.selectedBrew ? prior?.previous : '');
  const score = prior?.flight && cupRating(text, true);
  const reviewEdit = score ? { field: 'rating', value: score.value } : reviewCorrection(text);
  const selected = score && prior.flight.cups.find(cup => cup.label === score.label);
  if (prior?.flight && reviewEdit && !selected?.id) {
    return { text: 'Which cup? You can say “Change cup B to 4 beans” or open a review to edit it.', flight: prior.flight };
  }
  const request = grindEdit || reviewEdit;
  const value = text.match(settingOnly)?.[1];
  const choice = text.match(chooser)?.[1]?.toLowerCase();
  const undoing = undo.test(text);
  const buttonUndo = /^undo my last (?:grind|review) edit$/i.test(text);
  const followUp = !request && (value || choice || undoing) && validKey(replyTo);
  if (buttonUndo && (!followUp || !canWrite || !prior)) return stale;
  if (!request && !followUp) return null;
  const thread = contextRef?.sessionId;
  if (!validKey(thread) || !validKey(turnId)) return request ? choose : null;
  if (!canWrite) return request ? { text: 'You can make this edit in Tasting. Open the entry in Brews or Reviews.' } : null;
  const user = db.collection('users').doc(uid);
  // Only one answer can be the immediately preceding one. Keep the undo
  // value in that single slot. Older replay keys have no text or cup data.
  const record = user.collection('journalEdits').doc(turnId);
  const current = user.collection('reviewThreads').doc('latestJournalEdit');
  const identity = canonicalHash({ thread, text, coffee: contextRef.coffeeRef || null, launch: contextRef.launchItem?.ref || null });
  const resolved = selected ? { tastingId: selected.id, flight: prior.flight } : request && await targetForEdit(input, prior, reviewEdit);
  if (report && (!resolved?.sessionId || reviewEdit || resolved.previousGrind != null)) return null;
  try {
    return await db.runTransaction(async tx => {
      const [saved, previous] = await Promise.all([tx.get(record), tx.get(current)]);
      const last = previous.data();
      if (saved.exists) return last?.turnId === turnId && saved.data().identity === identity && last.until > now
        ? last.result : { text: 'That message has already been handled. Send a new correction.' };
      if (followUp && (last?.thread !== thread || last.turnId !== replyTo || last.until <= now || !prior)) return buttonUndo ? stale : null;
      const respond = (kind, result, extra = {}) => {
        const until = now + 45 * 60000;
        if (kind === 'grind' || kind === 'review') result = { ...result, journalUndo: { kind, until } };
        tx.create(record, { identity });
        tx.set(current, { thread, turnId, kind, until, result, ...extra });
        return result;
      };
      let target = resolved;
      let correction = reviewEdit;
      let grind = grindEdit?.grind;
      let alsoRecipe = grindEdit?.alsoRecipe === true;
      if (resolved?.result) {
        return resolved.result.brewMatches ? respond('choose', resolved.result, { correction: reviewEdit, grind: grind ?? null, alsoRecipe }) : resolved.result;
      }
      if (followUp) {
        if (undoing && ['grind', 'review'].includes(last.kind)) {
          if (/\bgrind\b/i.test(text) && last.kind !== 'grind' || /\b(?:review|rating)\b/i.test(text) && last.kind !== 'review') return buttonUndo ? stale : null;
          target = last;
          correction = last.correction;
        } else if (choice && last.kind === 'choose') {
          const index = ({ first: 1, second: 2, third: 3 })[choice] || Number(choice);
          const match = last.result.brewMatches[index - 1];
          if (!match) return last.result;
          target = { beanId: match.beanId, sessionId: match.sessionId, previousGrind: match.grind };
          correction = last.correction;
          grind = last.grind;
          alsoRecipe = last.alsoRecipe;
        } else if (value && last.kind === 'askGrind') {
          target = last;
          grind = value;
          alsoRecipe = last.alsoRecipe;
        } else return buttonUndo ? stale : null;
      }
      const { beanId, sessionId, previousGrind } = target;
      const bound = journalTarget(context).beanId;
      if (context.turnBinding?.status === 'ambiguous' || (bound && beanId && bound !== beanId)
        || (contextRef.surface === 'brew_summary' && (contextRef.launchItem?.ref !== sessionId || !context.selectedBrew))) return choose;
      const cup = sessionId ? await readBrew(user, beanId, sessionId, tx) : null;
      const jar = text.match(/\bjar\s*#?\s*(\d+)\b/i);
      if (jar && Number(jar[1]) !== Number(cup?.bean.jarSlot)
        || cup && (!sameBrewRequest(text, cup.event) || contextRef.surface === 'brew_summary' && journalSlot(cup.event) !== (contextRef.launchItem.method || null))) return choose;
      if (correction) return editReview({ tx, user, cup, target, correction, prior: undoing && previous, before: last?.before, now, respond });
      if (!cup) return choose;
      const { event, ref, bean, updated } = cup;
      const recordCup = (kind, message, brew) => respond(kind, { text: message, brewMatches: [brewMatch(brew, bean.name)] },
        { beanId, sessionId, previousGrind: previousGrind ?? null, alsoRecipe: Boolean(alsoRecipe) });
      if (undoing) {
        if (!updated?.isEqual(previous.updateTime)) return stale;
        const restored = { ...event };
        if (previousGrind == null) delete restored.actualGrind;
        else restored.actualGrind = previousGrind;
        tx.set(ref, restored);
        return recordCup('undone', previousGrind ? 'Restored the logged grind to ' + previousGrind + '.' : 'Removed the grind correction from this brew.', restored);
      }
      const grinder = event.plan?.grinder || context.rotationSnapshot?.setup?.grinder;
      if (report && (event.actualGrind || !reportMatchesGrinder(report, event.plan?.grinder))) return null;
      if (!validGrind(grind, grinder)) {
        const hint = grind && grinder === 'fellow-ode-gen2' ? ' The Ode uses whole numbers, .2 and .6.' : '';
        return recordCup('askGrind', 'What grind setting did you use for this cup?' + hint, event);
      }
      const actualGrind = correctedGrind(event, grind, previousGrind, grinder);
      if (alsoRecipe) {
        const recipe = matchingRecipe({ ...bean, id: beanId }, event);
        const appAction = appControl({ kind: 'record_grind', name: bean.name, status: bean.status,
          beanId, sessionId, jarSlot: bean.jarSlot, frozen: Boolean(bean.frozenAt), grind,
          alsoRecipe: Boolean(recipe), grindVersion: grindControlVersion(event, recipe) });
        const text = recipe ? 'Choose “Update brew and saved recipe” to use ' + actualGrind + ' for both.'
          : 'I couldn’t find a saved recipe for the same brewer and grinder. You can still update this brew.';
        if (!appAction?.grind || !context.__ruphusClientCapabilities?.includes(APP_ACTION_CAPABILITY)) {
          return recordCup('preview', 'Open this brew and tap the grind setting. ' + text, event);
        }
        return respond('preview', { text, appAction });
      }
      if (actualGrind === event.actualGrind) return recordCup('same', 'This brew already shows grind ' + actualGrind + '.', event);
      const corrected = { ...event, actualGrind };
      tx.set(ref, corrected);
      return recordCup('grind', 'Recorded grind ' + actualGrind + ' for this ' + brewerName(event) + ' brew. Your saved recipe is unchanged.', corrected);
    });
  } catch (error) {
    if (error.status === 404) return choose;
    if (error.status === 409) return stale;
    throw error;
  }
}
