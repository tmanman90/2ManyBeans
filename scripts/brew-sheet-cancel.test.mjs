import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { recipeCardBrewMethod } from '../src/lib/brewMethods.js';

// 2026-12-09: Tal pressed Cancel while a recipe was still being made and the
// chat's "Brew this" button stayed greyed out ("Opening…") for good. The
// cancelled request bailed out before clearing its loading flag. And the
// button on a V60 recipe card had opened the Aiden, his default brewer.

const root = fileURLToPath(new URL('../', import.meta.url));
const never = 'new Promise(() => {})';

async function renderInBrowser(entry, mocks, run) {
  const compiled = await build({
    stdin: { contents: entry, resolveDir: root, loader: 'jsx' },
    bundle: true, write: false, format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'mock-boundaries', setup(builder) {
      builder.onLoad({ filter: /\.(?:js|jsx)$/ }, args => {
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
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await run(page);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

const shared = [
  ['SubscriptionContext.jsx', 'export const useSubscription = () => ({ hasPro: true, hasUltra: true });'],
  ['usePaywall.jsx', 'export const usePaywall = () => ({ openPaywall: () => {} });'],
  ['recipeCommands.js', 'export const executeRecipeCommand = async () => ({});'],
  ['beanResearch.js', `export const researchBean = () => ${never}; export const buildBeanDescription = () => '';`],
];

const state = (page, key) => page.locator(`[data-${key}]`).innerText();

test('Cancel while an Aiden recipe is being made leaves the Brew button usable', async () => {
  const entry = `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { useAidenBrew } from './src/hooks/useAidenBrew.js';
    const bean = { id: 'bean-1', name: 'Glitch Ethiopia' };
    function App() {
      const aiden = useAidenBrew(() => Promise.resolve());
      return <><button onClick={() => aiden.handleBrewWithAiden(bean)}>Brew</button>
        <button onClick={aiden.closeAidenModal}>Cancel</button>
        <output data-open>{String(aiden.aidenModal)}</output>
        <output data-loading>{String(aiden.aidenLoading)}</output>
        <output data-phase>{String(aiden.aidenPhase)}</output></>;
    }
    createRoot(document.getElementById('root')).render(<App />);`;
  const mocks = new Map([...shared,
    ['aiden.js', `export const generateAidenRecipe = () => ${never}; export const pushToAiden = () => ${never}; export const prepareAidenAttempt = () => ${never};`],
    ['sourceInsights.js', 'export const buildSourceContextHash = () => "hash"; export const hasSourceInsights = () => false;'],
    ['aidenProfilePreview.js', 'export const aidenLinkMatchesProfile = () => false;'],
  ]);
  await renderInBrowser(entry, mocks, async (page) => {
    await page.getByRole('button', { name: 'Brew' }).click();
    await page.waitForFunction(() => document.querySelector('[data-loading]')?.textContent === 'true');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.waitForFunction(() => document.querySelector('[data-open]')?.textContent === 'false');
    assert.equal(await state(page, 'loading'), 'false');
    assert.equal(await state(page, 'phase'), 'null');
  });
});

test('Cancel while a pour-over recipe is being made leaves the Brew button usable', async () => {
  const entry = `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { useHandBrew } from './src/hooks/useHandBrew.js';
    const bean = { id: 'bean-1', name: 'Glitch Ethiopia' };
    function App() {
      const handBrew = useHandBrew(() => Promise.resolve(), () => Promise.resolve());
      return <><button onClick={() => handBrew.handleBrewHandBrew(bean, null, false, 'v60')}>Brew</button>
        <button onClick={handBrew.closeHandBrewModal}>Cancel</button>
        <output data-open>{String(handBrew.handBrewModal)}</output>
        <output data-loading>{String(handBrew.handBrewLoading)}</output>
        <output data-phase>{String(handBrew.handBrewPhase)}</output></>;
    }
    createRoot(document.getElementById('root')).render(<App />);`;
  const mocks = new Map([...shared,
    ['useUserProfile.jsx', 'export const usePreferences = () => ({ preferences: { brewMethod: "aiden", grinder: "fellow-ode-gen2" }, updatePreferences: async () => {} });'],
    ['v60Generation.js', `export const generateV60HotWithFallback = () => ${never}; export const generateV60IcedWithFallback = () => ${never}; export const v60DoseForRequest = (dose, fallback) => Number.isFinite(dose) ? dose : fallback; export const v60SwitchDoseForRequest = (dose, fallback) => Number.isFinite(dose) ? dose : fallback;`],
  ]);
  await renderInBrowser(entry, mocks, async (page) => {
    await page.getByRole('button', { name: 'Brew' }).click();
    await page.waitForFunction(() => document.querySelector('[data-loading]')?.textContent === 'true');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.waitForFunction(() => document.querySelector('[data-open]')?.textContent === 'false');
    assert.equal(await state(page, 'loading'), 'false');
    assert.equal(await state(page, 'phase'), 'null');
  });
});

test('a chat recipe card opens the brewer it was written for', async () => {
  assert.equal(recipeCardBrewMethod('Hario V60 02', 'aiden'), 'v60');
  assert.equal(recipeCardBrewMethod('V60 (pour-over)', 'aiden'), 'v60');
  assert.equal(recipeCardBrewMethod('Kalita Wave 155', 'aiden'), 'kalita');
  assert.equal(recipeCardBrewMethod('Origami with a Kalita Wave filter', 'aiden'), 'kalita');
  assert.equal(recipeCardBrewMethod('Fellow Aiden', 'v60'), 'aiden');
  assert.equal(recipeCardBrewMethod('Espresso', 'aiden'), 'espresso');
  assert.equal(recipeCardBrewMethod('Chemex', 'aiden'), 'chemex');
  assert.equal(recipeCardBrewMethod('AeroPress', 'aiden'), 'aeropress');
  assert.equal(recipeCardBrewMethod('French press', 'aiden'), 'french-press');
  assert.equal(recipeCardBrewMethod('Pour-over', 'aiden'), 'aiden', 'a card naming no known brewer keeps the default');
  assert.equal(recipeCardBrewMethod(undefined, 'kalita'), 'kalita');

  // The card hands its own recipe to the Brew handler, so the chat can route by it.
  const entry = `
    import React, { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { RecipeCard } from './src/components/chat/RecipeCard.jsx';
    const recipe = { title: 'Glitch Ethiopia V60', method: 'Hario V60 02', ratio: '1:16', temp: 92, grind: 'medium', steps: ['Pour'] };
    function App() {
      const [brewed, setBrewed] = useState('none');
      return <><RecipeCard recipe={recipe} brewBean={{ id: 'bean-1' }} onBrew={(bean, card) => setBrewed(bean.id + ':' + card.method)} />
        <output data-brewed>{brewed}</output></>;
    }
    createRoot(document.getElementById('root')).render(<App />);`;
  const mocks = new Map([['haptics.js', 'export const haptic = { light() {}, medium() {}, selection() {} };']]);
  await renderInBrowser(entry, mocks, async (page) => {
    await page.getByRole('button', { name: /Brew this/ }).click();
    await page.waitForFunction(() => document.querySelector('[data-brewed]')?.textContent !== 'none');
    assert.equal(await state(page, 'brewed'), 'bean-1:Hario V60 02');
  });
});
