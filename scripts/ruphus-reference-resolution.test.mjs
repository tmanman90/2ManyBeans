import assert from 'node:assert/strict';
import test from 'node:test';
import { bindRuphusTurn } from '../api/_lib/ruphusTurnBinder.js';
import { resolveCoffeeReference } from '../src/lib/ruphus/referenceResolver.js';
import { generateManualSourceTechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';
import { explicitMethodFromText, resolveMethod } from '../src/lib/ruphus/methodResolver.js';

const coffees = [
  { id: 'a', refKey: 'c-a', name: 'El Vergel', roaster: 'Good Medicine', origin: 'Colombia', process: 'washed', jarSlot: 1 },
  { id: 'b', refKey: 'c-b', name: 'Colombia La Esperanza', roaster: 'Good Medicine', origin: 'Colombia', process: 'natural', jarSlot: 2 },
];
const SWITCH_HYBRID_SOURCE_ID = 'hario-switch-03-matt-winton-hybrid-24-2022';
const SWITCH_IMMERSION_SOURCE_ID = 'hario-switch-03-instruction-manual-36-2023';
const switchSourceOption = (sourceId, dose = 15) => generateManualSourceTechniqueOption(sourceId, {}, {
  device: 'v60', variant: 'switch', size: '03', model: 'V60 Switch', filter: 'v60-03-paper', material: 'glass', mode: 'hot', dose,
});
const sourceCard = (id, coffeeId, option, before) => ({
  id, type: 'recipe_proposal', status: 'proposed', coffeeId, slotKey: 'v60_hot', before, after: option.recipe,
  techniqueExperiment: {
    kind: 'manual_source_technique', techniqueId: option.id, familyId: option.familyId, sourceId: option.sourceId,
    name: option.name, differences: option.differences, adaptation: option.adaptation,
    sourceRevision: option.sourceRevision, sourceOptionsVersion: option.sourceOptionsVersion,
    sourceNativeWaterUnit: option.sourceWater?.unit || null, sourceDoseGrams: option.sourceDoseGrams, attribution: option.attribution,
  },
});
test('current recipe update follows established coffee without capturing a new target', () => {
  const context = { coffees, refs: { 'c-a': 'a', 'c-b': 'b' }, ledger: { namedCoffees: ['Colombia La Esperanza'] }, launchContext: { coffeeRef: 'c-a' } };
  for (const userText of ['Ok update the recipe', 'Please save my recipe.', 'Can we update the recipe?']) {
    assert.equal(bindRuphusTurn({ ...context, userText }).coffeeRef, 'c-b');
    assert.notEqual(bindRuphusTurn({ coffees, refs: context.refs, userText }).status, 'locked');
  }
  assert.equal(bindRuphusTurn({ ...context, userText: 'Update the recipe for an Ethiopian coffee' }).status, 'none');
  assert.equal(bindRuphusTurn({ ...context, userText: 'Update El Vergel recipe' }).coffeeRef, 'c-a');
});
test('trial recipe references retain the current coffee without inventing one', () => {
  const refs = { 'c-a': 'a', 'c-b': 'b' };
  const ledger = { namedCoffees: ['Colombia La Esperanza'] };
  for (const userText of ['Can you make that Kalita trial recipe permanent?', 'Save this trial.', 'Keep that recipe.']) {
    assert.equal(bindRuphusTurn({ userText, coffees, refs, ledger }).coffeeRef, 'c-b');
    assert.notEqual(bindRuphusTurn({ userText, coffees, refs }).status, 'locked');
  }
  assert.equal(bindRuphusTurn({ userText: 'Use El Vergel instead of that trial.', coffees, refs, ledger }).coffeeRef, 'c-a');
});
test('resolver handles unique jar, close spelling, and ambiguity', () => {
  assert.equal(resolveCoffeeReference({ reference: 'jar #1', coffees }).coffee.id, 'a');
  assert.equal(resolveCoffeeReference({ reference: 'jar one', coffees }).coffee.id, 'a');
  assert.equal(resolveCoffeeReference({ reference: 'El Virgil', coffees }).coffee.id, 'a');
  const ambiguous = resolveCoffeeReference({ reference: 'the Colombian one', coffees });
  assert.equal(ambiguous.ok, false); assert.equal(ambiguous.reason, 'ambiguous'); assert.equal(ambiguous.candidates.length, 2);
  assert.equal(resolveCoffeeReference({ reference: 'the washed one', coffees }).coffee.id, 'a');
});
test('resolver rejects a weak partial match when supplied identity details conflict', () => {
  const inventory = [
    ...coffees,
    { id: 'c', refKey: 'c-c', name: 'Kenya Gachatha', roaster: 'SEY', origin: 'Kenya', process: 'washed', jarSlot: 3 },
  ];
  assert.deepEqual(resolveCoffeeReference({ reference: 'It is a SEY coffee from Burundi.', coffees: inventory }), {
    ok: false,
    reason: 'not_found',
    candidates: [],
  });
});
test('pronouns use only named ledger coffees and do not guess without one', () => {
  const ledger = { namedCoffees: [{ id: 'a', refKey: 'c-a', name: 'El Vergel' }, { id: 'b', refKey: 'c-b', name: 'La Esperanza' }] };
  assert.equal(resolveCoffeeReference({ reference: 'that one', coffees: [], ledger }).coffee.id, 'b');
  assert.equal(resolveCoffeeReference({ reference: 'the first one', coffees: [], ledger }).ok, true);
  assert.equal(resolveCoffeeReference({ reference: 'that one', coffees: [] }).ok, false);
});
test('earlier, other, and back-to-first follow the named conversation order', () => {
  const ledger = { namedCoffees: ['El Vergel'] };
  assert.equal(resolveCoffeeReference({ reference: 'Continue with the earlier coffee.', coffees, ledger }).coffee.id, 'a');
  assert.equal(resolveCoffeeReference({ reference: 'Now the other Colombia.', coffees, ledger }).coffee.id, 'b');
  assert.equal(resolveCoffeeReference({ reference: 'back to the first one', coffees, ledger: { namedCoffees: ['El Vergel', 'Colombia La Esperanza'] } }).coffee.id, 'a');
});

test('trusted turn binding admits exact discourse references but leaves fuzzy and foreign refs to fallback', () => {
  const refs = { 'c-a': 'a', 'c-b': 'b' };
  const first = bindRuphusTurn({ userText: 'Tell me about El Vergel.', coffees, refs });
  assert.deepEqual({ status: first.status, coffeeRef: first.coffeeRef, coffeeName: first.coffeeName }, { status: 'locked', coffeeRef: 'c-a', coffeeName: 'El Vergel' });
  const other = bindRuphusTurn({ userText: 'Now the other Colombia.', coffees, refs, ledger: first.ledger });
  assert.deepEqual({ status: other.status, coffeeRef: other.coffeeRef, coffeeName: other.coffeeName }, { status: 'locked', coffeeRef: 'c-b', coffeeName: 'Colombia La Esperanza' });
  const that = bindRuphusTurn({ userText: 'that one', coffees, refs, ledger: other.ledger });
  assert.equal(that.coffeeRef, 'c-b');
  assert.equal(bindRuphusTurn({ userText: 'back to the first one', coffees, refs, ledger: other.ledger }).coffeeRef, 'c-a');
  assert.equal(bindRuphusTurn({ userText: 'El Virgil', coffees, refs }).status, 'none');
  assert.equal(bindRuphusTurn({ userText: 'jar 2', coffees: [coffees[0]], refs: { 'c-a': 'a', 'c-foreign': 'foreign' } }).status, 'none');
  assert.equal(bindRuphusTurn({ userText: 'jar one', coffees, refs }).coffeeRef, 'c-a');
});

test('retry save pronouns follow the established coffee', () => {
  const refs = { 'c-a': 'a', 'c-b': 'b' };
  const focused = bindRuphusTurn({ userText: 'Tell me about El Vergel.', coffees, refs });
  for (const userText of ['Retry that save.', 'Retry this save']) {
    const result = bindRuphusTurn({ userText, coffees, refs, ledger: focused.ledger, launchContext: { coffeeRef: focused.coffeeRef, launchItem: { kind: 'recipe', method: 'espresso' } } });
    assert.deepEqual({ status: result.status, coffeeRef: result.coffeeRef }, { status: 'locked', coffeeRef: 'c-a' });
  }
});

test('current Undo pronouns follow the established coffee while alternatives stay ambiguous', () => {
  const refs = { 'c-a': 'a', 'c-b': 'b' };
  const focused = bindRuphusTurn({ userText: 'Tell me about El Vergel.', coffees, refs });
  for (const userText of ['nah put it back how it was', 'Could you undo that?', 'Would you put it back, please?']) {
    const result = bindRuphusTurn({ userText, coffees, refs, ledger: focused.ledger, launchContext: { coffeeRef: focused.coffeeRef, launchItem: { kind: 'recipe', method: 'espresso' } } });
    assert.deepEqual({ status: result.status, coffeeRef: result.coffeeRef }, { status: 'locked', coffeeRef: 'c-a' });
  }
  assert.notEqual(bindRuphusTurn({ userText: "Don't put it back.", coffees, refs, ledger: focused.ledger }).status, 'locked');
  assert.notEqual(bindRuphusTurn({ userText: 'Would undo help?', coffees, refs, ledger: focused.ledger }).status, 'locked');
  const alternatives = bindRuphusTurn({ userText: 'Undo jar one or jar two?', coffees, refs, ledger: focused.ledger });
  assert.equal(alternatives.status, 'ambiguous');
  assert.deepEqual(alternatives.candidates.map(({ coffeeRef, coffeeName }) => ({ coffeeRef, coffeeName })), [
    { coffeeRef: 'c-a', coffeeName: 'El Vergel' },
    { coffeeRef: 'c-b', coffeeName: 'Colombia La Esperanza' },
  ]);
});

test('qualified references keep hedged identity conditional while imperatives stay authoritative', () => {
  const refs = { 'c-a': 'a', 'c-b': 'b' };
  const hedged = bindRuphusTurn({ userText: 'It might have been jar 2.', coffees, refs });
  assert.equal(hedged.status, 'ambiguous');
  assert.equal(hedged.certainty, 'conditional');
  assert.deepEqual(hedged.candidates.map(({ coffeeRef, coffeeName }) => ({ coffeeRef, coffeeName })), [{ coffeeRef: 'c-b', coffeeName: 'Colombia La Esperanza' }]);
  assert.equal(hedged.ledger.entries?.length || 0, 0);

  const politeImperative = bindRuphusTurn({ userText: 'Could you make jar 2?', coffees, refs });
  assert.deepEqual({ status: politeImperative.status, coffeeRef: politeImperative.coffeeRef }, { status: 'locked', coffeeRef: 'c-b' });

  const modalAction = bindRuphusTurn({ userText: 'Maybe we can use jar 2.', coffees, refs });
  assert.equal(modalAction.status, 'ambiguous');
  assert.equal(modalAction.certainty, 'conditional');

  const sensoryHedge = bindRuphusTurn({ userText: 'Jar 2 tastes muted, I guess.', coffees, refs });
  assert.deepEqual({ status: sensoryHedge.status, coffeeRef: sensoryHedge.coffeeRef }, { status: 'locked', coffeeRef: 'c-b' });

  const corrected = bindRuphusTurn({ userText: 'I might have used jar 2, but use jar 1 now.', coffees, refs });
  assert.deepEqual({ status: corrected.status, coffeeRef: corrected.coffeeRef }, { status: 'locked', coffeeRef: 'c-a' });

  const namedHedge = bindRuphusTurn({ userText: 'It might have been El Vergel.', coffees, refs });
  assert.equal(namedHedge.status, 'ambiguous');
  assert.equal(namedHedge.certainty, 'conditional');
  const namedImperative = bindRuphusTurn({ userText: 'Could you make El Vergel?', coffees, refs });
  assert.deepEqual({ status: namedImperative.status, coffeeRef: namedImperative.coffeeRef }, { status: 'locked', coffeeRef: 'c-a' });
  const separatedHedge = bindRuphusTurn({ userText: 'Show jar 1, maybe it was jar 2.', coffees, refs });
  assert.deepEqual({ status: separatedHedge.status, coffeeRef: separatedHedge.coffeeRef }, { status: 'locked', coffeeRef: 'c-a' });
  const namedHedgeAction = bindRuphusTurn({ userText: 'Maybe use Colombia La Esperanza.', coffees, refs });
  assert.equal(namedHedgeAction.status, 'ambiguous');
  assert.equal(namedHedgeAction.certainty, 'conditional');
});

test('asking about a previous impression is distinct from guessing the identity of a coffee', () => {
  const refs = { 'c-a': 'a', 'c-b': 'b' };
  for (const userText of ['What did I think of my last jar 2 V60?', 'What do you think about jar 2?']) {
    const binding = bindRuphusTurn({ userText, coffees, refs });
    assert.equal(binding.status, 'locked');
    assert.equal(binding.coffeeRef, 'c-b');
  }
  for (const userText of ['I think it was jar 2.', 'What did I think of that V60? Maybe jar 2.']) {
    assert.equal(bindRuphusTurn({ userText, coffees, refs }).certainty, 'conditional');
  }
});

test('protective bean clauses do not override positive bean or method focus', () => {
  const refs = { 'c-a': 'a', 'c-b': 'b' };
  const userText = "Use jar 2 for V60. Don't change jar 1's espresso recipe.";
  const binding = bindRuphusTurn({ userText, coffees, refs });
  assert.deepEqual({ status: binding.status, coffeeRef: binding.coffeeRef }, { status: 'locked', coffeeRef: 'c-b' });
  assert.equal(explicitMethodFromText(userText), 'v60_hot');
  assert.equal(resolveMethod({ userText, coffeeRef: 'c-b', methodFocus: { displayName: 'espresso' }, methodFocusCoffeeRef: 'c-b', recipeSlots: ['v60_hot', 'espresso'] }).slot, 'v60_hot');

  const reversed = bindRuphusTurn({ userText: "Don't change jar 1's espresso recipe; use jar 2 for V60 now.", coffees, refs });
  assert.deepEqual({ status: reversed.status, coffeeRef: reversed.coffeeRef }, { status: 'locked', coffeeRef: 'c-b' });
  assert.equal(explicitMethodFromText("Don't change jar 1's espresso recipe; use jar 2 for V60 now."), 'v60_hot');

  const conjunction = "Don't change jar 1's espresso recipe but use jar 2 for V60 now.";
  const conjunctionBinding = bindRuphusTurn({ userText: conjunction, coffees, refs });
  assert.deepEqual({ status: conjunctionBinding.status, coffeeRef: conjunctionBinding.coffeeRef }, { status: 'locked', coffeeRef: 'c-b' });
  assert.equal(explicitMethodFromText(conjunction), 'v60_hot');

  const sensory = bindRuphusTurn({ userText: 'Jar 1 is not sour with hot Kalita.', coffees, refs });
  assert.deepEqual({ status: sensory.status, coffeeRef: sensory.coffeeRef }, { status: 'locked', coffeeRef: 'c-a' });
  assert.equal(explicitMethodFromText('Jar 1 is not sour with hot Kalita.'), 'kalita_hot');
});

test('a protected ordinal leaves the established coffee for the next current-recipe turn', () => {
  const refs = { 'c-a': 'a', 'c-b': 'b' };
  const focused = bindRuphusTurn({ userText: 'Use jar 2 for V60.', coffees, refs });
  assert.equal(focused.coffeeRef, 'c-b');
  const protectedTurn = bindRuphusTurn({ userText: "Don't change jar 1's espresso recipe. Use V60 now.", coffees, refs, ledger: focused.ledger });
  assert.notEqual(protectedTurn.status, 'locked');
  const followup = bindRuphusTurn({ userText: 'Show the current recipe.', coffees, refs, ledger: protectedTurn.ledger });
  assert.equal(followup.coffeeRef, 'c-b');
});

test('trusted binding exposes genuine bounded ambiguity without guessing', () => {
  const result = bindRuphusTurn({ userText: 'the Colombian one', coffees, refs: { 'c-a': 'a', 'c-b': 'b' } });
  assert.equal(result.status, 'ambiguous');
  assert.deepEqual(result.candidates.map(({ coffeeRef, coffeeName }) => ({ coffeeRef, coffeeName })), [
    { coffeeRef: 'c-a', coffeeName: 'El Vergel' },
    { coffeeRef: 'c-b', coffeeName: 'Colombia La Esperanza' },
  ]);
});

test('trusted binding carries one active descriptor constraint into the next clarification', () => {
  const refs = { 'c-a': 'a', 'c-b': 'b' };
  const ambiguous = bindRuphusTurn({ userText: 'the Colombian one', coffees, refs });
  assert.equal(ambiguous.status, 'ambiguous');
  assert.equal(ambiguous.ledger.entries.at(-1).kind, 'coffee_reference_constraint');
  const resolved = bindRuphusTurn({ userText: 'the washed one', coffees, refs, ledger: ambiguous.ledger });
  assert.deepEqual({ status: resolved.status, coffeeRef: resolved.coffeeRef, coffeeName: resolved.coffeeName }, { status: 'locked', coffeeRef: 'c-a', coffeeName: 'El Vergel' });
  assert.equal(resolved.ledger.entries.some((entry) => entry.kind === 'coffee_reference_constraint'), false);
});

test('trusted turn binding seeds a valid launch coffee for current references before evidence exists', () => {
  const result = bindRuphusTurn({
    userText: 'Tell me about this coffee.',
    coffees,
    launchContext: { coffeeRef: 'c-a', surface: 'direct' },
    refs: { 'c-a': 'a', 'c-b': 'b' },
    ledger: { entries: [], namedCoffees: [] },
  });
  assert.deepEqual({ status: result.status, coffeeRef: result.coffeeRef, coffeeName: result.coffeeName }, { status: 'locked', coffeeRef: 'c-a', coffeeName: 'El Vergel' });
});

test('bare technique follow-up binds only to a delivered current-session proposal', () => {
  const proposal = {
    id: 'proposal-technique', type: 'recipe_proposal', status: 'attempt_created', coffeeId: 'a', slotKey: 'v60_hot',
    before: { coffeeGrams: 15 }, after: { coffeeGrams: 15 },
    techniqueExperiment: { kind: 'v60_technique', techniqueId: 'technique-one', familyId: 'family-one', sourceId: 'source-one' },
  };
  const bound = bindRuphusTurn({ userText: 'Show me another one', coffees, refs: { 'c-a': 'a', 'c-b': 'b' }, priorTechniqueProposals: [proposal] });
  assert.equal(bound.status, 'locked');
  assert.equal(bound.coffeeRef, 'c-a');
  assert.equal(bound.techniqueSlot, 'v60_hot');
  assert.equal(bound.techniqueKind, 'v60_technique');

  const noHistory = bindRuphusTurn({ userText: 'Show me another one', coffees, refs: { 'c-a': 'a', 'c-b': 'b' } });
  assert.equal(noHistory.status, 'none');
  const proseOnly = bindRuphusTurn({
    userText: 'Show me another one', coffees, refs: { 'c-a': 'a', 'c-b': 'b' },
    priorTechniqueProposals: [{ type: 'assistant_message', coffeeId: 'a', text: 'I showed you a technique card.' }],
  });
  assert.equal(proseOnly.status, 'none');
});

test('a named technique clarification binds only to one delivered source card', () => {
  const hybridOption = switchSourceOption(SWITCH_HYBRID_SOURCE_ID);
  const immersionOption = switchSourceOption(SWITCH_IMMERSION_SOURCE_ID);
  const hybrid = sourceCard('hybrid', 'a', hybridOption, hybridOption.recipe);
  const immersion = sourceCard('immersion', 'a', immersionOption, hybridOption.recipe);
  const bound = bindRuphusTurn({ userText: 'Full immersion', coffees, refs: {}, priorTechniqueProposals: [hybrid, immersion] });
  assert.equal(bound.status, 'locked');
  assert.equal(bound.coffeeRef, 'c-a');
  assert.equal(bound.techniqueSlot, 'v60_hot');
  assert.equal(bound.techniqueKind, 'manual_source_technique');

  const noHistory = bindRuphusTurn({ userText: 'Full immersion', coffees, refs: {} });
  assert.equal(noHistory.status, 'none');
  const duplicate = sourceCard('immersion-preview-revision', 'a', immersionOption, hybridOption.recipe);
  const duplicateBound = bindRuphusTurn({ userText: 'Full immersion', coffees, refs: {}, priorTechniqueProposals: [hybrid, immersion, duplicate] });
  assert.equal(duplicateBound.status, 'locked', 'preview revisions of one source/coffee/slot remain one contextual choice');
  assert.equal(duplicateBound.coffeeRef, 'c-a');
  const foreign = sourceCard('foreign-immersion', 'b', immersionOption, hybridOption.recipe);
  const mixed = bindRuphusTurn({ userText: 'Full immersion', coffees, refs: {}, priorTechniqueProposals: [immersion, foreign] });
  assert.equal(mixed.status, 'none', 'an ambiguous source choice cannot guess a coffee');
});

test('bare technique follow-up stays unbound when retained proposals point at multiple coffees', () => {
  const proposal = (id, coffeeId) => ({
    id, type: 'recipe_proposal', status: 'proposed', coffeeId, slotKey: 'v60_hot',
    before: { coffeeGrams: 15 }, after: { coffeeGrams: 15 },
    techniqueExperiment: { kind: 'v60_technique', techniqueId: id, familyId: id, sourceId: `${id}-source` },
  });
  const result = bindRuphusTurn({
    userText: 'Show me another one', coffees, refs: { 'c-a': 'a', 'c-b': 'b' },
    priorTechniqueProposals: [proposal('one', 'a'), proposal('two', 'b')],
  });
  assert.equal(result.status, 'none');
});

test('read-only comparison and historical technique references bind only to delivered same-session cards', () => {
  const hybridOption = switchSourceOption(SWITCH_HYBRID_SOURCE_ID);
  const immersionOption = switchSourceOption(SWITCH_IMMERSION_SOURCE_ID);
  const retained = [
    sourceCard('hybrid-card', 'a', hybridOption, hybridOption.recipe),
    sourceCard('immersion-card', 'a', immersionOption, hybridOption.recipe),
  ];
  const compare = bindRuphusTurn({ userText: 'Compare those two', coffees, refs: {}, priorTechniqueProposals: retained });
  assert.equal(compare.status, 'locked');
  assert.equal(compare.coffeeRef && compare.refs[compare.coffeeRef], 'a');
  assert.equal(compare.techniqueSlot, 'v60_hot');

  const firstAgain = bindRuphusTurn({ userText: 'Show me the first one again', coffees, refs: {}, priorTechniqueProposals: retained });
  assert.equal(firstAgain.status, 'locked');
  assert.equal(firstAgain.coffeeRef, compare.coffeeRef);
  assert.equal(firstAgain.techniqueSlot, 'v60_hot');

  const noHistory = bindRuphusTurn({ userText: 'Compare those two', coffees, refs: {} });
  assert.equal(noHistory.status, 'none');
  const mixed = bindRuphusTurn({
    userText: 'Compare those two', coffees, refs: {},
    priorTechniqueProposals: [retained[0], sourceCard('foreign-card', 'b', immersionOption, hybridOption.recipe)],
  });
  assert.equal(mixed.status, 'none');
});

// The saved coffees of the held-out eval account (AE53, AE56): three jars, one
// coffee off rotation and three sealed bags. The chat is on the Burundi.
const shelf = [
  { id: 'burundi', refKey: 'c-burundi', name: 'Burundi Gahahe', roaster: 'Passenger Coffee', origin: 'Burundi', process: 'washed', status: 'ACTIVE', jarSlot: 1 },
  { id: 'honduras', refKey: 'c-honduras', name: 'Honduras Las Moras', roaster: 'Counter Culture Coffee', origin: 'Honduras', process: 'natural', status: 'ACTIVE', jarSlot: 2 },
  { id: 'brazil', refKey: 'c-brazil', name: 'Brazil Serra Negra', roaster: 'Verve Coffee Roasters', origin: 'Brazil', process: 'pulped natural', status: 'ACTIVE', jarSlot: 3 },
  { id: 'salvador', name: 'El Salvador Los Naranjos', roaster: 'George Howell Coffee', origin: 'El Salvador', process: 'washed', status: 'ACTIVE', jarSlot: null },
  { id: 'mexico', name: 'Mexico Ozolotepec', roaster: 'Equator Coffees', origin: 'Mexico', process: 'washed', status: 'SEALED', jarSlot: null },
  { id: 'peru', name: 'Peru La Lima', roaster: 'Passenger Coffee', origin: 'Peru', process: 'washed', status: 'SEALED', jarSlot: null },
  { id: 'old-brazil', name: 'Brazil Daterra', roaster: 'Onyx Coffee Lab', origin: 'Brazil', process: 'natural', status: 'FINISHED', jarSlot: null },
];
const shelfRefs = { 'c-burundi': 'burundi', 'c-honduras': 'honduras', 'c-brazil': 'brazil' };
const onBurundi = (userText) => bindRuphusTurn({ userText, coffees: shelf, refs: shelfRefs, ledger: { entries: [], namedCoffees: ['Burundi Gahahe'] } });
const outcome = (binding) => binding.status === 'locked' ? binding.coffeeName : binding.status === 'ambiguous' ? binding.candidates.map((item) => item.coffeeName) : null;

test('a coffee named in the message outranks "that one" (AE56, AE53)', () => {
  const cases = [
    ['What about the El Salvador, is that one still in here?', 'El Salvador Los Naranjos'],
    ['What about El Salvador, is that one still in here?', 'El Salvador Los Naranjos'],
    ["Right, I haven't added it yet. What about the El Salvador, is that one still in here?", 'El Salvador Los Naranjos'],
    ['And the Los Naranjos? Is that coffee still good?', 'El Salvador Los Naranjos'],
    ['The George Howell - can I brew that one iced?', 'El Salvador Los Naranjos'],
    ['The Brazil, on the Kalita. Go ahead and scale that one.', 'Brazil Serra Negra'],
    ['What about the Brazilian, is that one ready?', 'Brazil Serra Negra'],
  ];
  for (const [userText, expected] of cases) {
    assert.equal(outcome(onBurundi(userText)), expected, userText);
    // The eval runner's shape: nothing named yet, the Burundi only a launch leftover.
    assert.equal(outcome(bindRuphusTurn({ userText, coffees: shelf, refs: shelfRefs, launchContext: { surface: 'direct', coffeeRef: 'c-burundi' } })), expected, userText);
    assert.equal(outcome(bindRuphusTurn({ userText, coffees: shelf, refs: shelfRefs })), expected, `${userText} (nothing in focus)`);
  }
  const moved = onBurundi('What about the El Salvador, is that one still in here?');
  assert.equal(moved.refs[moved.coffeeRef], 'salvador', 'an off-rotation coffee gets a usable ref');
  const followUp = bindRuphusTurn({ userText: 'Is that one washed?', coffees: shelf, refs: { ...shelfRefs, ...moved.refs }, ledger: moved.ledger });
  assert.equal(outcome(followUp), 'El Salvador Los Naranjos', 'the next bare pronoun follows the coffee just named');
});

test('"that one" after a reference that fits several saved coffees asks instead of guessing', () => {
  const sealed = onBurundi('The Mexico and the Peru, is that one ready to open?');
  assert.deepEqual(outcome(sealed), ['Mexico Ozolotepec', 'Peru La Lima']);
  assert.equal(sealed.ledger.entries.length, 0, 'asking does not move the focus');
  const colombias = { coffees, refs: { 'c-a': 'a', 'c-b': 'b' }, ledger: { namedCoffees: ['El Vergel'] } };
  assert.deepEqual(outcome(bindRuphusTurn({ ...colombias, userText: 'What about the Colombia, is that one washed?' })), ['El Vergel', 'Colombia La Esperanza']);
  const hedged = onBurundi('Maybe the El Salvador, is that one in here?');
  assert.equal(hedged.certainty, 'conditional');
  assert.deepEqual(outcome(hedged), ['El Salvador Los Naranjos']);
});

test('a phrase that fits several saved coffees means the nearest one: a jar, then a sealed bag, then the archive', () => {
  const onHonduras = (userText) => bindRuphusTurn({ userText, coffees: shelf, refs: shelfRefs, ledger: { entries: [], namedCoffees: ['Honduras Las Moras'] } });
  assert.equal(outcome(onHonduras('What about the Passenger, is that one washed?')), 'Burundi Gahahe', 'the jar, not the sealed Peru');
  assert.equal(outcome(onHonduras('What about the Passenger Peru, is that one ready to open?')), 'Peru La Lima', 'both words together pick the sealed bag');
  assert.equal(outcome(onHonduras('The Brazil, is that one ready?')), 'Brazil Serra Negra', 'the jar, not the finished Brazil');
  assert.equal(outcome(onHonduras('And the Onyx? Is that one all gone?')), 'Brazil Daterra', 'a finished coffee is still found when nothing nearer fits');
});

test('a second coffee or an unsaved coffee in the message is never bound to the current coffee', () => {
  for (const userText of [
    'what about the el salvador is that one still in here',
    'Is the Honduras better than this one?',
    'Not that one, the Honduras.',
    'Use the Honduras instead of that trial.',
    'I opened the Honduras today. How should I brew this one?',
    'What about the Yemen, is that one still in here?',
    'Just got a bag of Yemen Haraaz from Proud Mary. What recipe do I have for that one?',
    'I just bought a new Honduras from Sey, do I have a recipe for that one?',
    'Just got a bag of Yemen from Passenger. What recipe do I have for that one?',
    'Not this one, the other one.',
    'That other one',
  ]) {
    const binding = onBurundi(userText);
    assert.equal(binding.status, 'none', userText);
    assert.equal(binding.ledger.entries.length, 0, userText);
  }
  const colombias = { coffees, refs: { 'c-a': 'a', 'c-b': 'b' }, ledger: { namedCoffees: ['El Vergel'] } };
  assert.equal(bindRuphusTurn({ ...colombias, userText: 'That other Colombia' }).coffeeRef, 'c-b');
});

test('a pronoun with nothing else to point at still means the current coffee', () => {
  for (const userText of [
    'Is that one still in here?',
    'Thanks, is that one washed?',
    'Tell me about this coffee.',
    'How should I brew that coffee on the V60?',
    'Is this coffee from Passenger?',
    'Is that one from Brazil?',
    'Does this one taste like Honduras?',
    'Is this coffee Brazilian?',
    'The Burundi, is that one washed?',
    'I used the V60 today. Is this coffee supposed to taste sour?',
    'Any other tips for this coffee?',
    'Save this trial.',
    'Keep that recipe.',
  ]) assert.equal(outcome(onBurundi(userText)), 'Burundi Gahahe', userText);
});
