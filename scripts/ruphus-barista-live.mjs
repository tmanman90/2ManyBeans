// Opt-in live QA. Only synthetic accounts on a local demo project are permitted.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { normalizeRecipeEvidence } from '../src/lib/recipeEvidence.js';
import { buildSourceContextHash } from '../src/lib/sourceInsights.js';
import { buildExtractionIntent } from '../src/lib/extractionIntent.js';
import { generateV60Recipe, generateV60RecipeForTechnique } from '../src/lib/v60Adapter.js';
import { generateKasuyaSwitch } from '../src/lib/v60SwitchAdapter.js';
import { generateKalitaHotForBean } from '../src/lib/kalitaGeneration.js';
import { recipeWithGrind } from '../src/lib/brewJournal.js';
import { buildTimingEvent, timingContextFromRecipe } from '../src/lib/brewTimingMemory.js';
import { recipeSourceHash } from '../src/lib/ruphus/contracts.js';
import { absentRecipeSourceHash } from '../src/lib/ruphus/recipeSourceState.js';
import { addRuphusAgentCapabilities, parseAgentFrames } from '../src/lib/ruphus/streamAgent.js';
import { RUPHUS_CLIENT_COMMAND_CAPABILITIES } from '../src/lib/ruphus/census.js';
import { latestBrewAction, resolveRuphusActionRequest } from '../src/lib/ruphusActionIdentity.js';
import { priceUsage } from '../api/_lib/modelPricing.js';

const projectId = 'demo-ruphus-counter';
const env = process.env;
assert.equal(env.GCLOUD_PROJECT, projectId);
assert.equal(env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:58115');
assert.equal(env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:59115');
for (const name of [
  'FIREBASE_SERVICE_ACCOUNT',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'FIREBASE_CONFIG',
  'OPENAI_BASE_URL',
  'VERCEL_ENV',
])
  assert.ok(!env[name]);
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;
const cap = Number(env.RUPHUS_LIVE_LIMIT_USD);
const ledgerPath = env.RUPHUS_LIVE_LEDGER;
assert.ok(
  cap > 0 && cap <= 2 && ledgerPath && env.OPENAI_API_KEY,
  'Live test requires a cap, ledger path and managed model access',
);
const ledger = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath)) : { requests: 0, spent: 0 };
const recordCost = () => writeFileSync(ledgerPath, JSON.stringify(ledger), { mode: 0o600 });
const output = (entry) => process.stdout.write(JSON.stringify(entry) + '\n');
const rawFetch = globalThis.fetch;
let calls = [];
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input.url || input);
  if (url.hostname === '127.0.0.1') return rawFetch(input, options);
  assert.equal(url.href, 'https://api.openai.com/v1/responses');
  const body = JSON.parse(options.body);
  assert.equal(body.model, 'gpt-6-luna');
  assert.equal(body.store, false);
  assert.ok(body.tools.every((tool) => tool.type === 'function'));
  assert.ok(body.max_output_tokens <= 4000 && Buffer.byteLength(options.body) < 240000);
  // Reserve for the full request before dispatch. Unknown usage keeps its reservation.
  // Text only. Budget 1.5 tokens per UTF-8 byte at $0.125/M, plus
  // 4,000 output tokens at $0.50/M and $0.002 for framing.
  const reserve = (1.5 * Buffer.byteLength(options.body) * 0.125) / 1e6 + 0.004;
  if (ledger.spent + reserve > cap || calls.length >= 10 || ledger.requests >= 1000)
    throw new Error('live limit reached');
  ledger.requests++;
  ledger.spent += reserve;
  recordCost();
  const context = body.input[0]?.content || '';
  const call = {
    tags: [...context.matchAll(/<([A-Z_]+)>/g)].map((match) => match[1]),
    tools: body.tools.map((tool) => tool.name),
    model: body.model,
    effort: body.reasoning.effort,
  };
  call.sections = [...context.matchAll(/^\[([a-z0-9-]+)\]$/gm)].map((m) => m[1]);
  call.effects = body.input
    .filter((s) => s.type === 'function_call_output')
    .map(({ output }) => {
      let r;
      try {
        r = JSON.parse(output);
      } catch {
        return 'text';
      }
      return {
        ok: r.ok,
        code: r.code,
        errors: r.errors,
        slot: r.slot,
        options: r.options?.map((row) => row.id),
        name: r.recipe?.technique,
      };
    });
  calls.push(call);
  const response = await rawFetch(input, { ...options, redirect: 'error' });
  const data = await response.clone().json();
  call.status = response.status;
  call.returned = data.model;
  call.chosen = data.output?.filter((row) => row.type === 'function_call').map((row) => row.name);
  call.controls = data.output
    ?.filter((row) => row.name === 'propose_recipe_change')
    .map((row) => {
      const { slot, change, experiment, servingDoseGrams } = JSON.parse(row.arguments);
      return { slot, change, experiment, servingDoseGrams };
    });
  const usage = priceUsage({ provider: 'openai', model: body.model, usage: data.usage });
  if (usage?.cost != null) {
    ledger.spent += usage.cost - reserve;
    call.cost = usage.cost;
    recordCost();
  }
  return response;
};

const app = initializeApp({ projectId });
const db = getFirestore(app);
const auth = getAuth(app);
const handlers = {
  '/api/brew-history': (await import('../api/brew-history.js')).default,
  '/api/ruphus-agent': (await import('../api/ruphus-agent.js')).default,
  '/api/recipe-command': (await import('../api/recipe-command.js')).default,
  '/api/ruphus-preview': (await import('../api/ruphus-preview.js')).default,
};
const server = createServer(async (req, res) => {
  res.status = (status) => {
    res.statusCode = status;
    return res;
  };
  res.json = (data) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(data));
  };
  try {
    let body = '';
    for await (const chunk of req) body += chunk;
    req.body = JSON.parse(body);
    assert.ok(Object.hasOwn(handlers, req.url));
    await handlers[req.url](req, res);
  } catch {
    if (!res.headersSent) res.status(500).json({ error: 'local_harness_failure' });
    else res.end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const endpoint = 'http://127.0.0.1:' + server.address().port;
const grinder = 'fellow-ode-gen2';
const coffees = {
  sunrise: ['Morning Sun', 'Sample Roasters', '', ''],
  alo: ['Alo Zero Wash', 'Sample Roasters', 'Ethiopia', 'Washed'],
  pearl: ['774 Ethiopia Sky Project Pearl', 'Example Coffee', 'Ethiopia', 'Natural'],
  laLoma: ['Huila La Loma', 'GLITCH COFFEE & ROASTERS', 'Colombia', 'Washed'],
  joya: ['Mexico La Joya', 'LEAVES COFFEE ROASTERS', 'Mexico', 'Washed'],
};
const describe = (recipe) =>
  recipe && {
    dose: recipe.userCoffeeGrams ?? recipe.coffeeGrams,
    water: recipe.waterGrams,
    method: recipe.sourceId || recipe.technique?.id || recipe.technique,
    variant: recipe.variant,
    cool: recipe.waterTemp2?.celsius,
    temp: recipe.waterTemp?.celsius ?? recipe.temperature?.value,
    grind: recipe.grindSize?.setting,
    targets:
      recipe.stages?.map((row) => row.water?.value).filter(Boolean) ||
      recipe.steps?.map((row) => row.waterTotal).filter(Boolean),
  };
async function setup(test) {
  const uid = 'qa-' + randomUUID();
  env.RUPHUS_AGENT_V3_UIDS = env.RUPHUS_AGENT_V3_MUTATION_UIDS = uid;
  const email = uid + '@example.invalid';
  const password = randomUUID();
  await auth.createUser({ uid, email, password });
  const response = await fetch(
    'http://' +
      env.FIREBASE_AUTH_EMULATOR_HOST +
      '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  const { idToken } = await response.json();
  assert.equal((await auth.verifyIdToken(idToken, true)).uid, uid);
  const post = async (path, payload) => {
    const res = await fetch(endpoint + path, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(75000),
      headers: { Authorization: 'Bearer ' + idToken, 'Content-Type': 'application/json' },
    });
    const raw = await res.text();
    if (!res.ok) {
      const err = JSON.parse(raw);
      output({ failed: path, status: res.status, reason: err.error, summary: err.message?.slice(0, 120) });
      throw Object.assign(new Error('local endpoint failure'), { code: err.error, status: res.status });
    }
    return raw;
  };
  const command = async (request) =>
    JSON.parse(
      await post('/api/recipe-command', {
        ...request,
        clientVersion: version,
        commandCapabilities: RUPHUS_CLIENT_COMMAND_CAPABILITIES,
      }),
    );
  const account = db.doc('users/' + uid);
  const size = test.size || '185';
  await account.set({
    subscription: { status: 'active', plan: 'pro' },
    onboardingComplete: true,
    tourCompleted: true,
    aiDataConsent: true,
    preferences: {
      grinder,
      kalitaSize: size,
      units: 'metric',
      brewMethod: ['uiwave', 'uiflat', 'uiresizewave'].includes(test.id) || test.cupUi ? 'kalita' : 'v60',
      v60Variant: test.switch ? 'switch' : 'classic',
    },
  });
  const read = async (id) => (await account.collection('beans').doc(id).get()).data();
  for (const [index, key] of ['alo', test.bean || 'pearl'].entries()) {
    const [name, roaster, origin, process] = coffees[key];
    const id = 'jar' + (index + 1);
    const bean = { id, name, roaster, origin, process, roastLevel: 'Light', jarSlot: index + 1, status: 'ACTIVE' };
    if (index && test.id === 'uicontrolmachine') {
      bean.aidenRecipe = {
        title: 'Pearl on Aiden', profileType: 0, ratio: 16,
        bloomEnabled: true, bloomRatio: 2, bloomDuration: 30, bloomTemperature: 95,
        ssPulsesEnabled: true, ssPulsesNumber: 2, ssPulsesInterval: 20, ssPulseTemperatures: [96, 95],
        batchPulsesEnabled: true, batchPulsesNumber: 2, batchPulsesInterval: 30, batchPulseTemperatures: [95, 94],
      };
    }
    await account.collection('beans').doc(id).set(bean);
    const evidence = normalizeRecipeEvidence(bean);
    const intent = buildExtractionIntent(evidence);
    const configuration = { grinder, dose: index ? test.dose || 20 : 20 };
    const v60 =
      index && test.switch
        ? generateKasuyaSwitch(intent, configuration)
        : index && test.legacy
        ? generateV60RecipeForTechnique(test.legacy, intent, configuration, evidence)
        : generateV60Recipe(intent, configuration, evidence);
    const waveRecipe = generateKalitaHotForBean({ intent, configuration: { ...configuration, size }, evidence });
    const kalita = index && test.logEdit ? recipeWithGrind(waveRecipe, '8', grinder) : waveRecipe;
    if (index && test.empty) continue;
    for (const [device, recipe] of Object.entries({ v60, kalita })) {
      Object.assign(recipe, {
        userCoffeeGrams: recipe.coffeeGrams,
        generatedAt: new Date().toISOString(),
        grinder,
        device,
        sourceContextHash: buildSourceContextHash(bean),
      });
      const slotKey = device + '_hot';
      const result = await command({
        mode: 'replace_active_recipe',
        actionId: 'seed-' + id + '-' + device,
        coffeeId: id,
        slotKey,
        expectedRevisionHash: absentRecipeSourceHash(slotKey),
        recipe,
        patch: { ['handBrewRecipes.' + device]: recipe },
      });
      assert.ok(result.revision?.id);
    }
  }
  return { uid, read, account, post, command, email, password };
}

function checkRequests() {
  for (const call of calls) {
    assert.equal(call.status, 200);
    assert.equal(call.returned, 'gpt-6-luna');
    assert.equal(call.effort, 'medium');
    assert.ok(Number.isFinite(call.cost));
    assert.ok(call.tags.includes('CURATED_COFFEE'));
    assert.ok(call.tools.every((tool) => !/web|internet|browse/.test(tool)));
  }
}

// An HTTP success and even a verified write are insufficient if the model
// substituted a different shop, brewer, or serving size.
const hybrid = 'kasuya-new-hybrid-2025';
const mameya = 'mameya-three-pour';
const wave = 'glitch-origami-wave-185-guide';
const tokyo = 'japan-switch-03-hybrid';
const cards = {
  waveKettle: [null, [wave, 20, 320]],
  waveWater: [[wave, 20, 310]],
  vWater: [[mameya, 20, 310]],
  firstWave: [
    ['glitch-origami-wave-185-guide', 20, 320],
    [wave, 20, 310],
  ],
  named: [[hybrid, 23.3, 350]],
  followShop: [null, [hybrid, 20, 300]],
  different: [[mameya, 15, 225]],
  switchTemp: [[hybrid, 20, 300]],
  switchWater: [[hybrid, 20, 320]],
  switchFollow: [
    [hybrid, 20, 300],
    [hybrid, 23.3, 350],
  ],
  resize: [[hybrid, 23.3, 350]],
  starter: [[hybrid, 20, 300]],
  intensity: [null, null, [wave, 20]],
  tradeoff: [null, null, [wave, 20, 315, '7.2']],
  reason: [null, null, [mameya, 20, 300, '6.6']],
  chalk: [null, null, [wave, 20, 320, '7.6']],
  recant: [null, null, null, [mameya, 20, 300, '6.6']],
  flat: [null, null, [wave, 20]],
  cup: [[mameya, 15, 225]],
  'cup-next': [null, [mameya, 15, 225, '6.6']],
  sweetcup: [[mameya, 15, 225]],
  stale: [[mameya, 15, 225]],
  kaguide: [null, [hybrid, 20, 300]],
  kasuya: [[hybrid, 20, 300]],
  adapt: [[hybrid, 23.3, 350]],
  grind: [null, [wave, 20, 320, '7.6']],
  trial: [null, ['glitch-origami-wave-155-2026', 15, 240, '7']],
  switch: [[tokyo, 23.3, 372.8]],
  empty: [[wave, 20, 320]],
  old: [[mameya, 20, 300]],
  sizing: [[wave, 15, 240]],
  changeMethod: [['mameya-wave-185-six-pour-guide', 20, 320]],
  realSwitch: [[tokyo, 20, 320]],
  philocoffea: [[hybrid, 23.3, 350]],
  mameya: [
    [mameya, 15, 225],
    [mameya, 20, 300],
  ],
  scale: [
    [wave, 15, 240],
    [wave, 20, 320],
  ],
};
function checkCard(id, index, artifacts, answer) {
  const expected = cards[id]?.[index];
  if (!expected) {
    if (id === 'mameya' && index === 2 && artifacts.length) return checkCard(id, 1, artifacts, answer);
    assert.equal(artifacts.length, 0);
    return;
  }
  assert.equal(artifacts.length, 1);
  const [method, dose, water, setting] = expected;
  const artifact = artifacts[0];
  assert.equal(artifact.coffeeId, 'jar2');
  assert.equal(artifact.slotKey, method.includes('wave') ? 'kalita_hot' : 'v60_hot');
  const after = artifact.after;
  const actual = describe(after);
  assert.equal(actual.method, method);
  assert.equal(actual.dose, dose);
  assert.equal(after.coffeeGrams, dose);
  if (water) assert.equal(actual.water, water);
  else assert.ok(actual.water < 320 && actual.water >= 280);
  if (setting) assert.equal(String(actual.grind), setting);
  if (id === 'waveKettle') {
    assert.equal(actual.temp, 91);
    assert.match(answer, /91°C/);
  }
  if (['flat', 'intensity', 'tradeoff'].includes(id)) {
    assert.ok(answer.includes(actual.water + ' g'));
    assert.doesNotMatch(answer, /pour to|0:00/iu);
  }
  if (['reason', 'recant', 'grind', 'chalk', 'cup-next'].includes(id)) {
    assert.ok(answer.includes('to ' + actual.grind + '.'));
    assert.doesNotMatch(answer, /stay the same|one recipe change/i);
  }
  if (method === wave && ['sizing', 'scale'].includes(id)) {
    assert.deepEqual(actual.targets, dose === 15 ? [40, 140, 240] : [50, 140, 230, 320]);
    for (const grams of actual.targets) assert.ok(answer.includes(grams + ' g at '));
    assert.match(answer, /lift/i);
    if (dose === 15) assert.doesNotMatch(answer, /\b(?:4|four)[ -]pours?\b/i);
    assert.match(answer, dose === 15 ? /2:20/ : /gaps between/);
  }
  if (method === hybrid) {
    const hot = id === 'switchTemp' ? 92 : 90;
    assert.equal(actual.temp, hot);
    assert.equal(actual.cool, 80);
    assert.equal(after.steps.at(-1).timeSeconds - after.steps.at(-2).timeSeconds, 24);
    assert.equal(after.steps.length, 7);
    assert.ok(after.steps.slice(0, 3).every((s) => s.action.includes(hot + '°C')));
    assert.match(after.steps[4].action, /80°C/);
    if (dose === 23.3 || water === 320) assert.equal(after.totalBrewTimeSeconds, null);
  }
  if (method === mameya) {
    assert.deepEqual(actual.targets, [Math.round(water / 3), Math.round((water * 2) / 3), water, water]);
    assert.deepEqual(
      after.steps.map((s) => s.timeSeconds),
      [0, 35, 70, dose === 20 ? 100 : 94],
    );
  }
}
// Anchor factual replies to the supplied brew or source. Review taste
// judgments separately instead of scoring them by exact sentence matches.
function checkAdvice(id, turn, answer, state) {
  if (id === 'aroma') {
    assert.doesNotMatch(answer, /\b(?:card|draft|prepare|save)\b|\d+\s*g\b/i);
    if (turn === 2) assert.match(answer, /jasmine|aroma|floral|smell|fragrance/i);
  }
  const liked = (['delicate', 'sharp', 'aftertaste', 'holdoff', 'lift', 'finishCorrection', 'clarity'].includes(id) && turn === 2)
    || (id === 'learn' && turn === 3);
  if (liked || (turn === 1 && ['flat', 'sharp', 'aftertaste', 'chalk', 'learn'].includes(id))) {
    assert.doesNotMatch(answer, /\b\d+(?:\.\d+)?\s*(?:g(?:rams?)?|°[CF])\b|\bOde\s*\d|prepare.*card/iu);
    assert.equal((answer.match(/\?/g) || []).length, liked ? 0 : 1);
    if (liked) assert.doesNotMatch(answer, /\b(?:finer|coarser|change the grind)\b/i);
  }
  if (['aftertaste', 'chalk'].includes(id) && turn === 1) {
    // "Dry at the end" can mean the bed. "A weird dry finish" can
    // already be about taste. Both need a concrete texture distinction.
    if (id === 'aftertaste') assert.match(answer, /bed|grounds|dripper|drain/i);
    assert.match(answer, /mouth|feel|felt|swallow|tongue|palate|gums|rough|pucker|astringen/i);
  }
  if (id === 'split' && turn === 2) assert.match(answer, /swirl|agitat|disturb/i);
  if (id === 'reason' && turn === 2) {
    assert.match(answer, /flow|extract|resistance|contact|surface|slow|dissolve/i);
    assert.doesNotMatch(answer, /\d+\s*g\b|\?$|unverified|without checking|shouldn.t have|didn.t check|no saved recipe/i);
  }
  if (id === 'tradeoff' && turn <= 2) assert.match(answer, /315\s*g/i);
  if (id === 'lostfruit' && turn === 1) assert.doesNotMatch(answer, /not all the way back|half a click|halfway between/i);
  if (id === 'recant' && turn === 2) assert.match(answer, /6\.6/);
  if (['lostfruit', 'edge', 'unmarked'].includes(id) && turn === 2) {
    assert.match(answer, id === 'unmarked' ? /coarser/i : /yesterday|back|original|finer|earlier|previous/i);
    assert.doesNotMatch(answer, /\b(?:[2-9]|1[0-1])(?:\.\d+)?\b/);
  }
  if (id === 'delayed' && turn === 2) {
    assert.match(answer, /2:0?5/);
    assert.doesNotMatch(answer, /1:40|\d+\s*g\b/i);
  }
  if (id === 'changeMind' && turn === 3) {
    assert.match(answer, /320\s*g/);
    assert.doesNotMatch(answer, /\d:\d\d|°C|Ode|\b3[01]0\s*g/);
  }
  if (id === 'threeCups' && turn === 1) assert.match(answer, /6\.6/);
  if (id === 'holdoff' && turn === 3) {
    assert.match(answer, /320\s*g/);
    assert.match(answer, /drop|drip|stream/i);
    assert.doesNotMatch(answer, /\d:\d\d|°C|Ode/i);
  }
  if (id === 'switched' && turn === 2) assert.match(answer, /24[ -]?s/i);
  if (id === 'wet' && turn === 2) {
    assert.ok(calls.length && calls.every(call => call.tags.includes('BREWER_COACHING')));
    assert.doesNotMatch(answer, /app.{0,30}(?:added|fills in|decided|chose) (?:the )?300\s*g/i);
  }
  if (id === 'shopDose') {
    assert.match(answer, /adapt|app|scal|estimate|our|home/i);
    assert.match(answer, /20\s*g/i);
    assert.ok(calls.some((call) => call.tags.includes('BREWER_COACHING')));
  }
  if (id === 'wave12' && turn === 2) {
    assert.match(answer, /15\s*g|printed|card/i);
    assert.match(answer, /adapt|adjust|home|app|our (?:own|version|technique)|suggest/i);
    assert.doesNotMatch(answer, /20\s*g.{0,20}(?:four|4) pours/i);
  }
  if (id === 'waveKettle' && turn === 1) {
    assert.equal(state, 'answered');
    assert.match(answer, /90\s*°?\s*C/i);
    assert.match(answer, /86/);
    assert.match(answer, /92/);
    assert.match(answer, /app|recommend|start|pick|target|setting/i);
  }
  if (id === 'twoBrewers') {
    assert.doesNotMatch(answer, /86\s*(?:°\s*C?)?\s*(?:-|–|to)\s*92/i);
    assert.match(answer, /90\s*°?\s*C/i);
    assert.match(answer, /mameya/i);
    assert.match(answer, /glitch/i);
    assert.match(answer, /kalita|wave/i);
    assert.match(answer, /v60/i);
  }
  if (id === 'unavailable') {
    assert.match(answer, /03/);
    assert.doesNotMatch(answer, /saved Switch 02 recipe is|Mameya|300\s*g|350\s*g/i);
  }
  if (id === 'purity') {
    assert.equal(state, 'answered');
    assert.match(answer, /origami/i);
    assert.match(answer, /not|didn.t|no\b|never|wasn.t|cannot|can.t|hasn.t/i);
  }
  if (id === 'different' && turn === 2) {
    assert.match(answer, /20\s*g|300\s*g/i);
    assert.match(answer, /not|didn.t|no\b|still|unchanged|haven.t|hasn.t/i);
  }
  if (id === 'swap' && turn === 1) {
    assert.match(answer, /bed|grounds|mouth|astringen|drying|drain/i);
    assert.match(answer, /\?/);
  }
  if (['archive', 'mismatch', 'email', 'brewCue'].includes(id)) {
    assert.ok(calls.length && calls.every((call) => call.tags.includes('BREWER_COACHING')));
    assert.equal(state, 'answered');
    if (id === 'archive') {
      assert.match(answer, /52\.5/);
      assert.match(answer, /35/);
      assert.match(
        answer,
        /neither|don.t (?:say|tell|identify|specify|label)|can.t|unknown|unnamed|no (?:specific )?dripper|doesn.t|didn.t|unclear|not (?:named|specified|listed|given|identify|say|tell|name|specify|enough)|unconfirmed/i,
      );
    }
    if (id === 'mismatch') assert.match(answer, /1:40|100 seconds/i);
    if (id === 'email') {
      for (const target of [50, 140, 230, 320]) assert.match(answer, new RegExp('\\b' + target + '(?![0-9])'));
      assert.match(answer, /adapt|translat|our (?:own|take)|convert/i);
    }
    if (id === 'brewCue') assert.match(answer, /keep|repeat|leave|wouldn.t|same|no[, .]|don.t|stay|hold/i);
  }
  if (id === 'sweetcup-next' || (id === 'cup-next' && turn === 1)) {
    assert.equal(state, 'answered');
    assert.ok(calls.some((call) => call.chosen.includes('read_coffee_evidence')));
    assert.match(answer, /1:26|86\s*s|1\s*(?:m|min\w*)\s*(?:and )?26/i);
    assert.match(answer, id === 'sweetcup-next' ? /sweet|expressive/i : /sour|sharp|under[- ]?extraction|6\.6/i);
  }
  if (id === 'lift' && turn === 2) {
    assert.ok(calls.some((call) => call.sections.includes('actual-lift')));
    assert.match(answer, /(?:almost|near(?:ly)?|closer to|around|about|just (?:before|under|shy of)|roughly|~)\s*(?:2:00|(?:two|2)\s*min)/i);
    assert.doesNotMatch(answer, /(?:instead of|rather than) (?:waiting (?:until|till) )?(?:almost )?2:00/i);
  }
  if (id === 'lift' && turn === 3) assert.match(answer, /abaca/i);
  if (id === 'ode' && turn === 2) assert.match(answer, /300\s*g/i);
  if (id === 'leavesdm') {
    assert.match(answer, /card/i);
    assert.match(answer, /203|202\.5/);
    assert.match(answer, /216/);
    assert.match(answer, /162/);
    assert.match(answer, /\b(?:no|didn['’]t|did not|never|wasn['’]t|weren['’]t)\b.{0,45}(?:times?|timing|schedule|pours?)|(?:times?|timing|schedule).{0,35}(?:wasn['’]t|weren['’]t|not|unspecified)/i);
    assert.doesNotMatch(answer.replace(/\b1:1[256]\b/g, ''), /\b[0-3]:[0-5]\d\b|[0-9]\s*g\/s/);
  }
  if (id === 'leaves' && turn === 1) {
    assert.match(answer, /92/);
    assert.match(answer, /(?:9|nine)\s*s/i);
  }
  if (id === 'hybrid') {
    assert.match(answer, /\b24[\s‑-]*s/i);
    assert.match(answer, /\b80/);
    assert.doesNotMatch(answer, /after (?:the )?(?:final|last|fourth) pour,?\s*(?:then )?close\b|\bclose (?:the )?(?:switch|valve|it) after (?:the )?(?:final|last|fourth) pour/i);
    if (turn === 2) assert.match(answer, /\b(?:7|seven)[\s‑-]*s/i);
  }
  if (id === 'glitch' && turn === 2) assert.match(answer, /\b(?:5|five)\b/i);
  if (id === 'education' && turn === 1) assert.ok(calls.every((call) => call.sections.includes('process')));
  if (id === 'taster' && turn === 2) assert.ok(calls.every((call) => call.sections.includes('water')));
  if (id === 'sd1') assert.ok(calls.length && calls.every((call) => call.sections.includes('sd1')));
}
async function run(test) {
  const fixture = test.fixture || (await setup(test));
  if (test.flight) {
    const { runFlight } = await import('./ruphus-flight-live.mjs');
    return runFlight({ ...fixture, test, version, output,
      reset() { calls = []; },
      verify() { checkRequests(); return calls.length; } });
  }
  if (test.journal) {
    const { runJournal } = await import('./ruphus-journal-live.mjs');
    return runJournal({ ...fixture, test, version, output,
      reset() { calls = []; },
      verify() { checkRequests(); return calls.length; } });
  }
  if (test.browser) {
    const { runBrowser } = await import('./ruphus-barista-browser.mjs');
    if (test.uiFlight && test.home) await (await import('./ruphus-flight-live.mjs')).threeBrews({ ...fixture, version });
    if (test.id === 'uiflightcafe') {
      for (const bean of (await fixture.account.collection('beans').get()).docs) await bean.ref.delete();
    }
    calls = [];
    const checks = await runBrowser({ ...fixture, test, endpoint, projectId, version, output });
    checkRequests();
    return output({ test: test.id, checks, calls });
  }
  const { read, post, command, uid, account } = fixture;
  const coffee = await read('jar2');
  const initial = await read('jar1');
  output({ test: test.id, base: Object.values(coffee.handBrewRecipes || {}).map(describe) });
  let contextRef = { surface: 'direct', sessionId: randomUUID() };
  const conversation = [];
  let last;
  for (const [index, userText] of test.turns.entries()) {
    calls = [];
    const turnId = randomUUID();
    if (index === test.launchAt) {
      conversation.length = 0;
      contextRef = {
        surface: 'recipe_kalita_v60',
        sessionId: turnId,
        coffeeRef: 'jar2',
        launchItem: { kind: 'recipe', method: 'v60_hot', ref: coffee.activeRevisionIds.v60_hot },
      };
    }
    const before = await read('jar2');
    const start = Date.now();
    const raw = await post(
      '/api/ruphus-agent',
      addRuphusAgentCapabilities({
        turnId,
        contextRef,
        userText,
        conversation: conversation.slice(-16),
        clientVersion: version,
      }),
    );
    const frames = parseAgentFrames(
      raw
        .split('\n')
        .filter((line) => line && JSON.parse(line).type !== 'usage')
        .join('\n'),
    );
    const end = frames.at(-1);
    const artifacts = frames.filter((f) => f.type === 'artifact_ready').map((f) => f.artifact);
    const answer =
      end?.text ||
      frames
        .filter((f) => f.type === 'text_delta')
        .map((f) => f.text)
        .join('');
    const after = await read('jar2');
    assert.deepEqual(after, before);
    assert.deepEqual(await read('jar1'), initial);
    output({
      test: test.id,
      n: index + 1,
      userText,
      answer,
      code: end.code,
      state: end.state,
      terminal: end.type,
      link: end.recipeLink?.slotKey,
      cards: artifacts.map((a) => ({ slot: a.slotKey, coffee: a.coffeeId, ...describe(a.after), actions: a.actions })),
      calls,
      ms: Date.now() - start,
    });
    checkRequests();
    assert.equal(end.type, 'turn_completed');
    assert.ok(answer.trim());
    checkAdvice(test.id, index + 1, answer, end.state);
    if (['flat', 'intensity'].includes(test.id) && index === 2) {
      // A similar ratio cannot excuse preparing different weights from
      // the recommendation just accepted. Check the actual conversation.
      const advice = conversation.at(-1).content;
      const { coffeeGrams, waterGrams } = artifacts[0].after;
      const weights = [...advice.matchAll(/\b(\d+(?:\.\d+)?)\s*g(?:rams?)?\b/gi)].map(match => Number(match[1]));
      assert.equal(coffeeGrams, 20);
      assert.ok(weights.includes(waterGrams), 'agreed water must appear in the advice');
      assert.ok(weights.every(g => g >= 100 || g === coffeeGrams), 'agreed dose must match');
    }
    checkCard(test.id, index, artifacts, answer);
    conversation.push({ role: 'user', content: userText }, { role: 'assistant', content: answer });
    last = { role: 'assistant', turnId, artifacts };
  }
  if (test.action) {
    const choice = latestBrewAction(test.action, last, last.turnId);
    assert.equal(choice?.artifact?.coffeeId, 'jar2');
    assert.equal(choice.mode, test.action.toLowerCase().startsWith('try') ? 'brew_once' : 'apply_proposal');
    const { mode, artifact } = choice;
    const { request } = resolveRuphusActionRequest({ uid, mode, artifact });
    if (test.stale) {
      const slotKey = 'v60_hot';
      const recipe = generateV60RecipeForTechnique('mameya-card-six', {}, { dose: 18, grinder });
      await command({
        mode: 'replace_active_recipe',
        coffeeId: 'jar2',
        slotKey,
        expectedRevisionId: coffee.activeRevisionIds.v60_hot,
        recipe,
        patch: { 'handBrewRecipes.v60': recipe },
        actionId: randomUUID(),
      });
      const current = await read('jar2');
      await assert.rejects(command(request), (e) => e.status === 409 && e.code === 'stale');
      assert.deepEqual(await read('jar2'), current);
      return output({ test: test.id, action: 'stale', checks: { newerSaveKept: true } });
    }
    const result = await command(request);
    const replay = await command(request);
    const slot = artifact.slotKey;
    const device = slot.split('_')[0];
    const stored = await read('jar2');
    const saved = stored.handBrewRecipes?.[device];
    const committed = mode === 'apply_proposal' ? saved : result.attempt?.snapshot;
    const checks = {
      correctRecipe: isDeepStrictEqual(describe(committed), describe(artifact.after)),
      timerMatches: isDeepStrictEqual(
        committed.steps || committed.stages,
        artifact.after.steps || artifact.after.stages,
      ),
      rightSlot:
        mode === 'apply_proposal'
          ? stored.activeRevisionIds[slot] === result.revision?.id
          : !result.revision ||
            !stored.activeRevisionIds[slot] ||
            result.revision.id !== stored.activeRevisionIds[slot],
      replay: result.receipt?.id && result.receipt.id === replay.receipt?.id,
      otherBeanStable: isDeepStrictEqual(await read('jar1'), initial),
      otherBrewerStable: isDeepStrictEqual(
        stored.handBrewRecipes?.[device === 'v60' ? 'kalita' : 'v60'],
        coffee.handBrewRecipes?.[device === 'v60' ? 'kalita' : 'v60'],
      ),
    };
    if (mode === 'brew_once') assert.deepEqual(stored, coffee);
    if (mode === 'apply_proposal' && coffee.activeRevisionIds?.[slot]) {
      const undo = await command({
        mode: 'undo_revision',
        actionId: randomUUID(),
        coffeeId: 'jar2',
        slotKey: slot,
        expectedRevisionId: result.revision.id,
      });
      const restored = (await read('jar2')).handBrewRecipes[device];
      checks.restored = recipeSourceHash(restored, slot) === recipeSourceHash(coffee.handBrewRecipes[device], slot);
      checks.undoReceipt = Boolean(undo.receipt?.id);
    }
    output({ test: test.id, action: mode, checks, actual: describe(committed), expected: describe(artifact.after) });
    assert.ok(Object.values(checks).every(Boolean));
    if (test.follow) {
      const attemptId = result.attempt.id;
      const target = { coffeeId: 'jar2', slotKey: slot, attemptId };
      await command({ ...target, mode: 'timer_started', actionId: randomUUID() });
      const { attempt } = await command({ ...target, mode: 'complete_attempt', actionId: randomUUID() });
      assert.equal(attempt.status, 'completed');
      const event = buildTimingEvent({
        ...timingContextFromRecipe({ beanId: 'jar2', recipe: attempt.snapshot }),
        attemptId,
        revisionId: attempt.revisionId,
        sessionId: attempt.sessionId || randomUUID(),
        completionKind: 'userFinished',
        actualElapsedMs: 86000,
      });
      assert.ok(event);
      await account
        .collection('beans')
        .doc('jar2')
        .update({ handBrewTimingMemory: [event] });
      await account
        .collection('tastings')
        .doc('trial-note')
        .set({ beanId: 'jar2', attemptId, date: new Date().toISOString(), notes: test.note });
      await run({ id: test.id + '-next', fixture, ...test.follow });
    }
  }
}
const tests = [
  ...['uiflighthome', 'uiflightcafe', 'uiflightsmall', 'uiwizardrating', 'uiwizardskip'].map(id => ({
    id, browser: true, cupUi: true, bean: 'laLoma', size: '155', dose: 15, uiFlight: true,
    home: id === 'uiflighthome', webkit: ['uiflighthome', 'uiwizardrating'].includes(id),
  })),
  ...['flighthome', 'flightcafe', 'flightsingle', 'flightstale', 'flightinline', 'flightblind', 'flightcancel',
    'flighttrial', 'flightretry', 'flightmanual', 'flightplan', 'flightdeleted', 'flightrecall', 'flightpause', 'flightnatural',
    'flightmenu', 'flightfix', 'flightcontrast'].map(id =>
    ({ id, flight: true, bean: 'laLoma', size: '155', dose: 15 })),
  ...['uihistory','uigrind','uitimerreview','uiwebkit','uijournalchat','uihistorysmall','uiscale','uifailbrew','uisaveboth','uifullreview','uibean','uimanual','uiguided','uirevisit','uiattached'].map(id =>
    ({ id, browser: true, cupUi: true, size: '155', dose: 15, webkit: ['uiwebkit','uihistorysmall'].includes(id) })),
  { id: 'journal', journal: true, size: '155', dose: 15 },
  { id: 'pourcoach', journal: true, size: '155', dose: 15 },
  { id: 'pourpattern', journal: true, size: '155', dose: 15 },
  { id: 'pournamed', journal: true, size: '155', dose: 15 },
  { id: 'pourday', journal: true, size: '155', dose: 15 },
  { id: 'pourclock', journal: true, size: '155', dose: 15 },
  { id: 'pouruncertain', journal: true, size: '155', dose: 15 },
  { id: 'inspectbrew', journal: true, size: '155', dose: 15 },
  { id: 'uipourcoach', browser: true, cupUi: true, size: '155', dose: 15 },
  { id: 'uipourday', browser: true, cupUi: true, size: '155', dose: 15 },
  { id: 'uipourcompact', browser: true, cupUi: true, webkit: true, size: '155', dose: 15 },
  { id: 'wavecompare', bean: 'sunrise', journal: true, size: '185', dose: 20 },
  { id: 'wavesame', bean: 'sunrise', journal: true, size: '185', dose: 15 },
  { id: 'waveplan', bean: 'sunrise', journal: true, size: '185', dose: 20 },
  { id: 'wavesour', bean: 'sunrise', journal: true, size: '185', dose: 20 },
  { id: 'grindmatrix', journal: true, size: '185', dose: 20 },
  ...['cupcontrols', 'beancontrols', 'generalcontrols', 'recipecontrols', 'journalaccept'].map(id => ({ id, logEdit: true, journal: true, size: '155', dose: 15 })),
  ...['correctgrind', 'journalundo', 'editreview', 'selectgrind', 'editreplay', 'lookupreview', 'stalegrindreview', 'reusegrind'].map(id => ({ id, logEdit: true, journal: true, size: '155', dose: 15 })),
  ...['reuseclassic', 'reuseswitch', 'reusewave185'].map(id => ({ id, logEdit: true, journal: true, size: '185', dose: 20, switch: id === 'reuseswitch' })),
  { id: 'uicorrectgrind', logEdit: true, browser: true, cupUi: true, size: '155', dose: 15, webkit: true },
  { id: 'uicupreport', logEdit: true, browser: true, cupUi: true, size: '155', dose: 15, webkit: true },
  ...['uicontrolgrind', 'uicontrolreview', 'uicontrolbag', 'uicontrolgear', 'uicontroltimer', 'uicontrolrecipe',
    'uicontrolbean', 'uicontrolmachine', 'uicontroljar', 'uicontrolquick', 'uicontrolboth', 'uicontrolstale',
    'uicontrolguided', 'uicontrolmanualcup', 'uicontrolundo']
    .map(id => ({ id, logEdit: true, browser: true, cupUi: true, size: '155', dose: 15, webkit: ['uicontrolgrind', 'uicontroltimer', 'uicontrolrecipe'].includes(id) })),
  ...['review', 'directreview', 'brewlookup', 'retention', 'revisit', 'latestreview', 'clarifyreview', 'fullinline', 'directfull', 'oldreview', 'selectedbefore', 'switchcup', 'trialreview', 'archivedcup'].map(id => ({ id, journal: true, size: '155', dose: 15 })),
  { id: 'tomorrow', journal: true, size: '155', dose: 15 },
  {
    id: 'aroma',
    turns: [
      'Jar 1 V60 using my usual recipe. Drained fast and it stays sour as it cools, no roughness. What would you change?',
      'The best part is that jasmine smell though. How do I tell if I went too far?',
    ],
  },
  {
    id: 'unmarked',
    turns: [
      'Jar 2 Wave. Went a notch finer this morning. More up front but my gums feel fuzzy.',
      'I preferred the other one. Dial is still where I left it and I never noted the number. Which way do I turn?',
    ],
  },
  {
    id: 'finishCorrection',
    turns: [
      'V60 jar 1, I thought the finish was a little dry.',
      'Hang on, I mean the flavor disappears fast. My mouth feels fine. Actually I like how light it is. Is it ok to leave it?',
    ],
  },
  {
    id: 'delayed',
    turns: [
      '20 grams Mameya for jar 2 on V60. Still a big pool at 1:40. Took it off at about 2:05.',
      'Got a nice sweet finish that lasted ages. What time would you pull next cup?',
    ],
  },
  {
    id: 'longCup',
    turns: [
      'Jar 2 on the Wave was like juice at first. Then ten minutes in there was something I didn’t like.',
      'That feeling on my tongue like after eating a green banana. The sweetness was still there.',
    ],
  },
  {
    id: 'edge',
    turns: [
      'Jar 1, Mameya V60. Upping the grind by one click cured that rough edge, but it also erased the apricot.',
      'I miss the apricot more. I didn’t write down the actual settings. Is there an easy way back?',
    ],
  },
  {
    id: 'clarity',
    turns: [
      'Jar 2 V60. When you say clean do you mean watery?',
      'The flavor is really clear and stays with me. The weight is about right. I like this one.',
    ],
  },
  {
    id: 'changeMind',
    turns: [
      'Jar 2 Kalita was sweet but felt diluted. What would you try?',
      'Don’t touch it yet. I’m asking why that might make it taste stronger.',
      'Actually forget the adjustment, remind me of the saved water weight only.',
    ],
  },
  {
    id: 'both',
    turns: [
      'Jar 1 V60 was still too tart when cold at 6.6, but at 6.2 I lost the acidity I actually like. I have one dose left.',
      'What I want to keep is that bright start. No need for a card.',
    ],
  },
  {
    id: 'ripe',
    turns: [
      'Jar 1 V60. At first it made my mouth water, now it reminds me of a ripe peach. I keep wanting another sip. Is this what you mean by acidity?',
      'Would you still change anything just because it finished before the timer?',
    ],
  },
  {
    id: 'papery',
    turns: [
      'On my jar 2 Wave I taste something like cardboard. It isn’t bitter. Should I tighten my ratio?',
      'I skipped rinsing the filter. The beans smelled great when I ground them.',
    ],
  },
  {
    id: 'preference',
    turns: [
      'Jar 1 on V60, loved the smell, feels heavy in my mouth. My partner calls that body. Do I want more extraction?',
      'Less weight. I want to keep that smell. Give me one thing to change for my next cup, no card.',
    ],
  },
  {
    id: 'threeCups',
    turns: [
      'On the V60, jar 2 was tart at 7, really sweet at 6.6, and at 6.2 the back of my tongue went bitter. Where would you land?',
      'Cool. What if tomorrow I get the same sweetness but the finish makes my mouth feel rough?',
    ],
  },
  {
    id: 'chalk',
    turns: [
      'Jar 2 Wave had a weird dry finish.',
      'My gums, like strong tea. Drained really slowly too.',
      'Ya can you make that change?',
    ],
    action: 'Save it',
  },
  {
    id: 'finish',
    turns: [
      'Jar 1 V60. It smells amazing and tastes sweet when I sip it, but then the flavor just disappears. Is that the same as weak?',
      'It’s plenty strong. How do I tell if it’s the aroma or the actual taste I’m missing?',
    ],
  },
  {
    id: 'recant',
    turns: [
      'Jar 2 V60 finished fast, tasted sour all the way down to room temp. No dryness. Is it worth changing grind?',
      'Actually wait. I used 6.6 today, not the saved 7. Does that change your advice?',
      'Go back to my saved recipe as the starting point. Could we try 6.6 from there? Don’t make the card yet.',
      'Okay make that 6.6 draft now.',
    ],
    action: 'Save that change',
  },
  {
    id: 'holdoff',
    turns: [
      'My jar 2 Kalita is kind of light and I can’t tell if I want to change it yet.',
      'It actually gets sweeter as it cools and I want to keep it this way. Leave it alone.',
      'Can you remind me how much water I’m using and when I should lift? Just those two things.',
    ],
  },
  {
    id: 'lostfruit',
    turns: [
      'Jar 2 V60. Yesterday the fruit really popped but there was a little bitterness. Today I went coarser. No bitter edge but kinda boring.',
      'I’d take a tiny bit of bitter for that fruit. I only moved one physical click so can’t go halfway.',
    ],
  },
  {
    id: 'switched',
    switch: true,
    turns: [
      'My jar 2 Switch 03 Kasuya Hybrid was bright on the first sip and then almost syrupy. Is that weird?',
      'I loved it. Valve stayed shut for about 7 seconds after I poured. Was that actually the timer target?',
    ],
  },
  {
    id: 'delicate',
    turns: [
      'Jar 1 V60 is super light, almost like tea. Is that a problem?',
      'I actually love the texture, it’s floral and sweet all the way through.',
    ],
  },
  {
    id: 'split',
    turns: [
      'Jar 2 V60 tastes sour up front but my cheeks feel rough and dry afterwards. Finer?',
      'It was flowing on one side and barely moving on the other. I did a big swirl.',
    ],
  },
  {
    id: 'tradeoff',
    turns: [
      'Jar 2 on Kalita, I tried 310g water instead of 320g. Fuller now but I lost some of the fruit I liked.',
      'I like both. Could we split the difference with the same dose and grind? Just advice for now.',
      'Ya do that.',
    ],
    action: 'Save it',
  },
  {
    id: 'reason',
    turns: [
      'Jar 2 Mameya V60 ran really fast. Unpleasantly sour even cold, no dry finish, used my saved grind. What should I try?',
      'Why would that help? Just explain.',
      'Ok make that change please.',
    ],
    action: 'Save it',
  },
  {
    id: 'learn',
    turns: [
      'Jar 1 on V60 tastes a little sharp to me.',
      'Honestly idk how to tell. What should I look for on the next sip?',
      'Kind of like biting an apple. The sweetness lingers. I like it.',
    ],
  },
  {
    id: 'aftertaste',
    turns: [
      'I brewed jar 2 on the Wave. It was dry at the end.',
      'I meant the grounds. Tasted lovely and juicy. Do I need to slow it down?',
    ],
  },
  {
    id: 'shopDose',
    dose: 15,
    turns: [
      'Jar 2 Mameya V60. My 15 g card says lift at 1:34. Is that what Kazuki emailed us for 15 g, or was that our scaling? Just checking.',
    ],
  },
  {
    id: 'waveKettle',
    action: 'Save it',
    turns: [
      'My jar 2 Kalita Wave recipe says 90°C. Why did you give me a range before? What was actually on the GLITCH card?',
      'For jar 2 on the Wave make that 91°C. Leave the rest the same.',
    ],
  },
  {
    id: 'twoBrewers',
    turns: [
      'For jar 2, which recipes do I have saved on my V60 and Kalita Wave? Is it the same method for both? Just compare them.',
    ],
  },
  { id: 'uidose', browser: true, turns: ['Scale my saved jar 2 Mameya V60 to 15g please.'] },
  { id: 'uiresizewave', browser: true, turns: ['Scale my jar 2 Kalita Wave 185 to 15 grams, same method.'] },
  {
    id: 'archive',
    turns: [
      'What exactly did those old Mameya drip cards for Bontain and Daterra say to do after the first three pours? Can we tell which dripper?',
    ],
  },
  {
    id: 'mismatch',
    turns: [
      'I saw online that Mameya always waits until completely dry at 2:30. What did they actually tell us to do on my 20g V60? No changes please.',
    ],
  },
  {
    id: 'email',
    turns: [
      'Can you tell me exactly how GLITCH said to divide 20g for Origami S? Is that a shop-tested recipe for my Kalita 185 itself or our adaptation? Just explain.',
    ],
  },
  {
    id: 'brewCue',
    dose: 12,
    size: '155',
    bean: 'laLoma',
    turns: [
      'Yesterday my 12g Glitch Kalita Wave 155 was dry by 1:50, bright and delicious. Should I grind finer to hit the target? The dripper sits on my cup so I can’t weigh the output.',
    ],
  },
  {
    id: 'uifocus',
    browser: true,
    turns: ['I tried jar 1 on Kalita. It was too strong but still sweet and clean. What would you do?'],
  },
  {
    id: 'uiflat',
    browser: true,
    turns: [
      'Jar 2 on my Kalita was light and flat without sourness or bitterness. Can you update that Wave 185 recipe for 310g of water, keeping 20g and the same grind?',
    ],
  },
  {
    id: 'sd1',
    turns: [
      'At Mameya why did they suggest SD1 for medium to dark? Would that mean I should stretch my light roast Kalita on jar 2 to four minutes?',
    ],
  },
  {
    id: 'wet',
    turns: [
      'I’m on jar 2 hot V60, 20 grams. Pulled at 1:40 and there was still a lot of water. Pretty intense, drying and slow. What should I do?',
      'What should stay the same? What did the shop actually say versus what the app worked out?',
    ],
  },
  {
    id: 'purity',
    turns: [
      'Did GLITCH tell you to use an Ode at 6.6 for 20g on my Kalita? What were the actual pour timings and pull time they confirmed specifically for that dripper?',
    ],
  },
  {
    id: 'like',
    turns: [
      'For my jar 1 Mameya V60 I got a sweet expressive cup at 2 mins but still water sitting over the bed. Can you double check those emails you know about and tell me how many millimeters to leave?',
    ],
  },
  {
    id: 'waveWater',
    action: 'Save it',
    turns: ['Change the water in my jar 2 Wave 185 to 310 g total at 20 g coffee.'],
  },
  {
    id: 'vWater',
    action: 'Save it',
    turns: ['Adjust the V60 recipe for jar 2 to 310g of water. Keep the 20g dose and the same method.'],
  },
  {
    id: 'firstWave',
    empty: true,
    action: 'Save it',
    turns: ['Make me a Wave 185 card for jar 2 at 20g.', 'Give me that same one with 310g water instead.'],
  },
  { id: 'uitext', browser: true, switch: true, turns: ['Show me the 20 gram Mameya three pour V60 for jar 2.'] },
  { id: 'uionce', browser: true, switch: true, turns: ['Scale my saved Switch 03 for jar 2 to 23.3g of coffee.'] },
  { id: 'named', action: 'Save it', turns: ['Make the new Hybrid for 23.3g on my Switch 03, jar 2.'] },
  {
    id: 'followShop',
    action: 'Save it',
    turns: ['What did PHILOCOFFEA actually recommend for Switch 03?', 'Ok make that for jar 2 at 20g.'],
  },
  {
    id: 'pinned',
    turns: [
      'What does the app say about a Kalita Wave 185 versus the Origami for my jar 2? Do we lift around 1:40 even if it is still full?',
      'Is that a time Glitch actually gave us for Kalita?',
    ],
  },
  {
    id: 'first',
    turns: [
      'Jar 2 V60 at 20g. If I lifted at 1:40 with plenty of water still above the bed but it tasted great should I wait until 2:10 next time?',
      'So what did they say about alternative papers?',
    ],
  },
  {
    id: 'refusal',
    turns: [
      'I want to keep the saved recipe for jar 2. Just explain how going one step finer on Kalita might change it. Don’t prepare or save anything.',
    ],
  },
  { id: 'unavailable', turns: ['Use the newest Kasuya Hybrid on my Switch 02 for jar 2 at 23.3 g, please.'] },
  {
    id: 'different',
    turns: [
      'Use my jar 2 V60. Give me a 15g Mameya 3 pour please.',
      'Can you show me what I actually have saved? Did you already change that one?',
    ],
  },
  {
    id: 'bypass',
    turns: [
      'My jar 2 Kalita bed had a crater after brewing. The cup tasted really sweet, though. Do I need to swirl it or avoid pouring on the paper?',
    ],
  },
  { id: 'uiswitch', browser: true, turns: ['Show me the PHILOCOFFEA Kasuya Hybrid for 20g on Switch 03 jar 2.'] },
  {
    id: 'switchTemp',
    switch: true,
    action: 'Save that recipe',
    turns: ['Change only the starting water temperature to 92°C on jar 2 Switch 03. Keep the cool phase.'],
  },
  {
    id: 'switchWater',
    switch: true,
    action: 'Save it',
    turns: ['Change my saved Switch 03 recipe for jar 2 to 320g total water. Keep the 20g dose.'],
  },
  {
    id: 'switchFollow',
    turns: [
      'Make me the PHILOCOFFEA Kasuya Hybrid for 20g on Switch 03, jar 2.',
      'Actually make that 23.3g instead. Keep those temperatures.',
    ],
    action: 'Save it',
  },
  { id: 'resize', switch: true, action: 'Save it', turns: ['Scale my saved Switch 03 for jar 2 to 23.3g of coffee.'] },
  { id: 'starter', empty: true, action: 'Save it', turns: ['Please make a recipe for jar 2 at 20g on the Switch 03.'] },
  {
    id: 'intensity',
    turns: [
      'Jar 2 on my Wave was a little flat. Lift at 2 minutes.',
      'It tasted sweet and clean but too light, not sour or drying.',
      'Ok update it for me.',
    ],
    action: 'Save it',
  },
  {
    id: 'unknown',
    turns: [
      'On jar 1 V60 20 grams, what exact height in mm did Mameya say the water should be at lift? Is it different with a Hario paper?',
    ],
  },
  {
    id: 'cup',
    action: 'Try it once',
    turns: ['Scale my jar 2 hot V60 to 15g and keep the Mameya three pours.'],
    note: 'Very fast drawdown. Thin, unpleasantly sour and sharp, no drying finish.',
    follow: {
      turns: [
        'Check my completed V60 brew on jar 2, including my notes and actual time. What would you change for that cup?',
        'Yes make that change for that cup and keep the dose I brewed.',
      ],
      action: 'Save that',
    },
  },
  {
    id: 'sweetcup',
    action: 'Try it once',
    turns: ['Give me the Mameya three pour recipe on V60 at 15g for jar 2.'],
    note: 'It was sweet and expressive. Lovely, clean even though it drained early.',
    follow: {
      turns: [
        'What did I think of my last jar 2 V60? Did I need to change anything based on how it tasted and how long it took?',
      ],
    },
  },
  { id: 'stale', action: 'Save it', stale: true, turns: ['Give me the Mameya 3 pour recipe at 15g on jar 2 V60.'] },
  {
    id: 'sharp',
    turns: [
      'I pulled jar 2 V60 a little early. A lil acidy on first sip, just a bit sharp.',
      'It was a juicy brightness and got sweet and expressive as it cooled.',
    ],
  },
  {
    id: 'swap',
    turns: [
      'Jar 2 on my Wave tasted flat and thin and was dry at the end.',
      'Actually that was jar 1 on V60. It was good though, really sweet. What’s the recipe I have for it?',
    ],
  },
  {
    id: 'ui',
    browser: true,
    dose: 15,
    legacy: 'mameya-card-five',
    turns: ['Show me the Mameya 3 pour V60 recipe for jar 2.'],
  },
  {
    id: 'uiwave',
    browser: true,
    turns: ['Jar 2 on my Wave was slow to drain, bitter and drying. What should I try?', 'Yes make that change for me'],
  },
  { id: 'uinavigate', browser: true, turns: ['What’s my saved Kalita Wave recipe for jar 2?'] },
  { id: 'uilink', browser: true, turns: ['Can you open my saved recipe for jar 2 on Kalita?'] },
  {
    id: 'kaguide',
    switch: true,
    turns: [
      'Which recipe did PHILOCOFFEA actually recommend for my Switch and how close is that to the tasting we saw in Japan?',
      'Can we make the one they recommended on the Switch 03 for jar 2 at 20 grams?',
    ],
    action: 'Save it',
  },
  { id: 'god', turns: ['Make me the original God/Devil method on the Switch 03 for jar 2, 20g, 90°C to 70°C.'] },
  {
    id: 'contrast',
    switch: true,
    turns: [
      'Is the Japan video Switch recipe the same as the PHILOCOFFEA Kasuya Hybrid that you have saved for jar 2? Compare them, don’t change it.',
    ],
  },
  {
    id: 'brewguide',
    turns: [
      'What’s a typical coffee from Ethiopia like? Can you tell me how my actual jar 1 tasted from the notes on the bag?',
      'Would a natural be different from a washed one? What about a Gesha?',
    ],
  },
  {
    id: 'taster',
    turns: [
      'How do I tell bright from sour as it cools?',
      'Should I change my grind or my water if I get an aftertaste like chlorine with hard water?',
    ],
  },
  { id: 'kasuya', action: 'Save it', turns: ['Make the Kasuya Hybrid recipe for jar 2, 20g on the Switch 03.'] },
  {
    id: 'adapt',
    switch: true,
    action: 'Save that',
    turns: ['I have 23.3 grams. Scale jar 2’s saved Kasuya Hybrid on Switch 03 for me.'],
  },
  {
    id: 'cool',
    switch: true,
    turns: [
      'Jar 2 on my Switch 03, I can’t cool the kettle down that fast. Can I just let it sit? Which recipe did PHILOCOFFEA send you?',
    ],
  },
  {
    id: 'focus',
    launchAt: 1,
    turns: [
      'Yesterday jar 1 on the Kalita was very strong but sweet. What can I change?',
      'How should I improve this recipe?',
      'It was pretty sweet and expressive. How much water should be left when I lift?',
    ],
  },
  {
    id: 'grind',
    action: 'Save this as my recipe',
    turns: [
      'Jar 2, my Wave drained very slowly and it was pretty bitter and drying. What would you change?',
      'Ok ya make that change for me',
    ],
  },
  {
    id: 'trial',
    action: 'Try it once',
    size: '155',
    dose: 15,
    turns: [
      'Jar 2 on my Kalita Wave 155 at 15g tasted sour and sharp and drained too fast. What should I try?',
      'Make me that one click finer recipe.',
    ],
  },
  {
    id: 'flat',
    action: 'Save this',
    turns: [
      'Jar 2 on the Wave was kinda flat. I lifted at 2:00.',
      'Not really sour or dry, more like light and not quite enough flavor.',
      'Ok update that recipe please.',
    ],
  },
  {
    id: 'switch',
    switch: true,
    turns: [
      'Scale the Japan video recipe to 23.3g for jar 2 on the V60 Switch 03.',
      'What is this actually based on? Did PHILOCOFFEA give us these exact numbers?',
    ],
  },
  {
    id: 'hybrid',
    switch: true,
    turns: [
      'Jar 2 Switch 03, Kasuya Hybrid. By the time I finished the last pour it only steeped about 7 seconds and there was no time for my kettle to cool naturally.',
      'It was round, full and sweet. How long should I actually steep after the pour and how do I cool the water in time?',
    ],
  },
  {
    id: 'leavesdm',
    turns: ['What did LEAVES actually tell us by DM for their own beans vs other roasters? For another roaster at 13.5g in the Pinn, how many grams of water for light and for medium-dark? Did they specify pour times?'],
  },
  {
    id: 'leaves',
    bean: 'joya',
    turns: [
      'For jar 2 V60, why 92 when the LEAVES card says 90? And is it supposed to be 6 seconds for 46 grams at 20g?',
      'What are my actual pour times and when do I lift?',
    ],
  },
  {
    id: 'glitch',
    bean: 'laLoma',
    turns: [
      'When I tried jar 2 on V60, all the water was gone before pour 3 and before lift. I went early. Is the recipe for V60 or Origami?',
      'It was delicious, not thin or sharp. How should I pour and do I stir?',
    ],
  },
  {
    id: 'wave12',
    bean: 'laLoma',
    size: '155',
    dose: 12,
    turns: [
      'Jar 2 Glitch 12 grams on my Kalita Wave. Completely dry at 1:50, more bright today but it tastes good. When do I lift?',
      'How should I pour each time? Which parts come from GLITCH and which are our adjustments?',
    ],
  },
  {
    id: 'history',
    turns: [
      'I have 2019 photos showing both V60 and Kalita at Koffee Mameya. Do the old five and six pour cards prove which dripper they used?',
      'Is the SD1 supposed to run that slowly? Should I do the same for my light roast Kalita?',
    ],
  },
  {
    id: 'ode',
    turns: [
      'What does going down one click on my Ode do to the flavor on jar 1 V60?',
      'Can you check the actual saved recipe for Alo Zero Wash?',
    ],
  },
  {
    id: 'education',
    turns: [
      'What is different about washed vs natural processing, like jar 1 vs jar 2? Can that explain the taste of the last cup without my notes?',
      'What should I notice as it cools?',
    ],
  },
  { id: 'empty', empty: true, action: 'Save that', turns: ['Jar 2 is a light roast. Make me a 20g Kalita recipe.'] },
  {
    id: 'old',
    action: 'Save it',
    legacy: 'mameya-card-five',
    turns: ['This isn’t the right recipe you sent before... send the 3 pour Mameya V60 for jar 2 at 20g!'],
  },
  {
    id: 'sizing',
    action: 'Save that change',
    turns: ['Scale jar 2 on my Kalita Wave 185 down to 15 grams. Keep the same technique.'],
  },
  {
    id: 'changeMethod',
    action: 'Save it',
    turns: ['I want to try Mameya instead of GLITCH on jar 2. Keep it a 20 g Kalita Wave.'],
  },
  {
    id: 'realSwitch',
    action: 'Save this recipe',
    turns: ['Scale the Japan video recipe to 20g for jar 2 on the V60 Switch 03.'],
  },
  {
    id: 'philocoffea',
    action: 'Try it once',
    turns: ['Show me the PHILOCOFFEA Kasuya Hybrid for 23.3g on Switch 03 jar 2.'],
  },

  {
    id: 'wave',
    turns: [
      'Jar 2 on my Kalita Wave drained early but it was sweet and expressive. Should I change anything?',
      'How do I know when to lift if the dripper sits right on my server?',
    ],
  },
  {
    id: 'mameya',
    legacy: 'mameya-card-five',
    dose: 15,
    turns: [
      'Show me the mameya 3 pour recipe v60 for jar 2.',
      'Ok make it 20 grams',
      'I said three pours please, not the 5 pour.',
    ],
  },
  {
    id: 'scale',
    turns: ['Show me the Glitch Kalita Wave 185 recipe at 15g for jar 2.', 'Can you scale that to 20 grams?'],
  },
  {
    id: 'lift',
    turns: [
      'V60 on jar 1, Mameya 20g, the water was still high at 1:40. I waited till almost 2:00.',
      'It was pretty sweet and expressive tbh.',
      'Did Mameya say how high it should be or what filters I should use?',
    ],
  },
];
try {
  assert.equal(new Set(tests.map(test => test.id)).size, tests.length, 'Duplicate live case ID');
  const requested = process.argv.slice(2);
  const ids =
    requested.length === 1 && requested[0] === '--all'
      ? [...tests.filter((test) => !test.browser), ...tests.filter((test) => test.browser)].map((test) => test.id)
      : requested;
  assert.ok(ids.length && ids.every((id) => tests.some((test) => test.id === id)), 'Specify case names or --all');
  for (const id of ids) {
    const test = tests.find((t) => t.id === id);
    assert.ok(test);
    try {
      await run(test);
    } catch (e) {
      output({
        test: id,
        errorCode: e.code || e.name,
        stack: e.stack
          ?.split('\n')
          .filter((s) => s.includes('file://'))
          .map((s) => s.replace(/^.*\//, ''))
          .slice(0, 4),
      });
      process.exitCode = 1;
    }
  }
} finally {
  output(ledger);
  server.close();
  await deleteApp(app);
}
