import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Blocked, RequestFailed } from '../src/client.js';
import { crawl, urls } from '../src/crawl.js';
import { Store } from '../src/store.js';
import { boardData, mblog, page } from './helpers.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'archive-'));
const lines = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

/** Runs a crawl against canned answers, on a clock that moves two seconds per request. */
function run(root, at, answers, options = {}) {
  let clock = new Date(at).getTime();
  const asked = [];
  const client = {
    async get(url) {
      clock += 2000;
      asked.push(url);
      let answer = answers[url] ?? null;
      if (typeof answer === 'function') answer = answer(asked.filter((u) => u === url).length);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  return crawl({
    client, store: new Store(root), boards: 1, log() {}, now: () => new Date(clock),
    wait: async (ms) => { clock += ms; }, ...options,
  }).then((summary) => ({ ...summary, asked }));
}

test('a post is stored once a day, its counts every time', async () => {
  const root = tmp();
  const answers = {
    [urls.board]: boardData('甲'),
    [urls.hot('甲')]: page(mblog(1, { comments_count: 4 }), mblog(2)),
    [urls.realtime('甲')]: page(mblog(1, { comments_count: 4 })),
    [urls.comments(1)]: { total_number: 4, data: [{ id: 9, text: 'c', user: { id: 5 } }] },
  };
  const first = await run(root, '2026-12-31T17:12:00Z', answers); // 01:12 on 1 January in Beijing
  assert.equal(first.ok, true);
  answers[urls.hot('甲')] = page(mblog(1, { comments_count: 5, attitudes_count: 50 }), mblog(2, { edit_count: 1 }), mblog(3));
  await run(root, '2026-12-31T18:12:00Z', answers);

  assert.deepEqual(lines(`${root}/posts/2027-01-01/0112.jsonl`).map((p) => p.id), ['1', '2']);
  assert.deepEqual(lines(`${root}/posts/2027-01-01/0212.jsonl`).map((p) => p.id), ['2', '3']);
  assert.equal(lines(`${root}/comments/2027-01-01/0112.jsonl`).length, 1);
  assert.equal(lines(`${root}/comments/2027-01-01/0212.jsonl`).length, 0);
  const [second] = lines(`${root}/runs/2027-01-01/0212.json`);
  assert.deepEqual(second.topics[0].hot[0], { id: '1', run: '0112', likes: 50, comments: 5, reposts: 1 });
  assert.equal(second.topics[0].hot[1].run, '0212');
  const [day] = lines(`${root}/days/2027-01-01.json`);
  assert.deepEqual(day.runs.map((r) => r.run), ['0112', '0212']);
  assert.equal(day.boards.ok, 2);
});

test('boards are taken on time, over midnight too, and their new topics are crawled', async () => {
  const root = tmp();
  const { topics } = await run(root, '2026-12-31T15:45:00Z', {
    [urls.board]: (nth) => (nth === 1 ? boardData('甲') : nth === 2 ? new RequestFailed('http 418') : boardData('甲', '乙')),
  }, { boards: 4 });
  assert.deepEqual(topics.map((t) => t.title), ['甲', '乙']);
  const before = lines(`${root}/boards/2026-12-31.jsonl`);
  const after = lines(`${root}/boards/2027-01-01.jsonl`);
  assert.deepEqual([...before, ...after].map((b) => b.at.slice(11, 16)), ['23:45', '23:55', '00:05', '00:15']);
  assert.equal(before[1].error, 'http 418');
  assert.deepEqual(lines(`${root}/days/2026-12-31.json`)[0].boards.missed, [before[1].at]);
});

test('when blocked, what was found is still written and the run has failed', async () => {
  const root = tmp();
  const summary = await run(root, '2027-01-01T01:12:00Z', {
    [urls.board]: boardData('甲', '乙'),
    [urls.hot('甲')]: page(mblog(1, { isLongText: true })),
    [urls.realtime('甲')]: new Blocked('three in a row'),
  });
  assert.equal(summary.ok, false);
  assert.equal(summary.stopped, 'three in a row');
  assert.deepEqual(summary.missed, [{ what: 'topic_realtime', key: '甲', why: 'three in a row' }]);
  assert.equal(lines(`${root}/posts/2027-01-01/0912.jsonl`)[0].truncated, true);
});

test('a post whose long text failed is tried again in the next run', async () => {
  const root = tmp();
  const answers = {
    [urls.board]: boardData('甲'),
    [urls.hot('甲')]: page(mblog(1, { isLongText: true })),
    [urls.longText(1)]: new RequestFailed('http 500'),
  };
  await run(root, '2027-01-01T01:12:00Z', answers);
  answers[urls.longText(1)] = { longTextContent: '全文' };
  await run(root, '2027-01-01T02:12:00Z', answers);
  assert.equal(lines(`${root}/posts/2027-01-01/1012.jsonl`)[0].text, '全文');
  const third = await run(root, '2027-01-01T03:12:00Z', answers);
  assert.ok(!third.asked.includes(urls.longText(1)));
});

test('running out of time is recorded as missed', async () => {
  const { missed, ok } = await run(tmp(), '2027-01-01T01:12:00Z', { [urls.board]: boardData('甲') }, { contentMinutes: 0 });
  assert.deepEqual(missed.map((m) => m.why), ['out of time', 'out of time']);
  assert.equal(ok, false);
});
