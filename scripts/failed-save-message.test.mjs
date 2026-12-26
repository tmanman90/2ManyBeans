import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../', import.meta.url));

// 2026-12-25: a failed Freeze, Finish or Return showed its message with the
// green success tick, because those screens had one toast for everything.
test('no screen reports a failure through the success toast', async () => {
  for (const folder of ['src/tabs', 'src/components']) {
    for (const file of (await readdir(root + folder)).filter((name) => name.endsWith('.jsx'))) {
      const source = await readFile(`${root}${folder}/${file}`, 'utf8');
      if (!source.includes('useToast()')) {
        assert.doesNotMatch(source, /setToast\(saveErrorMessage/, file);
        continue;
      }
      assert.match(source, /<Toast \{\.\.\.toastProps\} \/>/, file);
      for (const [, message] of source.matchAll(/\bsetToast\(([^\n]*)/g)) {
        assert.doesNotMatch(message, /saveErrorMessage|error\.|Failed|Could ?n[o']t|cannot|could not/, `${file}: ${message}`);
      }
    }
  }
});

// "Load failed" and "Failed to fetch" are the phone's and browser's own words.
test('a recipe save that gets no answer uses the app\'s own words', async () => {
  const { outputFiles } = await build({
    stdin: { contents: 'export { executeRecipeCommand } from "./src/lib/recipeCommands.js";', resolveDir: root },
    bundle: true, write: false, format: 'esm', define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'sign-in', setup(builder) {
      builder.onResolve({ filter: /^firebase\/auth$/ }, () => ({ path: 'auth', namespace: 'stub' }));
      builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const getAuth = () => globalThis.testAuth;' }));
    } }],
  });
  const { executeRecipeCommand } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
  const realFetch = globalThis.fetch;
  const online = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const setOnline = (onLine) => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine } });
  const signIn = (getIdToken) => { globalThis.testAuth = { currentUser: { uid: 'user-1', getIdToken } }; };
  try {
    globalThis.fetch = async () => { throw new TypeError('Load failed'); };
    signIn(async () => 'placeholder');
    setOnline(true);
    await assert.rejects(executeRecipeCommand({}), { code: 'no_connection', message: "We can't tell if this is saved. Check your connection, then try again." });
    setOnline(false);
    await assert.rejects(executeRecipeCommand({}), { code: 'no_connection', message: /^You're offline, so this is not saved yet/ });
    signIn(async () => { throw Object.assign(new Error('Firebase: Error (auth/network-request-failed).'), { code: 'auth/network-request-failed' }); });
    await assert.rejects(executeRecipeCommand({}), { code: 'no_connection' });
    signIn(async () => { throw Object.assign(new Error('Sign in again'), { code: 'auth/user-token-expired' }); });
    await assert.rejects(executeRecipeCommand({}), { code: 'auth/user-token-expired' });
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.testAuth;
    if (online) Object.defineProperty(globalThis, 'navigator', online); else delete globalThis.navigator;
  }
});

test('a failed save says why, with the red mark, and a second try never doubles the tasting', async (t) => {
  const entry = `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { Toast } from './src/components/Toast.jsx';
    import { BeanDetailCard } from './src/components/BeanDetailCard.jsx';
    import { EspressoModal } from './src/components/EspressoModal.jsx';
    import { resolveEspressoRecipe } from './src/lib/espressoRecipes.js';
    import { FinishBagPrompt } from './src/components/FinishBagPrompt.jsx';
    import { useToast } from './src/hooks/useToast.js';
    import { confirmWrite, saveErrorMessage } from './src/lib/confirmWrite.js';
    window.calls = [];
    const bean = { id: 'sample', name: 'Sample coffee' };
    function App() {
      const { toastProps, setToast, showError } = useToast();
      const [open, setOpen] = React.useState(false);
      const [espresso, setEspresso] = React.useState(false);
      const [espressoError, setEspressoError] = React.useState(null);
      const [espressoRecipe] = React.useState(() => resolveEspressoRecipe({ bean, setup: {} }).recipe);
      const [card, setCard] = React.useState(false);
      return <>
        <button onClick={() => setToast('Saved')}>good</button>
        <button onClick={() => confirmWrite(async () => {}).catch((err) => showError(saveErrorMessage(err)))}>bad</button>
        <button onClick={() => setOpen(true)}>prompt</button>
        <button onClick={() => setEspresso(true)}>espresso</button>
        <EspressoModal open={espresso} bean={bean} recipe={espressoRecipe} error={espressoError} onClose={() => setEspresso(false)}
          onSave={async () => { setEspressoError(null); await new Promise((done) => setTimeout(done, 50)); setEspressoError('This recipe is not saved.'); }} />
        <button onClick={() => setCard(true)}>card</button>
        {card && <BeanDetailCard bean={bean} preferences={{}} onClose={() => setCard(false)}
          onFreeze={() => confirmWrite(async () => {}).catch((err) => showError(saveErrorMessage(err)))} />}
        <div data-toast={toastProps.variant || ''}><Toast {...toastProps} /></div>
        <FinishBagPrompt open={open} bean={bean} onClose={() => setOpen(false)}
          onFinish={() => confirmWrite(async () => { window.calls.push('finish'); if (window.finishFails) throw Object.assign(new Error('No answer'), { code: 'no_connection' }); })}
          onAddTasting={(data) => confirmWrite(async () => { window.calls.push('add ' + data.rating); return 'tasting-1'; })}
          onUpdateTasting={async (id, data) => { window.calls.push('update ' + id + ' ' + data.rating); }} />
      </>;
    }
    createRoot(document.getElementById('root')).render(<App />);`;
  const compiled = await build({
    stdin: { contents: entry, resolveDir: root, loader: 'jsx' },
    bundle: true, write: false, format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{ name: 'phone', setup(builder) {
      builder.onResolve({ filter: /^@capacitor\/core$/ }, () => ({ path: 'capacitor', namespace: 'stub' }));
      builder.onLoad({ filter: /\/(useUserProfile|firebase)\.jsx?$/ }, () => ({
        contents: 'export const usePreferences = () => ({ preferences: {} }); export const auth = {}; export const db = {}; export const storage = {};' }));
      builder.onResolve({ filter: /\/(haptics|professorRuphus)$/ }, ({ path }) => ({ path, namespace: 'stub' }));
      builder.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: path === 'capacitor'
        ? 'export const Capacitor = { isNativePlatform: () => true, getPlatform: () => "ios" }; export const registerPlugin = () => new Proxy({}, { get: () => async () => ({ remove() {} }) }); export class WebPlugin {}'
        : 'export const haptic = new Proxy({}, { get: () => () => {} }); export const convertTastingScores = async () => ({});' }));
    } }],
  });
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', req.url === '/app.js' ? 'text/javascript' : 'text/html');
    res.end(req.url === '/app.js' ? compiled.outputFiles[0].text : '<div id="root"></div><script src="/app.js"></script>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 393, height: 852 } });
    page.setDefaultTimeout(5000);
    page.on('pageerror', (error) => console.error(error.message));
    const base = `http://127.0.0.1:${server.address().port}`;
    await page.route((url) => url.origin !== base, (route) => route.abort());
    await page.goto(base);
    const setOffline = (offline) => page.evaluate((value) => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => !value });
    }, offline);
    const inView = (locator) => locator.evaluate((element) => {
      let area = element.parentElement;
      while (!/auto|scroll/.test(getComputedStyle(area).overflowY)) area = area.parentElement;
      const [box, frame] = [element.getBoundingClientRect(), area.getBoundingClientRect()];
      return box.top >= frame.top && box.bottom <= frame.bottom;
    });
    // The toast ignores taps, so let it take them while asking what is on top.
    const onTop = (locator) => locator.evaluate((element) => {
      const layers = [];
      for (let node = element; node !== document.body; node = node.parentElement) {
        layers.push([node, node.style.pointerEvents]);
        node.style.pointerEvents = 'auto';
      }
      const { left, top, width, height } = element.getBoundingClientRect();
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      for (const [node, value] of layers) node.style.pointerEvents = value;
      return element === hit || element.contains(hit);
    });
    const offlineText = page.getByText("You're offline, so this is not saved yet.");

    await t.test('the toast is red for a failure and green for a success', async () => {
      await page.getByRole('button', { name: 'good' }).click();
      await page.locator('[data-toast="success"]').waitFor({ state: 'attached' });
      await setOffline(true);
      await page.getByRole('button', { name: 'bad' }).click();
      await page.locator('[data-toast="error"]').waitFor({ state: 'attached' });
      await offlineText.waitFor();
    });
    await t.test('"Just finish it" and Quick Save say the phone is offline', async () => {
      await page.locator('[data-toast=""]').waitFor({ state: 'attached' });
      await page.getByRole('button', { name: 'prompt' }).click();
      await page.getByText('Just finish it').click();
      await offlineText.waitFor();
      await page.locator('span:has(> svg ellipse)').nth(3).click();
      await page.getByRole('button', { name: 'Quick Save' }).click();
      await offlineText.waitFor();
      assert.deepEqual(await page.evaluate(() => window.calls), []);
    });
    await t.test('Full Review shows the message beside its button, again on a second try', async () => {
      await page.setViewportSize({ width: 375, height: 667 });
      await page.getByRole('button', { name: 'Full Review' }).click();
      assert.equal(await page.getByRole('alert').count(), 0, 'the message from the short form is gone');
      for (const attempt of ['first', 'second']) {
        await page.getByRole('button', { name: 'Save & Finish' }).click();
        await offlineText.waitFor();
        await page.waitForTimeout(500);
        assert.ok(await inView(page.getByRole('alert')), `${attempt} try`);
      }
      await page.getByText('Back', { exact: true }).click();
    });
    await t.test('the finish failing after the rating is saved does not add a second rating', async () => {
      await setOffline(false);
      await page.evaluate(() => { window.finishFails = true; });
      await page.getByRole('button', { name: 'Quick Save' }).click();
      await page.getByText('No answer').waitFor();
      await page.evaluate(() => { window.finishFails = false; });
      await page.getByRole('button', { name: 'Quick Save' }).click();
      await page.getByText('Bag finished!').waitFor();
      assert.deepEqual(await page.evaluate(() => window.calls), ['add 4', 'finish', 'update tasting-1 4', 'finish']);
    });
    await t.test('a message at the top of a long sheet scrolls into view', async () => {
      await page.reload();
      await page.getByRole('button', { name: 'espresso', exact: true }).click();
      await page.getByLabel('Espresso dose in grams').fill('18');
      const save = page.getByRole('button', { name: /save/i }).last();
      for (const attempt of ['first', 'second']) {
        await save.scrollIntoViewIfNeeded();
        await save.click();
        await page.getByText('This recipe is not saved.').waitFor();
        await page.waitForTimeout(700);
        assert.ok(await inView(page.getByRole('alert')), `${attempt} try`);
      }
    });
    await t.test('a failed freeze shows over the open bean card', async () => {
      await setOffline(true);
      await page.reload();
      await setOffline(true);
      await page.getByRole('button', { name: 'card', exact: true }).click();
      await page.waitForTimeout(1200); // the card flies in
      await page.getByRole('button', { name: 'VIEW STAT SHEET' }).click();
      await page.waitForTimeout(900);
      await page.getByText('Freeze', { exact: true }).click();
      await offlineText.waitFor();
      await page.waitForTimeout(500);
      if (process.env.MESSAGE_SHOTS) await page.screenshot({ path: `${process.env.MESSAGE_SHOTS}/freeze.png` });
      assert.ok(await onTop(offlineText), 'nothing covers the message');
    });
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
