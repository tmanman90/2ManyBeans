import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// 2026-12-25: a Settings change made offline waited forever and said nothing.
// The real page and profile hook; only Firestore, sign-in and plans are replaced.
const root = fileURLToPath(new URL('../', import.meta.url));
const entry = `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import { SettingsPage } from './src/components/SettingsPage.jsx';
  import { useUserProfile, UserPreferencesProvider } from './src/hooks/useUserProfile.jsx';
  function App() {
    const { profile, preferences, updatePreferences, updateProfile } = useUserProfile('user-1');
    const [open, setOpen] = React.useState(true);
    window.__open = () => setOpen(true);
    return profile ? <UserPreferencesProvider value={{ preferences, updatePreferences }}>
      <SettingsPage open={open} onClose={() => setOpen(false)} profile={profile} updateProfile={updateProfile} uid="user-1"
        beans={[{ id: 'bean-1', name: 'Sample coffee', status: 'ACTIVE', jarSlot: 3 }]} refetchBeans={async () => {}} />
    </UserPreferencesProvider> : null;
  }
  createRoot(document.getElementById('root')).render(<App />);`;
const mocks = {
  'firebase/firestore': `const none = () => ({});
    window.__writes = [];
    const profile = { displayName: 'Sample', preferences: { grinder: 'other', grinderCustomName: 'Old name', brewMethod: location.hash.slice(1) || 'v60', grindSizeDisplay: 'default', temperatureUnit: 'C', canisterCount: 3 } };
    const snap = { id: 'user-1', exists: () => true, data: () => profile };
    export const getDoc = async () => snap;
    export const onSnapshot = (ref, next) => { next(snap); return () => {}; };
    // Without a connection Firestore neither accepts nor refuses a write.
    const write = (fields) => { window.__writes.push(fields); return navigator.onLine ? Promise.resolve() : new Promise(() => {}); };
    export const updateDoc = (ref, fields) => write(fields);
    export const writeBatch = () => ({ update() {}, set() {}, delete() {}, commit: () => write('batch') });
    export const serverTimestamp = () => 'now';
    export { none as doc, none as setDoc, none as deleteField };`,
  '@capacitor/core': 'export const Capacitor = { isNativePlatform: () => location.search !== "?web", getPlatform: () => "ios", isPluginAvailable: () => false }; export const registerPlugin = () => new Proxy({}, { get: () => async () => ({ remove() {} }) }); export class WebPlugin {} export const buildRequestInit = () => ({}); export class CapacitorException extends Error {}',
  'firebase.js': 'export const db = {}; export const auth = { currentUser: { getIdToken: async () => { if (window.__tokenError) throw Object.assign(new Error("Token"), { code: window.__tokenError }); return "placeholder"; } } };',
  'offlineCache.js': 'export const cacheRead = async () => null; export const cacheWrite = async () => {};',
  'AuthContext.jsx': 'export const useAuthContext = () => ({ logOut: async () => {} });',
  'usePaywall.jsx': 'export const usePaywall = () => ({ openPaywall() {} });',
  'SubscriptionContext.jsx': 'export const useSubscription = () => ({ hasPro: true, plan: null, planKnown: true });',
  'revenuecat.js': 'export const restorePurchases = async () => ({}); export const isRevenueCatAvailable = () => false; export const deriveEntitlements = () => ({});',
  'reauth.js': 'export const reauthenticateForAccountDeletion = async () => {};',
};

test('a Settings change made offline', async (t) => {
  const { outputFiles } = await build({
    stdin: { contents: entry, resolveDir: root, loader: 'jsx' },
    bundle: true, write: false, format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}', __APP_VARIANT__: '"production"', __APP_VERSION__: '"0.0.0"' },
    plugins: [{ name: 'mock-boundaries', setup(builder) {
      builder.onResolve({ filter: /^(firebase\/firestore|@capacitor\/core)$/ }, ({ path }) => ({ path, namespace: 'mock' }));
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents: mocks[path] }));
      builder.onLoad({ filter: /\.jsx?$/ }, ({ path }) => {
        const name = path.split('/').at(-1);
        return path.startsWith(`${root}src/`) && Object.hasOwn(mocks, name) ? { contents: mocks[name] } : undefined;
      });
    } }],
  });
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', req.url === '/app.js' ? 'text/javascript' : 'text/html');
    res.end(req.url === '/app.js' ? outputFiles[0].text : '<!doctype html><div id="root"></div><script src="/app.js"></script>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  const open = async (platform = '') => {
    const page = await browser.newPage({ viewport: { width: 375, height: 667 } });
    page.setDefaultTimeout(5000);
    page.on('pageerror', (error) => console.error(error.message));
    await page.route((url) => url.origin !== base, (route) => route.abort());
    await page.goto(`${base}/${platform}`);
    await page.locator('[data-settings-page]').waitFor();
    const setOffline = (offline) => page.evaluate((value) => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => !value });
    }, offline);
    await setOffline(true);
    const message = page.getByText("You're offline, so this is not saved yet.");
    return { page, setOffline, message, writes: () => page.evaluate(() => window.__writes) };
  };
  const picker = (page, option) => page.locator('select').filter({ has: page.locator(`option[value="${option}"]`) });
  try {
    const pickers = [['comandante-c40', 'other'], ['kalita', 'v60'], ['microns', 'default'], ['F', 'C'], ['5', '3']];
    await Promise.all(pickers.map(([next, before]) => t.test(`choosing ${next} says it is not saved and shows ${before} again`, async () => {
      const { page, message, writes } = await open();
      await picker(page, next).first().selectOption(next);
      await message.waitFor();
      assert.equal(await picker(page, next).first().inputValue(), before);
      assert.deepEqual(await writes(), []);
      await page.close();
    })));
    await t.test('a typed name stays in its field, and saves once online', async () => {
      const { page, setOffline, message, writes } = await open();
      await page.getByRole('button', { name: 'Sample', exact: true }).click();
      await page.getByPlaceholder('Your name').fill('New name');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await message.waitFor();
      assert.equal(await page.getByPlaceholder('Your name').inputValue(), 'New name');
      await setOffline(false);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByText('Name saved').waitFor();
      assert.deepEqual(await writes(), [{ displayName: 'New name' }]);
      await page.close();
    });
    await t.test('a grinder name typed just before closing says so and is still there', async () => {
      const { page, setOffline, message, writes } = await open();
      const field = page.getByPlaceholder('e.g., Comandante C40');
      await field.fill('My grinder');
      await page.getByRole('button', { name: /done|close/i }).first().click();
      await message.waitFor();
      await page.locator('[data-settings-page]').waitFor({ state: 'detached' });
      await page.evaluate(() => window.__open());
      assert.equal(await field.inputValue(), 'My grinder');
      await setOffline(false);
      await field.focus();
      await field.blur();
      await page.getByText('Custom grinder saved').waitFor();
      assert.deepEqual(await writes(), [{ 'preferences.grinderCustomName': 'My grinder' }]);
      await page.close();
    });
    await t.test('fewer jars keeps the question open', async () => {
      const { page, message, writes } = await open();
      await picker(page, '5').first().selectOption('2');
      await page.getByRole('button', { name: 'Confirm' }).click();
      await message.waitFor();
      assert.ok(await page.getByText('Reduce jars?').isVisible());
      assert.deepEqual(await writes(), []);
      await page.close();
    });
    await t.test('espresso equipment stays in the form with the message', async () => {
      const { page, message } = await open();
      await page.getByRole('button', { name: 'Edit espresso equipment' }).click();
      await page.getByLabel('Espresso machine', { exact: true }).selectOption('other');
      await page.getByLabel('Espresso machine name').fill('My machine');
      await page.getByRole('button', { name: 'Save equipment' }).click();
      await message.waitFor();
      assert.equal(await page.getByLabel('Espresso machine name').inputValue(), 'My machine');
      await page.close();
    });
    const refused = (status, error) => (route) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, json: { error } });
    const connection = "We couldn't reach Fellow. Check your connection, then try again.";
    const fellow = [
      ['offline with an expired sign-in', { offline: true, tokenError: 'auth/network-request-failed' }, connection],
      ['a weak signal with an expired sign-in', { tokenError: 'auth/network-request-failed' }, connection],
      ['a request that never arrives', { answer: (route) => route.abort() }, connection],
      ['a wrong Fellow password', { answer: refused(401, 'Invalid Fellow email or password') }, "Fellow didn't accept that email or password. Check them, then try again."],
      ['a sign-in that cannot be checked', { tokenError: 'auth/internal-error' }, 'Your 2ManyBeans sign-in could not be verified. Please try again.'],
      ['too many sign-in checks', { tokenError: 'auth/too-many-requests' }, 'Too many tries. Please wait a little, then try again.'],
      ['Fellow being down', { answer: refused(502, 'Could not reach Fellow servers') }, "We couldn't connect your Fellow account. Check the email and password, or try again later."],
    ];
    await Promise.all(fellow.map(([name, { offline = false, tokenError, answer }, words]) => t.test(`connecting Fellow: ${name}`, async () => {
      const { page, setOffline } = await open('#aiden');
      await setOffline(offline);
      await page.evaluate((code) => { window.__tokenError = code; }, tokenError);
      if (answer) await page.route('**/api/fellow?action=connect', answer);
      await page.getByRole('button', { name: 'Connect', exact: true }).click();
      await page.getByPlaceholder('Fellow email').fill('sample@example.com');
      await page.getByPlaceholder('Password').fill('placeholder');
      await page.getByRole('button', { name: 'Connect', exact: true }).click();
      await page.getByText(words, { exact: true }).waitFor();
      assert.equal(await page.getByPlaceholder('Fellow email').inputValue(), 'sample@example.com');
      assert.equal(await page.getByPlaceholder('Password').inputValue(), 'placeholder');
      await page.close();
    })));
    await t.test('the website keeps the change and sends it later', async () => {
      const { page, writes } = await open('?web');
      await picker(page, 'F').first().selectOption('F');
      await page.getByText('Temperature updated').waitFor();
      assert.deepEqual(await writes(), [{ 'preferences.temperatureUnit': 'F' }]);
      await page.close();
    });
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
