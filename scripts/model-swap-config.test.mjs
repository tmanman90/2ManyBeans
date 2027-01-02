// Guards the 2026-11-24 model swaps. The bug it pins: a thinking model with
// only maxOutputTokens set spends the cap on thinking and the reply is cut off
// (gemini-2.5-flash cut off web research 7 of 7 and photo reading 6 of 6).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildClaudeParams, ALLOWED_MODELS, CHAT_MODEL, FALLBACK_MODEL, REFUSAL_TEXT, refusalNotice } from '../api/_lib/claudeShared.js';
import { MODEL_PRICING } from '../api/_lib/modelPricing.js';

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');

// Returns the source of the call whose body names `feature`.
function callFor(source, feature) {
  const at = source.indexOf(`feature: '${feature}'`);
  assert.ok(at > 0, `no call with feature ${feature}`);
  const start = source.lastIndexOf('await ', at);
  return source.slice(start, source.indexOf('});', at));
}

test('Claude models never spend the cap on thinking', () => {
  assert.deepEqual(ALLOWED_MODELS, [CHAT_MODEL, FALLBACK_MODEL]);
  const chat = buildClaudeParams({ model: CHAT_MODEL, maxTokens: 800, messages: [] });
  assert.deepEqual(chat.thinking, { type: 'between_tools' }, 'Sonnet 5.5 rejects thinking: disabled');
  const fallback = buildClaudeParams({ model: FALLBACK_MODEL, maxTokens: 800, messages: [] });
  assert.deepEqual(fallback.thinking, { type: 'disabled' });
  for (const p of [chat, fallback]) assert.deepEqual(p.output_config, { effort: 'low' });
});

test('every thinking call sets its effort and leaves room in the cap', () => {
  const sites = [
    ['../src/lib/gemini.js', 'webResearch', 'gemini-4-hydrogen', /thinkingLevel: 'low'/],
    ['../src/lib/gemini.js', 'imageAnalysis', 'gemini-4-hydrogen', /thinkingLevel: 'low'/],
    ['../src/lib/gemini.js', 'beanScan', 'gpt-6.2-sol', /reasoningEffort: 'low'/],
    ['../src/lib/gemini.js', 'chatSearch', 'gpt-6.1-terra', /reasoningEffort: 'low'/],
    ['../src/lib/claude.js', 'tastingCoach', 'gpt-6-luna', /reasoningEffort: 'low'/],
    ['../src/lib/claude.js', 'recommendation', 'gpt-6.1-terra', /reasoningEffort: 'low'/],
    ['../src/lib/beanResearch.js', 'beanResearch', 'gpt-6-luna', /reasoningEffort: 'low'/],
  ];
  for (const [file, feature, model, effort] of sites) {
    const call = callFor(read(file), feature);
    assert.match(call, new RegExp(`model: '${model.replace(/\./g, '\\.')}'`), `${feature} model`);
    assert.match(call, effort, `${feature} effort`);
    assert.match(call, /maxTokens: 4000/, `${feature} cap must leave room for thinking`);
  }
  const handBrew = callFor(read('../src/lib/handbrew.js'), 'handBrewRecipe');
  assert.match(handBrew, /model: 'gpt-6\.1-terra'/);
  assert.match(handBrew, /reasoningEffort: 'none'/);
});

test('proxies accept the new models and forward the effort settings', () => {
  const gemini = read('../api/gemini.js');
  assert.match(gemini, /'gemini-4-hydrogen'/);
  assert.match(gemini, /thinkingConfig: \{ thinkingLevel: safeThinkingLevel \}/);
  assert.doesNotMatch(gemini, /flash-preview-05-20|flash-image-preview/);
  const openai = read('../api/openai.js');
  for (const m of ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol']) assert.ok(openai.includes(`'${m}'`), m);
  assert.match(openai, /reasoning_effort: reasoningEffort/);
  assert.match(openai, /feature: 'aiScans', freeLimit: 3/, 'free bag scans keep their 3-scan meter');
  const shot = read('../api/product-shot.js');
  assert.match(shot, /await createProductShot\(buffer/);
  assert.doesNotMatch(shot, /images\.(edit|generate)|PRODUCT_SHOT_PROMPT|OPENAI_API_KEY/);
});

test('every new model has a price entry', () => {
  for (const m of ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-image-2.6-sunburst', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'gemini-4-hydrogen']) {
    assert.ok(MODEL_PRICING[m], m);
  }
});

test('a declined chat turn shows one plain line, not an empty bubble', () => {
  assert.equal(refusalNotice({ stopReason: 'refusal', wroteText: false }), REFUSAL_TEXT);
  assert.equal(refusalNotice({ stopReason: 'refusal', wroteText: true }), null, 'never append to a partial reply');
  assert.equal(refusalNotice({ stopReason: 'end_turn', wroteText: false }), null);
  const stream = read('../api/claude-stream.js');
  const stop = stream.slice(stream.indexOf("event.type === 'message_stop'"));
  assert.ok(stop.indexOf('refusalNotice') < stop.indexOf("type: 'usage'"), 'the notice is sent before the stream ends');
});

test('chat search lists each cited page once', async () => {
  process.env.OPENAI_API_KEY ||= 'test-placeholder-key';
  const { citedSources } = await import('../api/openai.js');
  const cite = (url, title) => ({ type: 'url_citation', url, title });
  const output = [
    { type: 'web_search_call' },
    { type: 'message', content: [{ annotations: [cite('https://a.example', 'A'), cite('https://b.example', 'B'), cite('https://a.example', 'A again')] }] },
  ];
  assert.deepEqual(citedSources(output), [{ title: 'A', url: 'https://a.example' }, { title: 'B', url: 'https://b.example' }]);
});
