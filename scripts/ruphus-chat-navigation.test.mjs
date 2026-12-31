import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKalitaHotForBean } from '../src/lib/kalitaGeneration.js';
import { normalizeRecipeEvidence } from '../src/lib/recipeEvidence.js';
import { buildExtractionIntent } from '../src/lib/extractionIntent.js';
import { createRuphusTools } from '../api/_lib/ruphusTools.js';
import { firestoreReaders } from '../api/ruphus-agent.js';
import { recipeSourceHash } from '../src/lib/ruphus/contracts.js';
import { runRuphusTurn } from '../api/_lib/ruphusOrchestrator.js';
import { createOpenAIProvider } from '../api/_lib/ruphusProviders/openai.js';
import { buildRuphusContext } from '../api/_lib/ruphusContext.js';
import { resolveLegacyRecipe } from '../src/lib/ruphus/legacyRecipeResolver.js';
import { chatDestination, resolveChatRecipe } from '../src/lib/ruphus/chatNavigation.js';
import { parseAgentFrames } from '../src/lib/ruphus/streamAgent.js';

const bean = { id: 'b2', status: 'ACTIVE', jarSlot: 2, name: 'Kiawamururu', roastLevel: 'Light', process: 'Natural' };
const slot = 'kalita_hot';
const evidence = normalizeRecipeEvidence(bean);
const configuration = { size: '185', dose: 20, grinder: 'fellow-ode-gen2' };
const recipe = generateKalitaHotForBean({ intent: buildExtractionIntent(evidence), evidence, configuration });
const saved = { ...bean, handBrewRecipes: { kalita: recipe } };
const local = resolveLegacyRecipe(saved, slot);
const userText = 'Jar 2 on my Wave drained early but tasted sweet. Should I change anything?';

async function readTurn({ name = 'read_coffee_evidence', state = 'answered', readRecipe, revision = null, two = false, brews = [] } = {}) {
  const readers = {
    readRecipe: readRecipe || (async () => ({ ...local.recipe, selectedPath: revision ? 'recipeRevisions/' + revision : local.source, selectedHash: local.hash, slotKey: slot })),
    readCoffee: async () => saved, listCoffees: async () => [saved],
    readBrews: async () => brews, readTastings: async () => brews.length
      ? [{ attemptId: 'one', date: new Date().toISOString(), notes: 'Still sweet and round.' }] : [],
    readSetup: async () => ({ grinder: configuration.grinder, kalitaSize: configuration.size }),
  };
  const context = await buildRuphusContext({ uid: 'owner', contextRef: { surface: 'direct' }, readers, userText, evidenceByteCap: 10000,
    conversation: [{ role: 'assistant', content: 'Yesterday we tried the V60 for jar 1.' }] });
  const coffeeRef = context.rotationSnapshot.coffees[0].refKey;
  const tools = createRuphusTools({ uid: 'owner', context, readers });
  const frames = [], evidenceReceived = [];
  const client = { responses: { create: async ({ input }) => {
    const previous = input.filter(item => item.type === 'function_call_output');
    if (!previous.length) return { output: (two ? ['read_recipe', name] : [name]).map((tool, i) => ({
      type: 'function_call', call_id: 'read_' + i, name: tool, arguments: JSON.stringify({ coffeeRef, slot }),
    })) };
    evidenceReceived.push(...previous.map(item => JSON.parse(item.output)));
    return { output: [], output_text: JSON.stringify({ intent: 'information', state, coffeeRef, slot,
      text: state === 'answered' ? 'Keep the Kalita recipe for Kiawamururu. That sweetness is worth repeating.' : 'Which cup did you mean?' }) };
  } } };
  const provider = createOpenAIProvider({ client, maxOutputTokens: 2000 });
  const result = await runRuphusTurn({ turnId: 'nav-test', context, userText, tools, provider, emit: frame => frames.push(frame) });
  assert.ok(result.ok, result.code);
  const parsed = parseAgentFrames(frames.map(frame => JSON.stringify(frame)).join('\n'));
  assert.equal(parsed.at(-1).type, 'turn_completed');
  return { frames: parsed, evidenceReceived, link: parsed.at(-1).recipeLink };
}

test('an exact single read reaches the provider and returns an app-owned link to that same saved Wave', async () => {
  for (const name of ['read_coffee_evidence', 'read_recipe']) {
    const { link, evidenceReceived } = await readTurn({ name });
    assert.equal(evidenceReceived.length, 1);
    const received = evidenceReceived[0].selectedRecipe || evidenceReceived[0].recipe;
    assert.equal(received.sourceProjection, undefined);
    assert.match(received.adaptation, /Origami/);
    assert.deepEqual(received.stages.map(stage => stage.water.value), [50, 140, 230, 320]);
    assert.equal(evidenceReceived[0].brewGuidance.pours.length, 4);
    assert.match(evidenceReceived[0].brewGuidance.finish, /gaps/);
    assert.equal(evidenceReceived[0].temperatureGuidance.setting, '90°C');
    assert.equal(Number(received.grindSize.setting), 7.2);
    assert.equal(evidenceReceived[0].grinderGuidance.oneClickFiner, 7);
    assert.deepEqual(link, { coffeeId: saved.id, slotKey: slot, revisionId: null, sourceHash: local.hash, dose: 20 });
    assert.equal(resolveChatRecipe(link, [{ ...saved, id: 'b1' }, saved]).bean.id, 'b2');
  }
});

test('a changed dose, recipe, owner mirror, revision, or uncertain response cannot open an old saved plan', async () => {
  const { link } = await readTurn({ revision: 'rev-two' });
  const current = { ...saved, activeRevisionIds: { [slot]: 'rev-two' } };
  assert.equal(resolveChatRecipe(link, [current])?.recipe.waterGrams, 320);
  for (const other of [saved, { ...current, id: 'other' }, { ...current, activeRevisionIds: { [slot]: 'new' } },
    ...[{ userCoffeeGrams: 15 }, { waterGrams: 340 }, { steps: [] }].map(update => ({ ...current, handBrewRecipes: { kalita: { ...recipe, ...update } } }))]) {
    assert.equal(resolveChatRecipe(link, [other]), null);
  }
  assert.equal(resolveChatRecipe({ ...link, slotKey: 'kalita_iced' }, [current]), null);
  assert.equal((await readTurn({ state: 'clarification' })).link, undefined);
  assert.equal((await readTurn({ two: true })).link, undefined);
});

test('an active 15g revision with a 20g serving preference opens the four-pour timer and invalidates on the next dose change', async () => {
  const base = generateKalitaHotForBean({ intent: buildExtractionIntent(evidence), evidence, configuration: { ...configuration, dose: 15 } });
  const mirrored = { ...saved, activeRevisionIds: { [slot]: 'rev' }, handBrewRecipes: { kalita: { ...base, userCoffeeGrams: 20 } } };
  const docs = {
    ['beans/' + bean.id]: mirrored,
    'recipeRevisions/rev': { coffeeId: bean.id, slotKey: slot, snapshot: base, snapshotHash: recipeSourceHash(base, slot) },
  };
  const db = { collection: () => ({ doc: () => ({ collection: name => ({ doc: id => ({
    get: async () => ({ exists: true, data: () => docs[name + '/' + id] }),
  }) }) }) }) };
  const { readRecipe } = firestoreReaders(db);
  for (const name of ['read_recipe', 'read_coffee_evidence']) {
    const { link } = await readTurn({ name, readRecipe });
    assert.equal(link?.revisionId, 'rev');
    assert.equal(link.dose, 20);
    const opened = resolveChatRecipe(link, [mirrored]);
    assert.equal(opened?.recipe.waterGrams, 320);
    assert.equal(opened.recipe.stages.filter(stage => stage.kind === 'pour').length, 4);
    assert.equal(resolveChatRecipe(link, [{ ...mirrored, handBrewRecipes: { kalita: base } }]), null);
  }
});

test('a finished cup and a different saved recipe retain independent schedules, doses and feedback', async () => {
  const cup = generateKalitaHotForBean({ intent: buildExtractionIntent(evidence), evidence, configuration: { ...configuration, dose: 15 } });
  const attempt = { id: 'one', slotKey: slot, completedAt: new Date().toISOString(), status: 'completed', snapshot: cup };
  const { link, evidenceReceived: [read] } = await readTurn({ brews: [attempt] });
  assert.equal(link, undefined);
  assert.equal(read.selectedRecipe.coffeeGrams, 20);
  assert.match(read.brewGuidance.finish, /gaps/);
  const [brew] = read.recentBrews;
  assert.equal(brew.recipe.coffeeGrams, 15);
  assert.deepEqual(brew.feedback, ['Still sweet and round.']);
  assert.match(brew.recipe.plannedFinish, /2:20/);
  assert.equal(brew.timing.measurementStatus, 'unknown');
  assert.equal(brew.recipe.sourceProjection, undefined);
  const same = await readTurn({ brews: [{ ...attempt, snapshot: recipe }] });
  assert.equal(same.link?.dose, 20);
  const changed = await readTurn({ brews: [{ ...attempt, snapshot: { ...recipe, temperature: { value: 91, unit: 'C' } } }] });
  assert.equal(changed.link, undefined);
});

test('local navigation only opens named screens or an unambiguous current read', () => {
  for (const dest of ['inventory', 'rotation', 'tasting', 'archive', 'settings']) {
    assert.equal(chatDestination('Please take me to my ' + dest + ' page.'), dest);
  }
  assert.equal(chatDestination('Open that recipe'), 'recipe');
  assert.equal(chatDestination('Log this cup'), null, 'keep explicit review logging inside chat');
  assert.equal(chatDestination('Start a guided tasting for this cup'), 'cup');
  assert.equal(chatDestination('Start the brew timer'), 'timer');
  assert.equal(chatDestination('Open the timer for that recipe'), 'timer');
  assert.equal(chatDestination('Start the timer for jar 1'), null);
  for (const text of ['Could I open this recipe?', 'Do not open it', 'open inventory and save that',
    'open that recipe for jar 2', 'Open the valve', 'https://example.com', 'show me the recipe at 15g', 'save that']) {
    assert.equal(chatDestination(text), null);
  }
});

test('chat opens the verified recipe and its timer, then hands the exact coffee and method to Tasting without a save', async () => {
  const { frames } = await readTurn();
  Object.assign(process.env, {
    TMB_APP_VARIANT: 'dev',
    VITE_FIREBASE_API_KEY: 'local-navigation-probe-not-a-key',
    VITE_FIREBASE_AUTH_DOMAIN: 'local-navigation-probe.invalid',
    VITE_FIREBASE_PROJECT_ID: 'local-navigation-probe',
    VITE_FIREBASE_STORAGE_BUCKET: 'local-navigation-probe.invalid',
    VITE_FIREBASE_MESSAGING_SENDER_ID: '000000000000',
    VITE_FIREBASE_APP_ID: '1:000000000000:web:local-navigation-probe',
  });

  const cacheDir = mkdtempSync(join(tmpdir(), 'ruphus-navigation-cache-'));
  const server = await createServer({
    cacheDir,
    server: { host: '127.0.0.1', port: 0 },
    // Pin the compile-time gate in this local-only harness; runtime env alone
    // must not accidentally turn this into a legacy-path test.
    define: { __APP_VARIANT__: JSON.stringify('dev') },
    logLevel: 'silent',
  });
  await server.listen();
  const address = server.httpServer.address();
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ headless: true });

  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      return route.continue();
    });
    await page.addInitScript(() => {
      if (localStorage.getItem('chat_harness-user')) return;
      localStorage.setItem('chat_harness-user', JSON.stringify({
        protocolVersion: 1,
        messages: [],
        turns: [],
        contextRef: { sessionId: 'nav-session', surface: 'chat' },
        boundaryIndex: 0,
      }));
    });
    // Parallel tests start multiple cold Vite instances.
    page.setDefaultNavigationTimeout(45000);
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(({ saved, frames }) => {
      window.__CHAT_TEST_BEANS__ = [{ id: 'b1', jarSlot: 1, status: 'ACTIVE', name: 'Other' }, saved];
      window.__chatCalls = 0;
      const fetch = window.fetch.bind(window);
      window.fetch = async (input, init = {}) => {
        const url = new URL(typeof input === 'string' ? input : input.url, location.href);
        if (url.pathname !== '/api/ruphus-agent') return fetch(input, init);
        window.__chatCalls++;
        const { turnId } = JSON.parse(init.body);
        const result = frames.map(f => ({ ...f, turnId }));
        result.push({ type: 'usage', usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' });
        return new Response(result.map(f => JSON.stringify(f)).join('\n') + '\n', { headers: { 'Content-Type': 'application/x-ndjson' } });
      };
    }, { saved, frames });
    await page.goto(origin + '/chat-harness.html', { waitUntil: 'domcontentloaded' });
    const input = page.getByPlaceholder('Ask Professor Ruphus...');
    const ask = async text => { await input.fill(text); await input.press('Enter'); };
    const button = name => page.getByRole('button', { name, exact: true }).last();
    await page.locator('[data-ruphus-agent-enabled="true"]').waitFor();
    await page.getByText('What should I brew today?', { exact: true }).first().waitFor();
    await page.getByText('Coach my tasting', { exact: true }).first().click();
    await button('Jar 2 · Kiawamururu').waitFor();
    assert.ok(!await page.evaluate(() => window.__SPY__.startedTasting));
    await button('Jar 2 · Kiawamururu').click();
    await page.waitForFunction(() => window.__SPY__.startedTasting === 'b2');
    await page.evaluate(() => { window.__SPY__.startedTasting = null; });
    await ask(userText);
    await button('Open recipe').waitFor();
    const link = page.getByRole('region', { name: 'Saved recipe' });
    assert.match(await link.innerText(), /Kalita 185 · 20g/);
    assert.match(await link.innerText(), /Kiawamururu/);
    assert.ok(await link.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= window.innerWidth));
    await button('Open recipe').click();
    const sheet = page.getByText('Hand Brew Recipe', { exact: true }).last();
    await sheet.waitFor();
    assert.match(await page.locator('body').innerText(), /320g/);
    assert.match(await page.locator('body').innerText(), /20g Origami S recipe/);
    assert.match(await page.locator('body').innerText(), /gaps between/);
    assert.doesNotMatch(await page.locator('body').innerText(), /Regenerate|Save recipe|Save as/);
    for (let i = 0; i < 5; i++) await button('Decrease coffee dose').click();
    await page.getByText('240g', { exact: true }).waitFor();
    assert.match(await page.locator('body').innerText(), /15g Origami S recipe/);
    assert.match(await page.locator('body').innerText(), /This brew only.*20g/);
    await button('Close').click();
    await sheet.waitFor({ state: 'hidden' });
    await ask('Open that recipe');
    await page.getByText('320g', { exact: true }).waitFor();
    await button('Start brew timer').click();
    await button('Close brew timer').waitFor();
    await button('Close brew timer').click();
    if (await button('Stop').isVisible()) await button('Stop').click();
    await button('Close brew timer').waitFor({ state: 'hidden' });
    await button('Close').click();
    await sheet.waitFor({ state: 'hidden' });
    await ask('Open the brew timer');
    await button('Close brew timer').waitFor();
    await button('Close brew timer').click();
    if (await button('Stop').isVisible()) await button('Stop').click();
    await button('Close brew timer').waitFor({ state: 'hidden' });
    await button('Close').click();
    await sheet.waitFor({ state: 'hidden' });
    await button('Log a tasting').click();
    await page.waitForFunction(() => window.__SPY__.startedTasting === 'b2');
    await ask('Take me to settings');
    await page.waitForFunction(() => window.__SPY__.openedSection === 'settings');
    const { spy, calls } = await page.evaluate(() => ({ spy: window.__SPY__, calls: window.__chatCalls }));
    assert.equal(spy.tastingContext.method, 'kalita_hot');
    assert.deepEqual(spy.updatedBeans, []);
    assert.equal(calls, 1);
    assert.deepEqual(errors, []);
    await page.waitForFunction(() => localStorage.getItem('chat_harness-user')?.includes('sweetness is worth repeating'));
    assert.equal(await page.evaluate(() => localStorage.getItem('chat_harness-user').includes('recipeLink')), false);
    await page.reload();
    await page.locator('[data-ruphus-agent-enabled="true"]').waitFor();
    const previous = page.getByText(/sweetness is worth repeating/).last();
    await previous.or(button('Continue')).first().waitFor();
    if (await button('Continue').isVisible()) await button('Continue').click();
    await previous.waitFor();
    assert.equal(await link.count(), 0);
  } finally {
    await browser.close();
    await server.close();
    rmSync(cacheDir, { force: true, recursive: true });
  }
});
