import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { generateManualSourceTechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';
import { generateV60Recipe, generateV60RecipeForTechnique } from '../src/lib/v60Adapter.js';
import { buildSourceContextHash } from '../src/lib/sourceInsights.js';
import { generateKalitaRecipe } from '../src/lib/kalitaAdapter.js';
import { generateKalitaHotForBean } from '../src/lib/kalitaGeneration.js';
import { buildManualSourceGrindEnvelope } from '../src/lib/manualSourceProjection.js';
import { normalizeRecipeEvidence } from '../src/lib/recipeEvidence.js';
import { buildExtractionIntent } from '../src/lib/extractionIntent.js';
import { generateSd1Recipe } from '../src/lib/sd1Generation.js';
import { createMemoryCommandStore } from '../api/_lib/ruphusCommandService.js';

// 2026-12-25: Tal set a V60 to 10 g and the sheet stayed on "Waiting for this
// recipe to sync". A dose change queued behind one still saving named the old
// revision, the server refused it, and the sheet hid the error.

const root = fileURLToPath(new URL('../', import.meta.url));
const BEAN_ID = 'bean-placeholder-001';

// The real data hook, brew hook and sheet. Only Firestore, sign-in and the
// network are replaced; recipe commands reach the real command code.
const entry = `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import { useAppData } from './src/hooks/useAppData.js';
  import { useHandBrew } from './src/hooks/useHandBrew.js';
  import { HandBrewModal } from './src/components/HandBrewModal.jsx';
  import { InventoryTab } from './src/tabs/InventoryTab.jsx';
  function App() {
    const { beans, updateBean, refetch } = useAppData('user-1');
    const h = useHandBrew(updateBean, async () => {});
    const bean = beans.find((item) => item.id === h.handBrewBean?.id) || h.handBrewBean;
    window.__refetch = refetch;
    window.__brew = (device) => h.handleBrewHandBrew(beans[0], null, false, device);
    window.__close = h.closeHandBrewModal;
    window.__minus = () => window.__dose(h.userCoffeeGrams - 1);
    window.__sourceDose = h.handleSourceCoffeeGramsChange;
    window.__dose = (grams) => (h.handBrewRecipe.sourceProjection ? h.handleSourceCoffeeGramsChange : h.handleCoffeeGramsChange)(grams);
    window.__update = (fields) => updateBean(beans[0].id, fields);
    window.__state = { beans: beans.length, shown: h.handBrewRecipe?.coffeeGrams, technique: h.handBrewRecipe?.technique, steps: h.handBrewRecipe?.steps, iced: h.handBrewIcedRecipe?.technique, icedError: h.handBrewIcedError, loading: h.handBrewLoading };
    window.__retryIced = h.onRetryIced;
    window.__regenerate = h.onRegenerate;
    return <HandBrewModal open={h.handBrewModal} onClose={h.closeHandBrewModal} recipe={h.handBrewRecipe} bean={bean}
      loading={h.handBrewLoading} error={h.handBrewError} errorCount={h.handBrewErrorCount} icedRecipe={h.handBrewIcedRecipe} icedLoading={h.handBrewIcedLoading} icedError={h.handBrewIcedError} onRetry={h.onRetry} onRetrySave={h.onRetrySave}
      userCoffeeGrams={h.userCoffeeGrams} onCoffeeGramsChange={h.handleCoffeeGramsChange}
      onRegenerate={h.onRegenerate} onRetryIced={h.onRetryIced} onOpenSavedIced={h.onOpenSavedIced} onKalitaSizeChange={h.handleKalitaSizeChange} onV60VariantChange={h.handleV60VariantChange} onSourceCoffeeGramsChange={h.handleSourceCoffeeGramsChange} onOpenRuphus={() => {}} />;
  }
  function Inventory() {
    const { beans, updateBean } = useAppData('user-1');
    window.__state = { beans: beans.length };
    return <InventoryTab uid="user-1" beans={beans} tastings={[]} updateBean={updateBean} saveHandBrewTiming={async () => {}} getBeanById={(id) => beans.find((bean) => bean.id === id)} />;
  }
  createRoot(document.getElementById('root')).render(location.hash.includes('inventory') ? <Inventory /> : <App />);`;
const mocks = {
  'firebase/firestore': `const none = () => ({});
    const docs = (rows) => ({ docs: rows.map((row) => ({ id: row.id, data: () => row })) });
    const read = async (path) => docs(await (await fetch('/docs?' + path)).json());
    export const collection = (db, ...path) => path.join('/');
    export const getDocsFromServer = read;
    export const onSnapshot = (path, next) => { const push = async () => next(await read(path)); (window.__push ||= []).push(push); push(); return () => {}; };
    export const updateDoc = async () => { if (window.__writesFail) throw new Error('Refused'); };
    export { none as doc, none as getDocs, none as setDoc, none as deleteDoc, none as writeBatch, none as serverTimestamp,
      none as query, none as where, none as getDoc, none as getDocFromServer, none as deleteField, none as runTransaction };`,
  'firebase/auth': 'export const getAuth = () => ({ currentUser: { uid: "user-1", getIdToken: async () => "placeholder" } });',
  '@capacitor/core': 'export const Capacitor = { isNativePlatform: () => location.search === "?native", getPlatform: () => "web", isPluginAvailable: () => false }; export const registerPlugin = () => ({}); export class WebPlugin {} export const buildRequestInit = () => ({}); export class CapacitorException extends Error {}',
  'firebase.js': 'export const db = {};',
  'storage.js': 'export const deleteBeanPhoto = async () => {}; export const uploadOriginalPhoto = async () => null;',
  'offlineCache.js': 'export const cacheRead = async () => null; export const cacheWrite = async () => {};',
  'apiBase.js': 'export const API_BASE = ""; export const RUPHUS_API_BASE = ""; export const ruphusApiUrl = (path) => path;',
  'useUserProfile.jsx': `const preferences = { brewMethod: new URLSearchParams(location.hash.slice(1)).get('brewer') || 'v60', grinder: 'fellow-ode-gen2', v60Variant: new URLSearchParams(location.hash.slice(1)).get('variant') || 'classic' };
    export const usePreferences = () => ({ preferences, updatePreferences: async () => {} });`,
  'AuthContext.jsx': 'export const useAuthContext = () => ({ user: { uid: "user-1" } });',
  'usePaywall.jsx': 'export const usePaywall = () => ({ hasPro: !window.__limited, requirePlan: async () => { window.__checkedPlan = true; return !window.__limited; } });',
  'SubscriptionContext.jsx': 'export const useSubscription = () => ({ hasPro: true, hasUltra: true, planKnown: true });',
  'beanResearch.js': 'export const researchBean = async () => null; export const buildBeanDescription = () => "";',
};

async function compile() {
  const result = await build({
    stdin: { contents: entry, resolveDir: root, loader: 'jsx' },
    bundle: true, write: false, format: 'iife', jsx: 'automatic', loader: { '.png': 'empty', '.mp4': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{ name: 'mock-boundaries', setup(builder) {
      builder.onResolve({ filter: /^(firebase\/(firestore|auth)|@capacitor\/core)$/ }, (args) => ({ path: args.path, namespace: 'mock' }));
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({ contents: mocks[args.path], loader: 'js' }));
      builder.onLoad({ filter: /\.jsx?$/ }, (args) => {
        const name = args.path.split('/').at(-1);
        return args.path.startsWith(`${root}src/`) && Object.hasOwn(mocks, name) ? { contents: mocks[name], loader: 'js' } : undefined;
      });
    } }],
  });
  return result.outputFiles[0].text;
}

function startServer(script) {
  const store = createMemoryCommandStore({ uid: 'user-1' });
  store.seedBean(BEAN_ID, { name: 'Test bean', roaster: 'Placeholder', process: 'Washed', roastLevel: 'Light', beanResearch: { roastLevel: 'light' } });
  const control = { store, saves: [], waiting: [], hold: false, refuse: false, loseReply: false, holdReads: false, reads: [] };
  const held = (list) => new Promise((resolve) => { list.push(resolve); });
  control.release = (list) => list.splice(0).forEach((resolve) => resolve());
  const server = createServer(async (req, res) => {
    if (req.url.startsWith('/docs')) {
      const rows = req.url.endsWith('beans') ? store.snapshot().beans : [];
      if (control.holdReads) await held(control.reads);
      res.end(JSON.stringify(rows));
    } else if (req.url === '/api/recipe-command') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const command = JSON.parse(body);
      delete command.clientVersion; delete command.commandCapabilities;
      if (control.hold) await held(control.waiting);
      try {
        if (control.refuse) throw Object.assign(new Error('Refused'), { code: 'entitlement_check_unavailable' });
        const result = store.execute(command);
        if (control.loseReply) throw Object.assign(new Error('Reply lost'), { code: 'reply_lost' });
        control.saves.push(`${command.slotKey} ${command.recipe?.coffeeGrams ?? command.dose}g ok`);
        res.end(JSON.stringify(result));
      } catch (error) {
        control.saves.push(`${command.slotKey} ${command.recipe?.coffeeGrams ?? command.dose}g ${error.code}`);
        res.statusCode = 409;
        res.end(JSON.stringify({ error: error.code, message: error.message }));
      }
    } else {
      res.setHeader('Content-Type', req.url === '/app.js' ? 'text/javascript' : 'text/html');
      res.end(req.url === '/app.js' ? script : '<!doctype html><div id="root"></div><script src="/app.js"></script>');
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ control, server, url: `http://127.0.0.1:${server.address().port}` })));
}

const until = async (check, label) => {
  const end = Date.now() + 8000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

test('recipe saves', async (t) => {
  const script = await compile();
  const browser = await chromium.launch({ headless: true });
  const open = async (sub, { platform = 'native', device = 'v60', variant = 'classic' } = {}) => {
    const { control, server, url } = await startServer(script);
    sub.after(() => { server.closeAllConnections(); server.close(); });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(8000);
    await page.goto(`${url}/?${platform}#variant=${variant}`);
    await page.waitForFunction(() => window.__state?.beans === 1);
    const saved = () => {
      const stored = control.store.getBean(BEAN_ID).handBrewRecipes?.[device];
      return stored?.sourceProjection ? stored.userCoffeeGrams : stored?.coffeeGrams;
    };
    const ask = page.getByRole('button', { name: 'Ask Ruphus about this recipe' });
    const push = () => page.evaluate(() => Promise.all((window.__push || []).map((send) => send())));
    // Save a first recipe and reopen it, so there is a revision to build on.
    await page.evaluate((name) => { void window.__brew(name); }, device);
    await until(() => saved() && page.evaluate(() => !window.__state.loading), 'first save');
    await push();
    await page.evaluate(() => window.__close());
    await page.evaluate((name) => { void window.__brew(name); }, device);
    await ask.waitFor();
    control.saves.length = 0;
    const minus = () => page.evaluate(() => window.__minus());
    const shown = () => page.evaluate(() => window.__state.shown);
    return { page, control, saved, ask, push, minus, shown };
  };

  await t.test('Kasuya Open Bloom is a choice on the Switch, with a way back, and never on a classic V60', async (sub) => {
    const classic = await open(sub);
    assert.equal(await classic.page.getByRole('button', { name: /Kasuya Open Bloom/ }).count(), 0);
    const { page, control } = await open(sub, { variant: 'switch' });
    const recipe = () => control.store.getBean(BEAN_ID).handBrewRecipes.v60;
    assert.equal(recipe().technique, 'kasuya-new-hybrid-2025', 'the default stays the closed-bloom hybrid');
    const dose = recipe().coffeeGrams;
    await page.getByRole('button', { name: /Use Kasuya Open Bloom/ }).click();
    await until(() => recipe().sourceId === 'kasuya-switch-open-bloom-15', 'open bloom saved');
    assert.equal(recipe().coffeeGrams, dose);
    await page.getByText(/Tetsu Kasuya’s own 15g recipe/).first().waitFor();
    assert.equal(await page.getByRole('button', { name: /Use Kasuya Open Bloom/ }).count(), 0);
    // The rows slide in 40 ms apart. Measure the settled layout, including the last row.
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => {
      const rows = Array.from(document.querySelectorAll('[data-step-body]'));
      return rows.length === 5 && rows.every(body => {
        const transform = getComputedStyle(body.parentElement.parentElement).transform;
        return transform === 'none' || new DOMMatrixReadOnly(transform).isIdentity;
      });
    });
    if (process.env.SHEET_SHOTS) await page.screenshot({ path: `${process.env.SHEET_SHOTS}/open-bloom-sheet.png`, fullPage: true });
    const edges = await page.locator('[data-step-body]').evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().left)));
    assert.equal(edges.length, 5);
    assert.equal(new Set(edges).size, 1, `step text lines up: ${edges}`);
    await page.getByRole('button', { name: /Use Kasuya Hybrid/ }).click();
    await until(() => recipe().technique === 'kasuya-new-hybrid-2025', 'back to the default');
    assert.equal(recipe().sourceProjection, undefined);
  });

  const cases = [
    { platform: 'native', device: 'v60' },
    { platform: 'web', device: 'v60' },
    { platform: 'native', device: 'v60', variant: 'switch' },
    { platform: 'native', device: 'kalita' },
  ];
  try {
    await Promise.all(cases.map((options) => t.test(`a dose changed while the last one is saving is saved too (${Object.values(options).join(' ')})`, async (sub) => {
      const { control, saved, ask, push, minus, shown } = await open(sub, options);
      const start = await shown();
      control.hold = true;
      await minus();
      await until(() => control.waiting.length === 1, 'first dose reaches the server');
      await minus();
      await until(async () => await shown() === start - 2, 'second dose on screen');
      control.hold = false;
      control.release(control.waiting);
      await until(() => control.saves.some((line) => line.includes(`_hot ${start - 2}g`)), 'second dose reaches the server');
      assert.deepEqual(control.saves.filter((line) => !line.endsWith(' ok')), []);
      assert.equal(saved(), start - 2);
      await until(async () => { await push(); return ask.isVisible(); }, 'the sheet sees the save');
    })));

    await t.test('a refresh that started before the save does not hide it', async (sub) => {
      const { page, control, saved, ask, minus, shown } = await open(sub);
      const start = await shown();
      control.holdReads = true;
      await page.evaluate(() => { void window.__refetch(); });
      await until(() => control.reads.length === 2, 'older refresh under way');
      control.holdReads = false;
      await minus();
      await until(() => control.saves.length === 2, 'dose saved');
      control.release(control.reads);
      await ask.waitFor({ timeout: 8000 });
      assert.equal(saved(), start - 1);
    });

    await t.test('a failed save says so, and trying again saves the recipe on screen', async (sub) => {
      const { page, control, saved, ask, minus, shown } = await open(sub);
      const start = await shown();
      control.refuse = true;
      await minus();
      const alert = page.getByRole('alert');
      await alert.waitFor();
      assert.match(await alert.innerText(), /This recipe is not saved yet\. You can still brew it\./);
      assert.equal(await page.getByText('Waiting for this recipe to sync').count(), 0);
      assert.equal(saved(), start);
      control.refuse = false;
      await page.getByRole('button', { name: 'Try saving again' }).click();
      await ask.waitFor();
      assert.equal(await alert.count(), 0);
      assert.equal(saved(), start - 1);
    });

    await t.test('a failed SD1 save says so too', async (sub) => {
      const { page, control, shown } = await open(sub);
      await page.evaluate(() => window.__close());
      control.refuse = true;
      await page.evaluate(() => { void window.__brew('sd1'); });
      const retry = page.getByRole('button', { name: 'Try saving again' });
      await retry.waitFor();
      control.refuse = false;
      await retry.click();
      const saved = () => control.store.getBean(BEAN_ID).handBrewRecipes.sd1;
      await until(saved, 'SD1 recipe saved');
      await retry.waitFor({ state: 'detached' });
      // A failed dose change says so while the sheet is open.
      const dose = await shown() + 1;
      control.refuse = true;
      await page.evaluate((grams) => window.__sourceDose(grams), dose);
      await retry.waitFor();
      assert.notEqual(saved().userCoffeeGrams, dose);
      control.refuse = false;
      await retry.click();
      await until(() => saved().userCoffeeGrams === dose, 'SD1 dose saved');
      await retry.waitFor({ state: 'detached' });
    });

    await t.test('a saved SD1 recipe opened from Inventory can change its dose', async (sub) => {
      const { control, server, url } = await startServer(script);
      sub.after(() => { server.closeAllConnections(); server.close(); });
      const sd1 = { ...generateSd1Recipe({ dose: 15, grinder: 'fellow-ode-gen2' }), userCoffeeGrams: 15, generatedAt: '2026-12-01T00:00:00.000Z', grinder: 'fellow-ode-gen2' };
      control.store.seedBean(BEAN_ID, { ...control.store.getBean(BEAN_ID), status: 'SEALED', handBrewRecipes: { sd1 } });
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(8000);
      await page.goto(`${url}/?web#view=inventory&brewer=sd1`);
      const open = () => page.getByRole('button', { name: 'Brew', exact: true }).click();
      await open();
      await page.getByRole('button', { name: 'Increase coffee dose' }).click();
      await until(() => control.store.getBean(BEAN_ID).handBrewRecipes.sd1.userCoffeeGrams === 16, 'dose saved');
      await page.evaluate(() => Promise.all(window.__push.map((send) => send())));
      await page.getByRole('button', { name: 'Close' }).click();
      await open();
      await page.getByText('16g', { exact: true }).first().waitFor();
    });

    // A dose change makes no new revision, so going back to an earlier dose
    // looked like the first save sent again and the server skipped it.
    const grinder = 'fellow-ode-gen2';
    const shop = (sourceId, configuration) => ({ ...generateManualSourceTechniqueOption(sourceId, {}, { mode: 'hot', dose: 15, grinder, ...configuration }).recipe, grinder });
    // The last brewed recipe is a V60 one, whichever brewer's dose changes.
    const v60 = { ...generateV60Recipe({}, { dose: 20 }), userCoffeeGrams: 20 };
    const brewers = {
      'V60': { device: 'v60' },
      'V60 Switch': { device: 'v60', variant: 'switch' },
      'Kalita': { device: 'kalita' },
      'SD1': { device: 'sd1', recipe: { ...generateSd1Recipe({ dose: 15, grinder }), grinder } },
      'Glitch on Kalita': { device: 'kalita', recipe: shop('glitch-origami-wave-155-2026', { device: 'kalita', variant: 'wave', size: '155', filter: 'wave-155' }) },
      'Leaves on Kalita': { device: 'kalita', recipe: shop('leaves-pinn-wave-155-guide', { device: 'kalita', variant: 'wave', size: '155', filter: 'wave-155' }) },
      'Tokyo Switch': { device: 'v60', recipe: shop('japan-switch-03-hybrid', { device: 'v60', variant: 'switch', size: '03' }) },
    };
    await Promise.all(Object.entries(brewers).map(([name, { device, variant = 'classic', recipe }]) => t.test(`going back to an earlier dose is saved, also after a relaunch (${name})`, async (sub) => {
      const { control, server, url } = await startServer(script);
      sub.after(() => { server.closeAllConnections(); server.close(); });
      if (recipe) control.store.seedBean(BEAN_ID, { ...control.store.getBean(BEAN_ID), handBrewRecipe: v60, handBrewRecipes: { v60, [device]: { ...recipe, userCoffeeGrams: 15 } } });
      const saved = () => { const it = control.store.getBean(BEAN_ID).handBrewRecipes?.[device]; return it?.userCoffeeGrams ?? it?.coffeeGrams; };
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      for (const doses of [[16, 15, 16, 15], [16, 15]]) {
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        await page.goto(`${url}/?native#variant=${variant}`);
        await page.waitForFunction(() => window.__state?.beans === 1);
        await page.evaluate((key) => { void window.__brew(key); }, device);
        await page.waitForFunction(() => window.__state.shown > 0 && !window.__state.loading);
        await until(() => saved() > 0, 'first recipe saved');
        for (const dose of doses) {
          await page.evaluate((grams) => window.__dose(grams), dose);
          await until(() => saved() === dose, `${dose}g saved, still ${saved()}g`);
        }
        await page.close();
      }
      await context.close();
      if (recipe && device !== 'v60') assert.deepEqual(control.store.getBean(BEAN_ID).handBrewRecipes.v60, v60, 'the V60 recipe keeps its own dose');
    })));

    // The words are the same each time, so the second failure stayed out of view.
    const slotless = Object.fromEntries(['chemex', 'aeropress', 'french-press'].map((device) => [device, { device, recipe: { device, title: 'Test recipe', coffeeGrams: 20, waterGrams: 320, waterTemp: 94, grindSize: '6.5', grinder, steps: v60.steps } }]));
    const everyBrewer = { ...brewers, ...slotless, 'Iced V60': { device: 'v60', iced: true }, 'Iced Kalita': { device: 'kalita', iced: true } };
    await t.test('every failed dose change shows its message (all brewers)', async (sub) => {
      for (const names of [Object.keys(everyBrewer).slice(0, 6), Object.keys(everyBrewer).slice(6)]) await Promise.all(names.map((name) => sub.test(name, async (each) => {
        const { device, variant = 'classic', recipe, iced } = everyBrewer[name];
        const { control, server, url } = await startServer(script);
        each.after(() => { server.closeAllConnections(); server.close(); });
        if (recipe) control.store.seedBean(BEAN_ID, { ...control.store.getBean(BEAN_ID), handBrewRecipes: { [device]: { ...recipe, userCoffeeGrams: 15 } } });
        const page = await browser.newPage({ viewport: { width: 375, height: 667 } });
        page.setDefaultTimeout(8000);
        await page.goto(`${url}/?native#variant=${variant}`);
        await page.waitForFunction(() => window.__state?.beans === 1);
        await page.evaluate((key) => { void window.__brew(key); }, device);
        await page.waitForFunction(() => window.__state.shown > 0 && !window.__state.loading);
        if (iced) await page.getByRole('button', { name: /iced|flash brew/i }).first().click();
        // Offline a save fails at once, before React draws the cleared message.
        await page.evaluate(() => {
          window.__writesFail = true;
          window.fetch = async () => { throw new TypeError('Load failed'); };
        });
        const alert = page.getByRole('alert').filter({ hasText: 'This recipe is not saved yet' });
        const place = () => alert.evaluate((element) => {
          let area = element.parentElement;
          while (!/auto|scroll/.test(getComputedStyle(area).overflowY)) area = area.parentElement;
          const [box, frame] = [element.getBoundingClientRect(), area.getBoundingClientRect()];
          return { seen: box.top >= frame.top && box.bottom <= frame.bottom, top: area.scrollTop };
        }).catch(() => ({}));
        for (const dose of [16, 17]) {
          if (dose === 17) {
            await alert.evaluate((element) => {
              let area = element.parentElement;
              while (!/auto|scroll/.test(getComputedStyle(area).overflowY)) area = area.parentElement;
              area.scrollTop = area.scrollHeight;
            });
            assert.equal((await place()).seen, false, 'scrolled away from the message');
          }
          await page.evaluate((grams) => window.__dose(grams), dose);
          await until(async () => (await place()).seen, `message in view after ${dose}g`);
        }
        await page.close();
      })));
    });

    // 2026-12-25: a dose change swapped the card Tal picked for the app's own.
    const seedOpen = async (sub, device, fields, { limited = false } = {}) => {
      const { control, server, url } = await startServer(script);
      sub.after(() => { server.closeAllConnections(); server.close(); });
      const bean = control.store.getBean(BEAN_ID);
      const sourceContextHash = buildSourceContextHash({ id: BEAN_ID, ...bean });
      control.store.seedBean(BEAN_ID, { ...bean, ...fields(sourceContextHash, bean) });
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(8000);
      if (limited) await page.addInitScript(() => { window.__limited = true; });
      const launch = async () => {
        await page.goto(`${url}/?native`);
        await page.waitForFunction(() => window.__state?.beans === 1);
        await page.evaluate((key) => { void window.__brew(key); }, device);
        await page.waitForFunction(() => window.__state.shown > 0 && !window.__state.loading);
      };
      await launch();
      const saved = () => control.store.getBean(BEAN_ID);
      const state = () => page.evaluate(() => window.__state);
      const dose = async (grams) => {
        await page.evaluate((next) => window.__dose(next), grams);
        await until(() => saved().handBrewRecipes[device].coffeeGrams === grams, `${grams}g saved`);
      };
      return { page, saved, state, dose, launch };
    };
    await Promise.all(['glitch-card', 'mameya-card-five', 'mameya-card-six', 'hoffmann-small-pulses'].map((technique) => t.test(`a picked card stays put when the dose changes, and after a relaunch (${technique})`, async (sub) => {
      const card = generateV60RecipeForTechnique(technique, {}, { dose: technique.startsWith('mameya') ? 14 : 15, grinder });
      const { page, saved, state, dose, launch } = await seedOpen(sub, 'v60', (sourceContextHash) => {
        const recipe = { ...card, grinder, sourceContextHash, userCoffeeGrams: card.coffeeGrams };
        return { handBrewRecipe: recipe, handBrewRecipes: { v60: recipe } };
      });
      assert.equal((await state()).technique, technique);
      for (const grams of [16, 12, 20]) {
        await dose(grams);
        assert.equal(saved().handBrewRecipes.v60.technique, technique, `${grams}g saved`);
        assert.deepEqual((await state()).steps, saved().handBrewRecipes.v60.steps, `${grams}g on screen`);
        const estimate = technique !== 'hoffmann-small-pulses' && !(grams === 12 && technique !== 'mameya-card-five');
        assert.equal(await page.getByText(`our estimate for ${grams}g`).count(), estimate ? 1 : 0, `${grams}g estimate`);
        const before = saved().handBrewRecipes.v60;
        await launch();
        assert.equal((await state()).technique, technique, `${grams}g reopened`);
        assert.deepEqual(saved().handBrewRecipes.v60, before, 'reopening rebuilds nothing');
      }
      await dose(card.coffeeGrams);
      assert.deepEqual(saved().handBrewRecipes.v60.steps, card.steps, 'back to the card');
      // Regenerate is still the way back to the app's own choice.
      await page.evaluate(() => { void window.__regenerate(); });
      await until(() => !saved().handBrewRecipes.v60.reasonCodes.includes('EXPLICIT_TECHNIQUE_SELECTION'), 'regenerated');
    })));

    await t.test('GLITCH keeps the prior Wave until upgrade, then saves both dose schedules and the new size', async (sub) => {
      const prior = shop('glitch-origami-wave-155-2026', { device: 'kalita', size: '155', dose: 20, sourceRevision: 1 });
      const { page, saved, launch } = await seedOpen(sub, 'kalita', () => ({
        roaster: 'GLITCH COFFEE & ROASTERS', handBrewRecipe: prior, handBrewRecipes: { kalita: prior },
      }));
      const card = () => saved().handBrewRecipes.kalita;
      const upgrade = page.getByRole('button', { name: 'Use updated GLITCH Wave recipe' });
      await upgrade.waitFor();
      assert.equal(card().sourceRevision, 1);
      assert.equal(await page.getByText(/gaps between them/).count(), 0);
      await upgrade.click();
      await until(() => card().sourceRevision === 2, 'updated Wave card saved');
      await page.getByText(/gaps between them/).waitFor();
      assert.equal(card().kalitaSize, '155');
      assert.equal(card().coffeeGrams, 20);
      assert.equal(await upgrade.count(), 0);
      for (const grams of [15, 20]) {
        await page.evaluate((value) => window.__dose(value), grams);
        await until(() => card().userCoffeeGrams === grams, 'source dose saved');
        await launch();
        await page.getByText(grams + 'g', { exact: true }).waitFor();
        await page.getByText(grams === 15 ? /Lift the dripper off at 2:20–2:30/ : /gaps between them/).waitFor();
        assert.equal(card().sourceRevision, 2);
      }
      await page.getByRole('button', { name: 'Use Kalita Wave 185' }).click();
      await until(() => card().kalitaSize === '185', 'Wave 185 saved');
      await launch();
      await page.getByText(/gaps between them/).waitFor();
      assert.equal(card().sourceId, 'glitch-origami-wave-185-guide');
      await page.getByRole('button', { name: 'Use Kalita Wave 155' }).click();
      await until(() => card().kalitaSize === '155', 'back to Wave 155');
      assert.equal(card().coffeeGrams, 20, 'same dose on either Wave');
      await page.getByText(/gaps between them/).waitFor();
    });

    await t.test('a new GLITCH coffee starts with the four pours on Wave 185 and stays saved', async (sub) => {
      const { page, saved, launch } = await seedOpen(sub, 'kalita', () => ({ roaster: 'GLITCH COFFEE & ROASTERS' }));
      await until(() => saved().handBrewRecipes?.kalita?.sourceRevision === 2, 'first Wave card saved');
      await launch();
      assert.equal(saved().handBrewRecipes.kalita.sourceId, 'glitch-origami-wave-185-guide');
      await page.getByText('320g', { exact: true }).waitFor();
      await page.getByText(/gaps between them/).waitFor();
      await page.getByRole('button', { name: /iced|flash brew/i }).first().click();
      await page.getByRole('button', { name: 'Start Iced Brew' }).waitFor();
      await page.getByRole('button', { name: 'Decrease coffee dose' }).click();
      await until(() => saved().handBrewIcedRecipes.kalita.coffeeGrams === 19, 'iced recipe scaled independently');
      await page.getByRole('button', { name: 'Start Iced Brew' }).waitFor();
      await page.getByRole('button', { name: 'Back to hot recipe' }).click();
      await page.getByText('304g', { exact: true }).waitFor();
      await page.getByText(/gaps between them/).waitFor();
      await until(() => saved().handBrewRecipes.kalita.userCoffeeGrams === 19, 'hot source kept at the chosen dose');
    });

    await t.test('opening a cached light Wave needs no upgrade while Pro access is absent or pending', async (sub) => {
      const { page, saved } = await seedOpen(sub, 'kalita', (sourceContextHash, bean) => {
        const old = generateKalitaRecipe(buildExtractionIntent(bean, bean.beanResearch), { size: '185', dose: 20, grinder });
        const recipe = { ...old, sourceContextHash, userCoffeeGrams: 20, generatedAt: '2026-12-25T00:00:00.000Z', grinder };
        return { handBrewRecipes: { kalita: recipe } };
      }, { limited: true });
      await page.getByRole('button', { name: 'Start brew timer' }).waitFor();
      assert.ok(!await page.evaluate(() => window.__checkedPlan));
      assert.equal(saved().handBrewRecipes.kalita.generatedAt, '2026-12-25T00:00:00.000Z');
    });

    await t.test('opening a previous GLITCH 185 default updates its dial once and keeps the dose and pours', async sub => {
      let expected;
      const { saved, launch } = await seedOpen(sub, 'kalita', (sourceContextHash, bean) => {
        const evidence = normalizeRecipeEvidence(bean, bean.beanResearch);
        const intent = buildExtractionIntent(evidence);
        expected = generateKalitaHotForBean({ intent, evidence, configuration: { size: '185', dose: 20, grinder } });
        const prior = buildManualSourceGrindEnvelope({ ...expected.sourceLineage.grindAdaptation, baselineMicrons: 735, intent });
        const recipe = { ...expected, sourceContextHash, userCoffeeGrams: 20, generatedAt: '2026-12-25T00:00:00.000Z', grinder,
          grindSize: prior.grindSize, sourceLineage: { ...expected.sourceLineage, grindAdaptation: prior.grindAdaptation } };
        assert.notEqual(recipe.grindSize.setting, expected.grindSize.setting);
        return { handBrewRecipes: { kalita: recipe } };
      });
      const card = () => saved().handBrewRecipes.kalita;
      await until(() => card().grindSize.setting === expected.grindSize.setting, 'old Wave dial updated');
      assert.equal(card().userCoffeeGrams, 20);
      assert.deepEqual(card().sourceProjection.stages, expected.sourceProjection.stages);
      const revision = saved().activeRevisionIds.kalita_hot;
      await launch();
      assert.equal(card().grindSize.setting, expected.grindSize.setting);
      assert.equal(saved().activeRevisionIds.kalita_hot, revision);
    });

    await t.test('an untouched light Wave upgrades once, resizes in either direction and reopens at the chosen dose', async (sub) => {
      const { page, saved, launch } = await seedOpen(sub, 'kalita', (sourceContextHash, bean) => {
        const old = generateKalitaRecipe(buildExtractionIntent(bean, bean.beanResearch), { size: '185', dose: 20, grinder });
        const recipe = { ...old, sourceContextHash, userCoffeeGrams: 20, generatedAt: '2026-12-25T00:00:00.000Z', grinder };
        return { handBrewRecipes: { kalita: recipe } };
      });
      const card = () => saved().handBrewRecipes.kalita;
      await until(() => card()?.sourceId === 'glitch-origami-wave-185-guide', 'light roast migrated');
      const revision = saved().activeRevisionIds.kalita_hot;
      await page.getByText('320g', { exact: true }).waitFor();
      await page.getByText(/gaps between them/).waitFor();
      for (const dose of [15, 20, 15]) {
        await page.evaluate((grams) => window.__dose(grams), dose);
        await until(() => card().userCoffeeGrams === dose, 'serving dose saved');
        await launch();
        await page.getByText(`${dose * 16}g`, { exact: true }).waitFor();
        await page.getByText(dose === 15 ? /2:20.*2:30/ : /gaps between them/).first().waitFor();
        assert.equal(saved().activeRevisionIds.kalita_hot, revision);
      }
    });

    // Tal, 2026-12-25: a hot Kalita at 10g or 11g is drained by 2:00.
    await t.test('a saved 10g Kalita recipe opens with the new time, keeps its grind, and is not rebuilt', async (sub) => {
      const { page, saved, dose, launch } = await seedOpen(sub, 'kalita', (sourceContextHash) => {
        const generated = generateKalitaRecipe({}, { size: '185', dose: 10, grinder });
        const recipe = { ...generated, grinder, sourceContextHash, userCoffeeGrams: 10, generatedAt: '2026-12-25T00:00:00.000Z',
          grindSize: { ...generated.grindSize, setting: '5.2' }, totalBrewTime: '2:45', totalBrewTimeSeconds: 165, guideTargetSeconds: 165, tips: generated.tips.replace(/^.*?\. /, 'Aim for 2:20 to 3:05. ') };
        return { handBrewRecipe: recipe, handBrewRecipes: { kalita: recipe } };
      });
      assert.equal(saved().handBrewRecipes.kalita.generatedAt, '2026-12-25T00:00:00.000Z', 'not rebuilt');
      await page.getByText(/^Drained by 2:00/).waitFor();
      await page.getByText('This time is our estimate for 10g on a Wave 185. We found no published recipe for it.').waitFor();
      await page.getByText(/Aim to finish by 2:00 \(our estimate for 10g on a Wave 185\)/).waitFor();
      await page.getByText('5.2', { exact: false }).first().waitFor();
      await page.getByRole('button', { name: 'Use GLITCH Wave recipe' }).waitFor();
      assert.equal(await page.getByText(/2:45|3:05/).count(), 0);
      // Saved again, by a dose write that sends no recipe: the old time in the
      // stored copy does not come back on screen.
      await page.evaluate(() => window.__update({ 'handBrewRecipe.userCoffeeGrams': 10, 'handBrewRecipes.kalita.userCoffeeGrams': 10 }));
      assert.ok(saved().activeRevisionIds?.kalita_hot, 'saved again');
      await launch();
      await page.getByText(/^Drained by 2:00/).waitFor();
      assert.equal(await page.getByText(/2:45|3:05/).count(), 0);
      assert.equal(saved().handBrewRecipes.kalita.grindSize.setting, '5.2');
      if (process.env.SHEET_SHOTS) {
        await page.getByText(/^Drained by 2:00/).scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${process.env.SHEET_SHOTS}/kalita-10g-sheet.png` });
      }
      await dose(12);
      await page.getByText(/^Expected drawdown: 2:45/).waitFor();
      assert.equal(await page.getByText(/our estimate/).count(), 0);
      await dose(11);
      await page.getByText(/^Drained by 2:00/).waitFor();
      assert.equal(saved().handBrewRecipes.kalita.totalBrewTimeSeconds, 120, 'a rebuilt recipe stores the new time');
      assert.equal(saved().handBrewRecipes.kalita.kalitaSize, '185', 'a missing preference keeps the default brewer after resize');
      await page.getByText(/our estimate for 11g on a Wave 185\. /).waitFor();
      if (process.env.SHEET_SHOTS) await page.screenshot({ path: `${process.env.SHEET_SHOTS}/kalita-11g-sheet.png` });
      await page.getByRole('button', { name: 'Start brew timer' }).click();
      await page.getByText('Lift when the flow slows to drips · by 2:00').first().waitFor({ timeout: 12000 });
      if (process.env.SHEET_SHOTS) await page.screenshot({ path: `${process.env.SHEET_SHOTS}/kalita-11g-timer.png` });
    });

    await t.test('a saved iced card survives opening and resizing the light Wave until explicitly replaced', async (sub) => {
      const iced = { ...shop('yamatoya-wave-155-iced-2024', { device: 'kalita', mode: 'iced', size: '155', dose: 20 }) };
      const { page, saved, launch } = await seedOpen(sub, 'kalita', () => ({ handBrewIcedRecipes: { kalita: iced } }));
      await until(() => saved().handBrewRecipes?.kalita?.sourceRevision === 2, 'first light Wave card');
      await launch();
      await page.evaluate(() => window.__dose(15));
      await until(() => saved().handBrewRecipes.kalita.userCoffeeGrams === 15, 'new hot serving');
      await page.getByRole('button', { name: /Iced Kalita/i }).click();
      await page.getByText(/saved iced card.*20g/).waitFor();
      assert.deepEqual(saved().handBrewIcedRecipes.kalita, iced);
      await page.getByRole('button', { name: 'Open saved iced recipe' }).click();
      await page.getByText('20g', { exact: true }).first().waitFor();
      await page.getByText(/Wave 155 · Iced/i).waitFor();
      await page.getByRole('button', { name: 'Start brew timer' }).waitFor();
      assert.equal(saved().handBrewRecipes.kalita.userCoffeeGrams, 15);
      assert.deepEqual(saved().handBrewIcedRecipes.kalita, iced);
      await launch();
      await page.getByRole('button', { name: /Iced Kalita/i }).click();
      await page.getByRole('button', { name: 'Replace with app iced recipe' }).click();
      await until(() => saved().handBrewIcedRecipes.kalita.coffeeGrams === 15, 'iced recipe only replaced on request');
      assert.equal(saved().handBrewRecipes.kalita.sourceRevision, 2);
    });

    await t.test('a saved iced card survives opening and resizing the hot recipe', async (sub) => {
      const iced = { ...generateManualSourceTechniqueOption('yamatoya-wave-155-iced-2024', {}, { device: 'kalita', variant: 'wave', size: '155', mode: 'iced', grinder }).recipe, grinder };
      const { page, saved, state, dose, launch } = await seedOpen(sub, 'kalita', () => ({ roastLevel: 'Medium', handBrewIcedRecipes: { kalita: iced } }));
      await until(() => saved().handBrewRecipes?.kalita, 'first hot recipe');
      await launch();
      const card = saved().handBrewIcedRecipes.kalita;
      assert.equal(card.sourceId, 'yamatoya-wave-155-iced-2024');
      assert.match((await state()).icedError, /saved iced card.*20g/);
      await dose((await state()).shown + 1);
      assert.deepEqual(saved().handBrewIcedRecipes.kalita, card);
      await page.evaluate(() => { void window.__retryIced(); });
      await until(() => !saved().handBrewIcedRecipes.kalita.sourceProjection, 'replaced on request');
      await dose((await state()).shown + 1);
      assert.equal((await state()).icedError, null);
      // The iced half saves after the hot one.
      const { shown } = await state();
      await until(() => saved().handBrewIcedRecipes.kalita.coffeeGrams === shown, 'iced dose saved');
    });

    await t.test('an earlier Aiden grind is saved again too', async (sub) => {
      const { page, control, push } = await open(sub, { platform: 'web' });
      control.store.seedBean(BEAN_ID, { ...control.store.getBean(BEAN_ID), aidenRecipe: { method: 'aiden', device: 'aiden', mode: 'hot' } });
      await push();
      for (const singleServe of [5, 6, 5, 6, 5]) {
        await page.evaluate((aidenGrind) => window.__update({ aidenGrind }), { singleServe });
        assert.deepEqual(control.store.getBean(BEAN_ID).aidenGrind, { singleServe });
      }
    });

    await t.test('trying again after a lost reply does not save the dose twice', async (sub) => {
      const { page, control } = await open(sub);
      await page.evaluate(() => window.__close());
      await page.evaluate(() => { void window.__brew('sd1'); });
      const saved = () => control.store.getBean(BEAN_ID).handBrewRecipes.sd1?.userCoffeeGrams;
      await until(saved, 'SD1 recipe saved');
      const dose = saved() + 1;
      const actions = () => control.store.snapshot().actions.length;
      const before = actions();
      control.loseReply = true;
      await page.evaluate((grams) => window.__dose(grams), dose);
      const retry = page.getByRole('button', { name: 'Try saving again' });
      await retry.waitFor();
      assert.equal(saved(), dose);
      control.loseReply = false;
      control.saves.length = 0;
      await retry.click();
      await until(() => control.saves.length === 1, 'retry answered');
      await retry.waitFor({ state: 'detached' });
      assert.deepEqual([control.saves[0], actions()], [`sd1_hot ${dose}g ok`, before + 1]);
    });

    await t.test('trying again works when only the hot half was saved', async (sub) => {
      const { page, control, ask, minus } = await open(sub);
      control.hold = true;
      await minus();
      await until(() => control.waiting.length === 1, 'hot save');
      control.release(control.waiting);
      await until(() => control.waiting.length === 1, 'iced save');
      control.refuse = true;
      control.hold = false;
      control.release(control.waiting);
      await page.getByRole('alert').waitFor();
      control.refuse = false;
      const refused = control.saves.length;
      await page.getByRole('button', { name: 'Try saving again' }).click();
      await ask.waitFor();
      // The button is back once the hot half is saved; the iced half follows.
      await until(() => control.saves.length === refused + 2, 'both halves saved');
      assert.deepEqual(control.saves.slice(-2).map((line) => line.endsWith(' ok')), [true, true]);
    });
  } finally {
    await browser.close();
  }
});

test('every sheet lets a saved shop or SD1 recipe change its dose', () => {
  for (const file of ['tabs/RotationTab', 'tabs/InventoryTab', 'tabs/ChatTab', 'components/QuickRecipeFlow']) {
    const source = readFileSync(new URL(`../src/${file}.jsx`, import.meta.url), 'utf8');
    for (const sheet of source.split('<HandBrewModal').slice(1)) {
      assert.match(sheet.split('/>')[0], /onSourceCoffeeGramsChange=/, file);
    }
  }
});

test('every sheet that offers Ruphus gets the live bean and the save retry', () => {
  for (const tab of ['RotationTab', 'InventoryTab']) {
    const source = readFileSync(new URL(`../src/tabs/${tab}.jsx`, import.meta.url), 'utf8');
    const sheet = source.slice(source.indexOf('<HandBrewModal')).split('/>')[0];
    assert.match(sheet, /bean=\{currentBrewBean\}/, tab);
    assert.match(sheet, /onRetrySave=\{handBrew\.onRetrySave\}/, tab);
  }
});
