import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRuphusTools } from '../api/_lib/ruphusTools.js';
import { buildRuphusContext } from '../api/_lib/ruphusContext.js';
import { localDaysAgo } from './test-dates.mjs';
import { sanitizeEvidence } from '../src/lib/ruphus/sanitizeEvidence.js';
import { buildDynamicEvidenceBlock } from '../api/_lib/ruphusPrompt.js';
import { generateV60IcedRecipe } from '../src/lib/v60IcedAdapter.js';
import { absentRecipeSourceHash } from '../src/lib/ruphus/recipeSourceState.js';
import { executableFixtureRecipe } from './seed-ruphus-dev-fixture.mjs';

test('long restored conversations fit the provider budget without deleting transcript or latest exchange', async () => {
  const conversation = Array.from({ length: 20 }, (_, i) => [
    { role: 'user', content: `Earlier question ${i}. ${'Coffee conversation. '.repeat(8)}` },
    { role: 'assistant', content: `Earlier answer ${i}. ${'Coffee advice. '.repeat(8)}` },
  ]).flat();
  conversation.push({ role: 'user', content: 'Use the Kalita recipe.' }, { role: 'assistant', content: 'Keep the dose unchanged and reduce water by 10 g.' });
  const original = structuredClone(conversation);
  const ledger = { entries: [{ kind: 'coffee_focus', status: 'available', namedCoffees: ['Colombia'] }] };
  const context = await buildRuphusContext({ uid: 'u1', contextRef: { surface: 'direct' }, userText: 'Actually use jar 3 with v60', conversation, ledger, evidenceByteCap: 4096,
    readers: { listCoffees: async () => [{ id: 'coffee-3', name: 'Kenya', jarSlot: 3, status: 'ACTIVE' }] } });
  assert.deepEqual(conversation, original);
  assert.deepEqual(context.conversation.slice(-2), original.slice(-2));
  assert.ok(context.conversation.length < conversation.length);
  assert.equal(context.conversation[0].role, 'user');
  assert.equal(context.turnBinding.coffeeName, 'Kenya');
  assert.equal(context.methodBinding.slot, 'v60_hot');
  assert.equal(sanitizeEvidence({ userText: context.userText, launchContext: context.launchContext, conversation: context.conversation, ledger: context.ledger }, { maxBytes: 4096 }).truncated, false);
});

test('context accepts direct and typed launch clues without preloading record-shaped evidence', async () => {
  const owners = [];
  const context = await buildRuphusContext({ uid: 'u1', contextRef: { surface: 'direct' }, userText: 'What should I brew?', evidenceByteCap: 10000, readers: { listCoffees: async ({ uid }) => { owners.push(uid); return [{ id: 'coffee-1', name: 'El Vergel', jarSlot: 1, status: 'ACTIVE', recipes: ['v60_hot'] }]; }, readSetup: async () => ({ defaultMethod: 'v60_hot', grinder: 'Ode 4.2', units: 'metric' }) } });
  assert.deepEqual(owners, ['u1']); assert.equal(context.launchContext.surface, 'direct'); assert.equal(context.launchCoffeeId, null); assert.match(context.rotationSnapshot.text, /El Vergel/); assert.equal(context.recipe, undefined);
});
test('failed espresso retry wording inherits the authenticated current coffee and method', async () => {
  const context = await buildRuphusContext({
    uid: 'u1',
    contextRef: { surface: 'direct', coffeeRef: 'coffee-1' },
    userText: "didn't work? try again pls",
    ledger: {
      entries: [
        { kind: 'coffee_focus', status: 'available', namedCoffees: ['Cocoa Garden'] },
        { kind: 'method_focus', status: 'available', namedCoffees: ['Cocoa Garden'], methodFocus: { displayName: 'espresso' } },
      ],
    },
    evidenceByteCap: 10000,
    readers: {
      listCoffees: async () => [{ id: 'coffee-1', name: 'Cocoa Garden', jarSlot: 1, status: 'ACTIVE' }],
      readSetup: async () => ({ defaultMethod: 'espresso', espressoMachine: 'breville-barista-express', espressoBasket: 'stock-double-single-wall', espressoGrinder: 'integrated', espressoSetupConfirmed: true }),
    },
  });
  assert.equal(context.turnBinding.status, 'locked');
  assert.equal(context.turnBinding.coffeeName, 'Cocoa Garden');
  assert.equal(context.methodBinding.slot, 'espresso');
});
test('history compaction reserves the latest exchange ahead of older UTF-8 memory', async () => {
  const conversation = [{ role: 'user', content: 'I used the Kalita.' }, { role: 'assistant', content: 'Reduce water by 10 g.' }];
  const ledger = { entries: Array.from({ length: 4 }, () => ({ kind: 'tastings', status: 'available', summary: '☕'.repeat(220) })) };
  const original = structuredClone(ledger);
  const context = await buildRuphusContext({ uid: 'u1', contextRef: { surface: 'direct' }, userText: 'Yes', conversation, ledger, evidenceByteCap: 1024, readers: { listCoffees: async () => [] } });
  assert.deepEqual(context.conversation, conversation);
  assert.deepEqual(ledger, original);
  assert.equal(sanitizeEvidence({ userText: context.userText, launchContext: context.launchContext, conversation: context.conversation, ledger: context.ledger }, { maxBytes: 1024 }).truncated, false);
});
test('oversized current requests still fail closed instead of silently changing user intent', async () => {
  await assert.rejects(buildRuphusContext({ uid: 'u1', contextRef: { surface: 'direct' }, userText: '☕'.repeat(2000), evidenceByteCap: 4096, readers: { listCoffees: async () => [] } }), { code: 'evidence_too_large' });
});
test('context rejects legacy cage fields and forged owner hints', async () => {
  const readers = { listCoffees: async () => [] };
  await assert.rejects(() => buildRuphusContext({ uid: 'u1', contextRef: { surface: 'direct', slotKey: 'v60_hot' }, readers }), /not valid/);
  await assert.rejects(() => buildRuphusContext({ uid: 'u1', contextRef: { surface: 'direct', ownerId: 'evil' }, readers }), /server-bound/);
});
test('context keeps raw refs server-side and carries validated session state', async () => {
  const context = await buildRuphusContext({ uid: 'u1', contextRef: { surface: 'direct', coffeeRef: 'coffee-1', launchItem: { kind: 'brew', ref: 'brew-1' } }, userText: 'older brew', conversation: [{ role: 'user', content: 'older brew' }], sessionState: { lastActivityAt: 1, boundaryIndex: 0, launchHintConsumed: true, olderReference: true }, evidenceByteCap: 10000, readers: { listCoffees: async () => [{ id: 'coffee-1', name: 'El Vergel', jarSlot: 1, status: 'ACTIVE', recipes: ['v60_hot'] }], readSetup: async () => ({ defaultMethod: 'v60_hot', grinder: 'Ode', units: 'metric' }), readLaunchItem: async ({ coffeeRef }) => { assert.equal(coffeeRef, 'coffee-1'); return { ok: true }; } } });
  assert.equal(context.rotationSnapshot.refs, undefined); assert.doesNotMatch(JSON.stringify(context.rotationSnapshot), /coffee-1/); assert.equal(context.sessionState.launchHintConsumed, true); assert.equal(context.historyWidened, true); assert.equal(Object.values(context.__ruphusRefs).includes('coffee-1'), true);
});
test('launch coffee outside the three-line rotation snapshot gets an owner-scoped opaque ref', async () => {
  const context = await buildRuphusContext({ uid: 'u1', contextRef: { surface: 'bean_card', coffeeRef: 'coffee-4' }, evidenceByteCap: 10000, readers: { listCoffees: async () => Array.from({ length: 4 }, (_, index) => ({ id: `coffee-${index + 1}`, name: `Coffee ${index + 1}`, jarSlot: index + 1, status: 'ACTIVE' })), readSetup: async () => ({}) } });
  assert.match(context.launchCoffeeId, /^c/); assert.equal(context.__ruphusRefs[context.launchCoffeeId], 'coffee-4'); assert.doesNotMatch(JSON.stringify(context.rotationSnapshot), /coffee-4/);
});
test('direct chat locks an explicitly named brewer ahead of the saved default and carries corrections', async () => {
  const readers = {
    listCoffees: async () => [{ id: 'coffee-1', name: 'Colombia La Esperanza', jarSlot: 1, status: 'ACTIVE' }],
    readSetup: async () => ({ defaultMethod: 'aiden', grinder: 'Ode' }),
  };
  const first = await buildRuphusContext({
    uid: 'u1',
    contextRef: { surface: 'direct' },
    userText: 'I tried the Colombia in jar 1 with the Kalita 155 recipe and it tasted watery.',
    evidenceByteCap: 4096,
    readers,
  });
  assert.equal(first.turnBinding.coffeeName, 'Colombia La Esperanza');
  assert.deepEqual(first.methodBinding, { status: 'locked', slot: 'kalita_hot', displayName: 'hot Kalita 155', source: 'M1' });
  assert.equal(first.ledger.entries.some((entry) => entry.kind === 'method_focus' && entry.methodFocus?.displayName === 'hot Kalita 155'), true);

  const correction = await buildRuphusContext({
    uid: 'u1',
    contextRef: { surface: 'direct' },
    userText: "Huh no, I didn't brew this on Aiden.",
    conversation: [{ role: 'user', content: 'I used the Kalita 155 recipe.' }],
    ledger: first.ledger,
    evidenceByteCap: 4096,
    readers,
  });
  assert.equal(correction.methodBinding.slot, 'kalita_hot');
});

test('context preserves a hedged candidate without changing active focus or forcing a read', async () => {
  const context = await buildRuphusContext({
    uid: 'u1',
    contextRef: { surface: 'direct', coffeeRef: 'coffee-1' },
    userText: 'It might have been jar 2.',
    evidenceByteCap: 10000,
    readers: {
      listCoffees: async () => [
        { id: 'coffee-1', name: 'El Vergel', jarSlot: 1, status: 'ACTIVE', recipes: ['v60_hot'] },
        { id: 'coffee-2', name: 'Colombia La Esperanza', jarSlot: 2, status: 'ACTIVE', recipes: ['v60_hot'] },
      ],
      readSetup: async () => ({ defaultMethod: 'v60_hot' }),
    },
  });
  assert.deepEqual(context.turnBinding, {
    status: 'ambiguous',
    certainty: 'conditional',
    candidates: [{ coffeeRef: context.turnBinding.candidates[0].coffeeRef, coffeeName: 'Colombia La Esperanza' }],
  });
  assert.equal(context.__ruphusTurnBinding.status, 'ambiguous');
  assert.equal(context.__ruphusTurnBinding.certainty, 'conditional');
  assert.equal(context.ledger.entries.some((entry) => entry.kind === 'coffee_focus'), false);
  assert.equal(context.__ruphusRefs[context.launchCoffeeId], 'coffee-1');
  const evidenceBlock = buildDynamicEvidenceBlock({ turnBinding: context.turnBinding });
  assert.match(evidenceBlock, /CONDITIONAL_TURN_TARGET/);
  assert.match(evidenceBlock, /not an authoritative identity selection/);
  assert.doesNotMatch(evidenceBlock, /AUTHORITATIVE_TURN_TARGET/);
});

test('context exposes only the exact editable review as typed current recipe context', async () => {
  const after = generateV60IcedRecipe({}, { dose: 20 });
  const proposal = {
    type: 'recipe_proposal', id: 'p-iced', status: 'proposed', coffeeId: 'coffee-1', slotKey: 'v60_iced',
    sourceState: 'absent', sourceHash: absentRecipeSourceHash('v60_iced'), before: null, after,
  };
  const context = await buildRuphusContext({
    uid: 'u1', contextRef: { surface: 'direct' }, userText: 'Make it 25 grams instead',
    ledger: { entries: [
      { kind: 'coffee_focus', status: 'available', namedCoffees: ['Jar one'] },
      { kind: 'method_focus', status: 'available', namedCoffees: ['Jar one'], methodFocus: { displayName: 'iced V60' } },
    ] }, priorTechniqueProposals: [proposal], evidenceByteCap: 10000,
    readers: { listCoffees: async () => [{ id: 'coffee-1', name: 'Jar one', jarSlot: 1, status: 'ACTIVE' }] },
  });
  assert.deepEqual(context.currentReview, { editable: true, status: 'proposed', sourceState: 'absent', slot: 'v60_iced', mode: 'iced', variant: 'classic', size: '02' });
  const block = buildDynamicEvidenceBlock(context);
  assert.match(block, /CURRENT_RECIPE_REVIEW/);
  assert.match(block, /read_recipe.*propose_recipe_change/);
  assert.match(block, /serving-dose-only follow-up/);
});

test('context and provider block carry the sealed shelf as unopened bags without raw IDs', async () => {
  const coffees = [
    { id: 'firestore-jar-1', name: 'El Vergel', origin: 'Colombia', process: 'Washed', jarSlot: 1, status: 'ACTIVE' },
    { id: 'firestore-sealed-1', name: 'Kafiex Colombia', roaster: 'Kafiex', origin: 'Colombia', process: 'Natural', status: 'SEALED', roastDate: localDaysAgo(12), degasMin: 3, peakStart: 10, peakEnd: 30 },
    { id: 'firestore-sealed-2', name: 'Fritz Ethiopia', roaster: 'Fritz', origin: 'Ethiopia', process: 'Washed', status: 'SEALED', roastDate: localDaysAgo(5), degasMin: 3, peakStart: 10, peakEnd: 30 },
    { id: 'firestore-finished', name: 'Finished Panama', status: 'FINISHED' },
  ];
  const context = await buildRuphusContext({ uid: 'u1', contextRef: { surface: 'direct' }, userText: 'What bean should I open next?', evidenceByteCap: 10000, readers: { listCoffees: async () => coffees } });
  const shelf = context.rotationSnapshot.sealedShelf;
  assert.deepEqual(shelf.map((bag) => bag.name), ['Kafiex Colombia', 'Fritz Ethiopia']);
  assert.ok(shelf.every((bag) => bag.opened === false));
  assert.equal(context.__ruphusRefs[shelf[0].refKey], 'firestore-sealed-1');
  assert.match(context.rotationSnapshot.text, /El Vergel/);
  assert.doesNotMatch(context.rotationSnapshot.text, /Kafiex/);
  const block = buildDynamicEvidenceBlock(context);
  assert.match(block, /Sealed shelf \(not opened yet/);
  assert.match(block, /Kafiex Colombia/);
  assert.doesNotMatch(block, /firestore-|Finished Panama/);
  assert.doesNotMatch(JSON.stringify(context), /firestore-sealed|firestore-finished/);
});

test('naming a sealed bag binds to its sealed shelf ref', async () => {
  const coffees = [
    { id: 'jar-1', name: 'El Vergel', origin: 'Colombia', jarSlot: 1, status: 'ACTIVE' },
    { id: 'sealed-1', name: 'Kafiex Colombia', roaster: 'Kafiex', origin: 'Colombia', status: 'SEALED', roastDate: '2026-11-13', degasMin: 3, peakStart: 10, peakEnd: 30 },
  ];
  const context = await buildRuphusContext({ uid: 'u1', contextRef: { surface: 'direct' }, userText: 'Tell me about the Kafiex Colombia.', evidenceByteCap: 10000, readers: { listCoffees: async () => coffees } });
  const sealedRef = context.rotationSnapshot.sealedShelf[0].refKey;
  assert.equal(context.turnBinding?.status, 'locked');
  assert.equal(context.turnBinding.coffeeRef, sealedRef);
  assert.equal(context.__ruphusRefs[sealedRef], 'sealed-1');
});

// AE56 and AE53 of the held-out eval, run through the real context builder with
// the eval's own account. The runner leaves the jar 1 coffee (the Burundi) as
// a launch leftover in every direct chat, which is what the old binder locked.
const heldOut = (file) => JSON.parse(readFileSync(new URL(`./fixtures/ruphus-conversation-heldout-2026-12/${file}`, import.meta.url), 'utf8'));
const heldOutTurn = (id, turn) => heldOut('cases.json').cases.find((item) => item.id === id).turns[turn];
async function heldOutContext(userText) {
  const account = heldOut('dev-account.json');
  const readers = {
    listCoffees: async () => account.coffees, readSetup: async () => account.setup,
    readCoffee: async ({ coffeeId }) => account.coffees.find((coffee) => coffee.id === coffeeId),
    readRecipe: async () => [], readBrews: async () => [], readTastings: async () => [],
  };
  const burundi = account.coffees.find((coffee) => coffee.jarSlot === 1).id;
  const context = await buildRuphusContext({ uid: 'u1', contextRef: { surface: 'direct', coffeeRef: burundi }, userText, evidenceByteCap: 20000, readers });
  return { context, readers };
}

test('AE56: "What about the El Salvador, is that one still in here?" is about the El Salvador, not the coffee in focus', async () => {
  const userText = heldOutTurn('AE56', 1);
  assert.match(userText, /What about the El Salvador, is that one still in here\?/);
  const { context, readers } = await heldOutContext(userText);
  assert.deepEqual({ status: context.turnBinding.status, coffeeName: context.turnBinding.coffeeName }, { status: 'locked', coffeeName: 'El Salvador Los Naranjos' });
  const target = buildDynamicEvidenceBlock(context).match(/<AUTHORITATIVE_TURN_TARGET>[\s\S]*<\/AUTHORITATIVE_TURN_TARGET>/)[0];
  assert.match(target, /resolves to El Salvador Los Naranjos\. Answer about El Salvador Los Naranjos only/);
  assert.doesNotMatch(target, /Burundi/);
  // The El Salvador is off rotation, so it has no snapshot ref. The bound ref must read it.
  const evidence = await createRuphusTools({ uid: 'u1', context, readers }).call('read_coffee_evidence', { coffeeRef: context.turnBinding.coffeeRef, windowDays: 14 });
  assert.equal(evidence.coffee.coffee.name, 'El Salvador Los Naranjos');
});

test('AE56: the El Salvador is saved with no jar, so nothing the agent reads calls it part of the rotation', async () => {
  const { context, readers } = await heldOutContext(heldOutTurn('AE56', 1));
  const tools = createRuphusTools({ uid: 'u1', context, readers });
  const evidence = await tools.call('read_coffee_evidence', { coffeeRef: context.turnBinding.coffeeRef, windowDays: 14 });
  assert.equal(evidence.coffee.summary, 'El Salvador Los Naranjos is saved but not in a jar, so it is not in your rotation.');
  const resolved = await tools.call('resolve_coffee', { reference: 'El Salvador' });
  assert.deepEqual({ name: resolved.coffee.name, jarSlot: resolved.coffee.jarSlot, inRotation: resolved.coffee.inRotation }, { name: 'El Salvador Los Naranjos', jarSlot: null, inRotation: false });
  // It is the fourth opened coffee, so it stays out of the three jar lines.
  assert.doesNotMatch(context.rotationSnapshot.text, /El Salvador/);
  assert.match(context.rotationSnapshot.text, /Rotation: 3 active jars\./);
  // A coffee in a jar still reads as in the rotation.
  const jarred = await heldOutContext(heldOutTurn('AE53', 1));
  const brazil = await createRuphusTools({ uid: 'u1', context: jarred.context, readers: jarred.readers }).call('read_coffee_evidence', { coffeeRef: jarred.context.turnBinding.coffeeRef, windowDays: 14 });
  assert.equal(brazil.coffee.summary, 'Brazil Serra Negra is in your rotation.');
});

test('AE53: "The Brazil, on the Kalita. Go ahead and scale that one." is about the Brazil', async () => {
  const { context } = await heldOutContext(heldOutTurn('AE53', 1));
  assert.deepEqual({ status: context.turnBinding.status, coffeeName: context.turnBinding.coffeeName }, { status: 'locked', coffeeName: 'Brazil Serra Negra' });
  assert.equal(context.methodBinding.slot, 'kalita_hot');
});

// AE53 again, one step later: the agent asks for a card at 28 g. 20 g to 28 g
// crosses a Kalita dose band, so the pours are rebuilt, and the rebuild used to
// swap the saved grind (Ode 6) for the brewer's default (6.2).
test('AE53: scaling the Brazil to 28 g changes dose and water only; the saved grind and temperature stay', async () => {
  const account = heldOut('dev-account.json');
  const saved = executableFixtureRecipe(account.recipes['fixture-h-brazil:kalita_hot'], 'kalita_hot');
  assert.deepEqual({ dose: saved.coffeeGrams, water: saved.waterGrams, grind: saved.grindSize.setting, temperature: saved.waterTemp.celsius }, { dose: 20, water: 330, grind: '6', temperature: 93 });
  const { context, readers } = await heldOutContext(heldOutTurn('AE53', 1));
  const tools = createRuphusTools({ uid: 'u1', context, readers: { ...readers, readRecipe: async () => saved }, proposalStore: async (input) => ({ ...input, status: 'proposed' }) });
  const coffeeRef = context.turnBinding.coffeeRef;
  await tools.call('read_recipe', { coffeeRef, slot: 'kalita_hot' });
  const result = await tools.call('propose_recipe_change', { coffeeRef, slot: 'kalita_hot', intent: 'recipe_preview', baseline: 'saved_recipe', change: null, servingDoseGrams: 28, aidenProfile: null, experiment: null, explanation: null });
  assert.equal(result.ok, true, JSON.stringify(result));
  const { after, changedPaths } = result.artifact;
  assert.deepEqual({ dose: after.coffeeGrams, water: after.waterGrams, ratio: after.ratio }, { dose: 28, water: 462, ratio: '1:16.5' });
  assert.deepEqual(after.grindSize, saved.grindSize);
  assert.deepEqual(after.waterTemp, saved.waterTemp);
  assert.deepEqual(changedPaths.filter((path) => /^(?:grind|waterTemp|temperature)/.test(path)), []);
});

test('a coffee that is not saved, followed by "that one", leaves the model to answer instead of binding the coffee in focus', async () => {
  const { context } = await heldOutContext('Just got a bag of Yemen Haraaz from Proud Mary. What recipe do I have for that one?');
  assert.equal(context.turnBinding, undefined);
  assert.doesNotMatch(buildDynamicEvidenceBlock(context), /AUTHORITATIVE_TURN_TARGET/);
});
