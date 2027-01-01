// Deliberately fails before any I/O unless both local Firebase emulators
// and the isolated demo project have been selected.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import handler from '../../api/coffee-mcp.js';
import manage from '../../api/coffee-connection.js';
import { digest } from '../../api/_lib/coffee/access.js';
import { generateV60RecipeForTechnique } from '../../src/lib/v60Adapter.js';
import { recordBrew } from '../../api/_lib/brewJournal.js';
import { coachingCup } from './pour-coaching.mjs';

export const projectId = 'demo-ruphus-counter';
export const zone = 'America/Los_Angeles';
export const when = Date.UTC(2026, 11, 31, 7, 58);
export const requestForDay = { date: '2026-12-30', timeZone: zone, jar: 1, brewer: 'v60', dose: 15 };

export async function testConnector(setup) {
  const env = process.env;
  assert.equal(env.GCLOUD_PROJECT, projectId);
  assert.equal(env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:58115');
  assert.equal(env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:59115');
  for (const k of ['FIREBASE_SERVICE_ACCOUNT', 'GOOGLE_APPLICATION_CREDENTIALS', 'VERCEL_ENV']) assert.ok(!env[k]);
  const app = initializeApp({ projectId, storageBucket: projectId + '.appspot.com' });
  const db = getFirestore(app);
  const api = createMcpExpressApp({ host: '127.0.0.1' });
  api.all('/api/coffee-mcp', handler);
  api.all('/api/coffee-connection', manage);
  if (setup) setup(api, db);
  const server = api.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  env.COFFEE_MCP_ORIGIN = origin;
  const people = [];
  const clients = [];
  async function person(label, pilot = true) {
    const uid = 'connector-' + randomUUID();
    const email = uid + '@example.test';
    const password = randomUUID();
    const user = db.collection('users').doc(uid);
    await getAuth().createUser({ uid, email, password });
    people.push(uid);
    if (pilot) env.COFFEE_MCP_OWNERS = [env.COFFEE_MCP_OWNERS, digest(uid)].filter(Boolean).join(',');
    await user.set({ aiDataConsent: true, onboardingComplete: true, preferences: { grinder: 'fellow-ode-gen2' } });
    const res = await fetch('http://' + env.FIREBASE_AUTH_EMULATOR_HOST + '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
    const { idToken } = await res.json();
    assert.ok(idToken);
    const bean = { name: label, origin: 'Indonesia', roaster: 'Demo roast', roastLevel: 'Light', process: 'Washed', status: 'ACTIVE',
      jarSlot: 1, handBrewRecipes: { v60: { ...generateV60RecipeForTechnique('mameya-three-pour', {}, { dose: 20 }), grinder: 'fellow-ode-gen2' } } };
    await user.collection('beans').doc('same').set(JSON.parse(JSON.stringify(bean)));
    const addCup = async (sessionId, overrides = {}) => {
      const { event, recipe } = coachingCup({ beanId: 'same', createdAt: when, sessionId, ...overrides });
      await recordBrew(db, user, { event, recipe: { ...recipe, grinder: 'fellow-ode-gen2' } });
    };
    await addCup('last');
    await addCup('first', { createdAt: when - 600000 });
    await addCup('earlier', { createdAt: when - 86400000 });
    const control = async (request, status = 200, headers = {}) => {
      const response = await fetch(origin + '/api/coffee-connection', { method: 'POST', headers: { origin,
        Authorization: 'Bearer ' + idToken, 'content-type': 'application/json', ...headers }, body: JSON.stringify(request) });
      const data = await response.json();
      assert.equal(response.status, status, request.action + ': ' + (data.error || response.status));
      return data;
    };
    const issue = (...scopes) => control({ action: 'issue', name: 'Demo client', scopes });
    return { uid, user, email, password, control, issue, addCup };
  }

  async function login(key) {
    const client = new Client({ name: 'local-coffee-qa', version: '1.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(origin + '/api/coffee-mcp'),
      { requestInit: { headers: { Authorization: 'Bearer ' + key } } }));
    clients.push(client);
    const sizes = [];
    async function call(name, args = {}, error = false) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.content.length, 1);
      const data = JSON.parse(result.content[0].text);
      assert.equal(!!result.isError, !!error, name + ': ' + (data.error || 'success'));
      if (typeof error === 'string') assert.equal(data.error, error);
      const bytes = Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id: '1'.repeat(256), result }));
      sizes.push(bytes);
      assert.ok(bytes <= 15360);
      return data;
    }
    return { client, call, sizes };
  }
  const close = async () => {
    for (const client of clients) await client.close().catch(() => {});
    await new Promise(resolve => server.close(resolve));
    for (const uid of people) {
      await db.recursiveDelete(db.collection('users').doc(uid));
      const refs = await db.collection('coffeeConnections').where('uid', '==', uid).get();
      await Promise.all(refs.docs.map(d => d.ref.delete()));
      await getAuth().deleteUser(uid);
    }
    await deleteApp(app);
  };
  return { origin, db, person, login, close };
}
