import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { planFromServer, readSubscriptionRecord, resolvePlan } from '../src/lib/planStatus.js';
import { planResponse } from '../api/plan.js';

// 2026-12-24: Tal, on Ultra, opened the app, picked V60 on the first jar and got
// the paywall. His plan had not loaded yet, and "not loaded" read as "free".

const root = fileURLToPath(new URL('../', import.meta.url));
const NOW = Date.parse('2026-12-24T12:00:00Z');
const PAST = '2026-12-24T11:59:00Z';
const FUTURE = '2027-01-24T12:00:00Z';
const ultra = { status: 'active', plan: 'ultra_annual', expiresAt: FUTURE, lastEventType: 'RENEWAL', lastEventAt: '2026-11-24T12:00:00Z' };
const record = (sub) => readSubscriptionRecord(sub, NOW);
const paidRc = { hasPro: true, hasUltra: true, plan: 'ultra_annual', requestedAt: NOW, checkedLapse: null };
const freeRc = { hasPro: false, hasUltra: false, plan: null, requestedAt: NOW, checkedLapse: null };
const resolve = (sub, rc, recordConfirmed = true) => resolvePlan({ record: record(sub), recordConfirmed, rc });

test('nobody is known to be free until both sources have answered', () => {
  assert.equal(resolvePlan({ record: null, recordConfirmed: false, rc: null }).planKnown, false);
  assert.equal(resolvePlan({ record: null, recordConfirmed: false, rc: freeRc }).planKnown, false);
  assert.equal(resolve(undefined, null).planKnown, false);
  assert.equal(resolve(undefined, freeRc, false).planKnown, false, 'an offline phone reads the record as empty');
  assert.deepEqual(resolve(undefined, freeRc), { hasPro: false, hasUltra: false, plan: null, status: null, planKnown: true });
  assert.equal(resolve(undefined, { failed: true }).planKnown, true, 'the server record alone settles a user who never subscribed');
});

test('either source alone unlocks a paid plan', () => {
  assert.equal(resolve(ultra, null).hasUltra, true);
  assert.equal(resolve(undefined, paidRc).hasUltra, true);
  const upgraded = resolve({ ...ultra, plan: 'pro_monthly' }, paidRc);
  assert.equal(upgraded.hasUltra, true);
  assert.equal(upgraded.plan, 'ultra_annual');
  assert.equal(resolve({ ...ultra, plan: 'pro_monthly' }, freeRc).hasUltra, false);
});

test('past the renewal date only a new RevenueCat answer can say the plan ended', () => {
  const lapsed = { ...ultra, expiresAt: PAST };
  assert.equal(record(lapsed).state, 'lapsed');
  assert.equal(resolve(lapsed, freeRc).planKnown, false, 'this answer may predate the renewal');
  assert.equal(resolve(lapsed, { failed: true }).planKnown, false);
  assert.equal(resolve(lapsed, paidRc).hasUltra, true);
  const ended = resolve(lapsed, { ...freeRc, checkedLapse: PAST });
  assert.deepEqual([ended.hasPro, ended.planKnown], [false, true]);
  assert.equal(resolve(lapsed, { unavailable: true }).planKnown, false, 'the website has to ask our server first');
  assert.equal(resolve(undefined, { unavailable: true }).planKnown, true, 'a user who never subscribed is settled there without asking');
});

test('our server answers for the website', async () => {
  const lapsed = { ...ultra, expiresAt: PAST };
  const answer = (pro, isUltra, sub = lapsed) => resolve(sub, planFromServer({ pro, ultra: isUltra, checkedAt: new Date(NOW).toISOString() }, record(sub), PAST));
  assert.deepEqual(answer(true, true), { hasPro: true, hasUltra: true, plan: 'ultra_annual', status: 'active', planKnown: true });
  assert.deepEqual(answer(false, false), { hasPro: false, hasUltra: false, plan: null, status: null, planKnown: true });
  assert.equal(answer(true, false).plan, 'pro_monthly', 'renewed on a lower plan');
  assert.equal(answer(true, false).hasUltra, false);

  const reply = async (result) => {
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    return planResponse('user-1', res, async () => result);
  };
  assert.equal((await reply({ pro: false, ultra: false, unavailable: true })).code, 503, 'RevenueCat being down is not "free"');
  const ok = await reply({ pro: true, ultra: true });
  assert.deepEqual([ok.code, ok.body.pro, ok.body.ultra, Date.parse(ok.body.checkedAt) > 0], [200, true, true, true]);
});

test('a redeemed code ends on its date, and a recorded ending beats an older RevenueCat answer', () => {
  assert.equal(record({ ...ultra, expiresAt: PAST, lastEventType: 'REDEMPTION_CODE' }).state, 'ended');
  const expired = { ...ultra, status: 'expired', lastEventAt: '2026-12-24T11:00:00Z' };
  assert.equal(resolve(expired, { ...paidRc, requestedAt: Date.parse('2026-12-24T10:00:00Z') }).hasPro, false);
  assert.equal(resolve(expired, paidRc).hasPro, true, 'bought again after it ended');
});

// The real provider, gate, dialog and brew hook, with only Firestore and the
// RevenueCat SDK replaced by switches the test controls.
const entry = `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import { SubscriptionProvider } from './src/contexts/SubscriptionContext.jsx';
  import { PaywallProvider, usePaywall } from './src/hooks/usePaywall.jsx';
  import { useHandBrew } from './src/hooks/useHandBrew.js';
  import { PlanCheckDialog } from './src/components/PlanCheckDialog.jsx';
  const bean = { id: 'bean-1', name: 'Test bean', roaster: 'Placeholder', roastLevel: 'Light', process: 'Washed', beanResearch: { roastLevel: 'light' } };
  function App() {
    const { paywallContext, planCheckPhase, retryPlanCheck, cancelPlanCheck } = usePaywall();
    const handBrew = useHandBrew(async () => {}, async () => {});
    return <><button onClick={() => handBrew.handleBrewHandBrew(bean, null, false, 'v60')}>V60</button>
      <output data-paywall>{String(paywallContext?.trigger ?? null)}</output>
      <output data-recipe>{String(handBrew.handBrewRecipe?.device ?? null)}</output>
      <PlanCheckDialog phase={planCheckPhase} onRetry={retryPlanCheck} onCancel={cancelPlanCheck} /></>;
  }
  createRoot(document.getElementById('root')).render(
    <SubscriptionProvider uid="user-1"><PaywallProvider><App /></PaywallProvider></SubscriptionProvider>);`;
const mocks = new Map([
  ['firebase.js', 'export const db = {};'],
  ['firestore', `export const doc = () => ({});
    export const onSnapshot = (ref, options, next) => { window.__listens = (window.__listens || 0) + 1; window.__snapshot = (subscription, fromCache = false) => next({ data: () => (subscription ? { subscription } : undefined), metadata: { fromCache } }); return () => {}; };`],
  ['revenuecat.js', `const never = () => new Promise(() => {});
    export const isRevenueCatAvailable = () => location.search !== '?web';
    export const deriveEntitlements = (info) => info;
    export const onCustomerInfoUpdate = () => () => {};
    export const logInRevenueCat = () => (window.__savedPlan ? Promise.resolve(window.__savedPlan) : never());
    export const fetchFreshCustomerInfo = () => { window.__freshChecks = (window.__freshChecks || 0) + 1; return new Promise((resolve) => { window.__freshPlan = resolve; }); };`],
  ['useUserProfile.jsx', 'export const usePreferences = () => ({ preferences: { brewMethod: "aiden", grinder: "fellow-ode-gen2" }, updatePreferences: async () => {} });'],
  ['beanResearch.js', 'export const researchBean = async () => null; export const buildBeanDescription = () => "";'],
  ['fetchWithRetry.js', `export const fetchWithRetry = ({ url }) => { window.__asked = url; return new Promise((resolve, reject) => { window.__serverPlan = resolve; window.__serverDown = () => reject(new Error('down')); }); };`],
  ['recipeCommands.js', 'export const executeRecipeCommand = async () => ({});'],
  ['handbrew.js', 'export const generateHandBrewRecipe = async () => ({}); export const repairHandBrewRecipe = () => {};'],
]);

const FREE = { hasPro: false, hasUltra: false, plan: null };
const isoIn = (ms) => new Date(Date.now() + ms).toISOString();
const text = (page, key) => page.locator(`[data-${key}]`).innerText();
const until = (page, key, value) => page.waitForFunction(([k, v]) => document.querySelector(`[data-${k}]`)?.textContent === v, [key, value]);

test('the V60 tap waits for the plan', async (t) => {
  const compiled = await build({
    stdin: { contents: entry, resolveDir: root, loader: 'jsx' },
    bundle: true, write: false, format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    plugins: [{ name: 'mock-boundaries', setup(builder) {
      builder.onResolve({ filter: /^firebase\/firestore$/ }, () => ({ path: 'firestore', namespace: 'mock' }));
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({ contents: mocks.get(args.path), loader: 'js' }));
      builder.onLoad({ filter: /\.(?:js|jsx)$/ }, (args) => {
        const name = args.path.split('/').at(-1);
        return args.path.startsWith(`${root}src/`) && mocks.has(name) ? { contents: mocks.get(name), loader: 'js' } : undefined;
      });
    } }],
  });
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', req.url === '/app.js' ? 'text/javascript' : 'text/html');
    res.end(req.url === '/app.js' ? compiled.outputFiles[0].text : '<div id="root"></div><script src="/app.js"></script>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  const open = async (savedPlan, search = '') => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.clock.install();
    await page.addInitScript((plan) => { window.__savedPlan = plan; }, savedPlan);
    await page.goto(`http://127.0.0.1:${server.address().port}/${search}`);
    await page.waitForFunction(() => window.__snapshot);
    return page;
  };
  const tapV60 = (page) => page.getByRole('button', { name: 'V60' }).click();
  const retryButton = (page) => page.getByRole('button', { name: 'Try again' });

  try {
    await t.test('a paying user gets the recipe, never the paywall, once the plan loads', async () => {
      const page = await open(FREE);
      await tapV60(page);
      await page.clock.runFor(1000);
      await page.getByText('Checking your plan').waitFor();
      assert.equal(await text(page, 'paywall'), 'null');
      await page.evaluate((sub) => window.__snapshot(sub), { ...ultra, expiresAt: isoIn(864e5) });
      await until(page, 'recipe', 'v60');
      assert.equal(await text(page, 'paywall'), 'null');
      await page.close();
    });

    await t.test('a free user gets the paywall once the plan loads', async () => {
      const page = await open(FREE);
      await tapV60(page);
      await page.evaluate(() => window.__snapshot(null));
      await until(page, 'paywall', 'recipe');
      assert.equal(await text(page, 'recipe'), 'null');
      await page.close();
    });

    await t.test('offline shows a retry, not the paywall, and the retry carries the tap on', async () => {
      const page = await open(FREE);
      await page.evaluate(() => window.__snapshot(null, true));
      await tapV60(page);
      await page.clock.runFor(9000);
      await page.getByText("Couldn't check your plan").waitFor();
      assert.equal(await text(page, 'paywall'), 'null');
      const listens = await page.evaluate(() => window.__listens);
      await retryButton(page).click();
      await page.getByText('Checking your plan').waitFor();
      await page.waitForFunction((n) => window.__listens > n, listens);
      await page.evaluate((sub) => window.__snapshot(sub), { ...ultra, expiresAt: isoIn(864e5) });
      await until(page, 'recipe', 'v60');
      assert.equal(await text(page, 'paywall'), 'null');
      await page.close();
    });

    await t.test('"Not now" drops the tap', async () => {
      const page = await open(FREE);
      await tapV60(page);
      await page.clock.runFor(9000);
      await page.getByRole('button', { name: 'Not now' }).click();
      await page.evaluate((sub) => window.__snapshot(sub), { ...ultra, expiresAt: isoIn(864e5) });
      await page.clock.runFor(1000);
      assert.deepEqual([await text(page, 'recipe'), await text(page, 'paywall')], ['null', 'null']);
      await page.close();
    });

    for (const renewed of [true, false]) {
      await t.test(`just past the renewal date it asks RevenueCat first (${renewed ? 'renewed' : 'ended'})`, async () => {
        const page = await open(FREE);
        await page.evaluate((sub) => window.__snapshot(sub), { ...ultra, expiresAt: isoIn(-6e4) });
        await tapV60(page);
        await page.waitForFunction(() => window.__freshPlan);
        assert.deepEqual([await text(page, 'recipe'), await text(page, 'paywall')], ['null', 'null']);
        await page.evaluate((plan) => window.__freshPlan(plan), renewed ? { hasPro: true, hasUltra: true, plan: 'ultra_annual' } : FREE);
        await until(page, renewed ? 'recipe' : 'paywall', renewed ? 'v60' : 'recipe');
        assert.equal(await text(page, renewed ? 'paywall' : 'recipe'), 'null');
        await page.close();
      });
    }

    for (const renewed of [true, false]) {
      await t.test(`on the website it asks our server first (${renewed ? 'renewed' : 'ended'})`, async () => {
        const page = await open(null, '?web');
        await page.evaluate((sub) => window.__snapshot(sub), { ...ultra, expiresAt: isoIn(-6e4) });
        await tapV60(page);
        await page.waitForFunction(() => window.__asked === '/api/plan');
        assert.deepEqual([await text(page, 'recipe'), await text(page, 'paywall')], ['null', 'null']);
        await page.evaluate((paid) => window.__serverPlan({ pro: paid, ultra: paid, checkedAt: new Date().toISOString() }), renewed);
        await until(page, renewed ? 'recipe' : 'paywall', renewed ? 'v60' : 'recipe');
        assert.equal(await text(page, renewed ? 'paywall' : 'recipe'), 'null');
        await page.close();
      });
    }

    await t.test('on the website a failed check offers a retry, and a free user is not asked about', async () => {
      const page = await open(null, '?web');
      await page.evaluate((sub) => window.__snapshot(sub), { ...ultra, expiresAt: isoIn(-6e4) });
      await tapV60(page);
      await page.waitForFunction(() => window.__serverDown);
      await page.evaluate(() => window.__serverDown());
      await page.clock.runFor(9000);
      await page.getByText("Couldn't check your plan").waitFor();
      assert.equal(await text(page, 'paywall'), 'null');
      await page.close();

      const free = await open(null, '?web');
      await free.evaluate(() => window.__snapshot(null));
      await tapV60(free);
      await until(free, 'paywall', 'recipe');
      assert.equal(await free.evaluate(() => window.__asked), undefined);
      await free.close();
    });
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
