// Opt-in. Build the real app against local demo services in a temporary folder.
import { strict as assert } from 'node:assert';
import { join, resolve, sep } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { build } from 'vite';
import { chromium, webkit } from 'playwright';
import { testConnector, projectId } from './fixtures/coffee-connector.mjs';
import journal from '../api/brew-history.js';

const dir = await mkdtemp(join(tmpdir(), 'coffee-reader-'));
const outDir = join(dir, 'web');
const fixture = await testConnector(api => {
  api.post('/api/brew-history', journal);
  api.use((req, res) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return res.sendStatus(404);
    const file = resolve(outDir, req.path === '/' ? 'index.html' : '.' + req.path);
    if (!file.startsWith(outDir + sep)) return res.sendStatus(404);
    res.sendFile(file, error => { if (error && !res.headersSent) res.sendStatus(404); });
  });
});
const { origin } = fixture;
try {
  const person = await fixture.person('Demo Indonesia');
  await person.user.update({ tourCompleted: true, subscription: { status: 'active', plan: 'pro' } });
  Object.assign(process.env, { TMB_APP_VARIANT: 'prod', CAPACITOR_BUILD: 'true',
    VITE_RUPHUS_AGENT_V3_UIDS: person.uid, VITE_RUPHUS_AGENT_V3_MUTATION_UIDS: person.uid,
    VITE_FIREBASE_API_KEY: 'demo-key', VITE_FIREBASE_AUTH_DOMAIN: 'example.invalid',
    VITE_FIREBASE_PROJECT_ID: projectId, VITE_FIREBASE_STORAGE_BUCKET: 'demo.invalid',
    VITE_FIREBASE_MESSAGING_SENDER_ID: '000000', VITE_FIREBASE_APP_ID: '1:000000:web:demo' });
  await build({ envDir: false, cacheDir: join(dir, 'cache'), build: { outDir }, logLevel: 'silent',
    define: { __APP_VERSION__: JSON.stringify('1.1.298') },
    plugins: [{
      name: 'coffee-demo-sign-in', enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/src/firebase.js')) return code.replace('initializeFirestore(app, firestoreSettings)',
          'initializeFirestore(app, { ...firestoreSettings, experimentalForceLongPolling: true })');
        if (!id.endsWith('/src/main.jsx')) return;
        return [
          "import {auth,db} from './firebase.js'",
          "import {connectAuthEmulator, signInWithEmailAndPassword} from 'firebase/auth'",
          "import {connectFirestoreEmulator, disableNetwork} from 'firebase/firestore'",
          "connectAuthEmulator(auth,'http://127.0.0.1:59115',{disableWarnings:true})",
          "connectFirestoreEmulator(db,'127.0.0.1',58115)",
          "window.disconnectDemo = () => disableNetwork(db)",
          "await signInWithEmailAndPassword(auth,window.__DEMO__.email,window.__DEMO__.password)",
          code,
        ].join(';\n');
      },
    }] });
  // Vite sets NODE_ENV to production during build. This loopback-only
  // emulator is deliberately disabled by the production server policy.
  process.env.NODE_ENV = 'test';
  for (const [engine, width, height] of [[chromium, 393, 852], [webkit, 320, 640]]) {
    const browser = await engine.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: true });
    const errors = [];
    page.setDefaultTimeout(12000);
    page.on('pageerror', e => {
      errors.push(e.name.slice(0, 28));
      console.error('error', e.name.slice(0, 28), e.message.match(/(?:auth|firestore)\/[a-z-]+/)?.[0] || 'unknown');
    });
    await page.addInitScript(data => { window.__DEMO__ = data; }, { email: person.email, password: person.password });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      return [origin, 'http://127.0.0.1:59115', 'http://127.0.0.1:58115'].includes(url.origin)
        ? route.continue() : route.abort();
    });
    const button = name => page.getByRole('button', { name, exact: true }).last();
    const section = page.getByRole('region', { name: 'Coffee connections' });
    const check = async name => {
      await section.scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      const layout = await section.evaluate(el => ({
        overflow: el.scrollWidth - el.clientWidth,
        tooSmall: [...el.querySelectorAll('button,input')].filter(b => b.offsetHeight < 44 || b.offsetWidth < 44).length,
        input: [...el.querySelectorAll('input')].every(x => parseFloat(getComputedStyle(x).fontSize) >= 16),
      }));
      assert.deepEqual(layout, { overflow: 0, tooSmall: 0, input: true });
      if (process.env.PROOF) await page.screenshot({ path: join(process.env.PROOF, 'access-' + width + '-' + name + '.png'),
        animations: 'disabled', mask: [page.getByLabel('Authorization header')], scale: 'css' });
    };
    try {
      await page.goto(origin);
      await button('Settings').click();
      await section.getByRole('button', { name: /Coffee access/ }).click();
      await check('create');
      await button('Create read-only key').click();
      await button('Copy authorization header').waitFor();
      assert.ok(await section.getByRole('button', { name: /Coffee access/ }).isDisabled());
      await check('key');
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }));
      await button('Copy authorization header').click();
      await page.getByLabel('Authorization header').waitFor();
      assert.ok(await page.getByLabel('Authorization header').evaluate(el => /^Bearer coffee1\./.test(el.value)));
      assert.equal(await page.getByLabel('Server URL').inputValue(), origin + '/api/coffee-mcp');
      await check('manual');
      assert.ok(!/coffee1\./.test(await page.locator('body').innerText()));
      await section.getByRole('button', { name: 'Done', exact: true }).click();
      await button('Revoke access').waitFor();
      await page.evaluate(() => window.disconnectDemo());
      await page.reload();
      await button('Settings').click();
      await section.getByRole('button', { name: /Coffee access/ }).click();
      assert.ok(!await button('Copy authorization header').count());
      await button('Revoke access').click();
      await check('revoke');
      await button('Confirm revocation').click();
      await section.getByText('Ask about your brews', { exact: true }).waitFor();
      await button('Revoke access').waitFor({ state: 'hidden' });
      assert.equal((await person.control({ action: 'connections' })).connections.length, 0);
      assert.deepEqual(errors, []);
      console.log(engine.name(), width, 'create, one-time display, reopen, revoke, layout passed');
    } catch (e) {
      if (process.env.PROOF) await page.screenshot({ path: join(process.env.PROOF, 'access-fail.png'),
        mask: [page.getByLabel('Authorization header')], scale: 'css' });
      throw e;
    } finally { await browser.close(); }
  }
} finally {
  await fixture.close();
  await rm(dir, { recursive: true, force: true });
}
