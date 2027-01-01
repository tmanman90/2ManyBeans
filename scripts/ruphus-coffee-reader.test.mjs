import { test } from 'node:test';
import assert from 'node:assert/strict';
import { card, guidance, guideTopics, preview, saved } from '../api/_lib/coffee/recipes.js';
import { fits, reply, wireSize } from '../api/_lib/coffee/wire.js';
import { digest, maxWire, owner, pilot, publicError } from '../api/_lib/coffee/access.js';

function fixture(extra = {}) {
  const bean = { name: 'Demo', origin: 'Indonesia', roastLevel: 'Light', process: 'Washed', ...extra };
  const ctx = { grinder: 'fellow-ode-gen2', resolve: () => 'test',
    user: { collection: () => ({ doc: () => ({ get: () => ({ exists: true, data: () => bean }) }) }) } };
  return { ctx, bean };
}
const request = (brewer, dose, method = 'default') => ({ coffee: 'ref', brewer, dose, method });
const error = coffeeError => ({ coffeeError });

test('an unavailable identity service never authorizes a read or reports a permanent disconnect', async () => {
  const db = { collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ aiDataConsent: true }) }) }) }) };
  const verify = code => owner({ enabled: () => true, db, auth: () => ({
    getUser: async () => { throw Object.assign(new Error('private detail'), { code }); },
  }) }, 'demo', Date.now());
  await assert.rejects(verify('auth/user-not-found'), { status: 401, coffeeError: 'connection_expired' });
  await assert.rejects(verify('auth/internal-error'), { status: 503, coffeeError: 'coffee_unavailable' });
});

test('preview matches the three-pour V60 at 15 g and the direct shop response at 20 g', async () => {
  const { ctx, bean } = fixture();
  for (const dose of [15, 20]) {
    const { summary, after } = await preview(ctx, request('v60', dose));
    assert.equal(summary.technique, 'mameya-three-pour');
    assert.deepEqual(summary.stages.slice(0, 3).map(s => s.targetG), [dose * 5, dose * 10, dose * 15]);
    assert.deepEqual(summary.stages.slice(0, 3).map(s => s.startSec), [0, 35, 70]);
    assert.deepEqual(summary.stages.slice(0, 3).map(s => s.startClock), ['0:00', '0:35', '1:10']);
    assert.equal(summary.liftClock, dose === 15 ? '1:34' : '1:40');
    assert.deepEqual(summary.liftGuideSec, dose === 15 ? [94, 94] : [100, 100]);
    assert.deepEqual(summary, card(after, bean, 'Preview only'));
    assert.ok(fits(summary));
  }
  await assert.rejects(saved(ctx, request('v60', 15)), error('no_saved_recipe'));
});

test('both Wave sizes preserve the 15 g clock and 20 g flow cue with the same grinder', async () => {
  const { ctx } = fixture();
  for (const brewer of ['kalita-155', 'kalita-185']) {
    const { summary: small } = await preview(ctx, request(brewer, 15));
    const { summary: big } = await preview(ctx, request(brewer, 20));
    assert.equal(small.brewer, brewer);
    assert.match(small.technique, /glitch-origami/);
    assert.equal(small.plan.grind, '7');
    assert.deepEqual(small.liftGuideSec, [140, 150]);
    assert.equal(small.liftClock, '2:20 to 2:30');
    assert.deepEqual(small.stages.slice(0, 3).map(s => s.targetG), [40, 140, 240]);
    assert.deepEqual(big.stages.map(s => s.targetG), [50, 140, 230, 320]);
    assert.equal(big.liftGuideSec, null);
    assert.equal(big.liftClock, null);
    assert.match(big.finish, /stream turns into drops/i);
    const explicit = await preview(ctx, { ...request(brewer, 15, 'glitch'), grind: '7.2' });
    assert.equal(explicit.summary.plan.grind, '7.2');
    assert.equal((await preview(ctx, request(brewer, 15))).summary.plan.grind, '7');
  }
});

test('selected shops and brewers never silently fall back to a different method', async () => {
  const { ctx } = fixture();
  for (const [brewer, method, technique] of [
    ['kalita-155', 'mameya', 'mameya-wave-155-six-pour-guide'],
    ['kalita-185', 'leaves', 'leaves-pinn-wave-185-guide'],
    ['v60', 'leaves', 'leaves-v60-card'], ['v60', 'glitch', 'glitch-v60-guide'],
    ['sd1', 'mameya', 'mameya-sd1-kakeru-10'],
  ]) {
    for (const dose of [15, 20]) {
      const { summary } = await preview(ctx, request(brewer, dose, method));
      assert.equal(summary.technique, technique);
      assert.equal(summary.dose, dose);
      assert.equal(summary.brewer, brewer);
      assert.ok(fits(summary));
    }
  }
  for (const dose of [15, 20, 23.3]) {
    const { summary: method } = await preview(ctx, request('switch', dose, 'kasuya'));
    assert.equal(method.technique, 'kasuya-new-hybrid-2025');
    assert.equal(method.liftGuideSec, null);
    assert.equal(method.plan.temperatureC, 90);
    assert.equal(method.plan.finalTemperatureC, 80);
    assert.equal(method.stages.at(-1).startSec - method.stages.at(-2).startSec, 24);
    assert.match(method.stages.at(-2).instruction, /24s after pouring/);
  }
  await assert.rejects(preview(ctx, request('switch', 20, 'mameya')), error('unsupported_method_for_brewer'));
  await assert.rejects(preview(ctx, request('kalita-155', 36)), error('cannot_build_exact_recipe'));
});

test('the guide and envelope stay bounded, and internal errors stay private', () => {
  for (const topic of guideTopics) {
    assert.ok(guidance(topic).notes.length > 80);
    assert.ok(wireSize(reply(guidance(topic))) <= maxWire && !reply(guidance(topic)).isError);
  }
  assert.match(guidance('mameya').notes, /Abaca/i);
  assert.match(guidance('leaves').notes, /1:12/);
  assert.equal(reply({ title: '雨'.repeat(maxWire) }).isError, true);
  assert.deepEqual(publicError({ details: { sensitive: true } }), { error: 'coffee_unavailable' });
});

test('pilot permissions default off, do not honor loopback in production or enable any writes', () => {
  const env = { COFFEE_MCP_ORIGIN: 'http://127.0.0.1:3000', COFFEE_MCP_OWNERS: digest('tester'),
    NODE_ENV: 'production', COFFEE_MCP_JOURNAL: '1', COFFEE_MCP_BAG: '1', COFFEE_MCP_RECIPE: '1' };
  assert.ok(!pilot(null, env).enabled('tester'));
  const production = pilot(null, { ...env, VERCEL_ENV: 'production' });
  assert.equal(production.origin, 'https://2manybeans.vercel.app');
  assert.ok(!production.enabled('someone-else') && production.enabled('tester'));
  assert.deepEqual(production.options, []);
  assert.ok(!pilot(null, { VERCEL_ENV: 'production' }).enabled('tester'));
});
