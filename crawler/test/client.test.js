import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Blocked, Client, RequestFailed } from '../src/client.js';

const json = (body) => new Response(JSON.stringify(body));
function clientFor(...answers) {
  const state = { waits: [], visits: 0 };
  const client = new Client({
    visitUrl: 'v', log() {},
    visit: async () => ({ cookie: `n=${++state.visits}`, userAgent: 'ua' }),
    wait: async (ms) => void state.waits.push(ms),
    fetch: async () => (answers.length > 1 ? answers.shift() : answers[0])(),
  });
  return { client, state };
}
const refuse = () => new Response('', { status: 418 });

test('waits one to three seconds before each request', async () => {
  const { client, state } = clientFor(() => json({ ok: 1, data: 5 }));
  assert.equal(await client.get('u'), 5);
  assert.equal(await client.get('u'), 5);
  assert.equal(state.waits.length, 2);
  assert.ok(state.waits.every((ms) => ms >= 1000 && ms <= 3000));
  assert.equal(state.visits, 1);
});

test('"nothing here" is null, not a failure', async () => {
  assert.equal(await clientFor(() => json({ ok: 0, msg: '这里还没有内容' })).client.get('u'), null);
});

test('backs off when refused, then carries on', async () => {
  const { client, state } = clientFor(refuse, refuse, () => json({ ok: 1, data: 1 }));
  assert.equal(await client.get('u'), 1);
  assert.deepEqual(state.waits.filter((ms) => ms > 3000), [30_000, 60_000]);
});

test('gives up on one request, and stops for good after three in a row', async () => {
  const { client } = clientFor(refuse);
  await assert.rejects(client.get('u'), RequestFailed);
  await assert.rejects(client.get('u'), RequestFailed);
  await assert.rejects(client.get('u'), Blocked);
});

test('an expired visitor identity is renewed once per request', async () => {
  const expired = () => json({ ok: -100 });
  const { client, state } = clientFor(expired, () => json({ ok: 1, data: 1 }));
  assert.equal(await client.get('u'), 1);
  assert.equal(state.visits, 2);
  await assert.rejects(clientFor(expired).client.get('u'), /needs login/);
});
