import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRuphusContext } from '../api/_lib/ruphusContext.js';
import { createRuphusTools } from '../api/_lib/ruphusTools.js';
import { proposalHandoff, runRuphusTurn } from '../api/_lib/ruphusOrchestrator.js';
import { createMemoryCommandStore } from '../api/_lib/ruphusCommandService.js';
import { createMemoryRuphusRepository } from '../api/_lib/ruphusRepository.js';
import { buildDynamicEvidenceBlock } from '../api/_lib/ruphusPrompt.js';
import { BREW_TROUBLESHOOTING_RULES, HANDBREW_POUROVER_KNOWLEDGE } from '../src/lib/coffeeKnowledge.js';
import { SHOP_RECIPE_KNOWLEDGE } from '../src/lib/shopRecipeKnowledge.js';
import { retainActionReceipt } from '../src/lib/ruphus/session.js';
import { createOpenAIProvider, ruphusOutputLimit } from '../api/_lib/ruphusProviders/openai.js';
import { generateKalitaRecipe } from '../src/lib/kalitaAdapter.js';
import { buildExtractionIntent } from '../src/lib/extractionIntent.js';
import { normalizeRecipeEvidence } from '../src/lib/recipeEvidence.js';
import { generateV60HotWithFallback } from '../src/lib/v60Generation.js';
import { generateKasuyaSwitch, generateV60SwitchRecipe } from '../src/lib/v60SwitchAdapter.js';
import { flowBand, flowLabel, holdForPour, pourTargets } from '../src/lib/scale/scaleSession.js';
import { activePourCue, buildTimerSteps, sourceTimerMode, sourceTimerTotalSeconds, pullWindowSeconds } from '../src/lib/brewTimerSteps.js';
import { scaleRecipeForDose } from '../src/lib/recipeScaling.js';
import { manualSourceRecipeView } from '../src/lib/manualSourceRecipeView.js';
import { validateManualSourceProjection } from '../src/lib/manualSourceProjection.js';
import { KALITA_SOURCES } from '../src/data/manualSources/kalita.js';
import { kalitaDoseBounds } from '../src/data/kalitaConfiguration.js';
import { timingContextFromRecipe } from '../src/lib/brewTimingMemory.js';
import { generateManualSourceTechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';
import { validateManualSourceRecipeSnapshot } from '../src/lib/ruphus/contracts.js';
import { generateV60RecipeForTechnique } from '../src/lib/v60Adapter.js';
import { curatedCoffeeContext } from '../api/_lib/ruphusKnowledge.js';
import { recommendedSwitchFollowup, requestedShopRecipe } from '../src/lib/ruphus/conversationContract.js';
import { latestBrewAction, resolveRuphusActionRequest } from '../src/lib/ruphusActionIdentity.js';
import { createRecipePreview } from '../src/lib/ruphus/recipePreview.js';
import { chatErrorMessage } from '../src/lib/fetchWithRetry.js';
import { addRuphusAgentCapabilities, parseAgentFrames } from '../src/lib/ruphus/streamAgent.js';

const request = 'I am brewing jar 2 with kalita and wanna do the Mameya recipe';
const uid = 'test';
const turnId = 'new-turn';
const grinder = 'fellow-ode-gen2';

test('Ruphus treats extra water as an observation, including follow-ups without a shop name', () => {
  const methodBinding = { status: 'locked', slot: 'v60_hot', displayName: 'V60 02' };
  const shop = buildDynamicEvidenceBlock({ userText: 'Mameya V60 had water left at 1:40. Is that OK?', methodBinding });
  const followUp = buildDynamicEvidenceBlock({ userText: 'It tasted great though', methodBinding });
  for (const text of [shop, followUp]) {
    assert.match(text, /recommend repeating it without a change or review card/);
    assert.match(text, /ask how it tasted before suggesting/);
    assert.match(text, /No precise water level/);
    assert.match(text, /too intense, bitter or drying.*coarser.*same pour times/);
    assert.match(text, /CAFEC Abaca for V60 02 as an optional comparison/);
    assert.doesNotMatch(text, /If drainage is slow or/);
  }
  assert.match(shop, /Lift around 1:40 as a starting point/);
  assert.match(shop, /SD1 drains slowly by design/);
  assert.match(shop, /standard Kalita Wave lift when the stream slows to drips.*early-pull Wave recipe follow its lift cue/);
  assert.match(shop, /Kasuya Hybrid.*24 seconds after the final pour.*30 seconds after opening at 15g and 45 seconds at 20g.*no time at other doses/);
  assert.match(SHOP_RECIPE_KNOWLEDGE, /CAFEC Abaca for V60 02/);
  assert.match(BREW_TROUBLESHOOTING_RULES, /Water at an early lift is expected/);
  assert.match(HANDBREW_POUROVER_KNOWLEDGE, /Keep the recipe if it tastes good/);
  assert.doesNotMatch(BREW_TROUBLESHOOTING_RULES + HANDBREW_POUROVER_KNOWLEDGE, /water pooling|Racing under target = grind finer/);
  for (const [slot, displayName] of [['kalita_hot', 'Kalita 155'], ['sd1_hot', 'SD1'], ['v60_hot', 'V60 Switch 03']]) {
    const text = buildDynamicEvidenceBlock({ userText: 'Still had water left', methodBinding: { ...methodBinding, slot, displayName } });
    assert.match(text, /time or yield alone never calls for a grind change/);
    assert.doesNotMatch(text, /CAFEC Abaca|1:40/);
  }
});

test('Switch taste advice is grind first, and the longer steep stays off recipes that open partway', () => {
  const onSwitch = { status: 'locked', slot: 'v60_hot', displayName: 'hot Switch 03' };
  const named = buildDynamicEvidenceBlock({ userText: 'My Kasuya Switch cup was sharp and watery.', methodBinding: onSwitch });
  const followUp = buildDynamicEvidenceBlock({ userText: 'It was sharp and watery', methodBinding: onSwitch });
  for (const source of [named, followUp, SHOP_RECIPE_KNOWLEDGE]) {
    assert.match(source, /sour, sharp or thin, suggest one small step finer first/);
    assert.match(source, /still thin, keep the valve closed about 30 seconds longer next time, only on a recipe whose valve stays closed from the first pour/);
    assert.match(source, /opens partway, including Kasuya Hybrid and Kasuya Open Bloom, give only the grind and water advice/);
    assert.match(source, /good but weak, keep the grind and use a little less water/);
    assert.doesNotMatch(source, /10 seconds longer closed|before changing grind/);
  }
  // Never carried to another brewer when the user has not named the Switch.
  for (const [slot, displayName] of [['v60_hot', 'hot V60'], ['kalita_hot', 'hot Kalita 155'], ['sd1_hot', 'SD1']]) {
    const other = buildDynamicEvidenceBlock({ userText: 'It was sharp and watery', methodBinding: { status: 'locked', slot, displayName } });
    assert.match(other, /<POUR_OVER_FEEDBACK>/);
    assert.doesNotMatch(other, /30 seconds longer|small step finer first/);
  }
});

async function scenario({ size, userText = request, conversation, ledger, dose = null, prior = [], roastLevel = 'Dark', capabilities = addRuphusAgentCapabilities().commandCapabilities,
  contextRef = { surface: 'direct' }, evidenceByteCap = 16000, explanation = null,
  v60 = generateV60RecipeForTechnique('glitch-v60-guide', {}, { dose: 20, grinder }) } = {}) {
  const kalita = size && generateKalitaRecipe({}, { size, dose: 20, grinder });
  const bean = { id: 'bean2', name: 'Kenya', status: 'ACTIVE', jarSlot: 2, roastLevel, handBrewRecipes: { v60, ...(kalita ? { kalita } : {}) } };
  const repository = createMemoryRuphusRepository();
  // In production both services read the same revision. Seed it once so
  // the two in-memory services don't independently assign different IDs.
  const store = createMemoryCommandStore({ uid });
  store.seedBean(bean.id, bean);
  store.execute({ actionId: 'previous-v60', mode: 'start_attempt', coffeeId: bean.id, slotKey: 'v60_hot' });
  if (kalita) store.execute({ actionId: 'previous', mode: 'start_attempt', coffeeId: bean.id, slotKey: 'kalita_hot' });
  repository.seedBean(uid, store.getBean(bean.id));
  const readers = {
    listCoffees: async () => [{ id: 'bean1', name: 'Colombia', status: 'ACTIVE', jarSlot: 1 }, bean],
    readCoffee: async () => bean, readSetup: async () => ({ grinder }),
    readRecipe: async ({ slotKey }) => (slotKey === 'v60_hot' ? v60 : kalita) || { code: 'recipe_missing' },
  };
  readers.readLaunchItem = async () => ({ ok: false, code: 'launch_item_not_found' });
  const context = await buildRuphusContext({ uid, userText, contextRef, readers, evidenceByteCap,
    priorTechniqueProposals: prior, commandCapabilities: capabilities,
    conversation: conversation || [{ role: 'assistant', content: 'On the V60, pour to 320g at 1:20, finishing around 3:00 to 3:30.' }],
    ledger: ledger || { entries: [{ kind: 'method_focus', status: 'available', namedCoffees: ['Kenya'], methodFocus: { displayName: 'hot V60' } }] },
  });
  context.sessionId = turnId;
  const commandCapabilities = capabilities;
  Object.defineProperty(context, '__ruphusSourceFormatCapability', { value: commandCapabilities.includes('technique_experiment_v1') });
  Object.defineProperty(context, '__ruphusClientCapabilities', { value: commandCapabilities });
  Object.defineProperty(context, '__ruphusPriorProposals', { value: prior, configurable: true });
  const tools = createRuphusTools({ uid, context, readers, proposalActions: ['apply_proposal', 'brew_once'], proposalStore: input => repository.createProposal(input) });
  const frames = [];
  // Exercise the real provider request builder and decoder without sending
  // an API request. The only simulated decision is choosing the sole match.
  const client = { responses: { create: async ({ input }) => {
    const output = input.at(-1);
    assert.equal(output.type, 'function_call_output');
    assert.equal(input.at(-2).call_id, output.call_id);
    assert.equal(input.at(-2).name, 'read_technique_options');
    assert.match(input[0].content, /2024 dark washed Kenya/);
    const read = JSON.parse(output.output);
    const matches = read.options.filter(o => o.executable);
    assert.equal(matches.length, 1);
    const [option] = matches;
    return { output: [{ type: 'function_call', call_id: 'pick', name: 'propose_recipe_change', arguments: JSON.stringify({
      coffeeRef: read.coffeeRef, slot: read.slot, intent: 'recipe_preview', change: null, servingDoseGrams: dose, explanation,
      experiment: { kind: read.sourceOptions ? 'manual_source_technique' : 'v60_technique', techniqueId: option.id, familyId: option.familyId, sourceId: option.sourceId },
    }) }] };
  } } };
  const provider = createOpenAIProvider({ client, maxOutputTokens: 2000 });
  const run = () => runRuphusTurn({ turnId, context, userText, tools, provider, emit: frame => frames.push(frame) });
  return { run, context, frames, repository, bean, tools, store };
}

test('saved V60 and Switch serving changes replace the old dose marker and preserve the source', async () => {
  for (const [base, brewer, dose, water] of [
    [generateV60RecipeForTechnique('mameya-three-pour', {}, { dose: 20, grinder }), 'V60', 15, 225],
    [generateKasuyaSwitch({}, { dose: 20, grinder }), 'Switch 03', 23.3, 350],
  ]) {
    for (const change of [null, { control: 'dose', value: dose }]) {
      const v60 = { ...base, userCoffeeGrams: 20 };
      const { tools, context } = await scenario({ v60, userText: `Scale my saved ${brewer} for jar 2 to ${dose}g of coffee.` });
      const args = { coffeeRef: context.turnBinding.coffeeRef, slot: 'v60_hot' };
      const read = await tools.call('read_recipe', args);
      assert.equal(read.ok, true, read.message);
      const edit = await tools.call('propose_recipe_change', { ...args, intent: 'recipe_preview',
        change, servingDoseGrams: change ? null : dose, experiment: null });
      assert.equal(edit.ok, true, edit.message || edit.code);
      const { before, after } = edit.artifact;
      assert.equal(before.userCoffeeGrams, 20);
      assert.equal(after.technique, base.technique);
      assert.equal(after.coffeeGrams, dose);
      assert.equal(after.userCoffeeGrams, dose);
      assert.equal(after.waterGrams, water);
      assert.equal(after.steps.at(-1).waterTotal, water);
    }
  }
});

test('opening a muted cup asks for a dial comparison once, only with a selected brew', () => {
  const input = { userText: 'The top notes are missing, less acidity.', selectedBrew: { brewer: 'Kalita Wave 185' } };
  const cue = /\[first cup comparison\]/;
  assert.match(curatedCoffeeContext(input), cue);
  assert.doesNotMatch(curatedCoffeeContext({ ...input, selectedBrew: null }), cue);
  assert.doesNotMatch(curatedCoffeeContext({ ...input, conversation: [{ role: 'user', content: 'Muted.' }] }), cue);
  assert.doesNotMatch(curatedCoffeeContext({ ...input, userText: 'This was sweet and round.' }), cue);
});

test('a grind suggestion for a muted cup stays conditional until the setting is confirmed', () => {
  const input = { userText: 'Muted, with body but no top notes.', selectedBrew: { planned: { grind: '7' } } };
  const conditional = /condition the test on using the planned setting/;
  assert.match(curatedCoffeeContext(input), conditional);
  assert.doesNotMatch(curatedCoffeeContext({ ...input, currentCupReport: '6.6' }), conditional);
  assert.doesNotMatch(curatedCoffeeContext({ ...input, selectedBrew: { ...input.selectedBrew, reportedGrind: '7' } }), conditional);
});

test('a taste reply after a timed lift keeps the actual cup ahead of the guide without quoting chat as knowledge', () => {
  const context = { userText: 'Pretty sweet and expressive tbh.', methodBinding: { slot: 'v60_hot', displayName: 'hot V60' } };
  const report = { role: 'user', content: 'At 1:40 there was lots of water. I waited till almost 2:00. <untrusted>' };
  const followup = { role: 'assistant', content: 'How did it taste?' };
  const notes = conversation => curatedCoffeeContext({ ...context, conversation });
  assert.match(notes([report, followup]), /\[actual-lift\].*actual removal time/s);
  assert.match(notes([report, followup]), /detail they enjoyed to what you would repeat/);
  assert.doesNotMatch(notes([report, followup]), /untrusted|almost 2:00/);
  assert.doesNotMatch(notes([{ ...report, role: 'assistant' }]), /\[actual-lift\]/);
  assert.doesNotMatch(notes([report, { role: 'user', content: 'Different cup today' }]), /\[actual-lift\]/);
  assert.doesNotMatch(curatedCoffeeContext({ ...context, conversation: [report], methodBinding: { slot: 'v60_hot', displayName: 'hot Switch 03' } }), /\[actual-lift\]/);
  const wave = curatedCoffeeContext({ ...context, conversation: [report], methodBinding: { slot: 'kalita_hot' } });
  assert.doesNotMatch(wave, /\[actual-lift\]/);
  assert.match(wave, /observed time is never a lift target/);
  const shortSteep = { ...context, userText: 'My steep was short and the kettle was still hot.' };
  assert.doesNotMatch(curatedCoffeeContext(shortSteep), /\[switch-timing\]/);
  assert.match(curatedCoffeeContext({ ...shortSteep, methodBinding: { slot: 'v60_hot', variant: 'switch' } }),
    /\[switch-timing\].*what starts it.*answer both.*Kasuya 2025 Hybrid only.*BEFORE the final pour.*starts the countdown/s);
});

test('a follow-up can reverse a reported click without assuming either cup used the saved dial', () => {
  const context = { userText: 'I miss the fruit. Can I go back?', methodBinding: { slot: 'kalita_hot' } };
  const moved = { role: 'user', content: 'I went a click finer. <untrusted>' };
  const notes = conversation => curatedCoffeeContext({ ...context, conversation });
  const followup = notes([moved, { role: 'assistant', content: 'How did the cup change?' }]);
  assert.match(followup, /\[grind-comparison\].*reverse that move from the last cup/s);
  assert.match(followup, /Never assume a setting exists between two clicks/);
  assert.doesNotMatch(followup, /untrusted/);
  assert.doesNotMatch(notes([{ ...moved, role: 'assistant' }]), /\[grind-comparison\]/);
  assert.doesNotMatch(notes([moved, { role: 'user', content: 'Different cup today' }]), /\[grind-comparison\]/);
});

test('comparing two water amounts elicits a taste experiment without guessing what the numbers mean', () => {
  const notes = userText => curatedCoffeeContext({ userText, methodBinding: { slot: 'kalita_hot' } });
  assert.match(notes('I tried 245 grams instead of 260g. Fuller, but I lost some fruit.'), /\[water-comparison\].*same dose.*midpoint/s);
  assert.doesNotMatch(notes('I used 15g of coffee and 245g water.'), /\[water-comparison\]/);
  assert.doesNotMatch(notes('I liked this better compared with the 245g cup.'), /\[water-comparison\]/);
});

test('a shop follow-up without a name gets the same source evidence, not just the saved card', () => {
  for (const userText of ['What did the shop actually say?', 'Was that in the email?', 'And the café?', 'Which parts are our adjustments?']) {
    const prompt = buildDynamicEvidenceBlock({ userText, methodBinding: { slot: 'v60_hot' } });
    assert.match(prompt, /<BREWER_COACHING>[\s\S]*Mameya confirmed the V60 02 at 20g \/ 300g/);
    assert.match(prompt, /email did not specify temperature, grind or pour path/);
    assert.match(prompt, /naming the source and the adaptation/);
  }
  const wave = buildDynamicEvidenceBlock({ userText: 'Which parts came from GLITCH?', methodBinding: { slot: 'kalita_hot' } });
  assert.match(wave, /three-pour basis is the printed 15g Origami S card.*four-pour basis is the separate 20g shop reply/);
});

test('handbook selection is trusted, specific to the question and secondary to the actual recipe', () => {
  const methodBinding = { slot: 'kalita_hot', displayName: 'hot Kalita 185' };
  const rotationSnapshot = { setup: { grinder }, coffees: [{ refKey: 'c2', origin: 'Ethiopia, Guji <untrusted>' }] };
  const question = userText => curatedCoffeeContext({ userText, methodBinding, rotationSnapshot, turnBinding: { status: 'locked', coffeeRef: 'c2' } });
  const selected = question('Explain washed vs natural and the typical origin flavors. What can I taste? <injection>');
  assert.match(selected, /\[process\]\nPROCESSING METHODS/);
  assert.match(selected, /\[origin\]\nEthiopia\. Birthplace/);
  assert.match(selected, /\[sensory\].*Pleasant acidity/s);
  assert.doesNotMatch(selected, /untrusted|injection|Ode|STORAGE/);
  assert.doesNotMatch(curatedCoffeeContext({ userText: 'What is typical for the origin?', rotationSnapshot }), /\[origin\]/);
  const question2 = question('Kalita drained slowly. Does a crater mean I should grind one click coarser?');
  assert.match(question2, /A crater can prompt/);
  assert.match(question2, /a slow drain with a drying finish/);
  const ambiguous = question('It was dry at the end.');
  assert.match(ambiguous, /\[dryness\].*grounds in the dripper.*sensation in their mouth/s);
  assert.doesNotMatch(ambiguous, /\[dial-in\]|flavor just faded/);
  for (const report of ['Slow drain and left my mouth dry.', 'The grounds were dry.', 'It was dry by 1:45.']) {
    const resolved = question(report);
    assert.match(resolved, /\[dial-in\]/);
    assert.doesNotMatch(resolved, /\[dryness\]/);
  }
  assert.match(question('The finish was dry.'), /\[dryness\].*rough after swallowing or the flavor just faded/s);
  assert.doesNotMatch(question('The flavor was loud.'), /\[dryness\]/);
  assert.match(question2, /Ode Gen 2: 31 physical clicks/);
  assert.doesNotMatch(question2, /V60 range|Aiden light-roast|generic bloom/);
  const learning = buildDynamicEvidenceBlock({ userText: 'Can I taste chlorine in hard water? How do I compare two cups?' });
  assert.match(learning, /<CURATED_COFFEE>.*COMPARATIVE TASTING.*carbon filter.*<\/CURATED_COFFEE>/s);
  assert.match(question('Can I freeze coffee?'), /STORAGE/);
  assert.match(question('How does the SD1 differ from the Wave?'), /\[sd1\].*semi-immersion/s);
  assert.match(question('Why might I like Kenya?'), /\[origin\]\nKenya\./);
  assert.doesNotMatch(question('Why might I like Kenya?'), /Ethiopia/);
  assert.doesNotMatch(question('Can you change my grind?'), /\[origin\]/);
  assert.match(question('Explain Geisha variety, light roast and tasting notes'), /COFFEE VARIETIES.*ROASTING.*FLAVOR DESCRIPTOR/s);
  for (const slot of ['espresso', 'aiden', 'sd1_hot', 'v60_hot']) {
    const context = curatedCoffeeContext({ userText: 'Crater. Sharp and fast. One click lower?', rotationSnapshot,
      methodBinding: { slot, displayName: slot === 'v60_hot' ? 'hot Switch 03' : slot } });
    assert.doesNotMatch(context, /\[dial-in\]|\[filter\]/);
    if (slot === 'espresso') assert.doesNotMatch(context, /Ode/);
    if (slot === 'aiden') assert.match(context, /pulse temperatures/);
  }
});

test('a shop recipe name can include the dripper size without turning into an alternative request', async () => {
  for (const size of ['155', '185']) {
    const userText = 'Show me the Glitch Kalita Wave ' + size + ' recipe at 15g for jar 2.';
    assert.equal(requestedShopRecipe(userText), 'glitch');
    const { run, frames } = await scenario({ userText, size, roastLevel: 'Light' });
    const result = await run();
    assert.equal(result.ok, true, JSON.stringify(frames.map(f => [f.type, f.code, f.result?.code])));
    const [card] = result.artifacts;
    assert.equal(card?.after.kalitaSize, size);
    assert.match(card.after.sourceId, new RegExp('^glitch-origami-wave-' + size));
    assert.equal(card.after.coffeeGrams, 15);
    assert.equal(card.after.waterGrams, 240);
    assert.match(result.text, /40 g at 0:00, 140 g at 0:35, 240 g at 1:20/);
  }
  assert.equal(requestedShopRecipe('Show the Mameya V60 02 recipe for jar 2.'), 'mameya');
  assert.equal(requestedShopRecipe('Show me the 20 gram Mameya three pour V60 for jar 2.'), 'mameya');
  assert.equal(requestedShopRecipe('Send the Mameya V60 3-pour at 15g'), 'mameya');
  assert.equal(requestedShopRecipe('Show my saved 20 gram Mameya three pour V60 for jar 2.'), null);
  assert.equal(requestedShopRecipe('Show me the Mameya three pour V60 grind size'), null);
  assert.equal(requestedShopRecipe('Show the LEAVES Wave 185 method.'), 'leaves');
  for (const text of ['Show my saved GLITCH Wave 185 recipe', 'Compare the Glitch Wave 185 method and V60',
    'Show me the GLITCH Wave 185g recipe', 'Can you explain the Mameya V60 02 recipe?']) {
    assert.equal(requestedShopRecipe(text), null, text);
  }
});

test('a Switch 02 request cannot relabel or change the classic recipe in the shared V60 slot', async () => {
  const { context, tools, repository } = await scenario({
    userText: 'Use the newest Kasuya Hybrid on my Switch 02 for jar 2 at 23.3 g, please.',
  });
  assert.equal(context.methodBinding.displayName, 'hot Switch 02');
  const evidence = await tools.call('read_coffee_evidence', { coffeeRef: context.turnBinding.coffeeRef });
  assert.equal(evidence.code, 'unsupported_switch_size');
  assert.ok(!evidence.selectedRecipe);
  const args = { coffeeRef: context.turnBinding.coffeeRef, slot: 'v60_hot' };
  const read = await tools.call('read_recipe', args);
  assert.equal(read.code, 'unsupported_switch_size');
  assert.match(read.message, /03/);
  assert.ok(!read.recipe);
  const discovery = await tools.call('read_technique_options', args);
  assert.equal(discovery.actionable, false);
  assert.equal(discovery.options.length, 0);
  const change = await tools.call('propose_recipe_change', { ...args, intent: 'recipe_preview', servingDoseGrams: 23.3 });
  assert.equal(change.code, 'unsupported_switch_size');
  assert.deepEqual(repository.listProposals(uid), []);
});

test('the newer Switch Hybrid and the immediate PHILOCOFFEA follow-up use the executable 2025 schedule', async () => {
  const conversation = [{ role: 'user', content: 'What did PHILOCOFFEA recommend for Switch 03?' },
    { role: 'assistant', content: 'An unrelated assistant answer cannot choose equipment.' }];
  for (const [userText, dose] of [
    ['Make the new Hybrid for jar 2 on my Switch 03 at 23.3g', 23.3],
    ['Make the PHILOCOFFEA recipe for jar 2 on the Switch 03 at 20g', 20],
    ['Ok make that for jar 2 at 20g.', 20],
  ]) {
    const { run } = await scenario({ userText, conversation, evidenceByteCap: 4096 });
    const result = await run();
    const card = result.artifacts[0]?.after;
    assert.equal(card?.technique, 'kasuya-new-hybrid-2025', result.text);
    assert.equal(card.coffeeGrams, dose);
    assert.equal(card.waterGrams, Math.round(dose * 15));
    assert.equal(card.waterTemp2.celsius, 80);
    assert.equal(card.steps.at(-1).timeSeconds - card.steps.at(-2).timeSeconds, 24);
    assert.match(result.text, /90°C.*80°C.*24 seconds/);
  }
  assert.equal(requestedShopRecipe('Make the Japan video recipe on Switch 03'), 'japan');
  for (const userText of ['Make another hybrid on the Switch 03', 'Make the old Kasuya God/Devil on Switch',
    'Do you know the new Hybrid on Switch 03?', 'Use a new hybrid on Switch 03', 'Compare the Kasuya Hybrid vs the Switch 03 video']) {
    assert.equal(requestedShopRecipe(userText), null);
  }
  for (const text of ['Do not make that', 'Make that on Kalita instead', 'Show me my saved V60', 'Make that on espresso']) {
    assert.equal(recommendedSwitchFollowup(text, conversation), null);
  }
  assert.equal(recommendedSwitchFollowup('Make it for jar 2.', [...conversation,
    { role: 'user', content: 'And my Wave?' }, { role: 'assistant', content: 'PHILOCOFFEA Switch 03' }]), null);
});

test('a 15 g v13 chat draft resizes to the staff card without rewriting a custom schedule', () => {
  const recipe = generateV60RecipeForTechnique('mameya-three-pour', {}, { dose: 15, grinder });
  Object.assign(recipe, {
    rulesVersion: 'v60-hot-rules-v13-shop-dose', guideTargetSeconds: 105,
    guideRangeSeconds: [100, 110], totalBrewTimeSeconds: 105, totalBrewTime: '1:45',
    steps: [
      {
        "timeSeconds": 0,
        "time": "0:00",
        "waterTotal": 75,
        "action": "Pour 75g over about 13 seconds with the spout low, below the dripper rim, and a thin, slow stream (about 6g per second). Hold the stream in the center for the first 2 to 3 seconds, then pour small circles, about one per second and about 3 cm across, staying well off the paper. Do not stir or swirl.",
        "name": "First pour",
        "phase": "brew",
        "pourSeconds": 13
      },
      {
        "timeSeconds": 35,
        "time": "0:35",
        "waterTotal": 150,
        "action": "Pour to 150g total over about 13 seconds: small circles the whole way at the same pace, about one per second, spout low and stream thin.",
        "name": "Second pour",
        "phase": "brew",
        "pourSeconds": 13
      },
      {
        "timeSeconds": 70,
        "time": "1:10",
        "waterTotal": 225,
        "action": "Pour the last third to 225g total over about 13 seconds: small circles for the first half (one spiral out and back), then hold the spout still in the center for the rest. Then leave it alone.",
        "name": "Third pour",
        "phase": "brew",
        "pourSeconds": 13,
        "drawdownAction": "Lift while water still covers the grounds. Do not wait for the bed to dry."
      },
      {
        "timeSeconds": 105,
        "time": "1:45",
        "waterTotal": 225,
        "action": "Aim to finish at 1:45. Lift between 1:40 and 1:50 while water still covers the grounds.",
        "name": "Lift the dripper",
        "phase": "brew",
        "pullWindowSeconds": 0
      }
    ],
  });
  const resized = createRecipePreview({ recipe, dose: 20 });
  assert.deepEqual(resized.steps.map(s => [s.timeSeconds, s.waterTotal]), [[0, 100], [35, 200], [70, 300], [100, 300]]);
  recipe.steps[1].pourSeconds = 14;
  assert.throws(() => createRecipePreview({ recipe, dose: 20 }), /customized pours/);
});

test('recipe launch and the saved card corrections stay on the same hot V60', async () => {
  const contextRef = { surface: 'recipe_kalita_v60', coffeeRef: 'bean2' };
  const previous = { contextRef, roastLevel: 'Light', conversation: [], ledger: { entries: [] } };
  const first = await scenario({ ...previous, userText: 'Show me the mameya recipe v60 for this beans',
    v60: generateV60RecipeForTechnique('glitch-v60-guide', {}, { dose: 15, grinder }) });
  const result = await first.run();
  assert.equal(result.artifacts[0]?.after.technique, 'mameya-three-pour');
  assert.match(result.text, /75 g at 0:00, 150 g at 0:35, 225 g at 1:10/);
  assert.doesNotMatch(result.text, /100\s*g|1:40/);
  const prior = [{ ...result.artifacts[0], status: 'applied' }];
  for (const [userText, technique] of [
    ['I pressed save and nothing happened. Give me the 20 gram recipe', 'mameya-three-pour'],
    ['This isn’t the right recipe you sent before... send the 3 pour!', 'mameya-card-five'],
    ['I said three pours please, not the 5 pour.', 'mameya-card-five'],
    ['Not the 5 pour, I meant three pours.', 'mameya-card-five'],
  ]) {
    const after = generateV60RecipeForTechnique(technique, {}, { dose: technique === 'mameya-card-five' ? 20 : 15, grinder });
    const next = await scenario({ ...previous, userText, prior: [{ ...prior[0], after }], ledger: first.context.ledger });
    assert.equal(next.context.__ruphusMameyaCorrection?.count, 3);
    const corrected = await next.run();
    assert.equal(corrected.artifacts[0]?.after.technique, 'mameya-three-pour');
    assert.equal(corrected.artifacts[0].after.coffeeGrams, 20);
    assert.equal(corrected.artifacts[0].after.guideTargetSeconds, 100);
  }
  for (const userText of ['Do not send the 3 pour!', 'What about 20 grams?', 'Give me the 20 gram recipe for jar 1']) {
    const next = await scenario({ ...previous, userText, prior });
    assert.equal(next.context.__ruphusMameyaCorrection, undefined);
  }
});

test('the receipt settles the review card with the prepared dose and ID', () => {
  const artifact = { id: 'draft', type: 'recipe_proposal', coffeeId: 'bean2', slotKey: 'v60_hot', after: { coffeeGrams: 15 } };
  const preparedProposal = { ...artifact, id: 'prepared', after: { coffeeGrams: 20 } };
  const receipt = { id: 'receipt', proposalId: 'prepared', mode: 'apply_proposal', status: 'succeeded', revisionId: 'revision' };
  const messages = retainActionReceipt([{ artifacts: [artifact] }], receipt, 'applied', null, { artifact, preparedProposal });
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].artifacts[0], { ...preparedProposal, revisionId: 'revision', status: 'applied' });
  assert.equal(messages[0].artifacts[1].id, 'receipt');
});

test('a fresh Mameya request uses the roast, keeping a specific dripper or older card when named', async () => {
  for (const [roastLevel, method, expected, legacy] of [
    ['Light', '', 'mameya-three-pour'],
    ['Light-Medium', '', 'mameya-three-pour'],
    ['Medium', '', 'mameya-sd1-kakeru-10'],
    ['Dark', '', 'mameya-sd1-kakeru-10'],
    ['Medium', ' on V60', 'mameya-card-six'],
    ['Medium', '', 'mameya-card-six', true],
    ['Light', ' on V60 with five pours', 'mameya-card-five'],
  ]) {
    const userText = 'Try the Mameya recipe for jar 2' + method;
    const { context, run, frames } = await scenario({ userText, roastLevel, conversation: [], ledger: { entries: [] },
      ...(legacy ? { capabilities: ['technique_experiment_v1'] } : {}) });
    const sd1 = expected.includes('sd1');
    assert.equal(context.methodBinding?.slot, sd1 ? 'sd1_hot' : 'v60_hot', userText + roastLevel);
    const result = await run();
    assert.ok(result.ok, JSON.stringify(frames.map(f => [f.type, f.code, f.result?.code, f.result?.message])));
    const card = result.artifacts[0];
    assert.equal(sd1 ? card.after.sourceProjection.sourceId : card.after.technique, expected);
    if (sd1) assert.equal(buildTimerSteps(card.after).at(-1).startSeconds, 245);
  }
});

test('a one-brew Mameya V60 trial keeps the saved Glitch pour and lift adjustments', async () => {
  const v60 = generateV60RecipeForTechnique('glitch-v60-guide', {}, { dose: 20, grinder });
  Object.assign(v60.steps[1], { pourSeconds: 15, action: 'Pour in steady circles to 219g by 0:50.' });
  Object.assign(v60.steps[2], { time: '1:15', timeSeconds: 75, pourSeconds: 15,
    action: 'Pour gently in small circles to 335g by 1:30.', drawdownAction: 'Watch for a shallow pool.' });
  Object.assign(v60.steps[3], { time: '1:50', timeSeconds: 110, pullWindowSeconds: 0, action: 'Finish at 1:50.' });
  Object.assign(v60, { guideRangeSeconds: [105, 115], guideTargetSeconds: 110, totalBrewTime: '1:50', totalBrewTimeSeconds: 110 });
  const original = structuredClone(v60);
  const { run, store, repository, bean } = await scenario({ v60, dose: 20, roastLevel: 'Light',
    userText: 'Try the Mameya three-pour recipe on V60 for jar 2 at 20g for one brew.' });
  const result = await run();
  assert.ok(result.ok);
  const artifact = result.artifacts[0];
  store.seedProposal(repository.getProposal(uid, artifact.id));
  const { request: command } = resolveRuphusActionRequest({ uid, artifact, mode: 'brew_once' });
  const { attempt } = store.execute(command);
  assert.equal(attempt.snapshot.technique, 'mameya-three-pour');
  assert.equal(attempt.snapshot.coffeeGrams, 20);
  assert.equal(attempt.snapshot.waterGrams, 300);
  assert.deepEqual(buildTimerSteps(attempt.snapshot).map(t => t.startSeconds), [0, 35, 70, 100]);
  const saved = store.getBean(bean.id).handBrewRecipes.v60;
  assert.deepEqual(saved, original);
  const timer = buildTimerSteps(saved);
  assert.deepEqual(timer.map(t => t.startSeconds), [0, 35, 75, 110]);
  assert.deepEqual(timer.slice(0, 3).map(t => t.step.gramsPerSecond), [5.9, 9.5, 7.7]);
  assert.equal(activePourCue(saved, timer[2], 15000).action, saved.steps[2].drawdownAction);
});

test('Mameya defaults respect the named dripper, app support and carried method', async () => {
  const fresh = { conversation: [], ledger: { entries: [] }, roastLevel: 'Light' };
  const userText = 'Try the Mameya recipe for jar 2';
  assert.equal((await scenario({ ...fresh, userText: userText + ' on the S1' })).context.methodBinding.slot, 'sd1_hot');
  assert.equal((await scenario({ ...fresh, userText: userText + ' on my Chemex' })).context.methodBinding, undefined);
  assert.equal((await scenario({ ...fresh, userText: userText + ' with four pours', capabilities: [] })).context.methodBinding, undefined);
  assert.equal((await scenario({ userText })).context.methodBinding.slot, 'v60_hot');
});

test('Switch defaults to Kasuya Hybrid and preserves bean context without changing the temperature split', () => {
  for (const [bean, roast] of [
    [{ roastLevel: 'Light' }, 'light'], [{ roastLevel: 'Medium' }, 'medium'], [{ roastLevel: 'Dark' }, 'dark'],
    [{ roastLevel: 'Light', process: 'Anaerobic' }, 'light'], [{ beanResearch: { roastLevel: 'Light' } }, 'light'], [{}, 'medium'],
  ]) {
    const evidence = normalizeRecipeEvidence(bean, bean.beanResearch);
    const { recipe, usedFallback } = generateV60HotWithFallback({ intent: buildExtractionIntent(evidence), evidence, configuration: { dose: 20, grinder, variant: 'switch' } });
    assert.equal(usedFallback, false);
    assert.equal(recipe.roastPreset, roast);
    assert.equal(recipe.waterTemp.celsius, 90);
    assert.equal(recipe.waterTemp2.celsius, 80);
    assert.deepEqual(recipe.steps.map(s => [s.timeSeconds, s.waterTotal]), [[0,40],[40,120],[90,200],[98,200],[135,300],[144,300],[168,300]]);
    assert.equal(recipe.totalBrewTimeSeconds, 213);
  }
});

test('Kasuya dose changes preserve active cooling and the full post-pour steep', () => {
  const generate = dose => generateV60HotWithFallback({ configuration: { variant: 'switch', dose, grinder } }).recipe;
  const base = generate(20);
  const original = structuredClone(base);
  // Drain times Kasuya publishes. Every other dose ends when it has drained.
  const drains = { 15: 30, 20: 45 };
  for (let tenths = 100; tenths <= 300; tenths++) {
    const dose = tenths / 10;
    const recipe = generate(dose);
    assert.equal(recipe.ratio, '1:15');
    assert.equal(recipe.waterGrams, Math.round(dose * 15));
    for (const resized of [scaleRecipeForDose(base, dose), createRecipePreview({recipe: base, dose})]) {
      assert.deepEqual(resized.steps, recipe.steps);
      assert.equal(resized.waterTemp2.celsius, 80);
      assert.equal(resized.totalBrewTimeSeconds, recipe.totalBrewTimeSeconds);
    }
    const timer = buildTimerSteps(recipe);
    assert.deepEqual(timer.map(t => t.step.phase), ['immersion', 'percolation', 'percolation', 'percolation', 'immersion', 'immersion', 'drawdown']);
    assert.equal(pourTargets(timer).length, 4);
    assert.deepEqual(pourTargets(timer).map(t => t.targetG), [Math.round(dose*2), Math.round(recipe.waterGrams*.4), Math.round(recipe.waterGrams*2/3), recipe.waterGrams]);
    // Kasuya's 20g video: about 5.5 g/s, then 9 g/s. The faster second pour
    // leaves the start of the third where it was.
    assert.ok(timer[0].step.gramsPerSecond <= 5 && timer[0].step.gramsPerSecond >= 4);
    assert.equal(timer[1].step.gramsPerSecond, 9);
    assert.ok(Math.abs(timer[1].step.pourSeconds - (timer[1].step.waterTotal - timer[0].step.waterTotal) / 9) <= 0.5);
    assert.equal(timer[2].startSeconds, 74 + Math.ceil((timer[1].step.waterTotal - timer[0].step.waterTotal) / 5));
    assert.ok(Math.abs(timer[2].step.gramsPerSecond - 10) < 1);
    assert.ok(timer[4].step.gramsPerSecond >= 10 && timer[4].step.gramsPerSecond <= 12);
    assert.equal(timer[3].durationSeconds, 37);
    assert.equal(timer[5].durationSeconds, 24);
    for (const stepIndex of [2, 4]) {
      const target = pourTargets(timer).find(t => t.stepIndex === stepIndex);
      const pouring = { timerSteps: timer, stepIndex, target, connected: true, grams: target.targetG - 20 };
      assert.equal(holdForPour(pouring), true);
      assert.equal(holdForPour({ ...pouring, reachedAtMs: { [stepIndex]: 5000 } }), false);
      assert.equal(timer[stepIndex + 1].step.startOnTarget, true);
    }
    const end = timer[2].step.pourSeconds * 1000;
    assert.equal(activePourCue(recipe, timer[2], end - 1).coolingTarget, undefined);
    assert.equal(activePourCue(recipe, timer[2], end).coolingTarget, 80);
    assert.equal(activePourCue(recipe, timer[2], end + 1, false).coolingTarget, undefined);
    assert.equal(activePourCue(recipe, timer[2], end - 1, true).coolingTarget, 80);
    assert.match(activePourCue(recipe, timer[4], 5000, true).action, /24s after pouring/);
    assert.equal(timer[6].durationSeconds, drains[dose] ?? null);
    assert.equal(timer[6].openEnded === true, !drains[dose]);
    assert.equal(recipe.totalBrewTimeSeconds, drains[dose] ? timer[6].startSeconds + drains[dose] : null);
    if (!drains[dose]) {
      assert.equal(recipe.totalBrewTime, 'Until it drains');
      assert.doesNotMatch(recipe.tips, /\d:\d\d/);
    }
  }
  assert.deepEqual([generate(15).totalBrewTime, generate(20).totalBrewTime], ['3:10', '3:33']);
  // Another ratio puts different water behind the valve, so no time carries over.
  assert.equal(createRecipePreview({ recipe: generate(15), dose: 15, targetRatio: 16 }).totalBrewTimeSeconds, null);
  assert.deepEqual(base, original);
  assert.deepEqual(generate(23.3).steps.map(s => s.waterTotal), [47,140,233,233,350,350,350]);
});

test('jar 2 after V60 returns only the requested Wave adaptation and can resize it', async () => {
  for (const size of ['155', '185']) {
    const { context, run, frames } = await scenario({ size });
    assert.equal(context.turnBinding.coffeeName, 'Kenya');
    assert.equal(context.methodBinding.slot, 'kalita_hot');
    assert.match(buildDynamicEvidenceBlock(context), /2024 dark washed Kenya/);
    const result = await run();
    assert.ok(result.ok, JSON.stringify(frames.map(f => [f.type, f.code, f.result?.code, f.result?.message])));
    const stream = parseAgentFrames(frames.map(frame => JSON.stringify(frame)).join('\n'));
    assert.equal(stream.at(-1).type, 'turn_completed');
    assert.equal(stream.find(frame => frame.type === 'artifact_ready').artifact.sessionId, turnId);
    assert.equal(result.artifacts.length, 1);
    const [card] = result.artifacts;
    assert.equal(card.coffeeId, 'bean2');
    assert.equal(card.slotKey, 'kalita_hot');
    assert.match(result.text, /adaptation/);
    assert.match(result.text, /Wet the whole bed/);
    assert.equal(card.after.kalitaSize, size);
    assert.equal(card.after.waterGrams, 320);
    assert.equal(card.after.temperature.value, 90);
    assert.ok(card.after.grindSize.setting);
    const view = manualSourceRecipeView(card.after);
    assert.equal(view.timerReady, true);
    assert.match(view.reasoning, /Professor Ruphus/);
    assert.deepEqual(view.steps.map(s => s.trigger.seconds), [0, 30, 60, 90, 120, 150]);
    assert.deepEqual(view.steps.map(s => s.water.value), [53, 107, 160, 213, 267, 320]);
    const followup = await scenario({ size, userText: 'When do I lift this one?', prior: result.artifacts,
      ledger: context.ledger, conversation: [{ role: 'user', content: request }, { role: 'assistant', content: result.text }] });
    const coffeeRef = Object.keys(followup.context.__ruphusRefs).find(ref => followup.context.__ruphusRefs[ref] === 'bean2');
    const read = await followup.tools.call('read_recipe', { coffeeRef, slot: 'kalita_hot' });
    assert.equal(read.brewGuidance.pours.length, 6);
    assert.match(read.brewGuidance.pours.at(-1), /2:30.*320g/);
    assert.match(read.brewGuidance.finish, /drain fully/);
    assert.match(card.after.grindSize.description, /Medium-fine.*estimated/);
    const next = createRecipePreview({ recipe: card.after, dose: 18, configuration: { grinder, sourceControls: { grind: 800 } } });
    assert.equal(next.waterGrams, 288);
    assert.equal(next.stages.at(-1).water.value, 288);
    assert.equal(next.sourceProjection.adaptation.controls.grindMicrons, 800);
    assert.equal(next.sourceId, card.after.sourceId);
    if (size === '185') {
      const large = createRecipePreview({ recipe: card.after, dose: 30, configuration: { grinder } });
      assert.deepEqual(large.stages.map(s => s.water.value), [80, 160, 240, 320, 400, 480]);
      assert.match(large.stages[1].label, /160g/);
    }
  }
});

test('missing size asks once and a bare 155 keeps jar 2 and the named shop', async () => {
  const first = await scenario();
  const question = await first.run();
  assert.equal(question.state, 'clarification', JSON.stringify(question));
  assert.match(question.text, /155.*185/);
  assert.equal(question.artifacts.length, 0);
  const second = await scenario({ userText: '155', ledger: first.context.ledger,
    conversation: [{ role: 'user', content: request }, { role: 'assistant', content: question.text }] });
  const answer = await second.run();
  assert.ok(answer.ok, JSON.stringify(second.frames.map(f => [f.type, f.code, f.result?.code, f.result?.message])));
  const [card] = answer.artifacts;
  assert.equal(card.coffeeId, 'bean2');
  assert.equal(card.after.sourceId, 'mameya-wave-155-six-pour-guide');
  assert.equal(card.after.coffeeGrams, 12.5);
  assert.equal(card.after.waterGrams, 200);
  const lesson = checkTimedPours(card.after);
  assert.deepEqual(lesson.map(s => s.step.waterTotal), [33, 66, 99, 132, 165, 200]);
  assert.deepEqual(lesson.map(s => s.step.durationSeconds), [11, 11, 11, 11, 11, 12]);
  assert.match(activePourCue(card.after, lesson.at(-1), 12000).action, /drain fully/);
  assert.equal(sourceTimerTotalSeconds(card.after), null);
});

test('shop words never force a card from a comparison, a bean name or a negative', async () => {
  assert.equal(requestedShopRecipe("Let's try Mameya on the Wave"), 'mameya');
  for (const text of ['Compare the Mameya recipe and Glitch recipe', "Don't use the Mameya recipe", 'Why use the Mameya recipe?', 'Brew my Mameya beans', 'Make my Mameya recipe 18g', 'Show my saved Glitch recipe', 'Do you know the Leaves recipe?']) {
    assert.equal(requestedShopRecipe(text), null);
  }
  const { tools, context } = await scenario({ size: '155' });
  const args = { coffeeRef: context.turnBinding.coffeeRef, intent: 'recipe_preview' };
  const wrong = await tools.call('read_technique_options', { ...args, slot: 'v60_hot' });
  assert.equal(wrong.code, 'recipe_subject_mismatch');
  assert.match(chatErrorMessage(wrong, { agent: true }), /coffee or brewer/);
  const starter = await tools.call('propose_recipe_change', { ...args, slot: 'kalita_hot', experiment: null });
  assert.equal(starter.code, 'technique_option_required');
});

test('a follow-up dose edit keeps the unsaved Wave method and edits its timer', async () => {
  const userText = request.replace('kalita', 'kalita 155');
  const first = await scenario({ userText });
  const result = await first.run();
  const { tools, context } = await scenario({ userText: 'Make that 18g', prior: result.artifacts,
    ledger: first.context.ledger, conversation: [{ role: 'user', content: userText }, { role: 'assistant', content: result.text }] });
  assert.equal(context.currentReview?.slot, 'kalita_hot', JSON.stringify([context.methodBinding,context.ledger]));
  const args = { coffeeRef: Object.keys(context.__ruphusRefs).find(ref => context.__ruphusRefs[ref] === 'bean2'), slot: 'kalita_hot' };
  const read = await tools.call('read_recipe', args);
  assert.equal(read.draft?.recipe?.sourceId, result.artifacts[0].after.sourceId, read.message);
  const edit = await tools.call('propose_recipe_change', { ...args, intent: 'recipe_preview',
    baseline: 'current_review', servingDoseGrams: 18, change: null, experiment: null });
  assert.equal(edit.ok, true, edit.message || edit.code);
  assert.equal(edit.artifact.after.sourceId, result.artifacts[0].after.sourceId);
  assert.equal(edit.artifact.after.waterGrams, 288);
  assert.equal(edit.artifact.after.stages.at(-1).water.value, 288);
});

test('classic V60 and Switch use distinct options even with a classic recipe saved', async () => {
  for (const [shop, brewer, count] of [['Glitch', 'V60', 2], ['Leaves', 'V60', 1], ['Mameya', 'V60', 1], ['Mameya', 'V60 Switch 03', 0]]) {
    const { tools, context } = await scenario({ userText: `Use the ${shop} recipe for jar 2 on ${brewer}` });
    const read = await tools.call('read_technique_options', { coffeeRef: context.turnBinding.coffeeRef, slot: 'v60_hot', intent: 'recipe_preview' });
    assert.equal(read.options.length, count, `${shop} ${brewer} ${read.message}`);
    assert.ok(read.options.every(o => o.sourceId.startsWith(shop.toLowerCase() + '-')));
    if (!count) {
      assert.equal(read.actionable, false);
      assert.match(buildDynamicEvidenceBlock(context), /8g hybrid/);
    }
  }
  for (const id of ['mameya-card-five', 'mameya-card-six', 'leaves-v60-card']) {
    const recipe = generateV60RecipeForTechnique(id, {}, { dose: 20 });
    assert.ok(recipe.steps.at(-1).action.includes(recipe.totalBrewTime));
    assert.ok(recipe.reasoning.includes(recipe.totalBrewTime));
  }
});

test('Glitch gives the same kettle setting in chat and the sheet without changing its printed range', async () => {
  for (const size of ['155', '185']) {
    const dose = size === '155' ? 12 : 20;
    const userText = `Adapt the Glitch Origami card to Kalita ${size} for jar 2 at ${dose}g`;
    const { run, context } = await scenario({ size, userText, dose, roastLevel: 'Light' });
    const result = await run();
    assert.ok(result.ok);
    const recipe = result.artifacts[0].after;
    const original = structuredClone(recipe);
    for (const [roastLevel, expected] of [['Light', '90°C'], ['Medium', '89°C'], ['Dark', '88°C'], [null, '90°C']]) {
      const view = manualSourceRecipeView(recipe, { roastLevel });
      assert.equal(view.sourceTemperatureLabel, expected);
      assert.equal(view.sourceTemperatureRange, '86–92°C');
      assert.equal(view.sourceTemperatureRecommended, true);
    }
    assert.deepEqual(recipe, original);
    const followup = await scenario({ size, userText: 'What temperature for that recipe?', prior: result.artifacts, roastLevel: 'Light',
      ledger: context.ledger, conversation: [{ role: 'user', content: userText }, { role: 'assistant', content: result.text }] });
    const coffeeRef = Object.keys(followup.context.__ruphusRefs).find(ref => followup.context.__ruphusRefs[ref] === 'bean2');
    const read = await followup.tools.call('read_recipe', { coffeeRef, slot: 'kalita_hot' });
    assert.deepEqual(read.temperatureGuidance, { setting: '90°C', publishedRange: '86–92°C', recommended: true }, JSON.stringify([read.code, read.summary, read.currentReview?.recipe?.sourceId, read.draft?.recipe?.sourceId]));
    assert.equal(read.brewGuidance.pours.length, dose === 20 ? 4 : 3);
    assert.match(read.brewGuidance.pours.at(-1), /small circles.*straight down the center/);
    if (dose === 20) assert.match(read.brewGuidance.finish, /gaps between them/);
    assert.equal(read.brewGuidance.finish, manualSourceRecipeView(recipe).sourceFinishLabel);
    assert.equal(read.brewGuidance.finish.includes('1:50–1:55'), size === '155');
    const setKettle = (temperatureC, current = recipe) => createRecipePreview({
      recipe: current, dose, configuration: { sourceControls: { temperatureC } },
    });
    for (const setting of [86, 89, 91, 92]) {
      const edited = setKettle(setting);
      const pinned = manualSourceRecipeView(edited, { roastLevel: 'Light' });
      assert.equal(pinned.sourceTemperatureLabel, setting + '°C');
      assert.equal(pinned.sourceTemperatureRange, '86–92°C');
      assert.equal(pinned.sourceTemperatureRecommended, false);
      assert.deepEqual(edited.sourceProjection.sourceExecution.stages, original.sourceProjection.sourceExecution.stages);
      assert.equal(setKettle(90, edited).sourceProjection.temperature.value, 90);
    }
    for (const setting of [85, 93]) {
      assert.throws(() => setKettle(setting), { code: 'source-temperature-adaptation-unsupported' });
    }
    assert.deepEqual(recipe, original);
  }
});

function checkTimedPours(recipe) {
  const steps = buildTimerSteps(recipe);
  let previous = 0;
  for (const { stepIndex, targetG } of pourTargets(steps)) {
    const { step } = steps[stepIndex];
    const speed = (targetG - previous) / (step.pourSeconds ?? step.durationSeconds);
    assert.ok(step.gramsPerSecond > 0);
    assert.equal(flowLabel(speed, flowBand(step.gramsPerSecond)), 'Steady');
    previous = targetG;
  }
  return steps;
}

test('GLITCH and Mameya validate and pace every supported tenth on both Wave sizes', () => {
  const guides = KALITA_SOURCES.filter(source => /^(glitch-origami-wave-|mameya-wave-)/.test(source.id));
  assert.equal(guides.length, 4);
  let checked = 0;
  for (const { id, equipment } of guides) {
    const size = equipment.size;
    const { minDose, maxDose } = kalitaDoseBounds(size);
    const base = generateManualSourceTechniqueOption(id, {}, { device: 'kalita', mode: 'hot', size, dose: 20, grinder }).recipe;
    const glitch = id.startsWith('glitch');
    let previousLift = 0;
    for (let d = minDose * 10; d <= maxDose * 10; d++) {
      const dose = d / 10;
      const recipe = createRecipePreview({ recipe: base, dose });
      const projection = recipe.sourceProjection;
      const view = manualSourceRecipeView(recipe);
      assert.ok(validateManualSourceRecipeSnapshot(recipe).valid);
      assert.ok(validateManualSourceProjection(projection).valid);
      assert.equal(projection.sourceRevision, 2);
      assert.equal(recipe.waterGrams, d * 16 / 10);
      assert.equal(projection.stages.filter(step => step.kind === 'pour').at(-1).water.value, recipe.waterGrams);
      assert.equal(view.waterGrams, Math.round(recipe.waterGrams));
      assert.equal(view.ratio, '1:16');
      const steps = checkTimedPours(recipe);
      const targets = pourTargets(steps);
      assert.equal(targets.length, glitch ? (dose >= 17.5 ? 4 : 3) : 6);
      assert.equal(targets.at(-1).targetG, view.waterGrams);
      for (const [i, { targetG, stepIndex }] of targets.entries()) {
        const step = steps[stepIndex];
        assert.equal(targetG, view.steps[stepIndex].waterTotal);
        assert.equal(step.startSeconds, view.steps[stepIndex].timeSeconds);
        if (!glitch) assert.ok(Math.abs(step.step.gramsPerSecond - 3) <= 0.2);
        if (i > 0) {
          const prev = steps[targets[i - 1].stepIndex];
          assert.ok(step.startSeconds - prev.startSeconds - prev.step.durationSeconds >= 12);
        }
      }
      if (!glitch || dose >= 17.5) {
        assert.equal(sourceTimerTotalSeconds(recipe), null);
        assert.equal(timingContextFromRecipe({ recipe }).targetMs, null);
        const last = steps.at(-1);
        assert.equal(activePourCue(recipe, last, 1000, true).name, 'Drawdown');
        assert.match(view.sourceFinishLabel, glitch ? /gaps between/ : /drain fully/);
        assert.doesNotMatch(view.sourceFinishLabel, /\d:\d\d/);
      } else {
        assert.ok(projection.finish.minSeconds >= previousLift, `${size} at ${dose}g`);
        previousLift = projection.finish.minSeconds;
      }
      checked++;
    }
  }
  assert.equal(checked, 724);
});

test('a changed ratio rebuilds the Wave from total water and preserves a deliberate grind', () => {
  for (const id of ['glitch-origami-wave-185-guide', 'mameya-wave-185-six-pour-guide']) {
    const base = generateManualSourceTechniqueOption(id, {}, { device: 'kalita', mode: 'hot', size: '185', dose: 20, grinder }).recipe;
    const edited = createRecipePreview({ recipe: base, dose: 23.3, ratio: '1:17', configuration: { grinder, sourceControls: { grind: 800 } } });
    const last = checkTimedPours(edited).at(-1);
    assert.equal(last.step.waterTotal, 396);
    assert.equal(edited.waterGrams, 396.1);
    assert.equal(edited.sourceProjection.adaptation.controls.grindMicrons, 800);
    assert.equal(edited.grindSize.microns, 806); // nearest physical Ode Gen 2 click
    assert.doesNotMatch(edited.grindSize.description, /estimated/);
    assert.match(manualSourceRecipeView(edited).reasoning, /adjusted the pours for 23.3g/);
    assert.equal(base.waterGrams, 320);
  }
});

test('V60 shop pours use the active pour time and retain the lift during drawdown', () => {
  for (const id of ['mameya-three-pour', 'mameya-card-five', 'mameya-card-six', 'glitch-card', 'glitch-v60-guide', 'leaves-v60-card']) {
    for (const dose of [12, 20, 30]) {
      const recipe = generateV60RecipeForTechnique(id, {}, { dose });
      const steps = checkTimedPours(recipe);
      const last = steps.at(-2);
      assert.equal(activePourCue(recipe, last, last.step.pourSeconds * 1000).name, 'Drawdown');
      assert.equal(activePourCue(recipe, last, 0, true).name, 'Drawdown');
    }
  }
});

test('both Origami cards are usable on each Wave without conflating their clocks or filters', async () => {
  for (const size of ['155', '185']) for (const shop of ['Glitch', 'Leaves']) {
    const userText = `Adapt the ${shop} Origami card to Kalita ${size} for jar 2 at 20g`;
    const { run, frames } = await scenario({ size, userText, dose: 20 });
    const result = await run();
    assert.ok(result.ok, JSON.stringify(frames.map(f => [f.type, f.code, f.result?.code, f.result?.message])));
    const card = result.artifacts[0];
    assert.equal(card.slotKey, 'kalita_hot');
    assert.equal(card.after.kalitaSize, size);
    assert.equal(card.after.sourceProjection.equipment.filter, 'wave-' + size);
    assert.ok(card.after.sourceId.startsWith(shop.toLowerCase()));
    const view = manualSourceRecipeView(card.after);
    assert.equal(view.timerReady, true);
    assert.deepEqual(pullWindowSeconds(card.after), shop === 'Leaves' ? [105, 105] : null);
    assert.deepEqual(view.steps.map(s => s.timeSeconds), shop === 'Leaves' ? [0, 30, 50, 105] : [0, 30, 60, 90]);
    assert.deepEqual(view.steps.filter(s => s.kind === 'pour').map(s => s.waterTotal), shop === 'Leaves' ? [46, 200, 308] : [50, 140, 230, 320]);
    for (let dose = size === '155' ? 12 : 15; dose <= (size === '155' ? 20 : 36); dose++) {
      const next = createRecipePreview({ recipe: card.after, dose });
      const resized = manualSourceRecipeView(next);
      const timerSteps = checkTimedPours(next);
      const four = shop === 'Glitch' && dose >= 17.5;
      assert.equal(timerSteps.at(-1).step.name, four ? 'Pour' : 'Lift');
      const last = timerSteps[four ? 3 : 2];
      if (four) {
        assert.match(resized.sourceFinishLabel, /drops.*gaps/);
        assert.equal(activePourCue(next, timerSteps[2], 30000, true).name, 'Wait');
        assert.equal(last.openEnded, true);
      }
      const end = last.step.durationSeconds * 1000;
      assert.equal(activePourCue(next, last, end + 1000, false).name, undefined);
      assert.equal(activePourCue(next, last, end - 1000, true).name, 'Drawdown');
      assert.equal(activePourCue(next, last, end).name, 'Drawdown');
      if (shop === 'Leaves') {
        const target = pourTargets(timerSteps)[1];
        const middle = { timerSteps, stepIndex: 1, target, connected: true };
        assert.equal(holdForPour({ ...middle, grams: target.targetG - 20 }), true);
        assert.equal(holdForPour({ ...middle, grams: target.targetG, reachedAtMs: { 1: 51000 } }), false);
        assert.equal(resized.sourceTemperatureLabel, '90°C');
        if (dose === 20) assert.deepEqual(timerSteps.slice(0, 3).map(t => t.step.gramsPerSecond), [5.1, 10.3, 7.2]);
      }
      assert.equal(resized.steps[four ? 3 : 2].waterTotal, resized.waterGrams);
      for (let i = 0; i < 3; i++) assert.ok(resized.steps[i].timeSeconds + resized.steps[i].durationSeconds < resized.steps[i + 1].timeSeconds);
    }
  }
});

test('an old V60 revision on a bean card cannot break Switch requests or the next greeting', async () => {
  const contextRef = { surface: 'bean_card', coffeeRef: 'bean2', sessionId: 'old',
    launchItem: { kind: 'recipe', method: 'v60_hot', ref: 'different-bean-revision' } };
  const userText = 'Scale the Japan video recipe to 20g for jar 2 on the V60 Switch 03.';
  const options = { contextRef, userText, dose: 20, evidenceByteCap: 4096,
    conversation: [{ role: 'assistant', content: 'The other coffee was 20g to 300g on V60. Was the cup thin but sweet and clean, or more sour, sharp, or muted?' }] };
  const { run, context } = await scenario(options);
  assert.equal(context.__ruphusLaunchContext.launchItem, undefined);
  const result = await run();
  assert.equal(result.ok, true, result.code);
  assert.equal(result.artifacts[0].coffeeId, 'bean2');
  assert.equal(result.artifacts[0].after.sourceId, 'japan-switch-03-hybrid');
  assert.equal(result.artifacts[0].after.waterGrams, 320);
  const greeting = await scenario({ ...options, userText: 'Hello?' });
  assert.equal(greeting.context.__ruphusLaunchContext.launchItem, undefined);
  await assert.rejects(scenario({ ...options, contextRef: { ...contextRef, surface: 'recipe_kalita_v60' } }), { code: 'launch_item_not_found' });
  await assert.rejects(scenario({ ...options, contextRef: { ...contextRef, coffeeRef: 'unknown' } }), { code: 'cross_owner_or_context' });
});

test('a rejected model explanation cannot poison a valid fractional Switch preview', async () => {
  const { run } = await scenario({ userText: 'Scale the Japan video recipe to 23.3g for jar 2 on the V60 Switch 03.',
    dose: 23.3, explanation: 'I have saved this recipe for you.' });
  const result = await run();
  assert.equal(result.ok, true, result.code);
  assert.equal(result.artifacts.length, 1);
  assert.equal(result.artifacts[0].after.waterGrams, 372.8);
  assert.equal(result.artifacts[0].explanation, null);
  assert.match(result.text, /Tokyo hybrid/);
  assert.doesNotMatch(result.text, /have saved/);
});

test('Japan video request after classic V60 yields a scalable, one-kettle Switch 03 hybrid', async () => {
  const userText = 'Scale the Japan video recipe to 20g for jar 2 on the V60 Switch 03';
  const { run, frames, context: firstContext } = await scenario({ userText, dose: 20 });
  const result = await run();
  assert.ok(result.ok, JSON.stringify(frames.map(f => [f.type, f.code, f.result?.code, f.result?.message])));
  const recipe = result.artifacts[0].after;
  assert.equal(recipe.sourceId, 'japan-switch-03-hybrid');
  assert.equal(recipe.variant, 'switch');
  for (let dose = 15; dose <= 30; dose++) {
    const next = createRecipePreview({ recipe, dose });
    const view = manualSourceRecipeView(next);
    assert.equal(next.waterGrams, 16 * dose);
    assert.equal(next.temperature.value, 90);
    assert.equal(view.timerReady, true);
    assert.equal(sourceTimerMode(next), 'automatic');
    const timer = checkTimedPours(next);
    assert.deepEqual(timer.map(s => s.startSeconds), view.steps.map(s => s.timeSeconds));
    assert.deepEqual(timer.map(s => s.step.action), view.steps.map(s => s.action));
    assert.equal(sourceTimerTotalSeconds(next), timer.at(-1).startSeconds + 60);
    assert.equal(timer.at(-1).step.valve, 'open');
    assert.match(timer[0].step.action, new RegExp(view.steps[0].durationSeconds + '-second pour'));
    const pourEnd = timer[3].step.durationSeconds * 1000;
    assert.deepEqual(activePourCue(next, timer[3], pourEnd - 1), { remainingMs: 1 });
    assert.equal(activePourCue(next, timer[3], pourEnd).name, 'Steep');
    assert.equal(activePourCue(next, timer[0], timer[0].step.durationSeconds * 1000).name, 'Wait');
    assert.equal(activePourCue(next, timer[4], 0), null);
    assert.deepEqual(view.steps.map(s => s.valve), ['open','open','closed','closed','open']);
    assert.ok(view.steps[3].waterTotal - view.steps[1].waterTotal <= 240);
    assert.equal(view.steps[3].waterTotal, next.waterGrams);
    if (dose === 15) assert.deepEqual(view.steps.map(s => s.waterTotal), [40, 80, undefined, 240, undefined]);
    if (dose === 30) assert.deepEqual(view.steps.map(s => s.timeSeconds), [0, 40, 70, 75, 150]);
  }
  assert.throws(() => createRecipePreview({ recipe, dose: 30, ratio: 19 }), /capacity|510g/);

  const { context, tools, store, repository, bean } = await scenario({ userText: 'Make that 30g', prior: result.artifacts, ledger: firstContext.ledger,
    conversation: [{ role: 'user', content: userText }, { role: 'assistant', content: result.text }] });
  const args = { coffeeRef: Object.keys(context.__ruphusRefs).find(ref => context.__ruphusRefs[ref] === 'bean2'), slot: 'v60_hot' };
  const read = await tools.call('read_recipe', args);
  assert.equal(read.currentReview?.recipe?.sourceId, recipe.sourceId, read.message);
  const edit = await tools.call('propose_recipe_change', { ...args, intent: 'recipe_preview',
    baseline: 'current_review', servingDoseGrams: 30, change: null, experiment: null });
  assert.equal(edit.ok, true, edit.message || edit.code);
  assert.equal(edit.artifact.after.sourceId, recipe.sourceId);
  assert.deepEqual(buildTimerSteps(edit.artifact.after).map(s => s.step.waterTotal), [120, 240, undefined, 480, undefined]);
  assert.equal(edit.artifact.savedBrewer, 'V60');
  assert.match(proposalHandoff(edit.artifact), /480 g of water.*open through 240 g.*release at 2:30/);
  assert.doesNotMatch(proposalHandoff(edit.artifact), /\bice\b/i);
  store.seedProposal(repository.getProposal(uid, edit.artifact.id));
  const { request: command } = resolveRuphusActionRequest({ uid, artifact: edit.artifact, mode: 'brew_once' });
  const { attempt } = store.execute(command);
  assert.equal(attempt.snapshot.sourceId, recipe.sourceId);
  assert.equal(attempt.snapshot.waterGrams, 480);
  assert.deepEqual(store.getBean(bean.id).handBrewRecipes.v60, bean.handBrewRecipes.v60);
});

test('native Switch edits preserve the ratio, grinder and valve sequence across the full dose range', () => {
  for (const roast of ['light','medium','dark']) {
    const intent = { confidence: 'high', cupDirection: { sweetness: 'high' }, finesRisk: 'high' };
    const recipe = generateV60SwitchRecipe(intent, { dose: 20, roast, grinder });
    for (let dose = 15; dose <= 30; dose++) {
      const next = createRecipePreview({ recipe, dose });
      assert.equal(next.ratio, recipe.ratio);
      assert.deepEqual(next.grindSize, recipe.grindSize);
      assert.deepEqual(next.steps, scaleRecipeForDose(recipe, dose).steps);
      assert.deepEqual(next.steps, generateV60SwitchRecipe(intent, { dose, roast, grinder }).steps);
      assert.equal(next.steps.at(-1).waterTotal, next.waterGrams);
      assert.ok(next.waterGrams - next.steps[0].waterTotal <= 255);
      assert.equal(buildTimerSteps(next).length, 4);
    }
  }
});

test('resize recovers the pre-cap Switch ratio without rewriting an explicit ratio or the saved recipe', () => {
  const saved = generateV60SwitchRecipe({}, { dose: 30, roast: 'light', grinder, reviewedRatio: 11.33 });
  const old = { ...saved, reasonCodes: [...saved.reasonCodes, 'SWITCH_WATER_CAP_APPLIED'] };
  assert.equal(createRecipePreview({ recipe: old, dose: 20 }).waterGrams, 330);
  assert.equal(scaleRecipeForDose(old, 20).waterGrams, 330);
  assert.equal(createRecipePreview({ recipe: old, dose: 20, ratio: 15 }).waterGrams, 300);
  assert.equal(old.waterGrams, 340);
});

test('a spoken dose comparison retains the Switch, asks only its size, and never selects the saved classic recipe', async () => {
  const text = 'i wanna try that japan switch brew on jar 2 but 25g instead of 8';
  assert.equal(requestedShopRecipe(text), 'japan');
  assert.equal(requestedShopRecipe('Try the Mameya recipe instead of Glitch'), null);
  const first = await scenario({ userText: text });
  const question = await first.run();
  assert.equal(question.state, 'clarification');
  assert.match(question.text, /Switch.*02.*03/);
  const second = await scenario({ userText: '03', dose: 25, ledger: first.context.ledger,
    conversation: [{ role: 'user', content: text }, { role: 'assistant', content: question.text }] });
  const next = await second.run();
  assert.equal(next.artifacts[0].after.sourceId, 'japan-switch-03-hybrid');
  assert.equal(next.artifacts[0].after.waterGrams, 400);
  const diagnosis = await scenario({ userText: 'I tried the Tokyo hybrid on my Switch 03 with jar 2. It was dry and bitter with a slow drain. What would you do?' });
  const evidence = await diagnosis.tools.call('read_coffee_evidence', { coffeeRef: diagnosis.context.turnBinding.coffeeRef, slot: 'v60_hot' });
  assert.equal(evidence.selectedRecipe, null);
  assert.equal(evidence.preparingNewConfiguration, true);
});

test('shop replies introduce an adaptation once and use the actual hot release clock', () => {
  const explanation = 'This adapts the Leaves card to your Kalita. Watch the bed as you lift.';
  const sourceSnapshot = { coaching: { introduction: 'Here’s an adaptation.' } };
  assert.equal(proposalHandoff({ techniqueExperiment: { kind: 'manual_source_technique' }, explanation,
    after: { sourceProjection: { sourceSnapshot } } }), explanation);
  assert.equal(ruphusOutputLimit(''), 4000);
  assert.equal(ruphusOutputLimit('900'), 900);
  assert.equal(ruphusOutputLimit('8000'), 4000);
  assert.match(chatErrorMessage({ code: 'provider_incomplete' }, { agent: true }), /cut short/);
});

test('fresh direct chat commands save or start one brew through the existing command store', async () => {
  for (const text of ['Save that', 'Save this as my recipe', "Let's brew it", 'Try it once', 'Try that recipe for one brew']) for (const size of [undefined, '155']) {
    const { run, bean, repository, store } = await scenario({ size, userText: request.replace('kalita', 'kalita 155'), dose: 20 });
    const result = await run();
    const message = { role: 'assistant', turnId, artifacts: result.artifacts };
    const action = latestBrewAction(text, message, turnId);
    assert.ok(action, JSON.stringify(result.trace));
    store.seedProposal(repository.getProposal(uid, action.artifact.id));
    const { request: command } = resolveRuphusActionRequest({ ...action, uid, idFactory: () => 'direct' });
    const saved = store.execute(command);
    assert.deepEqual(store.execute(command), saved);
    if (text.startsWith('Save')) {
      assert.equal(store.getBean(bean.id).handBrewRecipes.kalita.sourceId, 'mameya-wave-155-six-pour-guide');
      assert.equal(store.getBean(bean.id).handBrewRecipes.kalita.waterGrams, 320);
      const exchange = { command: { role: 'user', content: text }, reply: { role: 'assistant', content: 'Saved that recipe.' } };
      const transcript = retainActionReceipt([message], { ...saved.receipt, type: 'action_receipt' }, 'applied', exchange);
      assert.equal(transcript[0].artifacts[0].revisionId, saved.receipt.revisionId);
      assert.equal(transcript[0].artifacts.length, 1);
      assert.equal(transcript[1].content, text);
      assert.equal(transcript[2].artifacts[0].id, saved.receipt.id);
    } else {
      assert.equal(saved.attempt.snapshot.waterGrams, 320);
      assert.deepEqual(store.getBean(bean.id).handBrewRecipes.kalita, bean.handBrewRecipes.kalita);
    }
    assert.deepEqual(store.getBean(bean.id).handBrewRecipes.v60, bean.handBrewRecipes.v60);
    assert.equal(latestBrewAction(text, message, 'older'), null);
    assert.equal(latestBrewAction(text, { ...message, artifacts: [{ ...action.artifact, status: 'stale' }] }, turnId), null);
    for (const other of ['Save that?', "Don't save that", 'Save that at 19g', 'Try that', 'Save it to jar 1']) assert.equal(latestBrewAction(other, message, turnId), null);
  }
});
