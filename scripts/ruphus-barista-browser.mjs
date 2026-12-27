// Sign into the local emulators before mounting the actual app, including its
// subscription, chat history, recipe sheet, navigation and timer.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { build, preview } from 'vite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { recipeSourceHash } from '../src/lib/ruphus/contracts.js';
import { parseAgentFrames } from '../src/lib/ruphus/streamAgent.js';

export async function runBrowser({ test, email, password, uid, read, account, endpoint, version, projectId, output }) {
  assert.equal(projectId, 'demo-ruphus-counter');
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:58115');
  assert.equal(account.path, 'users/' + uid);
  assert.match(uid, /^qa-/);
  const beans = await Promise.all(['jar1', 'jar2'].map(read));
  const cacheDir = mkdtempSync(join(tmpdir(), 'ruphus-local-ui-'));
  const emulator = 'http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST;
  assert.equal(emulator, 'http://127.0.0.1:59115');
  Object.assign(process.env, {
    TMB_APP_VARIANT: 'prod',
    CAPACITOR_BUILD: 'true',
    VITE_RUPHUS_AGENT_V3_UIDS: uid,
    VITE_FIREBASE_API_KEY: 'demo-key',
    VITE_FIREBASE_AUTH_DOMAIN: 'example.invalid',
    VITE_FIREBASE_PROJECT_ID: projectId,
    VITE_FIREBASE_STORAGE_BUCKET: 'demo.invalid',
    VITE_FIREBASE_MESSAGING_SENDER_ID: '000000',
    VITE_FIREBASE_APP_ID: '1:000000:web:demo',
    VITE_RUPHUS_AGENT_V3_MUTATION_UIDS: uid,
  });
  const config = {
    cacheDir: join(cacheDir, 'cache'),
    envDir: false,
    build: { outDir: join(cacheDir, 'dist') },
    preview: { host: '127.0.0.1', port: 0 },
    logLevel: 'silent',
    define: { __APP_VERSION__: JSON.stringify(version) },
    plugins: [
      {
        name: 'demo-auth',
        enforce: 'pre',
        transform(code, id) {
          if (!id.endsWith('/src/main.jsx')) return;
          return (
            `
        import { auth, db } from './firebase.js';
        import { connectAuthEmulator, signInWithEmailAndPassword } from 'firebase/auth';
        import { connectFirestoreEmulator } from 'firebase/firestore';
        connectAuthEmulator(auth, '${emulator}', {disableWarnings:true});
        connectFirestoreEmulator(db, '127.0.0.1', 58115);
        await signInWithEmailAndPassword(auth, window.__DEMO__.email, window.__DEMO__.password);
      ` + code
          );
        },
      },
    ],
  };
  let browser, server;
  const requests = [];
  const errors = [];
  const pageLoads = [];
  try {
    await build(config);
    server = await preview(config);
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    browser = await chromium.launch({ headless: true });
    const startPage = async () => {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
      page.setDefaultTimeout(15000);
      const index = pageLoads.push(0) - 1;
      page.on('domcontentloaded', () => pageLoads[index]++);
      page.on('pageerror', (e) =>
        errors.push([e.name, e.message?.slice(0, 145), e.stack?.split('\n')[1]?.slice(0, 120)]),
      );
      page.on('console', (msg) => {
        if (/\[ChatSession\]|\[ChatTab\]/.test(msg.text()) && msg.type() === 'warning')
          output({ test: test.id, warning: msg.text().slice(0, 248) });
      });
      await page.addInitScript(
        (data) => {
          window.__DEMO__ = data;
        },
        { email, password },
      );
      await page.route('**/*', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (['/api/ruphus-agent', '/api/ruphus-preview', '/api/recipe-command'].includes(url.pathname)) {
          const response = await route.fetch({ url: endpoint + url.pathname, timeout: 75000, maxRedirects: 0 });
          const body = req.postDataJSON();
          requests.push([url.pathname, body.mode || '', response.status(), body.slotKey]);
          return route.fulfill({ response });
        }
        if (url.origin === origin || url.origin === emulator || url.origin === 'http://127.0.0.1:58115')
          return route.continue();
        return route.abort();
      });
      return page;
    };
    let page = await startPage();
    const input = page.getByPlaceholder('Ask Professor Ruphus...');
    const button = (name) => page.getByRole('button', { name, exact: true }).last();
    const saved = test.id === 'uilink';
    const resized = ['uidose', 'uiresizewave'].includes(test.id);
    const typed = test.id === 'uitext' || resized;
    const trial = test.id === 'uionce';
    const device = ['ui', 'uiswitch', 'uionce', 'uitext', 'uidose'].includes(test.id) ? 'v60' : 'kalita';
    const slot = device + '_hot';
    try {
      await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await button('Chat').click();
      await page.locator('[data-ruphus-agent-enabled="true"]').waitFor();
      if (test.id === 'uinavigate') {
        await input.fill('Take me to my archive');
        await input.press('Enter');
        await page.locator('[data-masthead]').filter({ hasText: 'Archive' }).waitFor();
        assert.equal(requests.length, 0);
        await button('Chat').click();
      }
      for (const turn of test.turns) {
        await input.fill(turn);
        const response = page.waitForResponse((r) => r.url().endsWith('/api/ruphus-agent'), { timeout: 80000 });
        await input.press('Enter');
        assert.equal((await response).status(), 200);
        await page.waitForFunction(() => !document.querySelector('textarea:disabled'));
      }
      if (test.id === 'uinavigate') {
        await button('Log a tasting').waitFor();
        await input.fill('Log this cup');
        await input.press('Enter');
        const header = page.getByText('Guided tasting', { exact: true }).locator('..');
        await header.getByText(beans[1].name, { exact: true }).waitFor();
        assert.equal(await page.getByLabel('Tasting method').inputValue(), slot);
        assert.equal(requests.length, 1);
        assert.equal(requests[0][0], '/api/ruphus-agent');
        assert.deepEqual((await account.collection('tastings').get()).docs, []);
        assert.deepEqual(await read('jar1'), beans[0]);
        assert.deepEqual(await read('jar2'), beans[1]);
        assert.deepEqual(errors, []);
        return { requests, verified: true, openedTasting: slot };
      }
      if (test.id === 'uifocus') {
        await button('Rotation').click();
        await page.getByRole('button', { name: 'V60 Recipe', exact: true }).nth(1).click();
        const reply = page.waitForResponse((r) => r.url().endsWith('/api/ruphus-agent'), { timeout: 80000 });
        await button('Ask Ruphus about this recipe').click();
        const response = await reply;
        assert.equal(response.status(), 200);
        const { contextRef, userText } = response.request().postDataJSON();
        assert.equal(contextRef.surface, 'recipe_kalita_v60');
        assert.equal(contextRef.coffeeRef, 'jar2');
        assert.equal(contextRef.launchItem.method, 'v60_hot');
        assert.equal(contextRef.launchItem.ref, (await read('jar2')).activeRevisionIds.v60_hot);
        assert.match(userText, /V60 recipe at 20 g/);
        const lines = (await response.text()).split('\n').filter((line) => line && JSON.parse(line).type !== 'usage');
        const frames = parseAgentFrames(lines.join('\n'));
        assert.equal(frames.at(-1).type, 'turn_completed');
        const answer =
          frames.at(-1).text ||
          frames
            .filter((f) => f.type === 'text_delta')
            .map((f) => f.text)
            .join('');
        assert.match(answer, /V60|Mameya|300\s*g/i);
        assert.doesNotMatch(answer, /Kalita|Alo Zero|320\s*g/i);
        assert.deepEqual(await read('jar1'), beans[0]);
        assert.equal((await read('jar2')).activeRevisionIds.v60_hot, beans[1].activeRevisionIds.v60_hot);
        assert.deepEqual(errors, []);
        return { requests, answer, verified: true };
      }
      if (!typed) {
        await button(saved ? 'Open recipe' : 'View recipe').click();
        await page.getByText('Hand Brew Recipe', { exact: true }).last().waitFor();
      } else {
        await button('View recipe').waitFor();
      }
      if (test.id === 'ui') {
        assert.match(await page.locator('body').innerText(), /225\s*g/i);
        for (let i = 0; i < 5; i++) await button('Increase coffee dose').click();
        await page.getByText('300g', { exact: true }).first().waitFor();
      }
      if (test.id === 'uiswitch') {
        assert.match(await page.locator('body').innerText(), /300\s*g/i);
        await button('Increase coffee dose').click();
        await page.getByText('315g', { exact: true }).first().waitFor();
      }
      assert.deepEqual(await read('jar2'), beans[1]);
      if (saved || trial) {
        await button('Start brew timer').click();
        await button('Close brew timer').waitFor();
        if (trial) {
          for (const expectedMode of ['brew_once', 'timer_started']) {
            assert.ok(requests.some(([, mode, status]) => mode === expectedMode && status === 200));
          }
        }
        await button('Close brew timer').click();
        if (await button('Stop').isVisible()) await button('Stop').click();
        await button('Close brew timer').waitFor({ state: 'hidden' });
        assert.deepEqual((await read('jar2')).activeRevisionIds, beans[1].activeRevisionIds);
      } else {
        const interrupted = ['uiswitch', 'uiflat'].includes(test.id);
        const history = account.collection('chatSessions').doc('active');
        let beforeSave;
        if (interrupted) {
          for (let attempt = 0; attempt < 50; attempt++) {
            const messages = (await history.get()).data()?.messages || [];
            if (
              messages.some((message) =>
                message.artifacts?.some((item) => item.type === 'recipe_proposal' && item.status === 'proposed'),
              )
            ) {
              beforeSave = messages;
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          assert.ok(beforeSave, 'The pending proposal must have reached the transcript');
        }
        if (typed) {
          await input.fill('Save that recipe');
          await input.press('Enter');
        } else await button('Save recipe').click();
        await button('Undo').waitFor();
        const bean = await read('jar2');
        const recipe = bean.handBrewRecipes[device];
        assert.ok(requests.some(([, mode, status]) => mode === 'apply_proposal' && status === 200));
        assert.notEqual(bean.activeRevisionIds[slot], beans[1].activeRevisionIds[slot]);
        const dose = resized ? 15 : test.id === 'uiswitch' ? 21 : 20;
        assert.equal(recipe.coffeeGrams, dose);
        assert.equal(recipe.userCoffeeGrams ?? recipe.coffeeGrams, dose);
        if (test.id === 'uiswitch') {
          assert.equal(recipe.technique, 'kasuya-new-hybrid-2025');
          assert.deepEqual(
            recipe.steps.map((s) => s.waterTotal),
            [42, 126, 210, 210, 315, 315, 315],
          );
          assert.equal(recipe.steps[6].timeSeconds - recipe.steps[5].timeSeconds, 24);
          assert.equal(recipe.steps[6].untilDrained, true);
          assert.equal(recipe.totalBrewTimeSeconds, null);
        } else if (device === 'v60') {
          assert.equal(recipe.technique, 'mameya-three-pour');
          assert.deepEqual(
            recipe.steps.map((s) => s.waterTotal),
            [5 * dose, 10 * dose, 15 * dose, 15 * dose],
          );
          assert.equal(recipe.guideTargetSeconds, resized ? 94 : 100);
        } else if (test.id === 'uiresizewave') {
          assert.equal(recipe.waterGrams, 240);
          assert.deepEqual(recipe.stages.map((row) => row.water?.value).filter(Boolean), [40, 140, 240]);
        } else if (test.id === 'uiflat') {
          assert.equal(String(recipe.grindSize.setting), String(beans[1].handBrewRecipes.kalita.grindSize.setting));
          assert.equal(recipe.waterGrams, 310);
          assert.deepEqual(recipe.stages.map((row) => row.water?.value).filter(Boolean), [48, 136, 223, 310]);
        } else {
          assert.equal(String(recipe.grindSize.setting), '7');
          assert.equal(recipe.waterGrams, 320);
        }
        // Reopen the bean itself. A save receipt alone misses a client
        // that immediately replaces the reviewed recipe on the next visit.
        {
          if (interrupted) {
            await page.context().close();
            // Lose just the client transcript write. Both server records
            // and the actual recipe must survive independently of chat.
            await history.update({ messages: beforeSave });
            // Start in an empty browser profile. The previous profile may
            // still have a successful receipt in its offline cache.
            page = await startPage();
            assert.deepEqual((await history.get()).data().messages, beforeSave);
            await page.goto(origin, { waitUntil: 'domcontentloaded' });
          } else await button('Rotation').click();
          const name = device === 'v60' ? 'V60 Recipe' : 'Kalita Wave Recipe';
          await page.getByRole('button', { name, exact: true }).nth(1).click();
          await button('Ask Ruphus about this recipe').waitFor();
          const opened = await read('jar2');
          const displayed = await page.locator('body').innerText();
          assert.equal(opened.activeRevisionIds[slot], bean.activeRevisionIds[slot]);
          assert.match(displayed, new RegExp(recipe.waterGrams + '\\s*g', 'i'));
          if (resized) {
            assert.match(displayed, /\b15\s*g/);
            assert.match(displayed, device === 'kalita' ? /2:20/ : /1:34/);
          }
          assert.match(displayed, device === 'kalita' ? /Glitch/i : test.id === 'uiswitch' ? /Kasuya/i : /Mameya/i);
          await button('Close').click();
          await button('Chat').click();
        }
        await button('Undo').waitFor();
        assert.equal(await page.getByRole('button', { name: 'Undo', exact: true }).count(), 1);
        await button('Undo').click();
        await page.waitForFunction(() => document.body.innerText.match(/undone|restored|undid/i));
        assert.equal(
          recipeSourceHash((await read('jar2')).handBrewRecipes[device], slot),
          recipeSourceHash(beans[1].handBrewRecipes[device], slot),
        );
      }
      assert.deepEqual(await read('jar1'), beans[0]);
      const other = device === 'v60' ? 'kalita' : 'v60';
      assert.deepEqual((await read('jar2')).handBrewRecipes[other], beans[1].handBrewRecipes[other]);
      assert.ok(requests.every(([, , status]) => status === 200));
      assert.deepEqual(errors, []);
      assert.deepEqual(pageLoads, ['uiswitch', 'uiflat'].includes(test.id) ? [1, 1] : [1]);
      return { requests, pageLoads, openedSavedRecipe: saved, verified: true };
    } catch (e) {
      output({
        test: test.id,
        requests,
        errors,
        pageLoads,
        failedAt: e.stack
          ?.split('\n')
          .find((l) => l.includes('barista-browser'))
          ?.split('/')
          .at(-1),
        screen: (
          await page
            .locator('body')
            .innerText()
            .catch(() => '')
        ).slice(-420),
        buttons: await page
          .locator('button')
          .evaluateAll((els) => els.slice(-12).map((el) => el.getAttribute('aria-label') || el.innerText.slice(0, 36)))
          .catch(() => []),
      });
      throw e;
    }
  } finally {
    await browser?.close();
    await server?.close();
    rmSync(cacheDir, { force: true, recursive: true });
  }
}
