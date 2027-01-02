import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Optional. Start a clean demo-autofill-qa emulator with this repo's firestore.rules.
// Both clients use the real persistence hook and SDK. Only identity, photo cleanup
// and journal cleanup are stubbed. Never connect to a non-loopback endpoint.
test(
  'two Firestore emulator clients preserve corrections across delayed autofill writes',
  { timeout: 60_000 },
  async (t) => {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    assert.match(host || '', /^127\.0\.0\.1:\d+$/);
    const port = Number(host.split(':')[1]);
    assert.ok(port > 0 && port < 65536);
    const uid = 'autofill-' + randomUUID();
    const root = process.cwd();
    const stubs = {
      '../firebase': `
      import { initializeApp } from 'firebase/app';
      import { initializeFirestore, connectFirestoreEmulator } from 'firebase/firestore';
      const app = initializeApp({projectId:'demo-autofill-qa'});
      export const db = initializeFirestore(app, {experimentalForceLongPolling:true});
      connectFirestoreEmulator(db, '127.0.0.1', ${port}, {mockUserToken:{sub:'${uid}'}});
    `,
      '../lib/storage': 'export const deleteBeanPhoto = async () => {};',
      '../lib/brewJournalClient': 'export const journalRequest = async () => {};',
    };
    const entry = `
    import { createRoot } from 'react-dom/client';
    import { useAppData } from './src/hooks/useAppData.js';
    import { buildNewBeanData } from './src/lib/beanBuilder.js';
    import { enrichmentPatch, normalizeScan } from './src/lib/beanAutofill.js';
    import { groundedBeanResearch } from './src/lib/beanGrounding.js';
    import { label, listing, providerResponse } from './scripts/bean-autofill-fixture.mjs';
    function App() {
      window.data = useAppData('${uid}');
      return null;
    }
    window.fresh = () => window.data.getBeanById('bag', {fresh:true});
    window.insert = () => window.data.addBean(buildNewBeanData(normalizeScan(label, '2027-01-01', 2)), 'bag');
    window.begin = async () => {
      const before = await window.fresh();
      const research = groundedBeanResearch(before, listing, providerResponse().groundingMetadata);
      const patch = enrichmentPatch(before, research);
      if (patch.bagSize !== 250) throw Error('Missing provider fixture');
      window.finish = () => window.data.updateBean('bag', patch, {ifUnchanged:before});
    };
    createRoot(document.getElementById('app')).render(<App/>);
  `;
    const { outputFiles } = await build({
      stdin: { contents: entry, resolveDir: root, loader: 'jsx' },
      format: 'iife',
      bundle: true,
      write: false,
      jsx: 'automatic',
      loader: { '.js': 'jsx' },
      define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
      plugins: [
        {
          name: 'emulator',
          setup(builder) {
            builder.onResolve({ filter: /^\.\.\// }, (args) =>
              Object.hasOwn(stubs, args.path) ? { path: args.path, namespace: 'test' } : undefined
            );
            builder.onLoad({ filter: /.*/, namespace: 'test' }, (args) => ({
              contents: stubs[args.path],
              resolveDir: root,
            }));
          },
        },
      ],
    });
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const errors = [];
    const client = async () => {
      const page = await browser.newPage();
      page.on('pageerror', (err) => errors.push(err.message));
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== 'http://' + host) return route.abort();
        if (url.pathname === '/fixture')
          return route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' });
        return route.continue();
      });
      await page.goto('http://' + host + '/fixture');
      await page.addScriptTag({ content: outputFiles[0].text });
      await page.waitForFunction(() => window.data?.loaded, null, { timeout: 12000 });
      return page;
    };
    const left = await client();
    const right = await client();
    const read = () => right.evaluate(() => window.fresh());
    const write = (change) => right.evaluate((patch) => window.data.updateBean('bag', patch), change);
    const begin = () => left.evaluate(() => window.begin());
    const finish = () => left.evaluate(() => window.finish());
    assert.equal(await left.evaluate(() => window.insert()), 'bag');
    const first = await read();
    assert.equal(first.bagSize, null);
    assert.equal(first.process, '');
    assert.equal(first.roastDate, '');
    assert.deepEqual(first.scanEvidence.date.choices, ['2026-12-16']);
    // A newly entered weight and an explicit clear both beat the pending listing.
    await begin();
    await write({ roastDate: '2026-12-16', bagSize: 100 });
    assert.equal(await finish(), false);
    assert.equal((await read()).bagSize, 100);
    await write({ bagSize: null });
    await begin();
    await write({ clearedFields: ['bagSize'] });
    assert.equal(await finish(), false);
    assert.equal((await read()).bagSize, null);
    // A date adjustment should survive while other verified facts are applied.
    await write({ clearedFields: [] });
    await begin();
    await write({ roastDate: '2026-12-15' });
    assert.notEqual(await finish(), false);
    const saved = await read();
    assert.equal(saved.roastDate, '2026-12-15');
    assert.equal(saved.bagSize, 250);
    assert.equal(saved.brand, 'AMO');
    assert.deepEqual(
      saved.components.map((c) => c.variety),
      ['Castillo', 'Red Bourbon']
    );
    assert.deepEqual([saved.peakStart, saved.peakEnd], [21, 42]);
    assert.equal(saved.webEvidence.host, 'enjoyamo.com');
    assert.equal(saved.scanEvidence.frontPhotoIndex, 1);
    assert.ok(saved.webEvidence.appliedFields.includes('components'));
    assert.ok(saved.webEvidence.appliedFields.includes('bagSize'));
    // A rename or removal invalidates a request about the previous bean.
    await right.evaluate(() => window.data.deleteBean('bag'));
    await left.evaluate(() => window.insert());
    await begin();
    await write({ name: 'Different coffee' });
    assert.equal(await finish(), false);
    assert.equal((await read()).name, 'Different coffee');
    await write({ name: 'Fruit Cake' });
    await begin();
    await right.evaluate(() => window.data.deleteBean('bag'));
    assert.equal(await finish(), false);
    assert.equal(await read(), null);
    assert.deepEqual(errors, []);
  }
);
