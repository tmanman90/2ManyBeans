import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { buildOpenAIRequest, createOpenAIProvider, outputParts, RUPHUS_MODEL_NOTES, RUPHUS_MODEL_PROFILES, RUPHUS_OPENAI_MODEL } from '../api/_lib/ruphusProviders/openai.js';
import { RUPHUS_SYSTEM_PROMPT } from '../api/_lib/ruphusPrompt.js';
import { CUP_CONVERSATION } from '../api/_lib/ruphusKnowledge.js';
import { RUPHUS_GPT6_LUNA_PROMPT, RUPHUS_GPT6_LUNA_PROPOSAL_FIELD_DESCRIPTIONS, RUPHUS_GPT6_LUNA_REASONING_EFFORT, RUPHUS_GPT6_LUNA_TOOL_DESCRIPTIONS } from '../api/_lib/ruphusPromptGpt6Luna.js';

const responseEnvelope = (text, intent = 'information', state = 'answered', coffeeRef = null, slot = null) => JSON.stringify({ intent, state, text, coffeeRef, slot });

test('provider instructions preserve partial sensory answers and evidence-backed brewer choices', async () => {
  const requests = [];
  const provider = createOpenAIProvider({ instructions: RUPHUS_SYSTEM_PROMPT, model: 'gpt-5.6-luna', maxOutputTokens: 1, client: { responses: { create: async (request) => {
    requests.push(request);
    return { id: 'sensory-guidance', model: RUPHUS_OPENAI_MODEL, output_text: '', output: [] };
  } } } });
  await provider.runTurn({ context: {}, userText: 'Thin', conversation: [
    { role: 'user', content: 'I used the Kalita recipe and it felt watered down.' },
    { role: 'assistant', content: 'Was it thin but sweet and clean, or sour and sharp?' },
  ], tools: [] });
  const instructions = requests[0].instructions;
  assert.doesNotMatch(instructions, /ask whether they used Aiden, V60, or Kalita/i);
  assert.match(instructions, /"thin" alone does not establish/i);
  assert.match(instructions, /Treat a partial answer as partial/i);
  assert.match(instructions, /do not promise that extraction will stay unchanged/i);
  assert.equal(requests[0].input.at(-1).content, 'Thin');
  // The production model reads its own prompt; the same two rules live there.
  assert.doesNotMatch(RUPHUS_GPT6_LUNA_PROMPT, /ask whether they used Aiden, V60, or Kalita/i);
  assert.match(RUPHUS_GPT6_LUNA_PROMPT, /"Thin" alone does not mean sweet, clean, or not sour/);
  for (const prompt of [instructions, RUPHUS_GPT6_LUNA_PROMPT]) {
    assert.ok(prompt.includes(CUP_CONVERSATION));
    assert.doesNotMatch(prompt, /end with exactly this offer|give the advice in text and offer to prepare|open with what the taste points to/i);
  }
  assert.match(requests[0].input[0].content, /Earlier chat messages omit the lookups/);
});

test('gpt-5.6-luna profile keeps the notes block measured in the December taste replay', () => {
  assert.equal(createHash('sha256').update(RUPHUS_MODEL_NOTES).digest('hex'), '05aea61e0af92ced9674b39ec3679e6a153863b8bc0cdf01e8d574fdda96e855');
  const request = buildOpenAIRequest({ instructions: 'coach', input: [], tools: [], model: 'gpt-5.6-luna', maxOutputTokens: 1 });
  assert.equal(request.model, 'gpt-5.6-luna');
  assert.equal(request.reasoning.effort, 'medium');
  assert.equal(request.instructions, `coach\n\nMODEL NOTES (apply to this conversation):\n${RUPHUS_MODEL_NOTES}`);
});

test('production profile is the exact gpt-6-luna prompt, tool wording and effort measured in the December live taste replay', () => {
  const sha = (value) => createHash('sha256').update(value).digest('hex');
  assert.equal(RUPHUS_OPENAI_MODEL, 'gpt-6-luna');
  assert.deepEqual(Object.keys(RUPHUS_MODEL_PROFILES).sort(), ['gpt-5.6-luna', 'gpt-6-luna']);
  assert.equal(sha(RUPHUS_GPT6_LUNA_PROMPT), 'fd76de7f8009018e2e62fb8881d1d0483525d8fd239079bde99e2c14c48c45d2');
  assert.doesNotMatch(RUPHUS_GPT6_LUNA_TOOL_DESCRIPTIONS.propose_recipe_change, /offer the card/i);
  assert.equal(sha(JSON.stringify(RUPHUS_GPT6_LUNA_TOOL_DESCRIPTIONS)), '3414ed1e328cd1f4e9f6fa5e9e40ddc0801acee524e89fc1b5c83edeb5f56cdd');
  assert.equal(sha(JSON.stringify(RUPHUS_GPT6_LUNA_PROPOSAL_FIELD_DESCRIPTIONS)), 'c13306b35b8181f46a1b38b0089fbb8d4ff8b3d947fa02c72a1c345500bcec5b');
  assert.equal(RUPHUS_GPT6_LUNA_REASONING_EFFORT, 'medium');
  const proposal = { type: 'function', name: 'propose_recipe_change', description: 'old', strict: true, parameters: { type: 'object', additionalProperties: false, required: ['baseline', 'explanation', 'dose'], properties: {
    baseline: { anyOf: [{ type: 'string', description: 'old baseline' }, { type: 'null' }] },
    explanation: { anyOf: [{ type: 'string', description: 'old explanation' }, { type: 'null' }] },
    dose: { anyOf: [{ type: 'number', description: 'kept' }, { type: 'null' }] },
  } } };
  const tools = [{ type: 'function', name: 'read_recipe', description: 'old', strict: true, parameters: { type: 'object', properties: {} } }, proposal, { type: 'function', name: 'not_a_ruphus_tool', description: 'kept', strict: true }];
  const frozen = JSON.stringify(tools);
  const request = buildOpenAIRequest({ instructions: 'the base prompt is not sent to this model', input: [], tools, maxOutputTokens: 900 });
  assert.equal(JSON.stringify(tools), frozen, 'the caller’s tool definitions are not mutated');
  assert.equal(request.model, 'gpt-6-luna');
  assert.equal(request.instructions, RUPHUS_GPT6_LUNA_PROMPT);
  assert.equal(request.reasoning.effort, RUPHUS_GPT6_LUNA_REASONING_EFFORT);
  assert.equal(request.max_output_tokens, 900);
  // Only wording changes: names, order, strictness and parameter shapes stay.
  assert.deepEqual(request.tools.map((tool) => [tool.name, tool.strict]), tools.map((tool) => [tool.name, tool.strict]));
  assert.equal(request.tools[0].description, RUPHUS_GPT6_LUNA_TOOL_DESCRIPTIONS.read_recipe);
  assert.equal(request.tools[1].description, RUPHUS_GPT6_LUNA_TOOL_DESCRIPTIONS.propose_recipe_change);
  assert.equal(request.tools[1].parameters.properties.baseline.anyOf[0].description, RUPHUS_GPT6_LUNA_PROPOSAL_FIELD_DESCRIPTIONS.baseline);
  assert.equal(request.tools[1].parameters.properties.explanation.anyOf[0].description, RUPHUS_GPT6_LUNA_PROPOSAL_FIELD_DESCRIPTIONS.explanation);
  assert.deepEqual(request.tools[1].parameters.properties.dose, proposal.parameters.properties.dose);
  assert.deepEqual(request.tools[1].parameters.required, proposal.parameters.required);
  assert.deepEqual(request.tools[2], tools[2]);
  assert.throws(() => buildOpenAIRequest({ instructions: 'coach', input: [], tools: [], model: 'gpt-6.1-terra', maxOutputTokens: 1 }), (error) => error.code === 'provider_model');
  assert.throws(() => buildOpenAIRequest({ instructions: 'coach', input: [], tools: [], model: 'toString', maxOutputTokens: 1 }), (error) => error.code === 'provider_model');
});

test('OpenAI adapter is pinned, stateless, and provider-neutral', () => {
  const request = buildOpenAIRequest({ instructions: 'coach', input: [{ role: 'user', content: 'coffee' }], tools: [], maxOutputTokens: 1 });
  assert.equal(request.model, RUPHUS_OPENAI_MODEL); assert.equal(request.store, false); assert.equal(request.tools.length, 0);
  assert.equal(request.reasoning.effort, 'medium');
  assert.deepEqual(request.include, ['reasoning.encrypted_content'], 'stateless requests must ask for replayable reasoning');
  assert.equal(request.text.format.type, 'json_schema');
  assert.equal(request.text.format.strict, true);
  assert.deepEqual(request.text.format.schema.required, ['intent', 'state', 'text', 'coffeeRef', 'slot']);
  assert.throws(() => buildOpenAIRequest({ instructions: '', input: [], tools: [], model: 'gpt-4o' }), /unsupported/);
});
test('provider output rejects malformed tool arguments and preserves attribution', () => {
  assert.deepEqual(outputParts({ id: 'resp-1', model: RUPHUS_OPENAI_MODEL, output_text: responseEnvelope('hi'), output: [] }), { text: 'hi', envelope: { intent: 'information', state: 'answered', text: 'hi', coffeeRef: null, slot: null }, toolCalls: [], outputItems: [], requestId: 'resp-1', usage: null, retryCount: 0, model: RUPHUS_OPENAI_MODEL });
  assert.throws(() => outputParts({ output: [{ type: 'function_call', name: 'read_coffee', arguments: '{' }] }), /malformed/);
});

test('provider output rejects truncated, partial, and unknown final envelopes while retaining usage on errors', () => {
  const usage = { input_tokens: 7, output_tokens: 3 };
  for (const output_text of ['{"intent":"information"}', '{"intent":"other","state":"answered","text":"x","coffeeRef":null,"slot":null}', '{"intent":"information","state":"answered","text":"x","coffeeRef":null,"slot":"bad"']) {
    assert.throws(() => outputParts({ id: 'bad-envelope', model: RUPHUS_OPENAI_MODEL, output_text, output: [], usage }), (error) => {
      assert.equal(error.code, 'provider_schema');
      assert.deepEqual(error.usage, usage);
      return true;
    });
  }
  assert.throws(() => outputParts({ id: 'truncated', model: RUPHUS_OPENAI_MODEL, status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output_text: '', output: [], usage }), (error) => {
    assert.equal(error.code, 'provider_incomplete');
    assert.deepEqual(error.usage, usage);
    return true;
  });
  assert.throws(() => outputParts({ id: 'refusal', model: RUPHUS_OPENAI_MODEL, output_text: '', output: [{ type: 'refusal' }], usage }), (error) => {
    assert.equal(error.code, 'provider_refusal');
    assert.deepEqual(error.usage, usage);
    return true;
  });
});

test('provider transport failures are typed without leaking SDK details', async () => {
  for (const [error, code] of [
    [Object.assign(new Error('socket timeout with secret-bearing request'), { code: 'ETIMEDOUT' }), 'provider_timeout'],
    [Object.assign(new Error('upstream overloaded'), { status: 503 }), 'provider_unavailable'],
    [Object.assign(new Error('too many requests'), { status: 429 }), 'provider_rate_limited'],
    [new Error('socket closed'), 'provider_transport'],
  ]) {
    const provider = createOpenAIProvider({ maxOutputTokens: 1, client: { responses: { create: async () => { throw error; } } } });
    await assert.rejects(() => provider.runTurn({ context: {}, userText: 'coffee', tools: [] }), (failure) => {
      assert.equal(failure.code, code);
      assert.doesNotMatch(failure.message, /secret|socket|overloaded|requests|closed/i);
      return true;
    });
  }
});

test('provider appends the newest user turn after authoritative history', async () => {
  const requests = [];
  const provider = createOpenAIProvider({ maxOutputTokens: 1, client: { responses: { create: async (request) => { requests.push(request); return { id: 'r-history', model: RUPHUS_OPENAI_MODEL, output_text: responseEnvelope('done'), output: [] }; } } } });
  await provider.runTurn({ turnId: 'history-turn', context: {}, userText: 'Now tell me about El Vergel.', conversation: [
    { role: 'user', content: 'It tasted watery.' },
    { role: 'assistant', content: 'Try one step finer.' },
  ], tools: [] });
  assert.deepEqual(requests[0].input.slice(-3), [
    { role: 'user', content: 'It tasted watery.' },
    { role: 'assistant', content: 'Try one step finer.' },
    { role: 'user', content: 'Now tell me about El Vergel.' },
  ]);
});

test('continuation refreshes trusted brewer context without losing paired tool history', async () => {
  const requests = [];
  const provider = createOpenAIProvider({ maxOutputTokens: 1, client: { responses: { create: async request => {
    requests.push(request); return { output_text: responseEnvelope('Which taste?'), output: [] };
  } } } });
  const context = { methodBinding: { status: 'locked', slot: 'kalita_hot', displayName: 'hot Kalita', source: 'M2' } };
  await provider.runTurn({ turnId: 'fresh-binding', context, userText: 'How about the Aidan?', tools: [] });
  context.methodBinding = { status: 'locked', slot: 'aiden', displayName: 'Aiden', source: 'M2' };
  await provider.runTurn({ turnId: 'fresh-binding', context, userText: 'How about the Aidan?', tools: [],
    previous: { outputItems: [{ type: 'function_call', call_id: 'read-aiden', name: 'read_recipe', arguments: '{}' }] },
    toolResult: { results: [{ callId: 'read-aiden', result: { slot: 'aiden', recipe: { ratio: 16 } } }] } });
  assert.match(requests[1].input[0].content, /previous recipe focus was Aiden/);
  assert.doesNotMatch(requests[1].input[0].content, /hot Kalita/);
  assert.equal(requests[1].input.filter(item => item.type === 'function_call_output').length, 1);
});

test('app-side evidence without a provider call id is not sent as an orphan function output', async () => {
  const requests=[];
  const provider=createOpenAIProvider({maxOutputTokens:1,client:{responses:{create:async request=>{requests.push(request);return {output_text:responseEnvelope('Ready'),output:[]};}}}});
  await provider.runTurn({context:{},userText:'Review it',tools:[],regeneration:true,previous:{outputItems:[]},
    toolResult:{results:[{name:'propose_recipe_change',result:{ok:true,summary:'Review ready'}}]}});
  assert.equal(requests[0].input.some(item=>item.type==='function_call_output'),false);
  assert.ok(requests[0].input.some(item=>item.role==='developer'&&item.content.includes('Review ready')));
});

test('OpenAI continuation replays prior response items alongside every tool result', async () => {
  const requests = [];
  const provider = createOpenAIProvider({ maxOutputTokens: 1, client: { responses: { create: async (request) => { requests.push(request); return { id: 'r-2', model: RUPHUS_OPENAI_MODEL, output_text: '', output: [] }; } } } });
  await provider.runTurn({ context: {}, userText: 'coffee', tools: [], previous: { outputItems: [{ type: 'reasoning', id: 'reasoning-1', encrypted_content: 'opaque' }] }, toolResult: { results: [{ callId: 'call-1', result: { ok: true } }, { callId: 'call-2', result: { ok: true } }] } });
  assert.equal(requests[0].input[0].role, 'developer');
  assert.deepEqual(requests[0].input[1], { role: 'user', content: 'coffee' });
  assert.deepEqual(requests[0].input.slice(2), [{ type: 'reasoning', id: 'reasoning-1', encrypted_content: 'opaque' }, { type: 'function_call_output', call_id: 'call-1', output: '{"ok":true}' }, { type: 'function_call_output', call_id: 'call-2', output: '{"ok":true}' }]);
});

test('provider adapter keeps app-initiated technique continuation outputs paired', async () => {
  const requests = [];
  const provider = createOpenAIProvider({ maxOutputTokens: 1, client: { responses: { create: async (request) => {
    requests.push(request);
    return { id: 'r-contextual-technique', model: RUPHUS_OPENAI_MODEL, output_text: '', output: [] };
  } } } });
  const callId = 'contextual-technique-options';
  await provider.runTurn({
    turnId: 'contextual-technique-turn',
    context: {},
    userText: 'Show me another one',
    tools: [],
    previous: {
      outputItems: [{
        type: 'function_call',
        call_id: callId,
        name: 'read_technique_options',
        arguments: JSON.stringify({ coffeeRef: 'coffee-1', slot: 'v60_hot' }),
      }],
    },
    toolResult: {
      results: [{
        callId,
        name: 'read_technique_options',
        result: { ok: true, actionable: true, options: [{ id: 'trusted-option' }] },
      }],
    },
    regeneration: true,
  });
  const input = requests[0].input;
  assert.equal(input[0].role, 'developer', 'an app-initiated first read keeps the starting context');
  assert.ok(input.some(item => item.role === 'user' && item.content === 'Show me another one'));
  const call = input.find((item) => item.type === 'function_call' && item.call_id === callId);
  const output = input.find((item) => item.type === 'function_call_output' && item.call_id === callId);
  assert.equal(call?.name, 'read_technique_options');
  assert.equal(output?.output, '{"ok":true,"actionable":true,"options":[{"id":"trusted-option"}]}');
  const functionCallIds = new Set(input.filter((item) => item.type === 'function_call').map((item) => item.call_id));
  for (const item of input.filter((candidate) => candidate.type === 'function_call_output')) {
    assert.ok(functionCallIds.has(item.call_id), `orphan function_call_output: ${item.call_id}`);
  }
});

test('stateless continuation accumulates the complete multi-round input sequence', async () => {
  const requests = [];
  const responses = [
    { id: 'r-1', model: RUPHUS_OPENAI_MODEL, output: [{ type: 'function_call', call_id: 'call-1', name: 'read_coffee', arguments: '{}' }] },
    { id: 'r-2', model: RUPHUS_OPENAI_MODEL, output: [{ type: 'function_call', call_id: 'call-2', name: 'read_recipe', arguments: '{}' }] },
    { id: 'r-3', model: RUPHUS_OPENAI_MODEL, output_text: responseEnvelope('done'), output: [] },
  ];
  const provider = createOpenAIProvider({ maxOutputTokens: 1, client: { responses: { create: async (request) => { requests.push(request); return responses.shift(); } } } });
  const first = await provider.runTurn({ turnId: 'turn-1', context: { coffeeId: 'bean-1' }, userText: 'diagnose', tools: [] });
  const second = await provider.runTurn({ turnId: 'turn-1', context: { coffeeId: 'bean-1' }, userText: 'diagnose', tools: [], previous: first, toolResult: { results: [{ callId: 'call-1', result: { ok: true, data: 'coffee' } }] } });
  await provider.runTurn({ turnId: 'turn-1', context: { coffeeId: 'bean-1' }, userText: 'diagnose', tools: [], previous: second, toolResult: { results: [{ callId: 'call-2', result: { ok: true, data: 'recipe' } }] } });
  assert.equal(requests[2].input[0].role, 'developer');
  assert.equal(requests[2].input[1].role, 'user');
  assert.equal(requests[2].input.filter((item) => item.type === 'function_call_output').length, 2);
  assert.deepEqual(requests[2].input.slice(-3), [
    { type: 'function_call_output', call_id: 'call-1', output: '{"ok":true,"data":"coffee"}' },
    { type: 'function_call', call_id: 'call-2', name: 'read_recipe', arguments: '{}' },
    { type: 'function_call_output', call_id: 'call-2', output: '{"ok":true,"data":"recipe"}' },
  ]);
});

test('regeneration replays every prior tool result and includes corrective instruction', async () => {
  const requests = [];
  const responses = [
    { id: 'r-1', model: RUPHUS_OPENAI_MODEL, output: [{ type: 'function_call', call_id: 'call-1', name: 'read_coffee', arguments: '{}' }] },
    { id: 'r-2', model: RUPHUS_OPENAI_MODEL, output_text: responseEnvelope('bad {"dose":16}'), output: [] },
    { id: 'r-3', model: RUPHUS_OPENAI_MODEL, output_text: responseEnvelope('fresh coffee reply'), output: [] },
  ];
  const provider = createOpenAIProvider({ maxOutputTokens: 1, client: { responses: { create: async (request) => { requests.push(request); return responses.shift(); } } } });
  const first = await provider.runTurn({ turnId: 'regen-1', context: {}, userText: 'diagnose', tools: [] });
  const second = await provider.runTurn({ turnId: 'regen-1', context: {}, userText: 'diagnose', tools: [], previous: first, toolResult: { results: [{ callId: 'call-1', result: { coffee: 'El Vergel', dose: 15 } }] } });
  await provider.runTurn({ turnId: 'regen-1', context: {}, userText: 'diagnose', tools: [], previous: second, correctiveInstruction: 'Return a fresh complete reply with no JSON.', priorToolEvidence: [{ callId: 'call-1', result: { coffee: 'El Vergel', dose: 15 } }], toolResult: { results: [{ callId: 'call-1', result: { coffee: 'El Vergel', dose: 15 } }] }, regeneration: true });
  const regenInput = requests[2].input;
  assert.equal(regenInput.filter((item) => item.type === 'function_call_output').length, 1);
  assert.match(regenInput.at(-1).content, /fresh complete reply/);
});
