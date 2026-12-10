import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRuphusContext } from '../api/_lib/ruphusContext.js';
import { createRuphusTools } from '../api/_lib/ruphusTools.js';
import { deriveProposalReadiness, techniqueProposalsFromSession, techniqueSelectionsFromSession } from '../api/ruphus-agent.js';
import { generateV60Recipe, validateV60Candidate } from '../src/lib/v60Adapter.js';
import { generateV60SwitchRecipe } from '../src/lib/v60SwitchAdapter.js';
import { generateKalitaRecipe } from '../src/lib/kalitaAdapter.js';
import { proposalHandoff, runRuphusTurn } from '../api/_lib/ruphusOrchestrator.js';
import { resolveLegacyRecipe } from '../src/lib/ruphus/legacyRecipeResolver.js';

const baseContext = (userText = 'Show me a different V60 technique.') => ({
  rotationSnapshot: {
    coffees: [{ refKey: 'c1', name: 'El Vergel', recipes: ['v60_hot'] }],
    refs: { c1: 'coffee-1' },
  },
  __ruphusRefs: { c1: 'coffee-1' },
  userText,
  sessionId: 'technique-runtime',
  proposalState: { target: null, diagnosisReady: false, userAgreed: false, proposalIssued: false },
});

const standardRecipe = () => generateV60Recipe({}, { dose: 20, grinder: 'fellow-ode-gen2' });

for (const optionsFinishFirst of [true, false]) {
  test(`parallel exact recipe and technique reads preserve options (options first: ${optionsFinishFirst})`, async () => {
    const context = baseContext('What’s an interesting different V60 technique to try with Jar #1?');
    context.conversation = [{ role: 'assistant', content: 'Your Kalita ratio preview is ready. Your saved recipe is unchanged.' }];
    const recipe = standardRecipe();
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    let reads = 0;
    const tools = createRuphusTools({ uid: 'owner-1', context, readers: {
      readRecipe: async () => { if (++reads === 2) await delayed; return recipe; },
    } });
    const firstName = optionsFinishFirst ? 'read_technique_options' : 'read_recipe';
    const secondName = optionsFinishFirst ? 'read_recipe' : 'read_technique_options';
    const first = tools.call(firstName, { coffeeRef: 'c1', slot: 'v60_hot' });
    const second = tools.call(secondName, { coffeeRef: 'c1', slot: 'v60_hot' });
    const firstResult = await first;
    release();
    const secondResult = await second;
    const options = optionsFinishFirst ? firstResult : secondResult;
    const proposal = await tools.call('propose_recipe_change', {
      coffeeRef: 'c1', slot: 'v60_hot', change: null,
      experiment: { kind: 'v60_technique', techniqueId: options.options[0].id },
    });
    assert.equal(proposal.ok, true, proposal.code);
    assert.equal(proposal.artifact.slotKey, 'v60_hot');
    assert.equal(proposal.artifact.techniqueExperiment.techniqueId, options.options[0].id);
  });
}

test('an exact recipe refresh with changed source invalidates earlier technique options', async () => {
  const context = baseContext();
  let recipe = standardRecipe();
  const tools = createRuphusTools({ uid: 'owner-1', context, readers: { readRecipe: async () => recipe } });
  const options = await tools.call('read_technique_options', { coffeeRef: 'c1', slot: 'v60_hot' });
  recipe = generateV60Recipe({}, { dose: 25, grinder: 'fellow-ode-gen2' });
  await tools.call('read_recipe', { coffeeRef: 'c1', slot: 'v60_hot' });
  const proposal = await tools.call('propose_recipe_change', {
    coffeeRef: 'c1', slot: 'v60_hot', change: null,
    experiment: { kind: 'v60_technique', techniqueId: options.options[0].id },
  });
  assert.equal(proposal.ok, false);
  assert.equal(proposal.code, 'technique_option_required');
});

test('Kalita preview followed by parallel V60 reads completes with a named card, not a round-limit error', async () => {
  const context = baseContext('What’s an interesting different V60 technique to try with Jar #1?');
  context.conversation = [{ role: 'assistant', content: 'Kalita ratio 1:16.5 → 1:15.4. View recipe. Your saved recipe is unchanged.' }];
  const tools = { ...createRuphusTools({ uid: 'owner-1', context, readers: { readRecipe: async () => standardRecipe() } }) };
  let release;
  const optionReadDone = new Promise(resolve => { release = resolve; });
  const call = tools.call;
  tools.call = async (name, args) => {
    if (name === 'read_recipe') await optionReadDone;
    const result = await call(name, args);
    if (name === 'read_technique_options') release();
    return result;
  };
  let rounds = 0;
  const frames = [];
  const result = await runRuphusTurn({ turnId: 'kalita-to-v60', context, userText: context.userText, tools,
    emit: frame => frames.push(frame),
    provider: { runTurn: async ({ toolResult }) => {
      rounds++;
      if (rounds === 1) return { toolCalls: [
        { callId: 'recipe', name: 'read_recipe', args: { coffeeRef: 'c1', slot: 'v60_hot' } },
        { callId: 'options', name: 'read_technique_options', args: { coffeeRef: 'c1', slot: 'v60_hot' } },
      ] };
      assert.equal(rounds, 2, 'successful reads should lead directly to a proposal');
      const option = toolResult.results.find(item => item.name === 'read_technique_options').result.options[0];
      return { toolCalls: [{ callId: 'proposal', name: 'propose_recipe_change', args: {
        coffeeRef: 'c1', slot: 'v60_hot', change: null, experiment: { kind: 'v60_technique', techniqueId: option.id },
      } }] };
    } },
  });
  assert.equal(result.ok, true, result.code);
  assert.equal(result.artifacts.length, 1);
  assert.equal(result.artifacts[0].slotKey, 'v60_hot');
  assert.ok(result.artifacts[0].after.techniqueLabel);
  assert.equal(frames.at(-1).type, 'turn_completed');
});

test('a one-word answer to the active sensory clarifier earns readiness only with grounded evidence', () => {
  const grounded = { version: 1, entries: [{ kind: 'evidence_read', status: 'available' }] };
  assert.deepEqual(deriveProposalReadiness({ conversation: [{ role: 'assistant', content: 'Was it thin but sweet or sour/sharp?' }], ledger: grounded, userText: 'Thin' }), { diagnosisReady: true, userAgreed: true });
  assert.deepEqual(deriveProposalReadiness({ conversation: [], ledger: grounded, userText: 'Thin' }), { diagnosisReady: false, userAgreed: false });
});

test('technique reader returns executable alternatives and preserves another-selection carry', async () => {
  const context = baseContext();
  const recipe = standardRecipe();
  const tools = createRuphusTools({
    uid: 'owner-1',
    context,
    readers: { readRecipe: async () => recipe },
    proposalActions: ['brew_once'],
    proposalStore: async (input) => ({ id: input.proposalId, status: 'proposed', sourceRevisionId: 'revision-1', ...input }),
  });

  const first = await tools.call('read_technique_options', { coffeeRef: 'c1', slot: 'v60_hot' });
  assert.equal(first.ok, true);
  assert.equal(first.actionable, true);
  assert.equal(first.current.sourceLineage.sourceIds[0], 'hoffmann-one-cup-v1');
  // Ten V60 sources minus the current one: 9 since Glitch's V60 guide and
  // Mameya's five- and six-pour cards (2026-12-10).
  assert.equal(first.options.length, 9);
  assert.ok(['glitch-card-v1', 'glitch-v60-guide-v1', 'mameya-card-five-v1', 'mameya-card-six-v1'].every((id) => first.options.some((option) => option.sourceId === id)));
  assert.ok(first.options.every((option) => option.executable && option.timerReady));
  assert.ok(first.options.every((option) => option.familyId !== recipe.technique));
  assert.ok(!first.options.some((option) => ['rao-two-stage-v1', 'kurasu-controlled-pulses-v1'].includes(option.sourceId)));

  const selected = first.options.find((option) => option.id === 'kasuya-coarse-pulses');
  const explanation = 'The Kasuya source-backed technique fits the regular V60 you selected.';
  const proposal = await tools.call('propose_recipe_change', {
    coffeeRef: 'c1',
    slot: 'v60_hot',
    change: null,
    experiment: { kind: 'v60_technique', techniqueId: selected.id },
    explanation,
  });
  assert.equal(proposal.ok, true);
  assert.equal(proposal.artifact.techniqueExperiment.protocolVersion, 1);
  assert.equal(proposal.artifact.techniqueExperiment.sourceId, selected.sourceId);
  assert.equal(proposal.artifact.techniqueExperiment.familyId, selected.familyId);
  assert.equal(proposal.artifact.after.sourceLineage.sourceIds[0], selected.sourceId);
  assert.equal(proposal.artifact.after.sourceLineage.technique, selected.familyId);
  assert.equal(proposal.artifact.after.ratio, '1:15');
  assert.equal(proposal.artifact.explanation, explanation);
  assert.notEqual(proposal.artifact.after.grindSize.setting, recipe.grindSize.setting);
  assert.equal(proposal.artifact.after.steps.at(-1).waterTotal, proposal.artifact.after.waterGrams);
  assert.equal(validateV60Candidate(proposal.artifact.after).valid, true);
  assert.equal(proposalHandoff(proposal.artifact), `Try ${selected.name}. ${explanation} Here’s the recipe to review.`);

  const another = await tools.call('read_technique_options', { coffeeRef: 'c1', slot: 'v60_hot' });
  assert.equal(another.ok, true);
  assert.ok(!another.options.some((option) => [option.id, option.familyId, option.sourceId].includes(selected.id)));
  assert.ok(!another.options.some((option) => option.familyId === recipe.technique));

  // A later HTTP request receives the bounded session artifact, not the
  // prior in-memory Map. The selected family is still excluded.
  const nextContext = baseContext('Show me another V60 technique.');
  Object.defineProperty(nextContext, '__ruphusTechniqueSelections', {
    value: techniqueSelectionsFromSession({ messages: [{ artifacts: [proposal.artifact] }] }, { c1: 'coffee-1' }),
    enumerable: false,
  });
  const nextTools = createRuphusTools({ uid: 'owner-1', context: nextContext, readers: { readRecipe: async () => recipe } });
  const next = await nextTools.call('read_technique_options', { coffeeRef: 'c1', slot: 'v60_hot' });
  assert.ok(!next.options.some((option) => option.familyId === selected.familyId));
});

test('new-chat technique replay ignores archived selection artifacts', () => {
  const archivedProposal = {
    type: 'recipe_proposal',
    coffeeId: 'coffee-1',
    slotKey: 'v60_hot',
    techniqueExperiment: {
      kind: 'v60_technique',
      techniqueId: 'hoffmann-large-batch',
      familyId: 'hoffmann-large-batch',
      sourceId: 'hoffmann-large-batch-v1',
    },
  };
  const selections = techniqueSelectionsFromSession({
    boundaryIndex: 1,
    messages: [
      { role: 'assistant', text: 'Archived experiment', artifacts: [archivedProposal] },
      { role: 'user', text: 'Start a new chat' },
    ],
  }, { c1: 'coffee-1' });

  assert.equal(selections.size, 0);
});

test('missing V60 does not turn an Aiden recipe into an actionable technique proposal', async () => {
  const context = baseContext();
  const tools = createRuphusTools({
    uid: 'owner-1',
    context,
    readers: { readRecipe: async () => ({ device: 'aiden', mode: 'hot', dose: 20, water: 320 }) },
  });
  const result = await tools.call('read_technique_options', { coffeeRef: 'c1', slot: 'v60_hot' });
  assert.equal(result.ok, true);
  assert.equal(result.actionable, false);
  assert.equal(result.current, null);
});

test('saved Switch 03 resolves source-backed options instead of standard V60 techniques', async () => {
  const context = baseContext();
  const tools = createRuphusTools({
    uid: 'owner-1',
    context,
    readers: { readRecipe: async () => generateV60SwitchRecipe({}, { dose: 15 }) },
  });
  const result = await tools.call('read_technique_options', { coffeeRef: 'c1', slot: 'v60_hot' });
  assert.equal(result.ok, true);
  assert.equal(result.actionable, true);
  assert.ok(result.options.length > 0);
  assert.equal(result.sourceOptions, true);
  assert.ok(result.options.every(option => option.sourceConfiguration?.model === 'V60 Switch'));
  assert.ok(result.options.every(option => option.sourceConfiguration?.size === '03'));
});

test('iced Switch requests stay reference-only and cannot prepare a hot proposal', async () => {
  const userText = 'Show me an iced Switch recipe';
  const context = baseContext(userText);
  const recipe = generateV60SwitchRecipe({}, { dose: 15 });
  const tools = createRuphusTools({
    uid: 'owner-1',
    context,
    readers: { readRecipe: async () => recipe },
  });

  const evidence = await tools.call('read_coffee_evidence', { coffeeRef: 'c1', windowDays: 14 });
  assert.equal(evidence.method.slot, 'v60_iced');
  const hotOptions = await tools.call('read_technique_options', { coffeeRef: 'c1', slot: 'v60_hot' });
  assert.equal(hotOptions.ok, true);
  assert.equal(hotOptions.actionable, false);
  assert.deepEqual(hotOptions.options, []);
  assert.ok(hotOptions.references?.every((reference) => reference.referenceOnly && reference.executable === false));

  const proposal = await tools.call('propose_recipe_change', {
    coffeeRef: 'c1',
    slot: 'v60_hot',
    change: null,
    experiment: { kind: 'manual_source_technique', sourceId: hotOptions.references[0].sourceId },
  });
  assert.equal(proposal.ok, false);
  assert.equal(proposal.code, 'technique_option_required');
});

test('off-rotation Switch identity survives the bounded evidence and technique projections', async () => {
  const stored = {
    method: 'pour-over', device: 'v60', variant: 'switch', v60Size: '03', mode: 'hot',
    dose: 15, water: 250, grind: 'Ode 4.2', temperature: 94,
  };
  const coffee = {
    id: 'el-vergel', name: 'El Vergel', status: 'FINISHED',
    aidenRecipe: { method: 'aiden', device: 'aiden', mode: 'hot', dose: 20, water: 320 },
    handBrewRecipes: {
      v60: stored,
      kalita: { method: 'kalita', device: 'kalita', mode: 'hot', kalitaSize: '155', dose: 15, water: 240 },
    },
    handBrewIcedRecipes: {
      kalita: { method: 'kalita', device: 'kalita', mode: 'iced', isIced: true, kalitaSize: '155', dose: 15, water: 180 },
    },
  };
  const context = await buildRuphusContext({
    uid: 'owner-1', contextRef: { surface: 'direct' },
    userText: 'Try a different switch technique for el vergel', evidenceByteCap: 10000,
    readers: {
      listCoffees: async () => [coffee],
      readSetup: async () => ({ defaultMethod: 'v60_hot', grinder: 'fellow-ode-gen2', units: 'metric' }),
    },
  });
  assert.equal(context.rotationSnapshot.coffees.length, 0, 'finished coffee remains outside the public rotation snapshot');
  const recipe = resolveLegacyRecipe(coffee, 'v60_hot').recipe;
  const evidenceRecipes = [
    { ...coffee.aidenRecipe, slotKey: 'aiden' },
    { ...recipe, slotKey: 'v60_hot' },
    { ...coffee.handBrewRecipes.kalita, slotKey: 'kalita_hot' },
    { ...coffee.handBrewIcedRecipes.kalita, slotKey: 'kalita_iced' },
  ];
  const tools = createRuphusTools({
    uid: 'owner-1', context,
    readers: {
      readCoffee: async () => coffee,
      readRecipe: async ({ slotKey }) => slotKey ? recipe : evidenceRecipes,
      readBrews: async () => [],
      readTastings: async () => [],
    },
  });
  const coffeeRef = context.turnBinding.coffeeRef;
  const evidence = await tools.call('read_coffee_evidence', { coffeeRef, windowDays: 14 });
  assert.equal(evidence.method.slot, 'v60_hot');
  assert.equal(evidence.method.tier, 'M1');
  assert.deepEqual(context.proposalState.target, { coffeeRef, slot: 'v60_hot' });
  const switchConfiguration = evidence.recipe.configurations.find((configuration) => configuration.variant === 'switch');
  assert.equal(switchConfiguration.v60Size, '03');
  assert.equal(evidence.recipe.records, undefined, 'bounded projection still excludes raw records');
  const options = await tools.call('read_technique_options', { coffeeRef, slot: 'v60_hot' });
  assert.equal(options.current.configuration.variant, 'switch');
  assert.equal(options.current.configuration.size, '03');
  assert.ok(options.options.length > 0);
  assert.ok(options.options.every(option => option.sourceConfiguration?.variant === 'switch'));
});

test('off-rotation another request hydrates a retained selection after a trial receipt', async () => {
  const recipe = generateV60SwitchRecipe({}, { dose: 15 });
  const coffee = { id: 'el-vergel', name: 'El Vergel', status: 'FINISHED' };
  const evidenceRecipes = [
    { method: 'aiden', device: 'aiden', mode: 'hot', dose: 20, water: 320, slotKey: 'aiden' },
    { ...recipe, slotKey: 'v60_hot' },
    { method: 'kalita', device: 'kalita', mode: 'hot', kalitaSize: '155', dose: 15, water: 240, slotKey: 'kalita_hot' },
    { method: 'kalita', device: 'kalita', mode: 'iced', isIced: true, kalitaSize: '155', dose: 15, water: 180, slotKey: 'kalita_iced' },
  ];
  const selectedSourceId = 'hario-switch-03-matt-winton-hybrid-24-2022';
  const retainedProposal = {
    id: 'proposal-first', type: 'recipe_proposal', status: 'proposed', coffeeId: coffee.id, slotKey: 'v60_hot',
    before: recipe, after: recipe,
    techniqueExperiment: { kind: 'manual_source_technique', techniqueId: selectedSourceId, familyId: selectedSourceId, sourceId: selectedSourceId },
  };
  const succeededReceipt = {
    id: 'receipt-first', type: 'action_receipt', mode: 'brew_once', status: 'succeeded',
    proposalId: retainedProposal.id, attemptId: 'attempt-first', coffeeId: coffee.id, slotKey: 'v60_hot',
  };
  const context = {
    rotationSnapshot: { coffees: [], refs: {}, setup: {} },
    __ruphusRefs: { c1: 'coffee-1' },
    ledger: {
      version: 1,
      namedCoffees: [coffee.name],
      entries: [{ kind: 'method_focus', status: 'available', namedCoffees: [coffee.name], methodFocus: { displayName: 'hot V60' } }],
    },
    userText: 'Show me another one',
    sessionId: 'off-rotation-another-after-trial',
    proposalState: { target: null, diagnosisReady: false, userAgreed: false, proposalIssued: false },
    __ruphusTechniqueSelections: new Map(),
  };
  Object.defineProperty(context, '__ruphusPriorProposals', { value: [retainedProposal], enumerable: false });
  Object.defineProperty(context, '__ruphusTrialReceipts', { value: [succeededReceipt], enumerable: false });
  const tools = createRuphusTools({
    uid: 'owner-1', context,
    readers: {
      listCoffees: async () => [coffee],
      readCoffee: async () => coffee,
      readRecipe: async ({ slotKey }) => slotKey ? recipe : evidenceRecipes,
      readBrews: async () => [],
      readTastings: async () => [],
    },
  });

  const resolved = await tools.call('resolve_coffee', { reference: 'el vergel' });
  assert.equal(resolved.ok, true);
  const evidence = await tools.call('read_coffee_evidence', { coffeeRef: resolved.coffeeRef, windowDays: 14 });
  assert.equal(evidence.method.slot, 'v60_hot');
  assert.equal(evidence.method.tier, 'M2');
  const options = await tools.call('read_technique_options', { coffeeRef: resolved.coffeeRef, slot: 'v60_hot' });
  assert.equal(options.actionable, true);
  assert.equal(context.proposalState.techniqueReady.slot, 'v60_hot');
  const selection = context.__ruphusTechniqueSelections.get(`${resolved.coffeeRef}:v60_hot`);
  assert.deepEqual(selection.selectedIds, [selectedSourceId]);
  assert.deepEqual(selection.proposalIds, [retainedProposal.id]);
  assert.ok(!options.options.some((option) => [option.id, option.familyId, option.sourceId].includes(selectedSourceId)));

  const next = options.options[0];
  const proposal = await tools.call('propose_recipe_change', {
    coffeeRef: resolved.coffeeRef, slot: 'v60_hot', change: null,
    experiment: { kind: 'manual_source_technique', techniqueId: next.id },
  });
  assert.equal(proposal.ok, true, proposal.code);
  assert.equal(proposal.artifact.techniqueExperiment.sourceId, next.sourceId);
  assert.equal(succeededReceipt.status, 'succeeded');
});

test('bare another follow-up prebinds the retained off-rotation card before evidence and options', async () => {
  const recipe = generateV60SwitchRecipe({}, { dose: 15 });
  const coffee = {
    id: 'el-vergel', name: 'El Vergel', status: 'FINISHED',
    aidenRecipe: { method: 'aiden', device: 'aiden', mode: 'hot', dose: 20, water: 320 },
    handBrewRecipes: {
      v60: recipe,
      kalita: { method: 'kalita', device: 'kalita', mode: 'hot', kalitaSize: '155', dose: 15, water: 240 },
    },
    handBrewIcedRecipes: {
      kalita: { method: 'kalita', device: 'kalita', mode: 'iced', isIced: true, kalitaSize: '155', dose: 15, water: 180 },
    },
  };
  const evidenceRecipes = [
    { ...coffee.aidenRecipe, slotKey: 'aiden' },
    { ...recipe, slotKey: 'v60_hot' },
    { ...coffee.handBrewRecipes.kalita, slotKey: 'kalita_hot' },
    { ...coffee.handBrewIcedRecipes.kalita, slotKey: 'kalita_iced' },
  ];
  const priorSourceId = 'hario-switch-03-matt-winton-hybrid-24-2022';
  const retainedProposal = {
    id: 'proposal-first', type: 'recipe_proposal', status: 'attempt_created', coffeeId: coffee.id, slotKey: 'v60_hot',
    before: recipe, after: recipe,
    techniqueExperiment: { kind: 'manual_source_technique', techniqueId: priorSourceId, familyId: priorSourceId, sourceId: priorSourceId },
  };
  const succeededReceipt = {
    id: 'receipt-first', type: 'action_receipt', mode: 'brew_once', status: 'succeeded',
    proposalId: retainedProposal.id, attemptId: 'attempt-first', coffeeId: coffee.id, slotKey: 'v60_hot',
  };
  const session = {
    boundaryIndex: 0,
    messages: [
      { role: 'assistant', text: 'Try the prior Switch technique.', artifacts: [retainedProposal, succeededReceipt] },
    ],
  };
  const userText = 'Show me another one';
  const context = await buildRuphusContext({
    uid: 'owner-1', contextRef: { surface: 'direct' }, userText,
    ledger: { version: 1, entries: [], namedCoffees: [] },
    priorTechniqueProposals: techniqueProposalsFromSession(session), evidenceByteCap: 10000,
    readers: {
      listCoffees: async () => [coffee],
      readSetup: async () => ({ defaultMethod: 'aiden', grinder: 'fellow-ode-gen2', units: 'metric' }),
    },
  });
  assert.equal(context.rotationSnapshot.coffees.length, 0);
  assert.equal(context.turnBinding.status, 'locked');
  assert.equal(context.turnBinding.coffeeName, coffee.name);
  assert.equal(context.methodBinding.slot, 'v60_hot');
  assert.equal(context.methodBinding.source, 'M2');
  assert.deepEqual(context.rotationSnapshot.refs, undefined);

  // The authenticated endpoint installs the selection map after context
  // construction. Mirror that server-only handoff here without exposing the
  // proposal or receipt in the provider-visible context.
  Object.defineProperty(context, '__ruphusTechniqueSelections', {
    value: techniqueSelectionsFromSession(session, context.__ruphusRefs),
    enumerable: false,
  });
  Object.defineProperty(context, '__ruphusPriorProposals', { value: [retainedProposal], enumerable: false });
  Object.defineProperty(context, '__ruphusTrialReceipts', { value: [succeededReceipt], enumerable: false });

  const calls = [];
  const rawTools = createRuphusTools({
    uid: 'owner-1', context,
    readers: {
      readCoffee: async () => coffee,
      readRecipe: async ({ slotKey }) => slotKey ? resolveLegacyRecipe(coffee, slotKey).recipe : evidenceRecipes,
      readBrews: async () => [],
      readTastings: async () => [],
    },
  });
  const tools = { ...rawTools, call: async (...args) => { calls.push(args); return rawTools.call(...args); } };
  let providerCalls = 0;
  let firstProviderInput;
  const result = await runRuphusTurn({
    turnId: 'off-rotation-another-prebind', context, userText, tools,
    provider: { runTurn: async (input) => {
      providerCalls += 1;
      if (providerCalls === 1) {
        firstProviderInput = input;
        assert.equal(calls.length, 0, 'the retained card should bind before the first provider request');
        assert.equal(input.context.turnBinding.coffeeName, coffee.name);
        assert.deepEqual(input.context.methodBinding, { status: 'locked', slot: 'v60_hot', displayName: 'hot V60', source: 'M2' });
        return { toolCalls: [{ callId: 'evidence', name: 'read_coffee_evidence', args: { coffeeRef: context.turnBinding.coffeeRef, windowDays: 14 } }] };
      }
      if (providerCalls === 2) {
        const evidence = input.toolResult.results.find((item) => item.name === 'read_coffee_evidence').result;
        assert.equal(evidence.method.slot, 'v60_hot');
        assert.deepEqual(context.proposalState.target, { coffeeRef: context.turnBinding.coffeeRef, slot: 'v60_hot' });
        // Native failure shape: the provider answers with a prose-only
        // "remaining option" claim instead of requesting the trusted option
        // reader. The authenticated contextual follow-up must recover the
        // bounded read before accepting any source choice.
        return { text: 'The remaining option is the Devil reference.' };
      }
      if (providerCalls === 3) {
        const forcedRead = input.toolResult.results.find((item) => item.name === 'read_technique_options');
        const pairedCall = input.previous.outputItems.find((item) => item.type === 'function_call' && item.call_id === forcedRead.callId);
        assert.equal(pairedCall?.name, 'read_technique_options', 'the contextual read must have a matching provider call item');
        const options = input.toolResult.results.find((item) => item.name === 'read_technique_options').result;
        assert.equal(options.actionable, true);
        assert.ok(!options.options.some((option) => [option.id, option.familyId, option.sourceId].includes(priorSourceId)));
        const next = options.options[0];
        return { toolCalls: [{ callId: 'proposal', name: 'propose_recipe_change', args: {
          coffeeRef: context.turnBinding.coffeeRef, slot: 'v60_hot', change: null,
          experiment: { kind: 'manual_source_technique', techniqueId: next.id },
        } }] };
      }
      throw new Error(`unexpected provider call ${providerCalls}`);
    } },
  });
  assert.equal(result.ok, true, result.code);
  assert.equal(providerCalls, 3);
  assert.equal(firstProviderInput.context.turnBinding.coffeeName, coffee.name);
  assert.deepEqual(calls.map(([name]) => name), ['read_coffee_evidence', 'read_technique_options', 'propose_recipe_change']);
  assert.deepEqual(result.toolNames, ['read_coffee_evidence', 'read_technique_options', 'propose_recipe_change']);
  assert.equal(result.artifacts.length, 1);
  assert.notEqual(result.artifacts[0].techniqueExperiment.sourceId, priorSourceId);
  assert.equal(result.artifacts[0].coffeeId, coffee.id);
  assert.doesNotMatch(result.text, /Devil reference/i, 'the card must be selected from trusted options, not omitted-read prose');
});

test('new-chat and no-history bare technique follow-ups have no recipe target authority', async () => {
  const recipe = generateV60SwitchRecipe({}, { dose: 15 });
  const coffee = { id: 'el-vergel', name: 'El Vergel', status: 'FINISHED', handBrewRecipes: { v60: recipe } };
  const archived = { boundaryIndex: 1, messages: [{ artifacts: [{ type: 'recipe_proposal', coffeeId: coffee.id, slotKey: 'v60_hot' }] }, { role: 'user', text: 'Start a new chat' }] };
  assert.deepEqual(techniqueProposalsFromSession(archived), []);
  const context = await buildRuphusContext({
    uid: 'owner-1', contextRef: { surface: 'direct' }, userText: 'Show me another one',
    priorTechniqueProposals: techniqueProposalsFromSession(archived), evidenceByteCap: 10000,
    readers: { listCoffees: async () => [coffee], readSetup: async () => ({ defaultMethod: 'aiden' }) },
  });
  assert.equal(context.__ruphusTurnBinding, null);
  assert.equal(context.turnBinding, undefined);
  assert.equal(context.methodBinding, undefined);
});

test('a mixed off-target request after Switch options recovers into one proposal within the round budget', async () => {
  const stored = {
    method: 'pour-over', device: 'v60', variant: 'switch', v60Size: '03', mode: 'hot',
    dose: 15, water: 250, grind: 'Ode 4.2', temperature: 94,
  };
  const coffee = {
    id: 'el-vergel', name: 'El Vergel', status: 'FINISHED',
    aidenRecipe: { method: 'aiden', device: 'aiden', mode: 'hot', dose: 20, water: 320 },
    handBrewRecipes: {
      v60: stored,
      kalita: { method: 'kalita', device: 'kalita', mode: 'hot', kalitaSize: '155', dose: 15, water: 240 },
    },
    handBrewIcedRecipes: {
      kalita: { method: 'kalita', device: 'kalita', mode: 'iced', isIced: true, kalitaSize: '155', dose: 15, water: 180 },
    },
  };
  const userText = 'Try a different switch technique for el vergel';
  const context = await buildRuphusContext({
    uid: 'owner-1', contextRef: { surface: 'direct' }, userText, evidenceByteCap: 10000,
    readers: {
      listCoffees: async () => [coffee],
      readSetup: async () => ({ defaultMethod: 'v60_hot', grinder: 'fellow-ode-gen2', units: 'metric' }),
    },
  });
  const recipe = resolveLegacyRecipe(coffee, 'v60_hot').recipe;
  const evidenceRecipes = [
    { ...coffee.aidenRecipe, slotKey: 'aiden' },
    { ...recipe, slotKey: 'v60_hot' },
    { ...coffee.handBrewRecipes.kalita, slotKey: 'kalita_hot' },
    { ...coffee.handBrewIcedRecipes.kalita, slotKey: 'kalita_iced' },
  ];
  const tools = createRuphusTools({
    uid: 'owner-1', context,
    readers: {
      readCoffee: async () => coffee,
      readRecipe: async ({ slotKey }) => slotKey ? recipe : evidenceRecipes,
      readBrews: async () => [],
      readTastings: async () => [],
    },
  });
  let providerCalls = 0;
  const result = await runRuphusTurn({
    turnId: 'off-rotation-switch-round-recovery', context, userText, tools,
    provider: { runTurn: async (input) => {
      providerCalls += 1;
      if (providerCalls === 1) return { toolCalls: [{ callId: 'evidence', name: 'read_coffee_evidence', args: { coffeeRef: context.turnBinding.coffeeRef, windowDays: 14 } }] };
      if (providerCalls === 2) {
        const evidence = input.toolResult.results.find((item) => item.name === 'read_coffee_evidence').result;
        assert.equal(evidence.method.slot, 'v60_hot');
        assert.deepEqual(context.proposalState.target, { coffeeRef: context.turnBinding.coffeeRef, slot: 'v60_hot' });
        return { toolCalls: [{ callId: 'options', name: 'read_technique_options', args: { coffeeRef: context.turnBinding.coffeeRef, slot: 'v60_hot' } }] };
      }
      if (providerCalls === 3) return { toolCalls: [
        { callId: 'redundant-recipe', name: 'read_recipe', args: { coffeeRef: context.turnBinding.coffeeRef, slot: 'v60_hot' } },
        { callId: 'off-target-proposal', name: 'propose_recipe_change', args: {
          coffeeRef: context.turnBinding.coffeeRef, slot: 'kalita_hot', change: null,
          experiment: { kind: 'manual_source_technique', sourceId: 'hario-switch-03-matt-winton-hybrid-24-2022' },
        } },
      ] };
      assert.equal(providerCalls, 4);
      assert.equal(input.regeneration, true);
      assert.deepEqual(input.tools.map((definition) => definition.name), ['propose_recipe_change']);
      assert.deepEqual(input.toolResult.results.map((item) => item.callId), ['redundant-recipe', 'off-target-proposal']);
      assert.ok(input.toolResult.results.every((item) => item.result.code === 'read_budget_complete'));
      const options = input.toolResult.results[0].result.techniqueOptions.options;
      return { toolCalls: [{ callId: 'proposal', name: 'propose_recipe_change', args: {
        coffeeRef: context.turnBinding.coffeeRef, slot: 'v60_hot', change: null,
        experiment: { kind: 'manual_source_technique', sourceId: options[0].sourceId },
      } }] };
    } },
  });
  assert.equal(result.ok, true, result.code);
  assert.equal(providerCalls, 4);
  assert.deepEqual(result.toolNames, ['read_coffee_evidence', 'read_technique_options', 'propose_recipe_change']);
  assert.deepEqual(result.trace.reads.map((read) => read.name), ['read_coffee_evidence', 'read_technique_options']);
  assert.equal(result.artifacts.length, 1);
  assert.equal(result.artifacts[0].techniqueExperiment.kind, 'manual_source_technique');
});

test('an invalid proposal after the bounded Switch continuation returns technique recovery, not a round-limit failure', async () => {
  const userText = 'Try a different switch technique for el vergel';
  const context = baseContext(userText);
  context.proposalState.target = { coffeeRef: 'c1', slot: 'v60_hot' };
  const dispatched = [];
  const option = { id: 'switch-option', familyId: 'switch-family', sourceId: 'switch-source', executable: true, timerReady: true };
  const tools = {
    names: ['read_coffee_evidence', 'read_recipe', 'read_technique_options', 'propose_recipe_change'],
    definitions: [{ name: 'propose_recipe_change' }],
    call: async (name) => {
      dispatched.push(name);
      if (name === 'read_technique_options') return { ok: true, actionable: true, coffeeRef: 'c1', slot: 'v60_hot', options: [option] };
      return { ok: true };
    },
  };
  let providerCalls = 0;
  const result = await runRuphusTurn({
    turnId: 'off-rotation-switch-invalid-recovery', context, userText, tools,
    provider: { runTurn: async (input) => {
      providerCalls += 1;
      if (providerCalls === 1) return { toolCalls: [{ callId: 'evidence', name: 'read_coffee_evidence', args: { coffeeRef: 'c1', windowDays: 14 } }] };
      if (providerCalls === 2) return { toolCalls: [{ callId: 'options', name: 'read_technique_options', args: { coffeeRef: 'c1', slot: 'v60_hot' } }] };
      if (providerCalls === 3) return { toolCalls: [{ callId: 'repeat-options', name: 'read_technique_options', args: { coffeeRef: 'c1', slot: 'v60_hot' } }] };
      assert.equal(providerCalls, 4);
      assert.equal(input.regeneration, true);
      assert.deepEqual(input.toolResult.results.map((item) => item.callId), ['repeat-options']);
      assert.equal(input.toolResult.results[0].result.code, 'read_budget_complete');
      assert.deepEqual(input.toolResult.results[0].result.techniqueOptions.options, [option]);
      return { toolCalls: [{ callId: 'invalid-proposal', name: 'propose_recipe_change', args: {
        coffeeRef: 'c1', slot: 'v60_hot', change: null,
        experiment: { kind: 'manual_source_technique', sourceId: 'not-an-offered-option' },
      } }] };
    } },
  });
  assert.equal(result.ok, true, result.code);
  assert.equal(result.code, undefined);
  assert.match(result.text, /couldn’t prepare its review recipe safely/i);
  assert.deepEqual(result.toolNames, ['read_coffee_evidence', 'read_technique_options']);
  assert.deepEqual(dispatched, ['read_coffee_evidence', 'read_technique_options']);
  assert.equal(providerCalls, 4);
});

test('reference-only and unknown technique IDs cannot execute through the proposal tool', async () => {
  const context = baseContext();
  context.proposalState.previewReady = true;
  const tools = createRuphusTools({
    uid: 'owner-1',
    context,
    readers: { readRecipe: async () => standardRecipe() },
  });
  await tools.call('read_recipe', { coffeeRef: 'c1', slot: 'v60_hot' });
  for (const techniqueId of ['rao-two-stage-v1', 'kurasu-controlled-pulses-v1', 'made-up-source-v1']) {
    const result = await tools.call('propose_recipe_change', {
      coffeeRef: 'c1',
      slot: 'v60_hot',
      change: null,
      experiment: { kind: 'v60_technique', techniqueId },
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'technique_option_required');
  }
  const mixed = await tools.call('propose_recipe_change', {
    coffeeRef: 'c1',
    slot: 'v60_hot',
    change: { control: 'ratio', value: 16 },
    experiment: { kind: 'v60_technique', techniqueId: 'kasuya-coarse-pulses' },
  });
  assert.equal(mixed.code, 'invalid_proposal_intent');
  const malformed = await tools.call('propose_recipe_change', {
    coffeeRef: 'c1',
    slot: 'v60_hot',
    change: null,
    experiment: { kind: 'not_v60', techniqueId: 'kasuya-coarse-pulses' },
  });
  assert.equal(malformed.code, 'invalid_proposal_intent');
});

test('resolved thin-and-sweet evidence can produce a coherent ratio card in the same turn', async () => {
  const context = {
    rotationSnapshot: {
      coffees: [{ refKey: 'c1', name: 'El Vergel', recipes: ['kalita_hot'] }],
      refs: { c1: 'coffee-1' },
    },
    __ruphusRefs: { c1: 'coffee-1' },
    userText: 'Thin',
    conversation: [{ role: 'assistant', content: 'Was it thin but sweet or sour/sharp?' }],
    sessionId: 'same-turn-runtime',
    proposalState: { target: null, diagnosisReady: false, userAgreed: false, proposalIssued: false },
  };
  const recipe = generateKalitaRecipe({}, { dose: 13, size: '155', grinder: 'fellow-ode-gen2' });
  const tools = createRuphusTools({
    uid: 'owner-1',
    context,
    readers: {
      readCoffee: async () => ({ id: 'coffee-1', name: 'El Vergel' }),
      readRecipe: async () => ({ ...recipe, slotKey: 'kalita_hot' }),
      readBrews: async () => [],
      readTastings: async () => [],
    },
    proposalStore: async (input) => ({ id: input.proposalId, status: 'proposed', sourceRevisionId: 'revision-2', ...input }),
  });
  const calls = [];
  let providerCalls = 0;
  const result = await runRuphusTurn({
    turnId: 'same-turn-runtime',
    context,
    userText: context.userText,
    tools,
    provider: {
      runTurn: async () => {
        providerCalls += 1;
        if (providerCalls === 1) return { toolCalls: [{ callId: 'evidence-1', name: 'read_coffee_evidence', args: { coffeeRef: 'c1', windowDays: 14 } }], usage: { input_tokens: 1, output_tokens: 1 } };
        return { toolCalls: [{ callId: 'proposal-1', name: 'propose_recipe_change', args: { coffeeRef: 'c1', slot: 'kalita_hot', change: { control: 'ratio', value: 15.5 }, experiment: null } }], usage: { input_tokens: 1, output_tokens: 1 } };
      },
    },
    emit: (frame) => { if (frame.type === 'tool_started') calls.push(frame.name); },
  });
  assert.equal(result.ok, true);
  assert.equal(providerCalls, 2);
  assert.deepEqual(calls, ['read_coffee_evidence', 'propose_recipe_change']);
  assert.equal(result.artifacts.length, 1);
  assert.equal(result.grader.ordinary.some((item) => item.code === 'C9_PROPOSAL_MISSING'), false);
  const artifact = result.artifacts[0];
  assert.equal(artifact.after.ratio, '1:15.5');
  assert.equal(artifact.after.waterGrams, Math.round(artifact.after.coffeeGrams * 15.5));
  assert.equal(artifact.after.steps.at(-1).waterTotal, artifact.after.waterGrams);
  assert.equal(artifact.before.waterGrams, recipe.waterGrams);
});
