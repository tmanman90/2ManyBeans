import { appendLedger, MAX_LEDGER_BYTES } from './ruphusEvidence.js';
import { resolveCoffeeReference } from '../../src/lib/ruphus/referenceResolver.js';
import { TECHNIQUE_SLOT_KEYS } from '../../src/lib/brewSlots.js';

const text = (value) => String(value ?? '').trim();
// fold keeps punctuation (clause breaks matter below); normalize drops it.
const fold = (value) => text(value).toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const normalize = (value) => fold(value).replace(/[^a-z0-9]+/g, ' ').trim();
const SUPPORTED_PRONOUN = /^(?:this|that|current|earlier|previous)(?:\s+(?:coffee|bean|one))?$|^(?:back\s+to\s+)?the\s+first\s+(?:coffee|bean|one)$/i;
const PRONOUN_PHRASE = /\b(?:this|that|current|earlier|previous)\s+(?:coffee|bean|one)\b/i;
const RECIPE_PRONOUN = /\b(this|that|current)\s+(?:(?:hot|iced)\s+)?(?:(?:kalita(?:\s+(?:155|185))?|v60|aiden)\s+)?(?:trial(?:\s+recipe)?|recipe)\b/i;
const CURRENT_RECIPE_ACTION = /^(?:(?:ok(?:ay)?|yes|sure|please)[, ]+)*(?:(?:can|could)\s+(?:we|you)\s+)?(?:update|change|save|apply)\s+(?:my|the|our)\s+recipe(?:\s+please)?$/i;
const ORDINAL = /\b(?:jar|shelf|bean)\s*#?\s*(?:\d+|one|two|three)\b/i;
const ORDINAL_GLOBAL = /\b(?:jar|shelf|bean)\s*#?\s*(?:\d+|one|two|three)\b/gi;
// Keep reference qualification in the binder, where the owner-scoped
// candidate is already known. This is deliberately an intent-level action
// list, not a collection of holdout phrases: an imperative target wins over
// an earlier hedged mention in the same turn.
const EXPLICIT_REFERENCE_ACTION = /\b(?:use|make|brew|try|pick|choose|switch\s+to|tell\s+me\s+about|update|change|save|apply|open|show)\b/gi;
const IDENTITY_HEDGE = /\b(?:maybe|perhaps|possibly|might|may|probably|likely|think|guess|unsure|unclear)\b/i;
const REFERENCE_NEGATOR = /\b(?:don['’]t|do not|never|no|without|can['’]t|cannot|shouldn['’]t|wouldn['’]t|didn['’]t|did not)\b/i;
const OTHER = /\bother\b/i;
const OTHER_COFFEE = /\bother\s+(?:coffee|bean|one)\b/i;
const DESCRIPTOR = /^(?:now\s+)?the\s+[a-z0-9][a-z0-9' -]{0,64}\s+one[.!?]?$/i;
const CONTEXTUAL_TECHNIQUE_FOLLOWUP = /^(?:show|give)\s+me\s+(?:another|a\s+different)\s+(?:one|option)[.!?]?$/i;
const CURRENT_UNDO_REFERENCE = /^(?:(?:nah|no|okay|ok|please)\s+)*(?:(?:can|could|would)\s+you\s+)?(?:(?:put\s+(?:it|that)\s+back(?:\s+how\s+it\s+was)?)|(?:(?:undo|revert|reverse)\s+(?:that|it))|back\s+how\s+it\s+was)(?:\s*,?\s*please)?$/i;
const CURRENT_RETRY_REFERENCE = /^(?:(?:(?:it|that|this)\s+)?didn['’]?t\s+work[?!.,;\s]*(?:please|pls)?[?!.,;\s]*)?(?:(?:please|pls)\s+)?(?:try|retry)\s+(?:(?:save|saving|apply|applying|update|updating)\s+)?(?:(?:(?:it|that|this)\s+)?(?:again|once\s+more)|(?:it|that|this)|(?:that|this|the)\s+save)(?:\s+(?:please|pls))?[.!?]*$/i;
const UNDO_REFERENCE_WORD = /\b(?:undo|revert|reverse|put\s+(?:it|that)\s+back)\b/i;
const TECHNIQUE_COMPARISON_REFERENCE = /^(?:(?:compare|contrast)\s+(?:(?:those|these|the)\s+)?(?:two|both)(?:\s+(?:source\s+)?(?:techniques?|methods?|options?|cards?))?|(?:what(?:'s|\s+is)\s+the\s+difference\s+between)\s+(?:those|these|the\s+two)(?:\s+(?:source\s+)?(?:techniques?|methods?|options?|cards?))?)[.!?]?$/i;
const TECHNIQUE_HISTORY_REFERENCE = /^(?:(?:show|give|tell|describe|inspect|review|open|use|try|brew|prepare|make|pick|choose|revisit|repeat)\s+(?:me\s+)?)*(?:the\s+)?(?:first|1st|second|2nd|third|3rd|last|previous|earlier)\s+(?:one|option|technique|method|card|recipe)(?:\s+(?:again|back|repeat))?[.!?]?$/i;
// A short noun-phrase answer can select one of the source choices named in a
// prior clarification (for example, “Full immersion”). It is only useful
// below when every meaningful token matches exactly one delivered card, so a
// bare phrase never becomes a coffee reference without authenticated history.
const TECHNIQUE_CHOICE_REFERENCE = /^(?:the\s+)?[a-z][a-z0-9' -]{1,48}(?:\s+(?:one|option|technique|method|recipe|trial))?[.!?]?$/i;
const TECHNIQUE_CHOICE_FILLERS = new Set(['a', 'an', 'the', 'one', 'option', 'technique', 'method', 'recipe', 'trial']);
// This is the registry identity for the HARIO Switch 03 instruction-manual
// schedule. Its source label says "instruction-manual immersion" while the
// source stage contract is the full closed immersion, so users may answer a
// clarification with the shorter, source-faithful "full immersion" alias.
// Keep aliases tied to audited source IDs; never manufacture them from chat
// prose or from an arbitrary proposal name.
const TRUSTED_TECHNIQUE_ALIASES = Object.freeze({
  'hario-switch-03-instruction-manual-36-2023': ['full', 'immersion'],
});
const TECHNIQUE_EXPERIMENT_KINDS = new Set(['v60_technique', 'manual_source_technique']);
const DELIVERED_PROPOSAL_STATUSES = new Set(['ready', 'proposed', 'applying', 'applied', 'kept', 'attempt_created', 'prepared']);
// A pronoun is the weakest pointer in a message: on its own it means the coffee
// the chat is already on. Anything else the same message says about a coffee
// outranks it, so "What about the El Salvador, is that one still in here?" is
// about the El Salvador, never about the coffee in focus.
const CLAUSE_BREAK = /[,.;:?!\n]|\s[-–—]\s/g;
const INTRODUCED_NOUN = /\b(?:the|a|an|my|another|some)\s+(?!(?:one|coffee|bean)\b)[a-z0-9]/;
// What may come right before a phrase that points at a saved coffee: the start
// of the message or of a clause, "about", "and", "or", or "the", "my", "that"
// and the like with at most one word between ("the washed Honduras"). Anything
// else describes ("is this one from Ethiopia?") or introduces a coffee the
// user has just met ("a new Ethiopia", "a bag of Yemen from Passenger").
const POINTER_LEAD = /(?:^|[,.;:?!\n]|\s[-–—]|\b(?:about|and|or)|\b(?:the|my|our|that|this)(?:\s+(?!(?:coffee|bean|one)\b)[a-z0-9]+)?)\s*$/;
const ROASTER_SUFFIX = /(?:\s+(?:coffees?|roasters?|roastery|company|co|lab))+$/;
const DEMONYM_ENDING = '(?:n|an|ian|vian)?';
const FOCUS_ENTRY = 'coffee_focus';
const REFERENCE_CONSTRAINT_ENTRY = 'coffee_reference_constraint';

const coffeeKey = (coffee) => normalize(coffee?.name || coffee?.coffeeName);

// Where the message names a saved coffee by part of what identifies it: its
// origin ("the El Salvador", "the Ethiopian"), its roaster with or without
// "Coffee Roasters", its farm or region, or its name without the origin and
// process ("the Los Naranjos"). Process alone is a property, not a name.
function savedCoffeeMentions(message, coffees) {
  return coffees.flatMap((coffee) => {
    const origin = normalize(coffee?.origin);
    const roaster = normalize(coffee?.roaster);
    const lot = [origin, normalize(coffee?.process)].filter(Boolean)
      .reduce((name, part) => name.replace(` ${part} `, ' '), ` ${coffeeKey(coffee)} `).trim();
    const phrases = new Set([origin, lot, roaster, roaster.replace(ROASTER_SUFFIX, ''), normalize(coffee?.farm), normalize(coffee?.region)]
      .filter((phrase) => phrase.length > 2));
    return [...phrases].flatMap((phrase) => {
      const pattern = new RegExp(`(?<![a-z0-9])${phrase.split(' ').join('[^a-z0-9]+')}${phrase === origin ? DEMONYM_ENDING : ''}(?![a-z0-9])`, 'g');
      return [...message.matchAll(pattern)]
        .filter((match) => POINTER_LEAD.test(message.slice(0, match.index)))
        .map((match) => ({ coffee, phrase, start: match.index, end: match.index + match[0].length }));
    });
  });
}

// Of the saved coffees one phrase fits, the user means the nearest: a coffee
// in a jar before a sealed bag, a sealed bag before a finished coffee. Without
// this, "the Ethiopia" would be a question about every Ethiopia ever archived.
const shelfDistance = (coffee) => (coffee?.status === 'FINISHED' ? 2 : coffee?.status === 'SEALED' ? 1 : 0);
const nearestMentions = (mentions) => mentions.filter((mention) => !mentions.some((other) => other.start === mention.start && shelfDistance(other.coffee) < shelfDistance(mention.coffee)));

// What a message with a pronoun says beyond the pronoun. Returns the words
// that name the saved coffee the pronoun points back at (with the coffees
// they can mean), null when the message is about more than the current coffee
// and nothing here can pick one (the model sorts it out with its own tools),
// or undefined when the pronoun stands alone and the current coffee is the
// right reading.
function namedInsteadOfCurrent(value, coffees, current) {
  const message = fold(value);
  const mentions = savedCoffeeMentions(message, coffees);
  const pronoun = message.match(PRONOUN_PHRASE);
  // "This coffee" is the one on screen; only "that one" reaches back.
  const pointsBack = pronoun?.[0].startsWith('that');
  if (mentions.length) {
    // "The El Salvador, is that one ..." points back at what was just named,
    // and the resolver locks it or exposes the candidates when several fit.
    const lastEnd = Math.max(...mentions.map(({ end }) => end));
    if (pointsBack && message.slice(lastEnd, pronoun.index).search(CLAUSE_BREAK) >= 0) {
      const nearest = nearestMentions(mentions).sort((left, right) => left.start - right.start);
      return { reference: [...new Set(nearest.map(({ phrase }) => phrase))].join(' '), coffees: [...new Set(nearest.map(({ coffee }) => coffee))] };
    }
    // "Is the Burundi always this bright? Tell me about this coffee" only
    // names the current coffee. "Is the Honduras better than this one?" and
    // "Not that one, the Honduras" put a second coffee in play, so no single
    // target is trusted.
    const onCurrent = new Set(mentions.filter(({ coffee }) => coffeeKey(coffee) === normalize(current)).map(({ start }) => start));
    return mentions.every(({ start }) => onCurrent.has(start)) ? undefined : null;
  }
  if (!pointsBack) return undefined;
  // A coffee that is not saved cannot be matched by name, but the shape is
  // the same: an earlier clause brings something up ("Just got a bag of
  // Yemen, ...") and "that one" points back at it, not at the chat's coffee.
  const earlier = message.slice(0, pronoun.index);
  const lastBreak = [...earlier.matchAll(CLAUSE_BREAK)].at(-1)?.index ?? -1;
  return lastBreak >= 0 && INTRODUCED_NOUN.test(earlier.slice(0, lastBreak)) ? null : undefined;
}

function candidateCoffee(coffee, coffeeRef) {
  const coffeeName = text(coffee?.name || coffee?.coffeeName);
  if (!coffeeName || !coffeeRef) return null;
  return { coffeeRef, coffeeName };
}

function refForCoffee(coffee, refs = {}) {
  if (!coffee) return null;
  const direct = text(coffee.refKey || coffee.coffeeRef);
  if (direct && refs[direct] === coffee.id) return direct;
  return Object.entries(refs).find(([, id]) => id && id === coffee.id)?.[0] || null;
}

function exactNameReference(userText, coffees = []) {
  const value = ` ${normalize(userText)} `;
  const matches = coffees.map((coffee) => ({ coffee, name: text(coffee?.name || coffee?.coffeeName), normalized: normalize(coffee?.name || coffee?.coffeeName) }))
    .filter((item) => item.normalized && value.includes(` ${item.normalized} `))
    .sort((left, right) => right.normalized.split(' ').length - left.normalized.split(' ').length);
  if (!matches.length) return null;
  const longest = matches.filter((item) => item.normalized.split(' ').length === matches[0].normalized.split(' ').length);
  return longest.length === 1 ? longest[0].name : null;
}

function referenceActionPrefix(value, actionIndex) {
  return String(value || '').slice(0, actionIndex)
    .split(/[,.!?;]|\b(?:but|however|instead|rather than)\b/i)
    .at(-1) || '';
}

function negatedReferenceAction(value, action) {
  return REFERENCE_NEGATOR.test(referenceActionPrefix(value, action.index));
}

function protectedOrdinalReference(value, match) {
  const source = String(value || '');
  const qualifyingActions = [...source.matchAll(EXPLICIT_REFERENCE_ACTION)].filter((action) => {
    if (action.index > match.index) return false;
    const between = source.slice(action.index + action[0].length, match.index);
    return !/\b(?:jar|shelf|bean)\s*#?\s*(?:\d+|one|two|three)\b/i.test(between)
      && !IDENTITY_HEDGE.test(between);
  });
  return qualifyingActions.length > 0 && qualifyingActions.every((action) => negatedReferenceAction(source, action));
}

function explicitOrdinalReference(value) {
  const actions = [...String(value || '').matchAll(EXPLICIT_REFERENCE_ACTION)];
  const matches = [...String(value || '').matchAll(ORDINAL_GLOBAL)];
  if (!actions.length || !matches.length) return null;
  const target = matches.filter((match) => actions.some((action) => {
    if (action.index > match.index) return false;
    const between = String(value || '').slice(action.index + action[0].length, match.index);
    // An earlier target or hedge in the same clause belongs to a different
    // reference. Do not let “show jar 1, maybe jar 3” promote jar 3 merely
    // because the first action precedes both ordinals.
    if (/\b(?:jar|shelf|bean)\s*#?\s*(?:\d+|one|two|three)\b/i.test(between) || IDENTITY_HEDGE.test(between)) return false;
    // A modal attached to the action ("might use jar 3", "maybe we can
    // make jar 3") is still conditional. A new clause after a correction
    // ("..., but use jar 1") gets its own explicit reading.
    const clause = String(value || '').slice(Math.max(0, action.index - 48), action.index).split(/[,.!?;]/).at(-1) || '';
    return !IDENTITY_HEDGE.test(clause) && !negatedReferenceAction(value, action);
  })).at(-1);
  return target?.[0] || null;
}

function referenceCertainty(value, reference) {
  const normalizedValue = normalize(value);
  const normalizedReference = normalize(reference);
  const start = normalizedValue.indexOf(normalizedReference);
  if (start < 0) return 'explicit';
  // A target in an imperative clause is explicit even when the sentence is
  // politely phrased ("Could you make jar 3 ..."). Suffix hedges describe
  // the report, not the identity ("jar 3 tasted muted, I guess").
  // “What did I think of jar 2?” asks about taste. Keep any independent
  // uncertainty about the coffee, such as “I think it was jar 2”.
  const prefix = normalizedValue.slice(0, start)
    .replace(/\bwhat (?:did|do|would) (?:i|you|we) think (?:of|about)\b/g, '');
  if (IDENTITY_HEDGE.test(prefix)) return 'conditional';
  if (explicitOrdinalReference(value)
    || /\b(?:use|make|brew|try|pick|choose|switch\s+to|tell\s+me\s+about|update|change|save|apply|open|show)\b(?:\s+[a-z0-9]+){0,4}$/i.test(prefix)) return 'explicit';
  return 'explicit';
}

function currentName({ coffees, ledger, launchContext, refs }) {
  const named = Array.isArray(ledger?.namedCoffees) ? ledger.namedCoffees.at(-1) : null;
  if (named) {
    const match = coffees.find((coffee) => normalize(coffee?.name || coffee?.coffeeName) === normalize(named));
    if (match) return text(match.name || match.coffeeName);
  }
  const launchRef = text(launchContext?.coffeeRef);
  if (launchRef && refs[launchRef]) {
    const match = coffees.find((coffee) => coffee?.id === refs[launchRef]);
    if (match) return text(match.name || match.coffeeName);
  }
  return null;
}

function deliveredTechniqueProposal(proposal) {
  const experiment = proposal?.techniqueExperiment;
  const hasSelection = [experiment?.techniqueId, experiment?.familyId, experiment?.sourceId]
    .some((value) => typeof value === 'string' && value.trim());
  return proposal?.type === 'recipe_proposal'
    && typeof proposal?.id === 'string' && proposal.id.trim()
    && typeof proposal?.coffeeId === 'string' && proposal.coffeeId.trim()
    && TECHNIQUE_SLOT_KEYS.includes(proposal?.slotKey)
    && TECHNIQUE_EXPERIMENT_KINDS.has(experiment?.kind)
    && hasSelection
    && ((proposal.sourceState === 'absent' && proposal.before === null) || (proposal?.before && typeof proposal.before === 'object' && !Array.isArray(proposal.before)))
    && proposal?.after && typeof proposal.after === 'object' && !Array.isArray(proposal.after)
    && (proposal.status == null || DELIVERED_PROPOSAL_STATUSES.has(proposal.status));
}

function techniqueOrdinal(value) {
  const match = String(value || '').match(/\b(first|1st|second|2nd|third|3rd|last|previous|earlier)\b/i);
  if (!match) return null;
  if (/^(?:last|previous|earlier)$/i.test(match[1])) return -1;
  return { first: 0, '1st': 0, second: 1, '2nd': 1, third: 2, '3rd': 2 }[match[1].toLocaleLowerCase()] ?? null;
}

function techniqueChoiceMatches(userText, proposal) {
  const requested = normalize(userText).split(/\s+/).filter((token) => token && !TECHNIQUE_CHOICE_FILLERS.has(token));
  if (!requested.length) return false;
  const experiment = proposal?.techniqueExperiment || {};
  const sourceIds = [
    experiment.sourceId,
    proposal?.after?.sourceProjection?.sourceId,
    proposal?.after?.sourceLineage?.sourceId,
    proposal?.after?.sourceId,
  ].filter((value) => typeof value === 'string' && value.trim());
  const reviewed = new Set(normalize([
    experiment.name,
    experiment.techniqueId,
    experiment.familyId,
    experiment.sourceId,
    experiment.differences,
    proposal?.after?.techniqueLabel,
  ].filter(Boolean).join(' ')).split(/\s+/).filter(Boolean));
  sourceIds.forEach((sourceId) => {
    const alias = TRUSTED_TECHNIQUE_ALIASES[sourceId.trim()];
    if (alias) alias.forEach((token) => reviewed.add(token));
  });
  return requested.every((token) => reviewed.has(token));
}

function techniqueProposalIdentity(proposal) {
  const experiment = proposal?.techniqueExperiment || {};
  const sourceId = [
    experiment.sourceId,
    proposal?.after?.sourceProjection?.sourceId,
    proposal?.after?.sourceLineage?.sourceId,
    proposal?.after?.sourceId,
    experiment.familyId,
    experiment.techniqueId,
  ].find((value) => typeof value === 'string' && value.trim());
  return [proposal?.coffeeId, proposal?.slotKey, sourceId?.trim() || 'unknown'].join(':');
}

function contextualTechniqueReference(userText, coffees, ledger, launchContext, refs, priorTechniqueProposals = []) {
  const value = text(userText).replace(/[.!?]+$/, '').trim();
  const contextualAlternative = CONTEXTUAL_TECHNIQUE_FOLLOWUP.test(value);
  const comparison = TECHNIQUE_COMPARISON_REFERENCE.test(value);
  const historical = TECHNIQUE_HISTORY_REFERENCE.test(value);
  const techniqueChoice = !contextualAlternative && !comparison && !historical && TECHNIQUE_CHOICE_REFERENCE.test(value);
  if (!contextualAlternative && !comparison && !historical && !techniqueChoice) return null;
  const proposals = (Array.isArray(priorTechniqueProposals) ? priorTechniqueProposals : [])
    .filter(deliveredTechniqueProposal)
    .map((proposal) => ({ proposal, coffee: coffees.find((item) => item?.id === proposal.coffeeId) }))
    .filter((item) => item.coffee);
  if (!proposals.length) return null;
  const current = currentName({ coffees, ledger, launchContext, refs });
  const scoped = current
    ? proposals.filter(({ coffee }) => normalize(coffee?.name || coffee?.coffeeName) === normalize(current))
    : proposals;
  if (!scoped.length) return null;
  if (!current && new Set(scoped.map(({ coffee }) => coffee.id)).size > 1) return null;
  let selected;
  if (comparison) {
    // “Those two” is only meaningful when the two most recent delivered
    // cards are for the same coffee and saved brewer. Otherwise leave the
    // provider to ask rather than guessing across coffees or methods.
    const pair = scoped.slice(-2);
    if (pair.length !== 2 || new Set(pair.map(({ coffee }) => coffee.id)).size !== 1
      || new Set(pair.map(({ proposal }) => proposal.slotKey)).size !== 1) return null;
    selected = pair.at(-1);
  } else if (historical) {
    const ordinal = techniqueOrdinal(value);
    selected = ordinal === -1 ? scoped.at(-1) : ordinal == null ? null : scoped[ordinal];
    if (!selected) return null;
  } else if (techniqueChoice) {
    // A session may retain several preview revisions of the same source
    // card. They are one contextual choice, not separate coffee candidates;
    // retain the newest representative while keeping distinct coffees,
    // slots, and source identities ambiguous.
    const matches = [];
    const seen = new Set();
    for (const item of scoped.filter(({ proposal }) => techniqueChoiceMatches(value, proposal)).reverse()) {
      const identity = techniqueProposalIdentity(item.proposal);
      if (seen.has(identity)) continue;
      seen.add(identity);
      matches.unshift(item);
    }
    if (matches.length !== 1) return null;
    selected = matches[0];
  } else {
    selected = scoped.at(-1);
  }
  const coffeeName = text(selected.coffee?.name || selected.coffee?.coffeeName);
  if (!coffeeName) return null;
  return { reference: coffeeName, current: coffeeName, techniqueSlot: selected.proposal.slotKey, techniqueKind: selected.proposal.techniqueExperiment.kind };
}

function alternativeUndoCandidates(value, coffees, refs) {
  if (!UNDO_REFERENCE_WORD.test(value) || !/\b(?:or|either)\b/i.test(value)) return [];
  const labels = [...String(value || '').matchAll(ORDINAL_GLOBAL)].map((match) => match[0]);
  if (labels.length < 2) return [];
  const seen = new Set();
  return labels.map((label) => resolveCoffeeReference({ reference: label, coffees }))
    .filter((result) => result?.ok && result.coffee)
    .map((result) => {
      const coffeeRef = refForCoffee(result.coffee, refs);
      const coffeeName = text(result.coffee?.name || result.coffee?.coffeeName);
      return coffeeRef && coffeeName ? { coffeeRef, coffeeName, coffee: result.coffee } : null;
    })
    .filter((item) => item && !seen.has(item.coffeeRef) && seen.add(item.coffeeRef));
}

function isSupportedReference(userText, coffees, ledger, launchContext, refs, priorTechniqueProposals = []) {
  const value = text(userText).replace(/[.!?]+$/, '').trim();
  const namedReference = exactNameReference(value, coffees);
  if (namedReference) return { reference: namedReference, certainty: referenceCertainty(value, namedReference) };
  const alternativeCandidates = alternativeUndoCandidates(value, coffees, refs);
  if (alternativeCandidates.length > 1) return { reference: value, certainty: 'ambiguous', alternativeCandidates };
  const explicitOrdinal = explicitOrdinalReference(value);
  if (explicitOrdinal) return { reference: explicitOrdinal, certainty: 'explicit' };
  if (ORDINAL.test(value)) {
    const ordinalMatch = value.match(ORDINAL);
    if (ordinalMatch && protectedOrdinalReference(value, ordinalMatch)) return null;
    const ordinal = value.match(ORDINAL)[0];
    return { reference: ordinal, certainty: referenceCertainty(value, ordinal) };
  }
  if (CURRENT_RECIPE_ACTION.test(value)) {
    const current = currentName({ coffees, ledger, launchContext, refs });
    return current ? { reference: 'current coffee', current } : null;
  }
  if (CURRENT_UNDO_REFERENCE.test(value)) {
    const current = currentName({ coffees, ledger, launchContext, refs });
    return current ? { reference: 'current coffee', current } : null;
  }
  if (CURRENT_RETRY_REFERENCE.test(value)) {
    const current = currentName({ coffees, ledger, launchContext, refs });
    return current ? { reference: 'current coffee', current } : null;
  }
  const phrase = value.replace(/\b(?:this|these) beans\b/i, 'this coffee').match(PRONOUN_PHRASE)?.[0];
  const recipePronoun = phrase ? null : value.match(RECIPE_PRONOUN);
  // "Not this one, the other one" is the OTHER reference below, not a pronoun.
  if ((phrase || recipePronoun) && !OTHER_COFFEE.test(value)) {
    const current = currentName({ coffees, ledger, launchContext, refs });
    const named = namedInsteadOfCurrent(value, coffees, current);
    if (named !== undefined) return named && { ...named, certainty: referenceCertainty(value, named.reference) };
    if (phrase) return { reference: phrase, current, certainty: referenceCertainty(value, phrase) };
    return { reference: `${recipePronoun[1]} coffee`, current };
  }
  if (SUPPORTED_PRONOUN.test(value) || OTHER.test(value) || DESCRIPTOR.test(value)) {
    return { reference: value, current: currentName({ coffees, ledger, launchContext, refs }) };
  }
  return contextualTechniqueReference(value, coffees, ledger, launchContext, refs, priorTechniqueProposals);
}

function publicResult(result, refs) {
  if (result?.ok) {
    const coffeeRef = refForCoffee(result.coffee, refs) || text(result.ref);
    const candidate = candidateCoffee(result.coffee, coffeeRef);
    if (candidate) return { status: 'locked', ...candidate, source: result.source, coffee: result.coffee, refs: result.coffee?.id && coffeeRef && !refs[coffeeRef] ? { [coffeeRef]: result.coffee.id } : {} };
  }
  if (result?.reason === 'ambiguous') {
    const candidates = (result.candidates || []).map((item) => {
      const value = candidateCoffee(item.coffee, refForCoffee(item.coffee, refs) || text(item.ref));
      return value ? { ...value, coffee: item.coffee } : null;
    }).filter(Boolean).slice(0, 3);
    if (candidates.length > 1) return { status: 'ambiguous', candidates };
  }
  return { status: 'none' };
}

function activeReferenceConstraint(ledger) {
  return (Array.isArray(ledger?.entries) ? ledger.entries : []).slice().reverse()
    .find((entry) => entry?.kind === REFERENCE_CONSTRAINT_ENTRY && entry?.status === 'ambiguous' && text(entry.summary))?.summary || null;
}

function appendReferenceConstraint(ledger, reference, evidenceByteCap) {
  return appendLedger(ledger, { kind: REFERENCE_CONSTRAINT_ENTRY, status: 'ambiguous', summary: text(reference) }, {
    maxBytes: Math.min(Number(evidenceByteCap) || MAX_LEDGER_BYTES, MAX_LEDGER_BYTES),
  });
}

function retireReferenceConstraints(ledger) {
  if (!Array.isArray(ledger?.entries)) return ledger;
  return { ...ledger, entries: ledger.entries.filter((entry) => entry?.kind !== REFERENCE_CONSTRAINT_ENTRY) };
}

export function bindRuphusTurn({ userText = '', coffees = [], ledger = {}, launchContext = {}, refs = {}, evidenceByteCap = MAX_LEDGER_BYTES, priorTechniqueProposals = [] } = {}) {
  const inventory = Array.isArray(coffees) ? coffees : [];
  const supported = isSupportedReference(userText, inventory, ledger, launchContext, refs, priorTechniqueProposals);
  if (!supported) return { status: 'none', ledger, refs: {}, launchHintConsumed: false };
  if (supported.certainty === 'ambiguous' && Array.isArray(supported.alternativeCandidates)) {
    return { status: 'ambiguous', candidates: supported.alternativeCandidates, ledger, refs: {}, launchHintConsumed: false };
  }
  // A launch coffee is an established current reference even before the
  // first evidence read has populated namedCoffees. Seed only the resolver's
  // local input; the authoritative ledger is updated only after a lock.
  const resolverLedger = supported.current && (!Array.isArray(ledger?.namedCoffees) || !ledger.namedCoffees.length)
    ? { ...ledger, namedCoffees: [supported.current] }
    : ledger;
  const reference = supported.current && !OTHER.test(supported.reference) && /^(?:this|current|that|earlier|previous)\b/i.test(supported.reference)
    ? supported.current
    : supported.reference;
  const priorConstraint = activeReferenceConstraint(resolverLedger);
  const constrainedReference = priorConstraint && DESCRIPTOR.test(supported.reference)
    ? `${priorConstraint} ${supported.reference}`
    : reference;
  const result = resolveCoffeeReference({ reference: constrainedReference, coffees: supported.coffees || inventory, ledger: resolverLedger });
  const binding = publicResult(result, refs);
  if (binding.status === 'none') return { status: 'none', ledger, refs: {}, launchHintConsumed: false };
  if (binding.status === 'ambiguous') {
    const nextLedger = DESCRIPTOR.test(supported.reference)
      ? appendReferenceConstraint(retireReferenceConstraints(ledger), constrainedReference, evidenceByteCap)
      : ledger;
    return { ...binding, ledger: nextLedger, refs: {}, launchHintConsumed: false };
  }
  // The snapshot can identify a likely candidate without making a hedged
  // statement authoritative. Reuse the existing ambiguity/public-candidate
  // shape so downstream readers can clarify or answer identity-independent
  // questions without a new dispatch or an evidence-read gate.
  if (supported.certainty === 'conditional' && binding.status === 'locked') {
    return {
      ...binding,
      status: 'ambiguous',
      certainty: 'conditional',
      candidates: [{ coffeeRef: binding.coffeeRef, coffeeName: binding.coffeeName, coffee: binding.coffee }],
      ledger,
      refs: {},
      launchHintConsumed: false,
    };
  }
  if (supported.techniqueSlot && binding.status === 'locked') {
    binding.techniqueSlot = supported.techniqueSlot;
    binding.techniqueKind = supported.techniqueKind;
  }

  const focusEntry = {
    kind: FOCUS_ENTRY,
    status: 'available',
    namedCoffees: [binding.coffeeName],
    coffee: {
      name: binding.coffeeName,
      ...(text(binding.coffee?.roaster) ? { roaster: text(binding.coffee.roaster) } : {}),
      ...(text(binding.coffee?.origin) ? { origin: text(binding.coffee.origin) } : {}),
      ...(text(binding.coffee?.process) ? { process: text(binding.coffee.process) } : {}),
    },
  };
  const nextLedger = appendLedger(retireReferenceConstraints(ledger), focusEntry, { maxBytes: Math.min(Number(evidenceByteCap) || MAX_LEDGER_BYTES, MAX_LEDGER_BYTES) });
  const launchHintConsumed = Boolean(launchContext?.launchItem && launchContext?.coffeeRef && launchContext.coffeeRef !== binding.coffeeRef);
  return { ...binding, ledger: nextLedger, refs: binding.refs, launchHintConsumed };
}

export const turnBindingReference = Object.freeze({
  supportedPronoun: SUPPORTED_PRONOUN.source,
  ordinal: ORDINAL.source,
  other: OTHER.source,
});
