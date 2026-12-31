import assert from 'node:assert/strict';
import test from 'node:test';
import { createMemoryRuphusRepository } from '../api/_lib/ruphusRepository.js';
import { createRuphusTools } from '../api/_lib/ruphusTools.js';
import { generateKalitaHotForBean, shouldRefreshKalitaDefault } from '../src/lib/kalitaGeneration.js';
import { generateKalitaRecipe } from '../src/lib/kalitaAdapter.js';
import { buildRuphusContext } from '../api/_lib/ruphusContext.js';
import { buildDynamicEvidenceBlock } from '../api/_lib/ruphusPrompt.js';
import { firestoreReaders } from '../api/ruphus-agent.js';
import { manualSourceRecipeView } from '../src/lib/manualSourceRecipeView.js';
import { buildManualSourceGrindEnvelope } from '../src/lib/manualSourceProjection.js';
import { normalizeRecipeEvidence } from '../src/lib/recipeEvidence.js';
import { buildExtractionIntent } from '../src/lib/extractionIntent.js';
import { proposalHandoff } from '../api/_lib/ruphusOrchestrator.js';
import { createRecipePreview } from '../src/lib/ruphus/recipePreview.js';
import { scaleRecipeForDose } from '../src/lib/recipeScaling.js';
import { buildTimerSteps, activePourCue } from '../src/lib/brewTimerSteps.js';
import { generateV60Recipe, generateV60RecipeForTechnique, v60RecipeCarriesOver } from '../src/lib/v60Adapter.js';

// The agent must pick the same shop recipe as the Brew button. Before
// 2026-12-10 its first V60 recipe and its resize ran the V60 adapter with no
// coffee evidence, so a Glitch coffee got Hoffmann's one-cup recipe there.
function harness(recipe, coffee, fullBean = null, userText = 'Make a V60 recipe for Jar one', prior = [], proposalStore, conversation = []) {
  const context = {
    userText, sessionId: 'shop-recipes', conversation,
    rotationSnapshot: { refs: { c1: 'coffee-1' }, coffees: [{ refKey: 'c1', name: 'Jar one', recipes: recipe ? ['v60_hot'] : [], ...coffee }], setup: { grinder: 'fellow-ode-gen2' } },
    proposalState: { target: null },
    __ruphusPriorProposals: prior,
  };
  return createRuphusTools({ uid: 'owner', context, proposalStore, readers: { readRecipe: async () => recipe, ...(fullBean ? { readCoffee: async () => fullBean } : {}) } });
}

test('accepted taste tests name the real change, even when source metadata differs first', async () => {
  const bean = { roastLevel: 'Light', origin: 'Ethiopia', process: 'Natural' };
  const evidence = normalizeRecipeEvidence(bean, null);
  const grinder = 'fellow-ode-gen2';
  const v60 = generateV60Recipe(buildExtractionIntent(evidence), { size: '02', dose: 20, grinder }, evidence);
  const kalita = wave(bean, '185', 20);
  for (const [source, slot, control, value, expected] of [
    [v60, 'v60_hot', 'grind', '6.6', /grind from 7 to 6\.6/],
    [kalita, 'kalita_hot', 'grind', '7', /grind from 7\.2 to 7/],
    [kalita, 'kalita_hot', 'temperature', 91, /uses 91°C/],
    [v60, 'v60_hot', 'water', 310, /20 g of coffee and 310 g of water/],
    [kalita, 'kalita_hot', 'water', 315, /20 g of coffee and 315 g of water/],
  ]) {
    const target = { coffeeRef: 'c1', slot };
    const userText = 'Ok ya make that change for me';
    const tools = harness({ ...source, grinder, device: slot.split('_')[0], userCoffeeGrams: 20 }, bean, bean, userText);
    await tools.call('read_recipe', target);
    const result = await tools.call('propose_recipe_change', {
      ...target, intent: 'recipe_preview', baseline: 'saved_recipe', change: { control, value },
    });
    assert.equal(result.ok, true, result.code);
    const text = proposalHandoff(result.artifact, { userText });
    assert.match(text, expected);
    assert.match(text, /review.*before saving/i);
    assert.doesNotMatch(text, /stay the same|pour to|0:00|sourceLineage|one recipe change/i);
    const changedPaths = ['sourceLineage', ...result.artifact.changedPaths];
    assert.equal(proposalHandoff({ ...result.artifact, changedPaths }, { userText }), text);
    const approved = proposalHandoff({ ...result.artifact, explanation: 'Repetition from the earlier reply.' },
      { userText: 'Ya can you make that change?' });
    assert.equal(approved, text);
    if (control === 'water') {
      assert.equal(result.artifact.after.waterGrams, value);
      assert.match(proposalHandoff(result.artifact, { userText: 'Show me the pours' }), /Pour to .*0:00.*lift/i);
    } else {
      const rationale = 'Check the next cup for a softer finish.';
      assert.match(proposalHandoff({ ...result.artifact, explanation: rationale }, { userText: 'Why try this change?' }),
        /^Check the next cup for a softer finish\./);
    }
  }
});

test('fresh GLITCH Wave cards agree in Brew and Ruphus, while a chosen lesson wins', async () => {
  const bean = { roaster: 'GLITCH COFFEE & ROASTERS', roastLevel: 'Light', origin: 'Colombia' };
  const evidence = normalizeRecipeEvidence(bean, null);
  const intent = buildExtractionIntent(evidence);
  for (const size of ['155', '185']) for (const requested of [null, 15, 20]) {
    const dose = requested ?? (size === '155' ? 15 : 20);
    const configuration = { size, dose, grinder: 'fellow-ode-gen2' };
    const brew = generateKalitaHotForBean({ intent, configuration, evidence });
    const tools = harness({ code: 'recipe_missing' }, {}, bean, `Make a hot Wave ${size} recipe for Jar one`);
    const target = { coffeeRef: 'c1', slot: 'kalita_hot' };
    await tools.call('read_recipe', target);
    const result = await tools.call('propose_recipe_change', {
      ...target, intent: 'recipe_preview', change: null, servingDoseGrams: requested, aidenProfile: null, experiment: null, explanation: null,
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    const chat = result.artifact.after;
    assert.equal(chat.kalitaSize, size);
    assert.equal(chat.coffeeGrams, dose);
    assert.equal(chat.sourceRevision, 2);
    assert.equal(chat.sourceId, brew.sourceId);
    assert.deepEqual(buildTimerSteps(chat), buildTimerSteps(brew));
    const sheet = manualSourceRecipeView(chat);
    assert.deepEqual(sheet.steps.filter(step => step.kind === 'pour').map(s => s.waterTotal), dose === 15 ? [40,140,240] : [50,140,230,320]);
    assert.match(sheet.sourceFinishLabel, dose === 15 ? /2:20/ : /gaps between/);
    const picked = generateKalitaHotForBean({ configuration, intent, evidence, selectedSourceId: 'mameya-wave-155-six-pour-guide' });
    assert.equal(picked.sourceId, `mameya-wave-${size}-six-pour-guide`);
    const light = generateKalitaHotForBean({ configuration, intent, evidence: { roaster: 'Somewhere Else' } });
    assert.equal(light.sourceId, brew.sourceId);
  }
});

function wave(bean, size, dose, selectedSourceId) {
  const evidence = normalizeRecipeEvidence(bean, bean.beanResearch);
  const intent = buildExtractionIntent(evidence);
  const configuration = { size, dose, grinder: 'fellow-ode-gen2' };
  return generateKalitaHotForBean({ configuration, intent, evidence, selectedSourceId });
}

test('a second resize compares the saved Wave dose to storage, even when the open draft has another dose', async () => {
  const bean = { id: 'coffee-1', name: 'Jar one', roastLevel: 'Light' };
  const source = { ...wave(bean, '185', 20), userCoffeeGrams: 20 };
  const target = { coffeeRef: 'c1', slot: 'kalita_hot' };
  const db = createMemoryRuphusRepository();
  const prior = [];
  async function preview(dose, storedDose) {
    db.seedBean('owner', { ...bean, handBrewRecipes: { kalita: { ...source, userCoffeeGrams: storedDose } } });
    const tools = harness(source, bean, bean, `Scale that to ${dose} grams`, prior, input => db.createProposal(input));
    const read = await tools.call('read_recipe', target);
    if (prior.length) assert.equal(read.currentReview?.editable, true);
    const result = await tools.call('propose_recipe_change', { ...target, intent: 'recipe_preview',
      baseline: prior.length ? 'current_review' : 'saved_recipe',
      change: null, servingDoseGrams: dose, aidenProfile: null, experiment: null, explanation: null });
    assert.equal(result.ok, true, result.message || result.code);
    assert.equal(result.proposal.before.userCoffeeGrams, 20);
    assert.equal(result.artifact.after.userCoffeeGrams, dose);
    prior.push(result.artifact);
  }
  await preview(15, 20);
  await assert.rejects(preview(20, 15), { code: 'stale' });
  await preview(20, 20);
  assert.deepEqual(buildTimerSteps(prior.at(-1).after), buildTimerSteps(source));
});

test('a serving resize changes the Wave finish cue with the pour count in both directions', async () => {
  const bean = { id: 'one', jarSlot: 1, name: 'Example', status: 'ACTIVE', roastLevel: 'Light' };
  const target = { coffeeRef: 'c1', slot: 'kalita_hot' };
  for (const [from, dose] of [[20, 15], [15, 20]]) {
    const source = { ...wave(bean, '185', from), userCoffeeGrams: from };
    const tools = harness(source, bean, bean, `Scale the Kalita 185 to ${dose} grams.`);
    await tools.call('read_recipe', target);
    const result = await tools.call('propose_recipe_change', { ...target, intent: 'recipe_preview',
      change: null, servingDoseGrams: dose, aidenProfile: null, experiment: null, explanation: null });
    assert.equal(result.ok, true, result.message || result.code);
    const recipe = result.artifact.after;
    assert.equal(recipe.coffeeGrams, dose);
    assert.equal(recipe.userCoffeeGrams, dose);
    const baseline = createRecipePreview({ recipe: source, dose });
    assert.match(manualSourceRecipeView(recipe).sourceFinishLabel, dose === 15 ? /2:20/ : /gaps between/);
    assert.deepEqual(recipe.sourceProjection.finish, baseline.sourceProjection.finish);
    assert.deepEqual(buildTimerSteps(recipe), buildTimerSteps(baseline));
  }
});

test('light Wave default follows roast, not origin or process, with an independent grind for each bean', () => {
  const bean = { roaster: 'Other', roastLevel: 'Light', process: 'Washed' };
  for (const size of ['155', '185']) {
    const base = wave(bean, size);
    const grind = r => Number(r.grindSize.setting);
    const source = size === '155' ? 'glitch-origami-wave-155-2026' : 'glitch-origami-wave-185-guide';
    assert.equal(base.sourceId, source);
    for (const roastLevel of ['Light', 'Very light', '浅煎り', 'light roast']) {
      assert.equal(wave({ roaster: 'LEAVES', roastLevel }, size).sourceId, source);
    }
    assert.equal(wave({ beanResearch: { roastLevel: 'Light' } }, size).sourceId, source);
    for (const roastLevel of ['Light-medium', 'Medium', 'Dark', '中煎り', 'unlisted']) {
      assert.equal(wave({ roastLevel, beanResearch: { roastLevel: 'Light' } }, size).sourceId, undefined);
    }
    assert.equal(wave({ origin: 'Ethiopia' }, size).sourceId, undefined);
    assert.equal(wave({ roaster: 'Glitch', roastLevel: 'Medium' }, size).sourceId, source);
    assert.equal(wave({ ...bean, sourcedBy: 'Koffee Mameya' }, size).sourceId, source);
    assert.equal(wave(bean, size, 15, 'mameya-wave-155-six-pour-guide').sourceId, `mameya-wave-${size}-six-pour-guide`);
    for (const hints of [{ process: 'Natural' }, { bagNotes: 'Slow drawdown and lots of fines' }]) {
      const changed = wave({ ...bean, ...hints }, size);
      assert.equal(changed.sourceId, source);
      assert.ok(grind(changed) > grind(base));
      assert.deepEqual(createRecipePreview({ recipe: changed, dose: 12 }).grindSize, changed.grindSize);
    }
    assert.ok(grind(wave({ ...bean, beanResearch: { densityEstimate: 'high' } }, size)) < grind(base));
  }
});

test('GLITCH starts both Waves on the same dial across doses and preserves each bean adjustment', () => {
  const bean = { roastLevel: 'Light', process: 'Washed' };
  for (const dose of [12, 15, 20, 23.3]) {
    const large = wave(bean, '185', dose);
    assert.equal(large.grindSize.setting, '7');
    assert.equal(large.sourceLineage.grindAdaptation.baselineMicrons, 800);
    assert.equal(large.sourceProjection.sourceSnapshot.appGrindMicrons, 735);
    for (const hints of [{}, { process: 'Natural' }, { bagNotes: 'Slow drawdown and lots of fines' }, { beanResearch: { densityEstimate: 'high' } }]) {
      const coffee = { ...bean, ...hints };
      assert.deepEqual(wave(coffee, '185', dose).grindSize, wave(coffee, '155', 15).grindSize);
    }
  }
});

test('only a reproducible, untouched previous GLITCH 185 dial is eligible to refresh', () => {
  const bean = { roastLevel: 'Light', process: 'Washed' };
  const evidence = normalizeRecipeEvidence(bean);
  const intent = buildExtractionIntent(evidence);
  const current = { ...wave(bean, '185', 20), generatedAt: '2026-12-01', grinder: 'fellow-ode-gen2' };
  const previous = buildManualSourceGrindEnvelope({ ...current.sourceLineage.grindAdaptation, baselineMicrons: 735, intent });
  const old = { ...current, grindSize: previous.grindSize, sourceLineage: { ...current.sourceLineage, grindAdaptation: previous.grindAdaptation } };
  const check = (fields, coffee = bean) => shouldRefreshKalitaDefault(coffee, { ...old, ...fields }, intent, evidence);
  assert.equal(old.grindSize.setting, '6.2');
  assert.ok(check({}));
  assert.equal(check(current), false);
  for (const fields of [{ generatedAt: undefined }, { recipePreview: {} }, { ratioIntent: {} }, { steps: [{ action: 'adjusted' }] },
    { grindSize: { ...old.grindSize, setting: '6.6' } }, { sourceLineage: { ...old.sourceLineage,
      grindAdaptation: { ...previous.grindAdaptation, userAdjusted: true } } }]) assert.equal(check(fields), false, Object.keys(fields).join(','));
  for (const source of ['apply', 'promote']) assert.equal(check({}, {
    ...bean, activeRevisionIds: { kalita_hot: 'saved' }, recipeProvenance: { kalita_hot: { source, revisionId: 'saved' } },
  }), false);
});

test('a generic light Wave cache can refresh only when its previous settings and provenance are untouched', () => {
  const bean = { roastLevel: 'Light', process: 'Washed' };
  const evidence = normalizeRecipeEvidence(bean);
  const intent = buildExtractionIntent(evidence);
  const recipe = { ...generateKalitaRecipe(intent, { size: '185', dose: 20 }), generatedAt: '2026-12-01', grinder: 'fellow-ode-gen2' };
  const check = (fields, coffee = bean) => shouldRefreshKalitaDefault(coffee, { ...recipe, ...fields }, intent, evidence);
  assert.ok(check({}));
  for (const fields of [{ generatedAt: undefined }, { recipePreview: {} }, { temperatureC: 91, waterTemp: { celsius: 91 } },
    { steps: recipe.steps.slice(1) }, { grindSize: { ...recipe.grindSize, setting: '7' } }, { ratio: '1:17' }, { sourceProjection: {} }]) {
    assert.equal(check(fields), false);
  }
  for (const source of ['apply', 'promote']) assert.equal(check({}, {
    ...bean, activeRevisionIds: { kalita_hot: 'saved' }, recipeProvenance: { kalita_hot: { source, revisionId: 'saved' } },
  }), false);
});

test('new light Wave cards agree at every tenth of a gram with resize, timer and pour spacing', () => {
  const bean = { roastLevel: 'Light', process: 'Natural' };
  for (const size of ['155', '185']) {
    const original = wave(bean, size);
    for (let i = 100; i <= (size === '155' ? 200 : 360); i++) {
      const dose = i / 10;
      const resized = createRecipePreview({ recipe: original, dose });
      const fresh = wave(bean, size, dose);
      assert.equal(resized.waterGrams, Math.round(dose * 160) / 10);
      assert.equal(resized.ratio, '1:16');
      const pours = manualSourceRecipeView(resized).steps.filter(s => s.kind === 'pour');
      assert.equal(pours.length, dose < 17.5 ? 3 : 4);
      assert.equal(pours.at(-1).waterTotal, Math.round(resized.waterGrams));
      for (let j = 1; j < pours.length; j++) {
        const prior = pours[j - 1];
        assert.ok(pours[j].timeSeconds - prior.timeSeconds - prior.durationSeconds >= 15);
        assert.ok(pours[j].waterTotal > prior.waterTotal);
      }
      assert.deepEqual(buildTimerSteps(resized), buildTimerSteps(fresh));
    }
    assert.throws(() => wave(bean, size, size === '155' ? 20.1 : 36.1));
    assert.throws(() => wave(bean, size, 9.9));
  }
});

test('one feedback read gives the same Wave, finish, kettle and physical grinder advice as the saved card', async () => {
  const bean = { id: 'one', jarSlot: 1, name: 'Example', status: 'ACTIVE', roastLevel: 'Light', process: 'Natural' };
  const slot = 'kalita_hot';
  for (const [size, dose] of [['155', 12], ['185', 15], ['155', 20], ['185', 23.3]]) {
    const recipe = wave(bean, size, dose);
    const context = { userText: 'I made it on my Wave. It drained early but tasted sweet.',
      sessionId: 'test', conversation: [], rotationSnapshot: { refs: { c1: 'one' },
        coffees: [{ refKey: 'c1', name: bean.name, recipes: ['v60_hot', slot] }],
        setup: { grinder: 'fellow-ode-gen2', kalitaSize: size } } };
    let reads = 0;
    const tools = createRuphusTools({ uid: 'owner', context, readers: {
      readRecipe: async () => recipe, readCoffee: async () => { reads++; return bean; },
    } });
    const diagnosis = await tools.call('read_coffee_evidence', { coffeeRef: 'c1' });
    assert.equal(reads, 1);
    assert.equal(diagnosis.method.slot, slot);
    assert.equal(diagnosis.selectedRecipe.coffeeGrams, dose);
    assert.equal(diagnosis.temperatureGuidance.setting, '90°C');
    assert.equal(diagnosis.selectedRecipe.kettleSetting, '90°C');
    assert.equal(diagnosis.selectedRecipe.temperature, undefined);
    assert.equal(diagnosis.temperatureGuidance.publishedRange, '86–92°C');
    assert.equal(diagnosis.grinderGuidance.setting, recipe.grindSize.setting);
    assert.ok(diagnosis.grinderGuidance.oneClickCoarser > Number(recipe.grindSize.setting));
    assert.equal(diagnosis.brewGuidance.finish, manualSourceRecipeView(recipe).sourceFinishLabel);
    assert.equal(diagnosis.brewGuidance.pours.length, dose >= 17.5 ? 4 : 3);
    assert.match(diagnosis.brewGuidance.beanAdvice, /gentle stream/);
    assert.match(buildDynamicEvidenceBlock({ ...context, methodBinding: diagnosis.method }), /GLITCH Origami S adaptation/);
    const read = await tools.call('read_recipe', { coffeeRef: 'c1', slot });
    assert.equal(read.recipe.kettleSetting, '90°C');
    assert.equal(read.recipe.temperature, undefined);
    assert.deepEqual(diagnosis.brewGuidance, read.brewGuidance);
    assert.deepEqual(diagnosis.grinderGuidance, read.grinderGuidance);
  }
});

test('first Wave drafts use the saved Wave size unless corrected and can move one Ode click on either size', async () => {
  const bean = { id: 'one', jarSlot: 1, name: 'Example', status: 'ACTIVE', roastLevel: 'Light', process: 'Washed' };
  const target = { coffeeRef: 'c1', slot: 'kalita_hot' };
  for (const preferred of ['155', '185']) for (const explicit of ['', preferred === '155' ? '185' : '155']) {
    const size = explicit || preferred;
    const profile = { preferences: { grinder: 'fellow-ode-gen2', kalitaSize: preferred } };
    const { readSetup } = firestoreReaders({ collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => profile }) }) }) });
    const readers = { readSetup, listCoffees: async () => [bean], readCoffee: async () => bean, readRecipe: async () => ({ code: 'recipe_missing' }) };
    const context = await buildRuphusContext({ uid: 'owner', contextRef: { surface: 'direct' }, evidenceByteCap: 10000, readers,
      userText: `Make a Kalita ${explicit} recipe for jar 1` });
    assert.equal(context.rotationSnapshot.setup.kalitaSize, preferred);
    const tools = createRuphusTools({ uid: 'owner', context, readers });
    const actual = { ...target, coffeeRef: context.rotationSnapshot.coffees[0].refKey };
    await tools.call('read_recipe', actual);
    const proposal = await tools.call('propose_recipe_change', { ...actual, intent: 'recipe_preview', change: null,
      servingDoseGrams: null, aidenProfile: null, experiment: null, explanation: null });
    assert.ok(proposal.ok, proposal.code);
    const recipe = proposal.artifact.after;
    assert.equal(recipe.kalitaSize, size);
    assert.deepEqual(buildTimerSteps(recipe), buildTimerSteps(wave(bean, size)));
    const next = harness(recipe, bean, bean, `Make my Kalita ${size} one click finer`);
    const read = await next.call('read_recipe', target);
    const finer = read.grinderGuidance.oneClickFiner;
    assert.ok(read.sourceControls.allowedControls.includes('grind'));
    const change = await next.call('propose_recipe_change', { ...target, intent: 'recipe_preview',
      change: { control: 'grind', value: finer }, servingDoseGrams: null, aidenProfile: null, experiment: null, explanation: null });
    assert.ok(change.ok, change.code);
    assert.equal(change.artifact.after.grindSize.setting, String(finer));
    assert.equal(change.artifact.before.grindSize.setting, recipe.grindSize.setting);
    assert.deepEqual(change.artifact.after.stages, recipe.stages);
  }
});

test('Ruphus describes the actual GLITCH Wave pours and lift after crossing the dose threshold in either direction', () => {
  const bean = { roastLevel: 'Light', process: 'Washed' };
  for (const size of ['155', '185']) {
    const twenty = wave(bean, size, 20);
    const fifteen = createRecipePreview({recipe: twenty, dose: 15});
    const small = proposalHandoff({ slotKey: 'kalita_hot', before: twenty, after: fifteen, explanation: 'Keep four pours.' });
    assert.match(small, /40 g at 0:00, 140 g at 0:35, 240 g at 1:20/);
    assert.match(small, /2:20.*2:30/);
    assert.doesNotMatch(small, /four pours|320 g/);
    const large = proposalHandoff({ slotKey: 'kalita_hot', before: fifteen, after: twenty });
    assert.match(large, /50 g at 0:00, 140 g at 0:30, 230 g at 1:00, 320 g at 1:30/);
    assert.match(large, /drops/);
    assert.doesNotMatch(large, /2:20|2:30/);
  }
});

test('accepting a strength test preserves both offered weights, not just the ratio', async () => {
  const bean = { id: 'coffee-1', name: 'Jar one', roastLevel: 'Light' };
  const offer = 'Your recipe is 20 g to 320 g. Try 21 g with the same 320 g of water, about 1:15.2. Want a card?';
  for (const [slot, recipe] of [
    ['kalita_hot', wave(bean, '185', 20)],
    ['v60_hot', generateV60RecipeForTechnique('mameya-three-pour', {}, { dose: 20, grinder: 'fellow-ode-gen2' })],
  ]) {
    const target = { coffeeRef: 'c1', slot };
    const tools = harness(recipe, bean, bean, 'Ok update that recipe please.', [], undefined, [{ role: 'assistant', content: offer }]);
    await tools.call('read_recipe', target);
    const mismatch = await tools.call('propose_recipe_change', { ...target, intent: 'recipe_preview', change: { control: 'ratio', value: '1:15.2' } });
    assert.equal(mismatch.code, 'strength_offer_mismatch');
    assert.equal(mismatch.artifact, undefined);
    const accepted = harness(recipe, bean, bean, 'Could you make that change?', [], undefined, [{ role: 'assistant', content: offer }]);
    await accepted.call('read_recipe', target);
    const mismatchQuestion = await accepted.call('propose_recipe_change', {
      ...target, intent: 'recipe_preview', change: { control: 'ratio', value: '1:15.2' },
    });
    assert.equal(mismatchQuestion.code, 'strength_offer_mismatch');
    assert.equal(mismatchQuestion.artifact, undefined);
    const resized = await tools.call('propose_recipe_change', { ...target, intent: 'recipe_preview', servingDoseGrams: 21 });
    assert.equal(resized.code, 'strength_offer_mismatch');
    const corrected = await tools.call('propose_recipe_change', { ...target, intent: 'recipe_preview',
      servingDoseGrams: 21, change: { control: 'water', value: 320 } });
    assert.equal(corrected.ok, true, corrected.message || corrected.code);
    assert.equal(corrected.artifact.after.coffeeGrams, 21);
    assert.equal(corrected.artifact.after.waterGrams, 320);
    const overridden = harness(recipe, bean, bean, 'Actually make it 304 g of water.', [], undefined, [{ role: 'assistant', content: offer }]);
    await overridden.call('read_recipe', target);
    const changed = await overridden.call('propose_recipe_change', { ...target, intent: 'recipe_preview', change: { control: 'water', value: 304 } });
    assert.equal(changed.artifact.after.waterGrams, 304);
  }
});

test('a direct water request uses the same full pour schedule as the equivalent ratio for Wave and V60', async () => {
  const bean = { roastLevel: 'Light', process: 'Washed' };
  for (const [recipe, slot, dose, targetGrams] of [
    [wave(bean, '185', 20), 'kalita_hot', 20, 310],
    [wave(bean, '155', 15), 'kalita_hot', 15, 225],
    [wave(bean, '185', 15), 'kalita_hot', 20, 310],
    [generateV60RecipeForTechnique('mameya-three-pour', {}, { dose: 20, grinder: 'fellow-ode-gen2' }), 'v60_hot', 20, 310],
    [generateV60RecipeForTechnique('leaves-v60-card', {}, { dose: 20, grinder: 'fellow-ode-gen2' }), 'v60_hot', 20, 300],
  ]) {
    const text = slot === 'kalita_hot' ? 'Change only my Kalita water' : 'Change only my V60 water';
    const target = { coffeeRef: 'c1', slot };
    const tools = harness(recipe, bean, bean, text);
    await tools.call('read_recipe', target);
    const result = await tools.call('propose_recipe_change', {
      ...target, intent: 'recipe_preview', change: { control: 'water', value: targetGrams },
      servingDoseGrams: dose === recipe.coffeeGrams ? null : dose,
    });
    assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
    const after = result.artifact.after;
    const expected = createRecipePreview({ recipe, dose, ratio: targetGrams / dose, configuration: { grinder: 'fellow-ode-gen2' } });
    assert.equal(after.waterGrams, targetGrams);
    assert.equal(after.coffeeGrams, dose);
    assert.equal(after.technique, recipe.technique);
    assert.deepEqual(buildTimerSteps(after), buildTimerSteps(expected));
    if (slot === 'kalita_hot') {
      assert.equal(after.sourceProjection.water.value, targetGrams);
      assert.equal(manualSourceRecipeView(after).steps.filter(s => s.kind === 'pour').at(-1).waterTotal, targetGrams);
    }
  }
});

test('an explicit dose works for a new GLITCH Wave and its unsaved follow-up', async () => {
  const bean = { roaster: 'GLITCH COFFEE & ROASTERS', roastLevel: 'Light' };
  const target = { coffeeRef: 'c1', slot: 'kalita_hot' };
  const prior = [];
  for (const dose of [15, 20, 15]) {
    const text = prior.length ? `Make it ${dose}g instead` : 'Make a hot Wave 185 recipe for Jar one at 15g';
    const tools = harness({ code: 'recipe_missing' }, {}, bean, text, prior);
    const read = await tools.call('read_recipe', target);
    if (prior.length) assert.equal(read.currentReview?.editable, true);
    const result = await tools.call('propose_recipe_change', {
      ...target, intent: 'recipe_preview', change: { control: 'dose', value: dose }, servingDoseGrams: null,
      aidenProfile: null, experiment: null, explanation: null,
    });
    assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
    const { after, before } = result.artifact;
    assert.equal(before, null);
    assert.equal(after.sourceId, 'glitch-origami-wave-185-guide');
    assert.equal(after.coffeeGrams, dose);
    assert.deepEqual(manualSourceRecipeView(after).steps.filter(s => s.kind === 'pour').map(s => s.waterTotal),
      dose === 15 ? [40, 140, 240] : [50, 140, 230, 320]);
    prior.push({ ...result.artifact, coffeeId: 'coffee-1', status: 'proposed' });
  }
});

async function firstRecipe(coffee, servingDoseGrams = null, fullBean = null, userText) {
  const tools = harness({ code: 'recipe_missing' }, coffee, fullBean, userText);
  await tools.call('read_recipe', { coffeeRef: 'c1', slot: 'v60_hot' });
  const result = await tools.call('propose_recipe_change', {
    coffeeRef: 'c1', slot: 'v60_hot', intent: 'recipe_preview', change: null,
    servingDoseGrams, aidenProfile: null, experiment: null, explanation: null,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.artifact.after;
}

test('a first V60 recipe from the agent follows the coffee\'s shop', async () => {
  assert.equal((await firstRecipe({ roaster: 'GLITCH COFFEE & ROASTERS', origin: 'Colombia', process: 'Natural', roastLevel: 'Light' })).technique, 'glitch-v60-guide');
  assert.equal((await firstRecipe({ roaster: 'Leaves Coffee Roasters', origin: 'Mexico', process: 'Natural', roastLevel: 'Light' })).technique, 'leaves-v60-card');
  assert.equal((await firstRecipe({ roaster: 'Tokado', sourcedBy: 'Koffee Mameya', origin: 'Ethiopia', process: 'Washed', roastLevel: 'Medium' })).technique, 'mameya-card-six');
  assert.equal((await firstRecipe({ roaster: 'Tokado', sourcedBy: 'Koffee Mameya', origin: 'Kenya', process: 'Natural', roastLevel: 'Light' })).technique, 'mameya-three-pour');
  assert.equal((await firstRecipe({ roaster: 'Onyx Coffee Lab', origin: 'Colombia', process: 'Washed', roastLevel: 'Light' })).technique, 'mameya-three-pour');
  const bean = { roaster: 'PHILOCOFFEA', origin: 'Ethiopia', process: 'Washed Anaerobic', roastLevel: 'Light', brewingRec: 'Tends to clog at the end.' };
  const card = await firstRecipe(bean, 20, bean);
  assert.equal(card.technique, 'mameya-three-pour');
  assert.deepEqual(card.steps.map(step => step.timeSeconds), [0, 35, 70, 100]);
});

test('resizing a saved shop recipe keeps that shop\'s method', async () => {
  const saved = generateV60RecipeForTechnique('glitch-v60-guide', {}, { dose: 15, grinder: 'fellow-ode-gen2' });
  const tools = harness(saved, { roaster: 'GLITCH COFFEE & ROASTERS', origin: 'Colombia', process: 'Natural', roastLevel: 'Light' });
  await tools.call('read_recipe', { coffeeRef: 'c1', slot: 'v60_hot' });
  const result = await tools.call('propose_recipe_change', {
    coffeeRef: 'c1', slot: 'v60_hot', intent: 'recipe_preview', change: null,
    servingDoseGrams: 20, aidenProfile: null, experiment: null, explanation: null,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.artifact.after.technique, 'glitch-v60-guide');
  assert.match(result.artifact.after.steps[0].action, /stir 5 times/);
});

test('Ruphus and Brew both start the Switch on the newer Kasuya Hybrid with bean context', async () => {
  for (const [roastLevel, process] of [['Light', 'Washed'], ['Dark', 'Natural'], ['Light', 'Anaerobic']]) {
    const recipe = await firstRecipe({}, 20, { roastLevel, process }, 'Make a V60 Switch 03 recipe for Jar one');
    assert.equal(recipe.variant, 'switch');
    assert.equal(recipe.technique, 'kasuya-new-hybrid-2025');
    assert.equal(recipe.roastPreset, roastLevel.toLowerCase());
    assert.equal(recipe.process, process.toLowerCase());
    assert.equal(recipe.waterTemp.celsius, 90);
    assert.equal(recipe.waterTemp2.celsius, 80);
  }
});

test('Switch changes rebuild the executable schedule and deliberately clear an unsupported drain clock', async () => {
  const recipe = await firstRecipe({}, 20, null, 'Make a V60 Switch 03 recipe for Jar one');
  async function change(control, value, servingDoseGrams = null) {
    const tools = harness(recipe, {}, null, 'Change the Switch 03 recipe for Jar one');
    await tools.call('read_recipe', { coffeeRef: 'c1', slot: 'v60_hot' });
    return tools.call('propose_recipe_change', {
      coffeeRef: 'c1', slot: 'v60_hot', intent: 'recipe_preview', baseline: 'saved_recipe',
      change: control ? { control, value } : null, servingDoseGrams,
    });
  }
  for (const [control, value, dose] of [['water', 320, null], ['ratio', '1:16', null],
    ['temperature', 92, null], ['temperature', 92, 23.3], [null, null, 23.3]]) {
    const result = await change(control, value, dose);
    assert.equal(result.ok, true, JSON.stringify(result));
    const after = result.artifact.after;
    assert.equal(after.technique, recipe.technique);
    assert.deepEqual(JSON.parse(JSON.stringify(after)), after);
    const editedWater = control === 'water' || control === 'ratio';
    const hot = control === 'temperature' ? 92 : 90;
    assert.equal(after.waterTemp.celsius, hot);
    assert.equal(after.waterTemp2.celsius, 80);
    for (const step of after.steps.slice(0, 3)) assert.ok(step.action.includes(hot + '°C'));
    assert.ok(after.prepSteps[1].action.includes(hot + '°C'));
    assert.match(after.steps[4].action, /80°C/);
    if (editedWater) assert.deepEqual(after.steps.map(step => step.waterTotal), [40, 128, 213, 213, 320, 320, 320]);
    if (dose) assert.equal(after.waterGrams, 350);
    if (dose || editedWater) {
      assert.equal(after.steps[6].untilDrained, true);
      assert.equal(after.totalBrewTimeSeconds, null);
      assert.equal(after.guideTargetSeconds, null);
    }
    assert.equal(after.steps[6].timeSeconds - after.steps[5].timeSeconds, 24);
  }
  assert.equal((await change('water', 600)).ok, false);
  assert.equal((await change('temperature', 65)).ok, false);
});

test('the agent reads the full bean, research included, like the Brew button', async () => {
  // Research says this light washed Ethiopia is the delicate family Mameya
  // brews with the fast three-pour; the rotation snapshot alone cannot say so.
  const bean = { name: 'Alo', roaster: 'Tokado', sourcedBy: 'Koffee Mameya', origin: 'Ethiopia', process: 'Washed', roastLevel: 'Light', beanResearch: { cupStructureFamily: 'washed-ethiopia-clarity', roastLevel: 'light' } };
  assert.equal((await firstRecipe({ roaster: 'Tokado', origin: 'Ethiopia', process: 'Washed' }, null, bean)).technique, 'mameya-three-pour');
  // A roast known only from research still picks the six-pour.
  const dark = { name: 'Deep', roaster: 'Bontain', sourcedBy: 'Koffee Mameya', origin: 'Brazil', process: 'Natural', beanResearch: { roastLevel: 'dark' } };
  assert.equal((await firstRecipe({ roaster: 'Bontain', origin: 'Brazil' }, null, dark)).technique, 'mameya-card-six');
});

test('the 20g Leaves preview uses the home spiral and exact lift', async () => {
  const recipe = await firstRecipe({ roaster: 'Leaves Coffee Roasters', origin: 'Mexico', process: 'Natural', roastLevel: 'Light' }, 20);
  assert.equal(recipe.steps[0].pourSeconds, 9);
  assert.equal(recipe.steps[0].gramsPerSecond, 5.1);
  assert.equal(recipe.ratio, '1:15.4');
  assert.equal(recipe.steps[1].pourSeconds, 17);
  assert.equal(recipe.steps[2].timeSeconds, 60);
  assert.equal(recipe.steps.at(-1).timeSeconds, 125);
  assert.equal(recipe.totalBrewTimeSeconds, 125);
  assert.deepEqual(recipe.guideRangeSeconds, [120, 130]);
});

test('a dose change on a saved shop recipe rebuilds it consistently (dose control)', async () => {
  for (const [technique, dose, next] of [['mameya-card-five', 14, 16], ['glitch-v60-guide', 15.5, 18], ['glitch-v60-guide', 19, 20], ['glitch-v60-guide', 20, 21], ['mameya-three-pour', 20, 19], ['leaves-v60-card', 13, 16], ['leaves-v60-card', 13, 20], ['leaves-v60-card', 20, 16], ['leaves-v60-card', 19, 20], ['leaves-v60-card', 20, 24]]) {
    const saved = generateV60RecipeForTechnique(technique, {}, { dose, grinder: 'fellow-ode-gen2' });
    const tools = harness(saved, { roaster: 'Somebody' });
    await tools.call('read_recipe', { coffeeRef: 'c1', slot: 'v60_hot' });
    const result = await tools.call('propose_recipe_change', {
      coffeeRef: 'c1', slot: 'v60_hot', intent: 'recipe_preview', change: { control: 'dose', value: next },
      servingDoseGrams: null, aidenProfile: null, experiment: null, explanation: null,
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    const after = result.artifact.after;
    assert.equal(after.technique, technique, `${technique} keeps its method`);
    assert.equal(after.coffeeGrams, next);
    assert.equal(after.steps.at(-1).waterTotal, after.waterGrams, `${technique} last step ends at the brew water`);
    if (technique !== 'mameya-card-five') {
      const expected = generateV60RecipeForTechnique(technique, {}, { dose: next });
      assert.equal(after.ratio, expected.ratio);
      assert.equal(after.waterGrams, expected.waterGrams);
      assert.deepEqual(after.steps, expected.steps);
    } else {
      assert.equal(after.ratio, `1:${Math.round((after.waterGrams / next) * 10) / 10}`, `${technique} ratio label matches the water`);
    }
  }
});

const schedules = [
  ['glitch-v60-guide', 'Glitch Coffee', 260 / 15.5, [77, 219, 335], [0, 35, 75, 110], [13, 15, 15], 90],
  ['leaves-v60-card', 'Leaves Coffee Roasters', 200 / 13, [46, 200, 308], [0, 30, 60, 125], [9, 17, 14], 92],
  ['mameya-three-pour', 'Koffee Mameya', 15, [100, 200, 300], [0, 35, 70, 100], [10, 10, 10], 90],
];
for (const [method, roaster, ratio, weights, starts, durations, temperature] of schedules) {
  test(`${roaster} applies the home schedule to new coffees and scales each dose consistently`, async () => {
    const base = await firstRecipe({ roaster, roastLevel: 'Light', origin: 'Kenya', process: 'Washed' }, 20);
    assert.equal(base.technique, method);
    assert.equal(base.waterTemp.celsius, temperature);
    assert.deepEqual(base.steps.slice(0, 3).map(s => s.waterTotal), weights);
    assert.deepEqual(base.steps.map(s => s.timeSeconds), starts);
    assert.deepEqual(base.steps.slice(0, 3).map(s => s.pourSeconds), durations);
    assert.deepEqual(base.guideRangeSeconds, [starts[3] - 5, starts[3] + 5]);
    const mameya = method === 'mameya-three-pour';
    assert.match(base.sourceLineage.adaptation, mameya ? /confirmed the 20 g/ : /home adjustments/);
    const previous = { ...base, rulesVersion: 'v60-hot-rules-v13-shop-dose' };
    assert.equal(v60RecipeCarriesOver(previous), !mameya);
    const saved = structuredClone(base);
    for (let dose = 12; dose <= 30; dose += 0.5) {
      const generated = generateV60RecipeForTechnique(method, {}, { dose });
      const preview = createRecipePreview({ recipe: base, dose });
      const displayed = scaleRecipeForDose(base, dose);
      assert.equal(generated.waterGrams, Math.round(dose * ratio));
      assert.deepEqual(preview.steps, generated.steps);
      assert.deepEqual(displayed.steps, generated.steps);
      assert.equal(preview.guideTargetSeconds, generated.guideTargetSeconds);
      const timer = buildTimerSteps(preview);
      assert.equal(timer.length, 4);
      for (let i = 0; i < 3; i++) {
        const { step, startSeconds } = timer[i];
        const rest = timer[i + 1].startSeconds - startSeconds - step.pourSeconds;
        assert.ok(rest >= (method === 'leaves-v60-card' ? 8 : 5), `${dose}g rest after pour ${i + 1}`);
        assert.ok(step.gramsPerSecond > 0);
        if (mameya) {
          assert.equal(step.pourSeconds, Math.max(10, Math.ceil(dose / 2)));
          if (i < 2) assert.equal(rest, 35 - step.pourSeconds);
          else if (dose >= 20) assert.equal(rest, 20);
        }
      }
      assert.equal(activePourCue(preview, timer[2], timer[2].step.pourSeconds * 1000).name, 'Drawdown');
    }
    assert.deepEqual(base, saved);
    const legacy = { ...base, rulesVersion: 'v60-hot-rules-v11-lift-drain' };
    const bean = { recipeProvenance: { v60_hot: { source: 'apply', revisionId: 'saved' } }, activeRevisionIds: { v60_hot: 'saved' } };
    assert.equal(v60RecipeCarriesOver(legacy), false);
    assert.equal(v60RecipeCarriesOver(legacy, null, bean), true);
  });
}

test('changing the ratio then resizing preserves the new ratio and keeps flow and pour text in sync', () => {
  for (const [technique] of schedules) {
    const recipe = generateV60RecipeForTechnique(technique, {}, { dose: 20 });
    const changed = createRecipePreview({ recipe, dose: 20, ratio: 17 });
    const resized = createRecipePreview({ recipe: changed, dose: 21 });
    assert.equal(resized.waterGrams, 357);
    assert.equal(resized.ratio, '1:17');
    let previous = 0;
    for (const step of resized.steps.slice(0, 3)) {
      const poured = step.waterTotal - previous;
      assert.equal(step.gramsPerSecond, Math.round(10 * poured / step.pourSeconds) / 10);
      if (technique === 'glitch-v60-guide') assert.ok(step.action.includes(`${poured}g`));
      previous = step.waterTotal;
    }
  }
});
