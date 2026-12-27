import assert from 'node:assert/strict';
import test from 'node:test';
import { sessionReplayInputs, sessionConversationForProvider, writeActiveSession, persistedMessagesForTurn } from '../api/ruphus-agent.js';
import { clientSessionWrite, startNewChat, reconcileChatSession, orderedSessionWriter } from '../src/lib/ruphus/session.js';

const message = (id, role = 'user') => ({ id, role, text: id, createdAt: 1000 });

test('a delayed user-only write cannot replace the server answer on that same turn', () => {
  const request = { ...message('request'), turnId: 'turn' };
  const pending = { protocolVersion: 1, messages: [request] };
  const complete = persistedMessagesForTurn({ turnId: 'turn', priorMessages: [request], userText: 'request',
    turnResult: { ok: true, text: 'here', artifacts: [{ id: 'review' }] } });
  assert.deepEqual(complete.map(m => m.role), ['user', 'assistant']);
  const remoteSession = { ...pending, messages: complete };
  assert.equal(clientSessionWrite(pending, { remoteSession }).skip, true);
  const other = { ...request, turnId: 'next-turn' };
  assert.equal(clientSessionWrite({ ...pending, messages: [other] }, { remoteSession }).data.messages.at(-1).turnId, 'next-turn');
  assert.equal(persistedMessagesForTurn({ turnId: 'next-turn', priorMessages: [request], userText: 'request',
    turnResult: { ok: true, text: 'here' } }).length, 3);
});

test('an already persisted question leaves the previous recommendation last for this turn only', () => {
  const previous = message('try 21 g coffee with 320 g water', 'assistant');
  const reply = { ...message('yes'), turnId: 't' };
  const session = { lastActivityAt: 1000, messages: [previous, reply] };
  const read = turnId => sessionReplayInputs({ session, turnId, now: 1000, conversation: [reply] }).conversation;
  assert.deepEqual(read('t'), [{ role: 'assistant', content: previous.text }]);
  assert.equal(read('next').at(-1).content, 'yes');
  assert.equal(session.messages.length, 2);
  session.boundaryIndex = 1;
  assert.deepEqual(read('t'), []);
});

test('pending chat writes finish in order and a failed transaction does not block a saved receipt', async () => {
  const events = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const write = orderedSessionWriter('owner', async label => {
    events.push(label);
    if (label === 'question') await gate;
    if (label === 'answer') throw new Error('interrupted');
  });
  const question = write('question');
  const failed = assert.rejects(write('answer'), /interrupted/);
  const remounted = orderedSessionWriter('owner', label => events.push(label));
  const saved = remounted('receipt');
  await orderedSessionWriter('other', () => {})();
  assert.deepEqual(events, ['question']);
  release();
  await Promise.all([question, failed, saved]);
  assert.deepEqual(events, ['question', 'answer', 'receipt']);
});

test('local failed-auth turn survives an older remote transcript without replacing server evidence', () => {
  const remote = { protocolVersion: 1, contextRef: { sessionId: 'chat-a' }, messages: [message('earlier')], boundaryIndex: 0, updatedAt: 1000, ledger: { entries: [{ summary: 'server evidence' }] } };
  const local = { ...remote, updatedAt: 2000, ledger: { entries: [{ summary: 'stale local' }] }, messages: [...remote.messages,
    { ...message('new question'), createdAt: 2000 },
    { ...message('auth failure', 'assistant'), createdAt: 2001, errored: true, retry: { kind: 'agent', text: 'new question' } },
  ] };
  const restored = reconcileChatSession(local, remote);
  assert.deepEqual(restored.messages.map(item => item.id), ['earlier', 'new question', 'auth failure']);
  assert.deepEqual(restored.ledger, remote.ledger);
  assert.deepEqual(reconcileChatSession(local, restored).messages, restored.messages, 'no duplicate retry bubble');
  const successful = { ...remote, messages: [...remote.messages, local.messages[1], { ...message('answered', 'assistant'), createdAt: 2002 }] };
  assert.deepEqual(reconcileChatSession(local, successful).messages, successful.messages, 'a remotely answered turn is not marked failed');
  assert.deepEqual(reconcileChatSession(local, { ...remote, boundaryIndex: 1 }), { ...remote, boundaryIndex: 1 }, 'New chat wins');
  assert.deepEqual(reconcileChatSession(local, { ...remote, contextRef: { sessionId: 'chat-b' } }), { ...remote, contextRef: { sessionId: 'chat-b' } });
  assert.deepEqual(reconcileChatSession(local, null).messages.map(item => item.id), local.messages.map(item => item.id), 'first offline chat is not erased by absent remote');
});

test('durable retry bubbles remain UI state rather than model conversation', () => {
  const session = { lastActivityAt: 1000, boundaryIndex: 0, messages: [
    message('question'),
    { ...message('transport failed', 'assistant'), errored: true, retry: { kind: 'agent', text: 'question' } },
    message('useful answer', 'assistant'),
  ] };
  assert.deepEqual(sessionConversationForProvider(session, { now: 1001 }), [
    { role: 'user', content: 'question' },
    { role: 'assistant', content: 'useful answer' },
  ]);
});
function store(initial) {
  let data = structuredClone(initial);
  let writes = 0;
  const ref = { collection: () => ref, doc: () => ref };
  return {
    get data() { return data; },
    get writes() { return writes; },
    replace(next) { data = structuredClone(next); },
    db: {
      collection: () => ref,
      async runTransaction(callback) {
        return callback({
          async get(target) {
            assert.equal(target, ref);
            return { exists: data != null, data: () => structuredClone(data) };
          },
          set(target, next) {
            assert.equal(target, ref);
            writes += 1;
            data = structuredClone(next);
          },
        });
      },
    },
  };
}

test('late successful and failed turns cannot restore an archived conversation', async () => {
  const before = { protocolVersion: 1, messages: [message('old-question')], boundaryIndex: 0, lastActivityAt: 1000 };
  const memory = store(before);
  const reset = clientSessionWrite(startNewChat(before, { now: 2000 }), { resetContext: true, archiveActive: true, remoteSession: before }).data;
  memory.replace(reset);
  for (const messages of [[...before.messages, message('late-answer', 'assistant')], before.messages]) {
    const wrote = await writeActiveSession(memory.db, 'owner', { ...before, messages }, { expectedBoundaryIndex: 0 });
    assert.equal(wrote, false);
    assert.deepEqual(memory.data, reset);
  }
  assert.equal(memory.writes, 0);
});

test('the next turn may commit within the new boundary without losing archived history', async () => {
  const before = { protocolVersion: 1, messages: [message('archived'), message('new-question')], boundaryIndex: 1, lastActivityAt: 2000 };
  const memory = store(before);
  assert.equal(await writeActiveSession(memory.db, 'owner', { ...before, messages: [...before.messages, message('new-answer', 'assistant')] }, { expectedBoundaryIndex: 1 }), true);
  assert.equal(memory.data.boundaryIndex, 1);
  assert.deepEqual(memory.data.messages.map(item => item.id), ['archived', 'new-question', 'new-answer']);
  assert.equal(memory.writes, 1);
});

test('first turn can persist when no active session existed', async () => {
  const memory = store(null);
  assert.equal(await writeActiveSession(memory.db, 'owner', { protocolVersion: 1, messages: [message('first')], boundaryIndex: 0 }, { expectedBoundaryIndex: 0 }), true);
  assert.equal(memory.data.messages[0].id, 'first');
});
