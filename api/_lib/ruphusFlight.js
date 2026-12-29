import { canonicalHash } from '../../src/lib/ruphus/contracts.js';
import { FLIGHT_CAPABILITY, MAX_CUPS, flightCard } from '../../src/lib/ruphus/tastingFlight.js';
import { validKey } from './brewJournal.js';
import { journalTarget, localDate } from './ruphusHistory.js';
import { coachFlight } from './ruphusFlightCoach.js';
import { brewChoices, matchBrews, readyCup, recallFlight, saveFlight } from './ruphusFlightJournal.js';
import { blankCups, collectObservations, cupSections, setupWords, startsFlight } from './ruphusFlightWords.js';
import { cupRating, spokenScore } from './ruphusRating.js';

const stop = /^(?:please )?(?:stop|cancel|discard|end|forget it|never ?mind|don['’]?t save|do not save)(?: (?:this |the |my )?(?:flight|tasting|reviews?|draft|it))?[.! ]*$/i;
const save = /^(?:(?:yes|ok|okay|ya|yeah)[, ]+)*(?:(?:can|could|would) (?:you|u) )?(?:please )?(?:save|log|record)(?: (?:these|those|it|them|this|that|my|the|as|one|two|both|all|three|four|five|six|[1-6]|separate|cups?|reviews?|tastings?|flight|now|please))*(?: for me)?[.! ]*$/i;
const ready = /^(?:let['’]?s )?(?:rate(?: (?:the |my |these |all )?(?:three |[1-6] )?(?:cups?|them|it|coffees|now))?|ratings?|ready(?: to rate)?|finish(?: tasting)?|i['’]?m done|done|review (?:cups|notes|all)|wrap (?:it )?up)[.! ]*$/i;
const resume = /^(?:resume|continue)(?: (?:the|my|our|this))? (?:tasting|flight)[.! ]*$/i;
const pause = /^(?:pause|hold)(?: (?:the|my|our|this))?(?: (?:tasting|flight))?[.! ]*$/i;
const restart = 'That tasting has changed or expired. Say “resume tasting” to check the current draft. Nothing was saved by this message.';
const choose = 'Pick your brews in cup order. The first one you pick becomes A.';
const ratings = draft => draft.cups.find(cup => !readyCup(cup));
const title = (cup, blind) => {
  const label = cup.link?.facts.brewer || cup.brewer || cup.name;
  return 'cup ' + cup.label + (!blind && label ? ' (' + label + ')' : '');
};

function view(draft, text, ids) {
  const cups = draft.cups.map((cup, i) => ({
    label: cup.label, name: cup.name, brewer: cup.link?.facts.brewer || cup.brewer, at: cup.link?.at,
    linked: !!cup.beanId, rating: cup.rating, skipped: cup.skipped, notes: cup.notes, id: ids?.[i],
  }));
  return { text, flight: flightCard({ ...draft, cups }) };
}

function opening(draft) {
  const single = draft.cups.length === 1;
  const order = draft.cups.map(c => c.label).join(', ');
  const start = draft.blind ? 'I’ll stick to the letters until you reveal the cups. ' : '';
  if (draft.blind) return start + (single ? 'Smell the coffee. What’s the first thing it reminds you of?'
    : 'Smell ' + order + ', then go back to A. Which aroma stands out?');
  return single ? 'Smell the cup before you sip. Does the aroma feel more like fresh fruit, flowers or something toasted?'
    : 'Smell ' + order + ', then go back to A. Which cup stands out for its aroma?';
}

function taste(draft, text = opening(draft)) {
  draft.phase = 'taste';
  draft.lastQuestion = text;
  return view(draft, text);
}

function review(draft, prefix = '') {
  if (draft.blind) {
    draft.phase = 'reveal';
    return view(draft, 'Your ratings are in. Ready to reveal the cups and check your notes?');
  }
  draft.phase = 'review';
  return view(draft, prefix + (draft.cups.length === 1
    ? 'Check your cup before saving. You can still change the name, notes or rating.'
    : 'Check the matches, notes and ratings. I’ll save a separate review for each cup.'));
}

function rate(draft, cup = ratings(draft), prefix = '') {
  if (!cup) return review(draft, prefix);
  draft.phase = 'rate';
  draft.pending = cup.label;
  const prompt = draft.missingNote === cup.label ? prefix.trim() : prefix + 'How would you rate ' + title(cup, draft.blind) + ' out of 5 beans?';
  draft.lastQuestion = prompt || 'What do you notice in ' + title(cup, draft.blind) + '?';
  return view(draft, draft.lastQuestion);
}

function countPrompt(draft) {
  draft.phase = 'count';
  return view(draft, 'How many cups are you tasting? One to six is fine. We can use letters until you know their names.');
}

async function chooseBrews(input, draft) {
  const selection = await brewChoices(input, draft, draft.filter);
  Object.assign(draft, selection);
  if (!draft.choices.length) {
    return view(draft, 'I couldn’t find those completed brews. You can taste without a timer and match them later.');
  }
  return view(draft, draft.proposed.length ? 'Are these the right cups? Check the order or pick different brews.' : choose);
}

async function begin(input, draft, text, coach) {
  const words = setupWords(text);
  draft.kind ||= words.kind;
  draft.venue ||= words.venue;
  draft.blind ||= words.blind;
  draft.wasBlind ||= draft.blind;
  if (words.count > MAX_CUPS || words.count < 0) return countPrompt(draft);
  if (words.count) draft.cups = blankCups(words.count, words.methods);
  if (!draft.kind && !words.recent) {
    draft.phase = 'where';
    return view(draft, 'Are you tasting at home or at a café? We can compare cups or take one coffee slowly.');
  }
  const manual = /\b(?:without (?:a |the )?timer|no timer|unlogged|by hand|haven['’]?t brewed|not yet|no logs?)\b/i.test(text);
  draft.manual ||= manual;
  const home = draft.kind === 'home' || (draft.kind !== 'cafe' && words.recent);
  if (home) draft.kind = 'home';
  const { beanId, target } = journalTarget(input.context);
  const specifiedBean = /\b(?:jar\s*#?\s*\d+|this bean|this coffee|same bean)\b/i.test(text);
  const jar = text.match(/\bjar\s*#?\s*(\d+)\b/i);
  if (home && specifiedBean) {
    const bean = input.context.rotationSnapshot?.coffees?.find(c => c.refKey === target);
    if (beanId && bean?.name && (!jar || Number(jar[1]) === Number(bean.jarSlot))) {
      draft.bean = { id: beanId, name: bean.name };
    } else if (jar) {
      return view(draft, 'I couldn’t verify that jar. Tell me the jar number again, or say “no timer” for unlinked cups.');
    }
  }
  if (draft.bean) for (const cup of draft.cups) Object.assign(cup, { beanId: draft.bean.id, name: draft.bean.name });
  if (home) {
    const today = localDate(input.now, input.timeZone);
    draft.filter = { recent: words.recent, methods: words.methods, beanId: draft.bean?.id || null,
      day: /\byesterday\b/i.test(text) ? new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
        : /\btoday\b/i.test(text) ? today : null };
  }
  if (draft.cups.length && /\b(?:log|save|record)\b/i.test(text) && /\b(?:beans?|stars?)\b|\/5\b/i.test(text)) {
    collectObservations(draft, text, null);
  }
  if (home && !draft.blind && !draft.manual && !words.planned) {
    return chooseBrews(input, draft);
  }
  if (!draft.cups.length) return countPrompt(draft);
  draft.kind ||= 'cafe';
  if (!ratings(draft)) return review(draft);
  if (words.labelled && !words.planned) {
    draft.phase = 'taste';
    return listen(input, draft, coach);
  }
  if (words.planned && !draft.blind) {
    return taste(draft, 'Label the cups before brewing. Keep the bean and water the same to compare techniques. Taste them at similar warmth. Tell me when they’re ready, or tap Match brews after using the timer.');
  }
  return taste(draft);
}

function applyRating(draft, text) {
  const result = cupRating(text);
  if (result?.label === 'A' && /^a\s/.test(text) && draft.phase === 'rate' && draft.pending !== 'A') {
    return view(draft, 'Did you mean cup A or cup ' + draft.pending + '? Say “cup A ' + result.value + '” or tap a score for ' + draft.pending + '.');
  }
  const skip = text.match(/^skip(?: rating)?(?: for)?(?: cup)?(?: ([A-F]))?[.! ]*$/i);
  const label = (skip?.[1] || result?.label || draft.pending)?.toUpperCase();
  const cup = draft.cups.find(c => c.label === label);
  if (!cup) return null;
  if (skip) {
    if (!cup.notes) {
      draft.missingNote = cup.label;
      return rate(draft, cup, 'To leave it unrated, tell me one thing you noticed in ' + title(cup, draft.blind) + ' first. ');
    }
    delete cup.rating;
    cup.skipped = true;
  } else {
    const rating = result || (draft.phase === 'rate' && spokenScore(text));
    if (!rating) return null;
    cup.rating = rating.value;
    cup.skipped = false;
  }
  if (draft.missingNote === cup.label) delete draft.missingNote;
  return rate(draft);
}

async function askCoach(input, draft, coach) {
  let response;
  try { response = await coach(draft, input); } catch {
    if (input.signal?.aborted) throw new Error('Tasting stopped');
  }
  const answer = response?.reply?.trim().replace(/[;:]\s+|\s*\u2014\s*/g, '. ').replace(/(\. )([a-z])/g, (_, prefix, c) => prefix + c.toUpperCase()) || '';
  const safe = answer && answer.length <= 650 && !/\b(?:saved|logged|recorded|deleted|updated)\b/i.test(answer)
    && !(draft.blind && /\b(?:v60|switch|kalita|aeropress|chemex|glitch|mameya|sd1|ethiopi\w*|colombi\w*)\b/i.test(answer));
  return { response, answer: safe ? answer : '' };
}

async function listen(input, draft, coach) {
  const { response, answer } = await askCoach(input, draft, coach);
  const text = input.userText;
  collectObservations(draft, text, response);
  draft.rounds = (draft.rounds || 0) + 1;
  const missing = draft.cups.find(c => c.label === draft.missingNote);
  if (missing?.notes) {
    missing.skipped = !missing.rating;
    delete draft.missingNote;
  }
  if (draft.cups.some(c => c.notes?.length > 2400)) throw new RangeError('long_notes');
  const prefix = answer && text.includes('?') ? answer + '\n\n' : '';
  if (!ratings(draft)) return review(draft, prefix);
  if (draft.phase === 'rate' || draft.phase === 'review') return rate(draft, ratings(draft), prefix);
  if (!answer) return taste(draft, response ? 'Take a sip and wait five seconds. Does the flavor linger or fade right away?'
    : 'The tasting coach didn’t respond. Check your notes before saving. You can still label notes like “A: jasmine” and rate each cup.');
  return taste(draft, answer);
}

async function advance(input, draft, owner, coach) {
  const text = input.userText.trim();
  if (stop.test(text)) return { text: 'I discarded the tasting draft. Your reviews are unchanged.' };
  if (pause.test(text)) return { text: 'Paused. Say “resume tasting” here within 24 hours to pick up where we left off.' };
  if (text.length > 2400 && !/^Update cup [A-F]\n/.test(text)) return view(draft, 'Keep this tasting note under 2,400 characters and try again.');
  if (resume.test(text)) return view(draft, draft.phase === 'taste' ? draft.lastQuestion : 'Here’s where we left off.');
  if (['where', 'count'].includes(draft.phase)) return begin(input, draft, text, coach);
  if (/^(?:match|choose|refresh|pick)(?: my)? (?:home |recent |other )?brews?[.! ]*$/i.test(text)) {
    draft.kind = 'home';
    draft.blind = false;
    return chooseBrews(input, draft);
  }
  if (draft.phase === 'choose') {
    if (/^(?:taste |continue )?(?:without (?:a |the )?(?:timer|match|brews?)|use letters|no timer|unlogged|blind)[.! ]*$/i.test(text)) {
      delete draft.choices;
      delete draft.proposed;
      for (const cup of draft.cups) {
        if (!cup.link) continue;
        delete cup.link;
        delete cup.beanId;
        cup.name = draft.bean?.name || '';
        if (draft.bean) cup.beanId = draft.bean.id;
      }
      draft.blind = /blind/i.test(text);
      draft.wasBlind ||= draft.blind;
      draft.manual = true;
      return draft.cups.length ? (ratings(draft) ? taste(draft) : review(draft)) : countPrompt(draft);
    }
    const order = /^(?:yes|use these(?: brews)?|looks good|that['’]?s right|start)[.! ]*$/i.test(text) ? draft.proposed
      : /^(?:use |match |pick )?(?:brews? )?\d+(?:(?:,\s*|\s+(?:and )?)\d+)*[.! ]*$/i.test(text) ? text.match(/\d+/g).map(Number) : [];
    const cups = await matchBrews(owner, draft, order).catch(error => {
      if (error.status === 404) return null;
      throw error;
    });
    if (!cups) return view(draft, 'Choose a different, unreviewed brew for each cup in order. You can also refresh the list.');
    draft.cups = cups;
    delete draft.choices;
    delete draft.proposed;
    return ratings(draft) ? taste(draft) : review(draft);
  }
  if (/^(?:reveal|show (?:the )?cups|taste open|open tasting)[.! ]*$/i.test(text)) {
    draft.blind = false;
    return ratings(draft) ? taste(draft) : review(draft);
  }
  if (/^(?:taste )?blind[.! ]*$/i.test(text)) {
    draft.blind = draft.wasBlind = true;
    return taste(draft);
  }
  const edit = text.match(/^Update cup ([A-F])\nName: ([^\n]*)\n(?:Café: ([^\n]*)\n)?Rating: (skip|[1-5](?:\.5)?)\nNotes: ?([\s\S]*)$/);
  if (edit) {
    const [, label, name, venue, score, notes] = edit;
    const cup = draft.cups.find(c => c.label === label);
    const rating = score === 'skip' ? null : Number(score);
    if (!cup || draft.phase !== 'review' || name.length > 120 || venue?.length > 80 || notes.length > 2400 || rating > 5 || (!rating && !notes.trim())) {
      return view(draft, 'Each cup needs a rating or a note. Check the name and try again.');
    }
    if (!cup.beanId) cup.name = name.trim();
    if (venue != null && draft.kind === 'cafe') draft.venue = venue.trim();
    Object.assign(cup, { rating, skipped: !rating, notes: notes.trim() });
    return review(draft);
  }
  const field = text.match(/^(?:name|rename|call) (?:cup )?([A-F])(?: to| as)?[: ]+([\s\S]+)$/i);
  const note = text.match(/^(?:change|set|replace) (?:cup )?([A-F])(?:['’]s)? notes?(?: to| with)?[: ]+([\s\S]+)$/i);
  const venue = text.match(/^(?:venue|caf[eé]|shop)[: ]+(.+)$/i);
  if (field || note || venue) {
    const cup = draft.cups.find(c => c.label === (field || note)?.[1].toUpperCase());
    if (venue && draft.kind === 'cafe' && venue[1].length <= 80) draft.venue = venue[1].trim();
    else if (field && cup && !cup.beanId && field[2].length <= 120) cup.name = field[2].trim();
    else if (note && cup) cup.notes = note[2].trim();
    else return view(draft, 'Check the cup letter and name. A linked coffee keeps its name from Brews.');
    return draft.phase === 'review' ? review(draft) : view(draft, 'I changed that in the draft.');
  }
  if (draft.phase === 'reveal') return view(draft, 'Say “reveal” when you’re ready to identify the cups.');
  if (save.test(text) || ready.test(text)) return rate(draft);
  const rated = applyRating(draft, text);
  if (rated) return rated;
  if (draft.phase === 'rate' && /^[\d.,/ ]+(?:beans?|stars?)?[.! ]*$/i.test(text)) {
    return rate(draft, ratings(draft), 'Choose 1 to 5 in half-bean steps. ');
  }
  const sections = cupSections(text, draft.cups);
  if (sections.length && sections.every(s => spokenScore(s.text)) && !/\?/.test(text)) {
    collectObservations(draft, text, null);
    return rate(draft);
  }
  return listen(input, draft, coach);
}

// State lives beside single reviews, inaccessible to the client. Only the
// current reply can change a draft. Model work never runs in a transaction.
export async function flightTurn(input, coach = coachFlight) {
  const { context, contextRef, db, uid, userText, replyTo, turnId, canWrite } = input;
  if (!context.__ruphusClientCapabilities?.includes(FLIGHT_CAPABILITY)) return null;
  const text = userText.trim();
  const start = startsFlight(text);
  const continuing = resume.test(text);
  if (!start && !continuing && !input.flightReply) {
    const receipt = await recallFlight(input);
    if (receipt?.flight && /\b(?:why|compare|takeaway|palate|explain|different|difference|tell me about)\b/i.test(text)) {
      const { answer } = await askCoach(input, receipt.flight, coach);
      if (answer) return { ...receipt, text: answer };
    }
    return receipt;
  }
  const thread = contextRef?.sessionId;
  if (!validKey(thread) || !validKey(turnId) || !canWrite) return { text: 'I can talk through a tasting here, but review saving isn’t available for this chat.' };
  const owner = db.collection('users').doc(uid);
  const ref = owner.collection('reviewThreads').doc('flight');
  const identity = canonicalHash({ thread, turnId, text });
  const now = input.now ?? Date.now();
  const before = (await ref.get()).data();
  const replay = state => state?.identity === identity ||
    (state?.thread === thread && state.result?.flight?.phase === 'saved' && state.confirmedFrom === replyTo &&
      replyTo && input.flightReply === replyTo && save.test(text) && state.until > now);
  if (replay(before)) return before.result;
  const same = before?.thread === thread && before?.draft && before.until > now;
  if (continuing && !same) return { text: 'There’s no active tasting in this chat. Say “start a tasting” to begin.' };
  if (input.flightReply && (!same || before.turnId !== replyTo || input.flightReply !== replyTo)) return { text: restart };
  let draft = same && (continuing || input.flightReply) ? structuredClone(before.draft) : {
    id: identity.slice(0, 28), date: localDate(now, input.timeZone), timeZone: input.timeZone || 'UTC',
    phase: 'where', cups: [], blind: false, wasBlind: false,
  };
  const commit = draft.phase === 'review' && save.test(text) && !continuing;
  const number = commit && text.match(/\b([1-6]|one|two|both|three|four|five|six)\b/i);
  const wrongCount = number && setupWords(number[0].replace(/both/i, 'two')).count !== draft.cups.length;
  let result;
  if (!commit) {
    try { result = await advance({ ...input, now }, draft, owner, coach); }
    catch (error) {
      if (error.message !== 'long_notes' || !same) throw error;
      // Retain the previous notes but bind the card to this new turn so
      // the user can actually shorten them and continue.
      draft = before.draft;
      result = view(draft, 'That would take the cup over 2,400 characters. Shorten the notes and try again.');
    }
  }
  return db.runTransaction(async tx => {
    const state = (await tx.get(ref)).data();
    if (replay(state)) return state.result;
    if (state?.identity !== before?.identity) return { text: restart };
    if (wrongCount) result = view(draft, 'The number of cups doesn’t match. Check your reviews before saving.');
    else if (commit) {
      const { ids, error } = await saveFlight(tx, owner, draft, now);
      result = error ? view(draft, error + ' No reviews were saved.')
        : view({ ...draft, phase: 'saved' }, ids.length === 1 ? 'Saved your review in Tasting.' : 'Saved all ' + ids.length + ' reviews in Tasting.', ids);
    }
    const finished = (!result.flight && !pause.test(text)) || result.flight?.phase === 'saved';
    tx.set(ref, { thread, turnId, identity, until: now + 24 * 3600000, draft: finished ? null : draft, result,
      ...(commit && result.flight?.phase === 'saved' ? { confirmedFrom: replyTo } : {}) });
    return result;
  });
}
