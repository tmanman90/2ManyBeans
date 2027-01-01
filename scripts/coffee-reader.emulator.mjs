// Run against Auth and Firestore emulators only. See the coffee pilot runbook.
import test from 'node:test';
import assert from 'node:assert/strict';
import { testConnector, requestForDay, when, zone } from './fixtures/coffee-connector.mjs';
import { wireSize } from '../api/_lib/coffee/wire.js';
import { grantRef, pilot } from '../api/_lib/coffee/access.js';
import { tasteFields } from '../api/_lib/coffee/journal.js';
import { guideTopics, preview } from '../api/_lib/coffee/recipes.js';

test('read-only pilot over Streamable HTTP with real Firebase emulators', async t => {
  const service = await testConnector();
  t.after(service.close);
  const { person, login, db, origin } = service;
  const a = await person('Demo Indonesia');
  const b = await person('Demo Ethiopia');
  const blocked = await person('Outside pilot', false);
  const key = await a.issue();
  const { call, client, sizes } = await login(key.token);
  const secondKey = await b.issue();
  const other = await login(secondKey.token);

  async function raw(token, opts = {}) {
    const response = await fetch(origin + '/api/coffee-mcp', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream', ...opts.headers },
      body: JSON.stringify(opts.body ?? { jsonrpc: '2.0', id: 3, method: 'tools/list' }),
    });
    const body = await response.text();
    assert.ok(!body.includes(key.token) && !body.includes(secondKey.token) && !body.includes(a.uid));
    return response.status;
  }
  await t.test('fresh browser authorization, known origin, explicit owner and server policy', async () => {
    const preflight = await fetch(origin + '/api/coffee-connection', { method: 'OPTIONS',
      headers: { Origin: 'capacitor://localhost', 'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Authorization, Content-Type' } });
    assert.equal(preflight.status, 200);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'capacitor://localhost');
    assert.equal((await a.control({ action: 'connections' }, 200, { origin: 'capacitor://localhost' })).enabled, true);
    assert.equal((await blocked.control({ action: 'connections' })).enabled, false);
    await blocked.control({ action: 'issue', name: 'Client' }, 403);
    await a.control({ action: 'issue', name: 'Client', uid: b.uid }, 400);
    await a.control({ action: 'issue', name: 'Client', scopes: ['journal'] }, 400);
    await a.control({ action: 'issue', name: 'Client' }, 403, { origin: 'https://untrusted.invalid' });
    await a.control({ action: 'connections' }, 401, { authorization: 'Bearer ' + key.token });
    await b.control({ action: 'revoke', connection: key.id }, 404);
    assert.equal(await raw('bad'), 401);
    assert.equal(await raw(key.token, { headers: { origin: 'https://untrusted.invalid' } }), 403);
    assert.equal(await raw(key.token, { body: [{ jsonrpc: '2.0', method: 'tools/list' }] }), 400);
    assert.equal(await raw(key.token, { body: { jsonrpc: '2.0', method: 'tools/list', id: 'i'.repeat(300) } }), 400);
    const list = await a.control({ action: 'connections' });
    assert.equal(list.connections.length, 1);
    assert.equal(list.connections[0].id, key.id);
    assert.ok(!JSON.stringify(list).includes('verifier') && !JSON.stringify(list).includes(key.token));
    const saved = (await grantRef(pilot(db), key.id).get()).data();
    assert.ok(!JSON.stringify(saved).includes(key.token.split('.')[2]));
  });

  await t.test('tool catalog permits exactly seven reads, even on direct calls', async () => {
    const catalog = await client.listTools();
    assert.ok(wireSize(catalog) <= 15360);
    assert.deepEqual(catalog.tools.map(tool => tool.name).sort(),
      ['get_brew', 'get_connection', 'get_saved_recipe', 'list_brews', 'list_coffees', 'preview_recipe', 'shop_guide']);
    assert.ok(catalog.tools.every(s => s.annotations.readOnlyHint && !s.annotations.destructiveHint && !s.inputSchema.additionalProperties));
    assert.equal((await call('get_connection')).access, 'read only');
    for (const op of ['add_bean', 'prepare_bag', 'prepare_recipe', 'confirm', 'set_grind', 'constructor']) await call(op, {}, 'tool_unavailable');
    for (const tool of catalog.tools) await call(tool.name, { uid: b.uid }, 'invalid_input');
  });

  const coffee = (await call('list_coffees', { jar: 1 })).items[0].coffee;
  const history = await call('list_brews', requestForDay);
  const brew = history.items[0].brew;
  await t.test('same record IDs on two accounts never allow handles to cross', async () => {
    assert.equal(history.items.length, 2);
    assert.ok(history.items.every(item => item.name === 'Demo Indonesia'));
    assert.match(history.items[0].when, /11:58:00 PM/);
    const otherCup = (await other.call('list_brews', requestForDay)).items[0];
    assert.equal(otherCup.name, 'Demo Ethiopia');
    assert.notEqual(brew, otherCup.brew);
    await other.call('get_brew', { brew }, 'reference_unavailable');
    await call('get_brew', { brew: otherCup.brew }, 'reference_unavailable');
    await other.call('list_brews', { coffee, timeZone: zone }, 'reference_unavailable');
    await other.call('get_saved_recipe', { coffee, brewer: 'v60' }, 'reference_unavailable');
    await other.call('preview_recipe', { coffee, brewer: 'v60', method: 'saved', dose: 20 }, 'reference_unavailable');
    assert.equal((await call('list_brews', { ...requestForDay, timeZone: 'UTC' })).items.length, 1);
    await call('list_brews', { ...requestForDay, timeZone: 'Moon/Sea' }, 'invalid_local_day_or_filter');
    await call('list_brews', { ...requestForDay, date: '2026-02-30' }, 'invalid_local_day_or_filter');
    assert.equal((await call('list_brews', { ...requestForDay, date: '2020-02-04' })).items.length, 0);
  });
  await t.test('frozen 15 g brew, current 20 g card and one clearly linked review', async () => {
    const tasting = a.user.collection('tastings');
    await tasting.doc('one').set({ beanId: 'same', brewSessionId: 'first', rating: 2, notes: 'Other cup' });
    await tasting.doc('two').set({ beanId: 'same', brewSessionId: 'last', rating: 4, notes: 'Last cup' });
    const result = await call('get_brew', { brew });
    assert.equal(result.planned.waterG, 225);
    assert.deepEqual(result.review, { rating: 4, notes: 'Last cup' });
    assert.equal(result.liftTap.atSec, 103);
    assert.equal(result.liftTap.clock, '1:43');
    assert.equal(result.comparisonWithinLast30.paceHistory.samePlanBrewsIncludingThis, 3);
    assert.equal(result.liftTap.afterTargetSec, 24);
    assert.equal(result.pourPractice.pace, 'faster');
    assert.equal(result.comparisonWithinLast30.paceHistory.faster, 3);
    assert.equal(result.reportedGrind, undefined);
    assert.ok(result.planned.grind);
    assert.ok(!/curve|snapshot|Other cup|photoUrl|verifier/.test(JSON.stringify(result)));
    const current = await call('get_saved_recipe', { coffee, brewer: 'v60' });
    assert.equal(current.plan.waterG, 300);
    assert.deepEqual(current.liftGuideSec, [100, 100]);
    assert.equal(current.stages[2].startClock, '1:10');
    await call('get_saved_recipe', { coffee, brewer: 'switch' }, 'different_saved_brewer');
    const resized = await call('preview_recipe', { coffee, brewer: 'v60', dose: 15, method: 'saved' });
    assert.deepEqual(resized.liftGuideSec, [94, 94]);
    assert.equal(resized.plan.waterG, 225);
    assert.deepEqual(await call('get_saved_recipe', { coffee, brewer: 'v60' }), current);
    await a.addCup('interference', { createdAt: when + 1000, confirmed: false, interrupted: true });
    const later = (await call('list_brews', requestForDay)).items[0];
    const interrupted = await call('get_brew', { brew: later.brew });
    assert.ok(!interrupted.liftTap && !interrupted.pourPractice && !interrupted.review);
    const note = a.user.collection('tastings').doc('nested');
    await note.set({ beanId: 'same', cupContext: { brewSessionId: 'interference' }, rating: 3 });
    assert.equal((await call('get_brew', { brew: later.brew })).review.rating, 3);
    await note.update({ brewSessionId: 'interference' });
    assert.equal((await call('get_brew', { brew: later.brew })).review.rating, 3);
    await note.update({ brewSessionId: 'unrelated' });
    assert.equal((await call('get_brew', { brew: later.brew })).review, null);
  });

  await t.test('pages include every record once and continuations bind to grant and filters', async () => {
    const batch = db.batch();
    const sealed = { status: 'SEALED', name: 'Demo bag', roaster: 'Other', photoUrl: 'hidden' };
    for (let i = 0; i < 12; i++) batch.create(a.user.collection('beans').doc('bag' + i), sealed);
    await batch.commit();
    const bags = await call('list_coffees', { status: 'SEALED' });
    assert.equal(bags.items.length, 8);
    assert.ok(!JSON.stringify(bags).includes('hidden'));
    assert.equal((await call('list_coffees', bags.next)).items.length, 4);
    await other.call('list_coffees', bags.next, 'reference_unavailable');
    await call('list_coffees', { ...bags.next, status: 'ACTIVE' }, 'reference_unavailable');
    for (let i = 0; i < 9; i++) await a.addCup('paging' + i, { createdAt: when - 120000 - i });
    const seen = new Set();
    let page = requestForDay;
    for (let n = 0; page && n < 10; n++) {
      const response = await call('list_brews', page);
      for (const item of response.items) { assert.ok(!seen.has(item.brew)); seen.add(item.brew); }
      page = response.next;
      if (page && !n) {
        await other.call('list_brews', page, 'reference_unavailable');
        await a.addCup('while-reading', { createdAt: when + 2000 });
      }
    }
    assert.equal(page, null);
    assert.equal(seen.size, 12);
    assert.equal((await call('list_brews', { ...requestForDay, jar: 2 })).items.length, 0);
    const old = a.user.collection('brewHistory').doc('first');
    await old.delete();
    assert.equal((await call('get_brew', { brew: history.items[1].brew })).doseGrams, 15);
  });

  await t.test('mature history, large UTF-8 text and duplicate reviews preserve the brew', async () => {
    const stress = await person('Demo');
    const probe = await login((await stress.issue()).token);
    const { user } = stress;
    const batch = db.batch();
    const text = '豆\n\\\"\t'.repeat(600);
    for (let i = 0; i < 80; i++) {
      const id = 'old' + i;
      batch.set(user.collection('brewAttempts').doc(id), { status: 'completed', id,
        completedAt: new Date(when - 3 * 86400000 - i * 1000).toISOString() });
      if (i < 50) batch.set(user.collection('beans').doc(id), {
        status: 'SEALED', name: text, roaster: text, origin: text, process: text, roastDate: text, roastLevel: text,
      });
    }
    const review = { beanId: 'same', brewSessionId: 'last', rating: 5 };
    batch.set(user.collection('tastings').doc('long'), { ...review, ...Object.fromEntries(tasteFields.map(k => [k, text])) });
    await batch.commit();
    const ids = new Set();
    let query = { status: 'SEALED' };
    for (let n = 0; query && n < 30; n++) {
      const page = await probe.call('list_coffees', query);
      assert.ok(page.items.length > 0 && page.items.length <= 8);
      for (const row of page.items) { assert.ok(!ids.has(row.coffee)); ids.add(row.coffee); }
      query = page.next;
    }
    assert.equal(query, null);
    assert.equal(ids.size, 50);
    const page = await probe.call('list_brews', requestForDay);
    assert.ok(page.next);
    assert.equal((await probe.call('list_brews', page.next)).next, null);
    const ref = page.items[0].coffee;
    const found = await probe.call('list_brews', { ...requestForDay, coffee: ref });
    assert.equal(found.items.length, 2);
    assert.equal(found.next, null);
    const cup = { brew: found.items[0].brew };
    const complete = await probe.call('get_brew', cup);
    assert.equal(complete.review.rating, 5);
    assert.equal(complete.review.truncated, true);
    assert.equal(complete.liftTap.atSec, 103);
    await user.collection('tastings').doc('also').set({ ...review, rating: 2 });
    const ambiguous = await probe.call('get_brew', cup);
    assert.equal(ambiguous.review, null);
    assert.equal(ambiguous.reviewStatus, 'ambiguous');
    assert.equal(ambiguous.reviewCount, 2);
    assert.deepEqual(ambiguous.pours, complete.pours);
    for (const topic of guideTopics) assert.ok((await probe.call('shop_guide', { topic })).notes.length > 80);
    const { after } = await preview({ user, grinder: 'fellow-ode-gen2', resolve: () => 'same' },
      { coffee: ref, brewer: 'kalita-155', dose: 15, method: 'glitch' });
    delete after.kalitaSize;
    await user.collection('beans').doc('same').update({ 'handBrewRecipes.kalita': { ...after, userCoffeeGrams: 14 } });
    const args = { coffee: ref, brewer: 'kalita-155' };
    const current = await probe.call('get_saved_recipe', args);
    assert.equal(current.brewer, 'kalita-155');
    assert.equal(current.dose, 14);
    const resized = await probe.call('preview_recipe', { ...args, method: 'saved', dose: 13 });
    assert.equal(resized.brewer, 'kalita-155');
    assert.equal(resized.plan.waterG, 208);
    await probe.call('get_saved_recipe', { coffee: ref, brewer: 'kalita-185' }, 'different_saved_brewer');
    t.diagnostic('Largest stress result with reserved ID: ' + Math.max(...probe.sizes) + ' bytes');
  });

  await t.test('withdrawn consent, revocation and expiry block the next call', async () => {
    await a.user.update({ aiDataConsent: false });
    assert.equal(await raw(key.token), 403);
    await a.user.update({ aiDataConsent: true });
    assert.equal(await raw(key.token), 200);
    await a.control({ action: 'revoke', connection: key.id });
    assert.equal(await raw(key.token), 401);
    await grantRef(pilot(db), secondKey.id).update({ expires: Date.now() - 1 });
    assert.equal(await raw(secondKey.token), 401);
    t.diagnostic('Largest SDK result with reserved ID: ' + Math.max(...sizes) + ' bytes');
  });
});
