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

test('a failed save says why, with the red mark, and a second try never doubles the tasting', async (t) => {
  const entry = `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { Toast } from './src/components/Toast.jsx';
    import { FinishBagPrompt } from './src/components/FinishBagPrompt.jsx';
    import { useToast } from './src/hooks/useToast.js';
    import { confirmWrite, saveErrorMessage } from './src/lib/confirmWrite.js';
    window.calls = [];
    const bean = { id: 'sample', name: 'Sample coffee' };
    function App() {
      const { toastProps, setToast, showError } = useToast();
      const [open, setOpen] = React.useState(false);
      return <>
        <button onClick={() => setToast('Saved')}>good</button>
        <button onClick={() => confirmWrite(async () => {}).catch((err) => showError(saveErrorMessage(err)))}>bad</button>
        <button onClick={() => setOpen(true)}>prompt</button>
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
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const setOffline = (offline) => page.evaluate((value) => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => !value });
    }, offline);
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
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
