import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';
import { chromium } from 'playwright';

// "Ask Ruphus" can be the first visit to the chat tab since the app started.
// ChatTab then mounts with the launch already waiting, and the saved chat
// session (the previous conversation, about another coffee and brewer) loads
// from the cloud a moment later. The launch is the newer truth: a late
// hydration must not put the previous conversation's context back.
Object.assign(process.env, {
  TMB_APP_VARIANT: 'dev',
  VITE_FIREBASE_API_KEY: 'local-launch-probe-not-a-key',
  VITE_FIREBASE_AUTH_DOMAIN: 'local-launch-probe.invalid',
  VITE_FIREBASE_PROJECT_ID: 'local-launch-probe',
  VITE_FIREBASE_STORAGE_BUCKET: 'local-launch-probe.invalid',
  VITE_FIREBASE_MESSAGING_SENDER_ID: '000000000000',
  VITE_FIREBASE_APP_ID: '1:000000000000:web:local-launch-probe',
});

const REMOTE_DELAY_MS = 400;
const responseBodyFor = (turnId, text) => [
  { version: 1, turnId, type: 'turn_accepted' },
  { version: 1, turnId, type: 'context_loading' },
  { version: 1, turnId, type: 'text_delta', text },
  { version: 1, turnId, type: 'turn_completed', text },
  { type: 'usage', usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' },
].map(frame => JSON.stringify(frame)).join('\n') + '\n';

const server = await createServer({
  plugins: [{ name: 'late-stale-remote-and-launch', enforce: 'pre', transform(source, id) {
    if (!id.endsWith('/chat-harness.jsx')) return null;
    const remoteSeam = 'loadRemote: async () => loadHarnessSession(),';
    const propSeam = 'chatSessionAdapter={chatSessionAdapter}';
    assert.ok(source.includes(remoteSeam) && source.includes(propSeam));
    return source
      .replace(remoteSeam, `loadRemote: async () => { await new Promise(resolve => setTimeout(resolve, ${REMOTE_DELAY_MS})); const session = JSON.parse(localStorage.getItem("remote_chat_harness")); window.__REMOTE_LOADED__ = true; return session; },`)
      .replace(propSeam, `${propSeam} ruphusLaunch={window.__RUPHUS_LAUNCH__}`);
  } }],
  server: { host: '127.0.0.1', port: 0 },
  define: { __APP_VARIANT__: JSON.stringify('dev') },
  logLevel: 'silent',
});
await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch({ headless: true });
test.after(async () => { await browser.close(); await server.close(); });

// Opens the chat harness with a launch waiting and the previous conversation
// (jar 2 on the hot V60) still to arrive from the cloud. Returns the page and
// every Agent request body it sends.
async function openChatWithLaunch(launch) {
  const context = await browser.newContext({ viewport: { width: 402, height: 900 } });
  const page = await context.newPage();
  const requests = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname !== '/api/ruphus-agent') return route.continue();
    const body = JSON.parse(route.request().postData() || '{}');
    requests.push(body);
    return route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: responseBodyFor(body.turnId, `AGENT REPLY ${requests.length}`) });
  });
  await page.addInitScript((launchContext) => {
    const now = Date.now();
    const previous = JSON.stringify({
      protocolVersion: 1,
      messages: [
        { id: 'old-user', role: 'user', text: 'How should I improve this coffee’s hot V60 recipe at 20 g?', createdAt: now - 60000, turnId: 'old-session' },
        { id: 'old-assistant', role: 'assistant', text: 'OLD V60 ANSWER', createdAt: now - 59000, turnId: 'old-session' },
      ],
      turns: [{ id: 'old-session', status: 'completed' }],
      contextRef: { sessionId: 'old-session', surface: 'recipe_kalita_v60', coffeeRef: 'b2', launchItem: { kind: 'recipe', ref: 'old-v60-revision', method: 'v60_hot' } },
      boundaryIndex: 0,
      lastActivityAt: now - 59000,
    });
    localStorage.setItem('chat_harness-user', previous);
    localStorage.setItem('remote_chat_harness', previous);
    window.__RUPHUS_LAUNCH__ = launchContext;
  }, launch);
  await page.goto(`${origin}/chat-harness.html`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-ruphus-agent-enabled="true"]').waitFor();
  return { page, requests, close: () => context.close() };
}

async function ask(page, text, reply) {
  const input = page.getByPlaceholder('Ask Professor Ruphus...');
  await input.fill(text);
  await input.press('Enter');
  await page.locator('[data-ruphus-message="agent-v3"]').filter({ hasText: reply }).waitFor();
}

const remoteHydrated = async (page) => {
  await page.waitForFunction(() => window.__REMOTE_LOADED__ === true);
  // Let React commit the hydrated session before the next message.
  await page.waitForTimeout(200);
};

test('a typed follow-up keeps the recipe the chat was opened from', async () => {
  const kalitaLaunch = { coffeeRef: 'b1', surface: 'recipe_kalita_v60', launchItem: { kind: 'recipe', ref: 'kalita-revision', method: 'kalita_hot' } };
  const { page, requests, close } = await openChatWithLaunch({
    contextRef: kalitaLaunch,
    starterIntent: 'How should I improve this coffee’s hot Kalita recipe at 12 g?',
  });
  try {
    await page.locator('[data-ruphus-message="agent-v3"]').filter({ hasText: 'AGENT REPLY 1' }).waitFor();
    await remoteHydrated(page);
    await ask(page, 'I want glitch recipe for this', 'AGENT REPLY 2');
    assert.equal(requests.length, 2);
    const [opening, followUp] = requests.map(request => request.contextRef);
    assert.deepEqual({ coffeeRef: opening.coffeeRef, surface: opening.surface, launchItem: opening.launchItem }, kalitaLaunch);
    assert.deepEqual({ coffeeRef: followUp.coffeeRef, surface: followUp.surface, launchItem: followUp.launchItem }, kalitaLaunch,
      'the follow-up must still be about the Kalita recipe, not the previous conversation');
    assert.equal(followUp.sessionId, opening.sessionId, 'the follow-up belongs to the conversation the launch started');
    assert.notEqual(followUp.sessionId, 'old-session');
  } finally {
    await close();
  }
});

test('a bean card launch keeps its coffee when the saved chat loads afterwards', async () => {
  const { page, requests, close } = await openChatWithLaunch({ contextRef: { coffeeRef: 'b1', surface: 'bean_card' }, starterIntent: '' });
  try {
    await remoteHydrated(page);
    await ask(page, 'How should I brew this?', 'AGENT REPLY 1');
    assert.equal(requests.length, 1);
    const { coffeeRef, surface, launchItem } = requests[0].contextRef;
    assert.deepEqual({ coffeeRef, surface, launchItem }, { coffeeRef: 'b1', surface: 'bean_card', launchItem: undefined },
      'the first question must be about the coffee whose card was opened');
  } finally {
    await close();
  }
});
