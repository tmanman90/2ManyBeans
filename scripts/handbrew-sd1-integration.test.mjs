// The Brew button, the timer and the preview for the Suprima SD1. Before
// this, useHandBrew sent any brewer that was not a Kalita or V60 down the
// "legacy" model path (generateHandBrewRecipe), recipePreview had no SD1
// route, and a finished SD1 brew would complete a v60_hot attempt.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

import { attemptCompletionCommand, buildTimingEvent, selectTimingMemory, timingContextFromRecipe, timingMemoryLearns } from '../src/lib/brewTimingMemory.js';
import { projectBrewEvidence } from '../api/_lib/ruphusBrewEvidence.js';
import { routeFor, validateRecipePreview } from '../src/lib/ruphus/recipePreview.js';
import { generateSd1Recipe } from '../src/lib/sd1Generation.js';
import { slotForRecipe, keepsFlatRecipe } from '../src/lib/brewSlots.js';
import { getBrewMethod, isManualBrewMethod, latestHandBrewRecipe, recipeCardBrewMethod } from '../src/lib/brewMethods.js';
import { normalizeTastingMethod } from '../src/lib/brewContext.js';
import { resolveTastingLaunchMethod } from '../src/lib/ruphus/launch.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const sd1 = generateSd1Recipe({ dose: 10 });

async function renderInBrowser(entry, mocks, run) {
  const compiled = await build({
    stdin: { contents: entry, resolveDir: root, loader: 'jsx' },
    bundle: true, write: false, format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'mock-boundaries', setup(builder) {
      builder.onLoad({ filter: /\.(?:js|jsx)$/ }, (args) => {
        const name = args.path.split('/').at(-1);
        return mocks.has(name) ? { contents: mocks.get(name), loader: 'js' } : undefined;
      });
    } }],
  });
  const server = createServer((req, res) => {
    if (req.url === '/app.js') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(compiled.outputFiles[0].text);
    } else {
      res.setHeader('Content-Type', 'text/html');
      res.end('<div id="root"></div><script src="/app.js"></script>');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await run(page);
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

const called = (name) => `(...args) => { (window.__calls ||= []).push('${name}'); throw new Error('${name} must not run for the SD1'); }`;

test('Brew on the SD1 opens the Mameya source recipe; it never reaches the model, V60 engine or research', async () => {
  const entry = `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { useHandBrew } from './src/hooks/useHandBrew.js';
    import { generateSd1Recipe } from './src/lib/sd1Generation.js';
    const bean = { id: 'bean-1', name: 'Koffee Mameya Ethiopia', roaster: 'Koffee Mameya', userCoffeeGrams: 15, handBrewRecipe: { device: 'v60', title: 'old V60', userCoffeeGrams: 15 } };
    const coffeeshop = { ...generateSd1Recipe({ sourceId: 'thecoffeeshop-sd1-10', dose: 12 }), userCoffeeGrams: 12 };
    const savedBean = { ...bean, id: 'bean-2', handBrewRecipes: { sd1: coffeeshop } };
    function App() {
      const handBrew = useHandBrew((id, payload) => { (window.__writes ||= []).push(payload); return Promise.resolve(); }, () => Promise.resolve());
      return <><button onClick={() => handBrew.handleBrewHandBrew(bean, null, false, 'sd1')}>Brew</button>
        <button onClick={() => handBrew.handleBrewHandBrew(savedBean, null, true, 'sd1')}>Regenerate</button>
        <output data-recipe>{JSON.stringify(handBrew.handBrewRecipe ? { device: handBrew.handBrewRecipe.device, sourceId: handBrew.handBrewRecipe.sourceId, coffeeGrams: handBrew.handBrewRecipe.coffeeGrams } : null)}</output>
        <output data-iced>{String(handBrew.handBrewIcedUnsupported)}</output>
        <output data-error>{String(handBrew.handBrewError)}</output></>;
    }
    createRoot(document.getElementById('root')).render(<App />);`;
  const mocks = new Map([
    ['SubscriptionContext.jsx', 'export const useSubscription = () => ({ hasPro: true, hasUltra: true });'],
    ['usePaywall.jsx', 'export const usePaywall = () => ({ openPaywall: () => {} });'],
    ['recipeCommands.js', 'export const executeRecipeCommand = async () => ({});'],
    ['useUserProfile.jsx', 'export const usePreferences = () => ({ preferences: { brewMethod: "sd1", grinder: "fellow-ode-gen2" }, updatePreferences: async () => {} });'],
    ['beanResearch.js', `export const researchBean = ${called('research')}; export const buildBeanDescription = () => '';`],
    ['handbrew.js', `export const generateHandBrewRecipe = ${called('generateHandBrewRecipe')}; export const repairHandBrewRecipe = ${called('repairHandBrewRecipe')};`],
    ['v60Generation.js', `export const generateV60HotWithFallback = ${called('v60')}; export const generateV60IcedWithFallback = ${called('v60-iced')}; export const v60DoseForRequest = ${called('v60-dose')}; export const v60SwitchDoseForRequest = ${called('switch-dose')};`],
  ]);
  await renderInBrowser(entry, mocks, async (page) => {
    await page.getByRole('button', { name: 'Brew' }).click();
    await page.waitForFunction(() => document.querySelector('[data-recipe]')?.textContent !== 'null');
    assert.deepEqual(JSON.parse(await page.locator('[data-recipe]').innerText()), { device: 'sd1', sourceId: 'mameya-sd1-kakeru-10', coffeeGrams: 10 });
    assert.equal(await page.locator('[data-iced]').innerText(), 'true');
    assert.equal(await page.locator('[data-error]').innerText(), 'null');
    await page.waitForFunction(() => window.__writes?.length === 1);
    assert.deepEqual(await page.evaluate(() => window.__calls || []), []);
    const writes = await page.evaluate(() => window.__writes);
    assert.deepEqual(Object.keys(writes[0]), ['handBrewRecipes.sd1'], 'only the SD1 slot is written, never handBrewRecipe or handBrewRecipes.v60');
    assert.equal(writes[0]['handBrewRecipes.sd1'].userCoffeeGrams, 10, 'the first SD1 open uses the SD1 default, not the 15g V60 dose');
    await page.getByRole('button', { name: 'Regenerate' }).click();
    await page.waitForFunction(() => window.__writes?.length === 2);
    const regenerated = (await page.evaluate(() => window.__writes))[1]['handBrewRecipes.sd1'];
    assert.equal(regenerated.sourceId, 'thecoffeeshop-sd1-10', 'regenerate keeps the saved source');
    assert.equal(regenerated.coffeeGrams, 12, 'and its saved dose');
  });
});

test('an SD1 brew is recorded under the SD1 and completes its sd1_hot attempt, but is not learned from', () => {
  const context = timingContextFromRecipe({ beanId: 'bean-1', recipe: sd1 });
  assert.equal(context.device, 'sd1');
  const scaleSummary = { protocol: 'fake', model: 'Acaia Pearl', curve: [0, 40, 80], perStep: [], finalWaterG: 160 };
  const snapshot = { ...context, sessionId: 'sd1-1', attemptId: 'attempt-1', revisionId: 'revision-1', actualElapsedMs: 245000, completionKind: 'userFinished', sourceEvents: { 'first-water': 0, 'extraction:complete': 245000 }, scaleSummary, createdAt: 1 };
  assert.equal(timingMemoryLearns('sd1'), false);
  assert.equal(timingMemoryLearns('v60'), true);
  const event = buildTimingEvent(snapshot);
  assert.ok(event, 'the brew is recorded');
  assert.equal(event.device, 'sd1');
  assert.equal(event.kalitaSize, null);
  assert.equal(event.v60Variant, null);
  assert.equal(event.actualElapsedMs, 245000);
  assert.equal(event.attemptId, 'attempt-1');
  assert.equal(event.scaleSummary.finalWaterG, 160);
  assert.equal(selectTimingMemory([event], context), null, 'no "last brew" learning for the SD1');
  assert.equal(selectTimingMemory([event], { ...context, device: 'v60', v60Variant: 'classic' }), null, 'never filed under V60');
  const [brew] = projectBrewEvidence([{ id: 'attempt-1', coffeeId: 'bean-1', revisionId: 'revision-1', status: 'completed', snapshot: sd1 }], [event]);
  assert.equal(brew.actualElapsedMs, 245000, 'Ruphus sees the measured SD1 brew');
  assert.deepEqual(attemptCompletionCommand('bean-1', snapshot), {
    actionId: 'complete_attempt-1', mode: 'complete_attempt', coffeeId: 'bean-1', slotKey: 'sd1_hot', attemptId: 'attempt-1', expectedRevisionId: 'revision-1',
  });
  assert.equal(attemptCompletionCommand('bean-1', { ...snapshot, completionKind: 'skipped' }), null);
  assert.equal(attemptCompletionCommand('bean-1', { device: 'kalita', mode: 'iced', attemptId: 'a2' }).slotKey, 'kalita_iced');
});

test('recipe preview routes the SD1 as the SD1, never as a V60', () => {
  assert.equal(routeFor(sd1), 'sd1-hot');
  assert.equal(routeFor({ device: 'sd1', mode: 'iced', isIced: true }), null);
  assert.equal(validateRecipePreview(sd1, { dose: 15 }).valid, true);
  assert.equal(validateRecipePreview(sd1, { dose: 30 }).valid, false);
  const { sourceProjection: _projection, ...bare } = sd1;
  assert.ok(validateRecipePreview({ ...bare, steps: [] }, { dose: 10 }).errors.includes('sd1-source-projection-required'));
});

test('the SD1 is a manual brewer with its own name, slot and card route', () => {
  assert.equal(isManualBrewMethod('sd1'), true);
  assert.equal(getBrewMethod('sd1').label, 'Suprima SD1 Recipe');
  assert.equal(getBrewMethod('sd1').grindLabel({ handBrewRecipes: { sd1 }, handBrewRecipe: { grindSize: { setting: '3', description: 'V60 grind' } } }, { grinder: 'fellow-ode-gen2' }).includes('V60 grind'), false);
  assert.equal(getBrewMethod('sd1').grindLabel({}, { grinder: 'fellow-ode-gen2' }), null);
  assert.equal(recipeCardBrewMethod('Suprima SD1, four pours', 'aiden'), 'sd1');
  assert.equal(recipeCardBrewMethod('SD-1 recipe', 'aiden'), 'sd1');
  assert.equal(slotForRecipe(sd1), 'sd1_hot');
  assert.equal(slotForRecipe({ device: 'chemex' }), null);
  assert.equal(keepsFlatRecipe(sd1), false);
  assert.equal(keepsFlatRecipe({ device: 'v60' }), true);
  assert.equal(normalizeTastingMethod('sd1'), 'sd1_hot');
  const olderV60 = { device: 'v60', title: 'V60', generatedAt: '2026-12-01T08:00:00Z' };
  const newerSd1 = { ...sd1, generatedAt: '2026-12-09T08:00:00Z' };
  assert.equal(latestHandBrewRecipe({ handBrewRecipe: olderV60, handBrewRecipes: { v60: olderV60, sd1: newerSd1 } }), newerSd1, 'a newer SD1 recipe is the latest hand brew');
  assert.equal(latestHandBrewRecipe({ handBrewRecipe: { ...olderV60, generatedAt: '2026-12-10T08:00:00Z' }, handBrewRecipes: { sd1: newerSd1 } }).device, 'v60');
  assert.equal(latestHandBrewRecipe({ handBrewRecipes: { sd1: newerSd1 } }), newerSd1);
  assert.equal(latestHandBrewRecipe({}), null);
  assert.equal(resolveTastingLaunchMethod({ slotKey: 'sd1_hot' }), 'sd1_hot');
  assert.equal(resolveTastingLaunchMethod({ method: 'sd1', mode: 'hot' }), 'sd1_hot');
  assert.equal(resolveTastingLaunchMethod({ method: 'sd1', mode: 'iced' }), null);
  assert.equal(resolveTastingLaunchMethod({ method: 'kalita', mode: 'iced' }), 'kalita_iced');
});
