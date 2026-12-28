import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createMemoryCommandStore } from '../api/_lib/ruphusCommandService.js';
import { generateV60Recipe } from '../src/lib/v60Adapter.js';
import { slotForRecipe, SLOTLESS_DEVICES } from '../src/lib/brewSlots.js';
import { BREW_DEVICES } from '../src/lib/brewMethods.js';

// Chemex, AeroPress and French press recipes have no recipe slot. The app sent
// them to the slot command anyway, the server refused every one, and the next
// launch wrote a new recipe and lost the dose (found 2026-12-25).

const root = fileURLToPath(new URL('../', import.meta.url));
const BEAN_ID = 'bean-placeholder-001';
const step = (time, action, waterTotal) => ({ time, action, waterTotal });
const written = {
  title: 'Placeholder', technique: 'standard', coffeeGrams: 30, waterGrams: 480, ratio: '1:16',
  grindSize: { setting: '7', description: 'Medium', microns: 800 }, waterTemp: { celsius: 96, fahrenheit: 205 },
  steps: [step('0:00', 'Add 30g coffee.', 0), step('0:10', 'Pour 60g water.', 60), step('1:00', 'Pour to 480g.', 480)],
  totalBrewTime: '3:00', tips: 'Placeholder.', reasoning: 'Placeholder.',
};

// The real data hook, brew hook and sheet. Only Firestore, sign-in and the
// network are replaced; recipe commands reach the real command code.
const entry = `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import { useAppData } from './src/hooks/useAppData.js';
  import { useHandBrew } from './src/hooks/useHandBrew.js';
  import { HandBrewModal } from './src/components/HandBrewModal.jsx';
  import { EditBeanModal } from './src/components/EditBeanModal.jsx';
  function App() {
    const { beans, updateBean } = useAppData('user-1');
    const h = useHandBrew(updateBean, async () => {});
    window.__brew = (device) => h.handleBrewHandBrew(beans[0], { cupStructureFamily: 'medium-washed' }, false, device);
    window.__state = { beans: beans.length, loading: h.handBrewLoading, error: h.handBrewError, open: h.handBrewModal };
    return <HandBrewModal open={h.handBrewModal} onClose={h.closeHandBrewModal} recipe={h.handBrewRecipe} bean={h.handBrewBean}
      deviceKey={h.handBrewRecipe?.device} loading={h.handBrewLoading} error={h.handBrewError} onRetry={h.onRetry} onRetrySave={h.onRetrySave}
      userCoffeeGrams={h.userCoffeeGrams} onCoffeeGramsChange={h.handleCoffeeGramsChange} onPersistDose={h.persistDose} />;
  }
  function Edit() {
    const { beans, updateBean, deleteBean } = useAppData('user-1');
    const [open, setOpen] = React.useState(true);
    window.__open = () => setOpen(true);
    return beans[0] ? <EditBeanModal open={open} onClose={() => setOpen(false)} bean={beans[0]} updateBean={updateBean} uid="user-1"
      isNewBean={['?new', '?discard'].includes(location.search)} deleteBean={location.search === '?new' ? async (id) => { window.__deleted = id; } : deleteBean} /> : null;
  }
  createRoot(document.getElementById('root')).render(['?edit', '?new', '?discard', '?web'].includes(location.search) ? <Edit /> : <App />);`;
const mocks = {
  'firebase/firestore': `const none = () => ({});
    const read = async (path) => ({ docs: (await (await fetch('/docs?' + path)).json()).map((row) => ({ id: row.id, data: () => row })) });
    export const collection = (db, ...path) => path.join('/');
    export const doc = (db, ...path) => path.at(-1);
    export const getDocs = read;
    export const getDocsFromServer = read;
    export const onSnapshot = (path, next) => { read(path).then(next); return () => {}; };
    // Without a connection Firestore neither accepts nor refuses a write.
    const answered = () => (navigator.onLine && !window.__noAnswer ? Promise.resolve() : new Promise(() => {}));
    export const writeBatch = () => ({ delete() {}, commit: answered });
    export const updateDoc = async (id, fields) => {
      await answered();
      const undefinedField = Object.keys(fields).find((key) => fields[key] === undefined);
      if (undefinedField) throw new Error('Firestore refuses undefined: ' + undefinedField);
      const { ok } = await fetch('/update', { method: 'POST', body: JSON.stringify(fields) });
      if (!ok) throw new Error('Refused');
    };
    export { none as setDoc, none as deleteDoc, none as serverTimestamp,
      none as query, none as where, none as getDoc, none as getDocFromServer, none as deleteField, none as runTransaction };`,
  'firebase/auth': 'export const getAuth = () => ({ currentUser: { uid: "user-1", getIdToken: async () => "placeholder" } });',
  '@capacitor/core': 'export const Capacitor = { isNativePlatform: () => location.search !== "?web", getPlatform: () => "web", isPluginAvailable: () => false }; export const registerPlugin = () => ({}); export class WebPlugin {} export const buildRequestInit = () => ({}); export class CapacitorException extends Error {}',
  'firebase.js': 'export const db = {};',
  'storage.js': 'export const deleteBeanPhoto = async () => {}; export const uploadOriginalPhoto = async () => null;',
  'offlineCache.js': 'export const cacheRead = async () => null; export const cacheWrite = async () => {};',
  'apiBase.js': 'export const API_BASE = ""; export const RUPHUS_API_BASE = ""; export const ruphusApiUrl = (path) => path;',
  'fetchWithRetry.js': `export const fetchWithRetry = async () => (await fetch('/api/openai', { method: 'POST' })).json();`,
  'useUserProfile.jsx': `const preferences = { brewMethod: 'v60', grinder: location.hash.slice(1) || 'fellow-ode-gen2' };
    export const usePreferences = () => ({ preferences, updatePreferences: async () => {} });`,
  'AuthContext.jsx': 'export const useAuthContext = () => ({ user: { uid: "user-1" } });',
  'usePaywall.jsx': 'export const usePaywall = () => ({ requirePlan: async () => true });',
  'SubscriptionContext.jsx': 'export const useSubscription = () => ({ hasPro: true, hasUltra: true, planKnown: true });',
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
  const v60 = { ...generateV60Recipe({}, { dose: 15 }), userCoffeeGrams: 15 };
  const store = createMemoryCommandStore({ uid: 'user-1' });
  store.seedBean(BEAN_ID, { name: 'Test bean', roaster: 'Placeholder', process: 'Washed', roastLevel: 'Medium', beanResearch: { cupStructureFamily: 'medium-washed' }, handBrewRecipes: { v60 }, handBrewRecipe: v60 });
  const log = { generated: 0, commands: [], refuse: false };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.url.startsWith('/docs')) {
      res.end(JSON.stringify(req.url.endsWith('beans') ? [store.getBean(BEAN_ID)] : []));
    } else if (req.url === '/update' && log.refuse) {
      res.statusCode = 503;
      res.end();
    } else if (req.url === '/update') {
      const bean = store.getBean(BEAN_ID);
      for (const [path, value] of Object.entries(JSON.parse(body))) {
        const keys = path.split('.');
        const last = keys.pop();
        keys.reduce((target, key) => (target[key] ||= {}), bean)[last] = value;
      }
      store.seedBean(BEAN_ID, bean);
      res.end('{}');
    } else if (req.url === '/api/recipe-command') {
      const { clientVersion: _version, commandCapabilities: _capabilities, ...command } = JSON.parse(body);
      log.commands.push(command.slotKey);
      try { res.end(JSON.stringify(store.execute(command))); } catch (error) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: error.code, message: error.message }));
      }
    } else if (req.url === '/api/openai') {
      log.generated += 1;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ text: JSON.stringify(written) }));
    } else {
      res.setHeader('Content-Type', req.url === '/app.js' ? 'text/javascript' : 'text/html');
      res.end(req.url === '/app.js' ? script : '<!doctype html><div id="root"></div><script src="/app.js"></script>');
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ store, log, server, url: `http://127.0.0.1:${server.address().port}` })));
}

const until = async (check, label) => {
  const end = Date.now() + 8000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

test('every hand brewer has a slot or is listed as slotless', () => {
  const slotless = BREW_DEVICES.map(({ key }) => key).filter((device) => !slotForRecipe({ device }));
  assert.deepEqual(slotless.sort(), [...SLOTLESS_DEVICES].sort());
});

test('slotless recipes survive a relaunch with their dose', async (t) => {
  const script = await compile();
  const browser = await chromium.launch({ headless: true });
  try {
    await Promise.all(SLOTLESS_DEVICES.map((device) => t.test(device, async (sub) => {
      const { store, log, server, url } = await startServer(script);
      sub.after(() => { server.closeAllConnections(); server.close(); });
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const launch = async (error = null, grinder = 'fellow-ode-gen2') => {
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        await page.goto(`${url}/#${grinder}`);
        await page.waitForFunction(() => window.__state?.beans === 1);
        await page.evaluate((name) => { void window.__brew(name); }, device);
        await page.waitForFunction(() => window.__state.open && !window.__state.loading);
        assert.equal(await page.evaluate(() => window.__state.error), error);
        return page;
      };
      const saved = () => store.getBean(BEAN_ID).handBrewRecipes[device];
      const v60Before = store.getBean(BEAN_ID).handBrewRecipes.v60;

      log.refuse = true;
      const first = await launch('This recipe is not saved yet. You can still brew it.');
      assert.equal(saved(), undefined);
      log.refuse = false;
      await first.getByRole('button', { name: 'Try saving again' }).click();
      await until(() => saved()?.coffeeGrams === 30, 'retry saved');
      await first.getByRole('alert').waitFor({ state: 'detached' });
      const less = first.getByRole('button', { name: 'Decrease coffee dose' });
      // A failed dose save shows while the sheet is still open, not on close.
      log.refuse = true;
      await less.click();
      await first.getByRole('alert').getByText('This recipe is not saved yet. You can still brew it.').waitFor();
      assert.equal(saved().userCoffeeGrams, undefined);
      log.refuse = false;
      await first.getByRole('button', { name: 'Try saving again' }).click();
      await until(() => saved().userCoffeeGrams === 29, 'dose retry saved');
      await first.getByRole('alert').waitFor({ state: 'detached' });
      // The next dose saves on its own and clears an older failure.
      log.refuse = true;
      await less.click();
      await first.getByRole('alert').waitFor();
      log.refuse = false;
      await less.click();
      await until(() => saved().userCoffeeGrams === 27, 'dose saved with the sheet open');
      await first.getByRole('alert').waitFor({ state: 'detached' });
      // Going back to an earlier dose is saved too.
      const more = first.getByRole('button', { name: 'Increase coffee dose' });
      for (const [tap, dose] of [[more, 28], [less, 27], [more, 28], [less, 27]]) {
        await tap.click();
        await until(() => saved().userCoffeeGrams === dose, `${dose}g saved`);
      }
      // Closing right after a tap still saves the last dose.
      for (let dose = 26; dose >= 10; dose -= 1) await less.click();
      await first.getByRole('button', { name: 'Close' }).click();
      await until(() => saved().userCoffeeGrams === 10, 'dose saved');
      await first.close();

      const second = await launch();
      assert.equal(log.generated, 1, 'the saved recipe is reused');
      await second.getByText('160g', { exact: true }).first().waitFor();
      await second.close();

      // The saved grind setting belongs to one grinder. A new grinder gets a
      // new recipe, and the dose stays.
      await (await launch(null, 'comandante-c40')).close();
      assert.equal(log.generated, 2);
      assert.equal(saved().userCoffeeGrams, 10);
      assert.equal(saved().grinder, 'comandante-c40');

      const bean = store.getBean(BEAN_ID);
      assert.deepEqual(log.commands, [], 'no slot command is sent');
      assert.deepEqual(bean.handBrewRecipes.v60, v60Before, 'the V60 recipe is untouched');
      assert.equal(bean.handBrewRecipe.device, device, 'the flat field holds the latest recipe');
      await context.close();
    })));
  } finally {
    await browser.close();
  }
});

// The command service only takes a grind for a bean with an Aiden recipe, and
// Edit Bean stayed on "Saving..." after any failed save (found 2026-12-25).
test('Edit Bean saves a grind without an Aiden recipe and shows a failed save', async (t) => {
  const { store, log, server, url } = await startServer(await compile());
  const browser = await chromium.launch({ headless: true });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8000);
  await page.goto(`${url}/?edit`);
  const save = page.getByRole('button', { name: 'Save Changes' });
  const grind = page.getByPlaceholder('4.0');
  const sheet = page.getByText('Edit Bean', { exact: true });
  const alert = page.getByRole('alert');
  const openGrind = () => page.getByText('Grind Settings').click();
  await openGrind();
  await grind.fill('5.5');
  await page.locator('input[value="Test bean"]').fill('Renamed bean');

  log.refuse = true;
  await save.click();
  await alert.getByText('Your changes are not saved yet. Please try again.').waitFor();
  assert.equal(await grind.inputValue(), '5.5', 'what was typed stays');
  assert.equal(store.getBean(BEAN_ID).aidenGrind, undefined);

  log.refuse = false;
  await save.click();
  await sheet.waitFor({ state: 'detached' });
  assert.deepEqual(store.getBean(BEAN_ID).aidenGrind, { singleServe: 5.5, batch: null });
  assert.equal(store.getBean(BEAN_ID).name, 'Renamed bean');

  await page.evaluate(() => window.__open());
  assert.equal(await alert.count(), 0);
  await openGrind();
  await grind.fill('');
  await save.click();
  await sheet.waitFor({ state: 'detached' });
  assert.equal(store.getBean(BEAN_ID).aidenGrind, null, 'cleared');
  assert.deepEqual(log.commands, [], 'no recipe command is sent');

  // Discard still removes a new bean whose save failed.
  await page.goto(`${url}/?new`);
  await page.locator('input[value="Renamed bean"]').fill('New bean');
  log.refuse = true;
  await page.getByRole('button', { name: 'Add Bean' }).click();
  await alert.waitFor();
  await page.getByRole('button', { name: 'Discard' }).click();
  await page.waitForFunction((id) => window.__deleted === id, BEAN_ID);
  log.refuse = false;

  // With an Aiden recipe the grind still goes through the command.
  store.seedBean(BEAN_ID, { ...store.getBean(BEAN_ID), aidenRecipe: { method: 'aiden', device: 'aiden', mode: 'hot' } });
  await page.goto(`${url}/?edit`);
  await openGrind();
  await grind.fill('6');
  await save.click();
  await sheet.waitFor({ state: 'detached' });
  assert.deepEqual(log.commands, ['aiden']);
  assert.deepEqual(store.getBean(BEAN_ID).aidenGrind, { singleServe: 6, batch: null });
});

// With no connection a Firestore write never answers, so Edit Bean stayed on
// "Saving..." until the app was closed.
test('Edit Bean finishes or says so when there is no connection', async (t) => {
  const { store, server, url } = await startServer(await compile());
  const browser = await chromium.launch({ headless: true });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  const open = async (search, clock = false) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    if (clock) await page.clock.install();
    await page.goto(`${url}/${search}`);
    const name = page.locator('input[value="Test bean"]');
    await name.waitFor();
    return { context, page, name, save: page.getByRole('button', { name: 'Save Changes' }), alert: page.getByRole('alert'), sheet: page.getByText('Edit Bean', { exact: true }) };
  };

  await t.test('the phone keeps the edits, says it is offline, and saves on the next try', async () => {
    const { context, page, name, save, alert, sheet } = await open('?edit');
    await name.fill('Offline name');
    await context.setOffline(true);
    await save.click();
    await alert.getByText("You're offline, so this is not saved yet.").waitFor();
    assert.equal(await save.isEnabled(), true);
    assert.equal(await page.locator('input[value="Offline name"]').count(), 1, 'what was typed stays');
    assert.equal(store.getBean(BEAN_ID).name, 'Test bean');
    await context.setOffline(false);
    await save.click();
    await sheet.waitFor({ state: 'detached' });
    assert.equal(store.getBean(BEAN_ID).name, 'Offline name');
    store.seedBean(BEAN_ID, { ...store.getBean(BEAN_ID), name: 'Test bean' });
    await context.close();
  });

  await t.test('a connection that never answers ends in a message too', async () => {
    const { context, page, name, save, alert } = await open('?edit', true);
    await page.evaluate(() => { window.__noAnswer = true; });
    await name.fill('Weak signal');
    await save.click();
    await page.getByRole('button', { name: 'Saving...' }).waitFor();
    await page.clock.runFor(11000);
    await alert.getByText("We can't tell if this is saved.").waitFor();
    assert.equal(await save.isEnabled(), true);
    await context.close();
  });

  await t.test('a new bean that cannot be discarded does not trap the user', async () => {
    const { context, page, alert } = await open('?discard');
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Discard' }).click();
    await alert.getByText("We couldn't discard this bean.").waitFor();
    await page.locator('button', { hasText: /^Close$/ }).click();
    await alert.waitFor({ state: 'detached' });
    await context.close();
  });

  await t.test('the website keeps the write for later and closes the sheet', async () => {
    const { context, name, save, sheet } = await open('?web');
    await name.fill('Web name');
    await context.setOffline(true);
    await save.click();
    await sheet.waitFor({ state: 'detached' });
    await context.close();
  });
});
