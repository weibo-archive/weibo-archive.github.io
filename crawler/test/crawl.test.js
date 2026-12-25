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
    client, store: new Store(root), log() {}, now: () => new Date(clock), ...options,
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
  await run(root, '2026-12-31T21:12:00Z', answers);

  assert.deepEqual(lines(`${root}/posts/2027-01-01/0112.jsonl`).map((p) => p.id), ['1', '2']);
  assert.deepEqual(lines(`${root}/posts/2027-01-01/0512.jsonl`).map((p) => p.id), ['2', '3']);
  assert.equal(lines(`${root}/comments/2027-01-01/0112.jsonl`).length, 1);
  assert.equal(lines(`${root}/comments/2027-01-01/0512.jsonl`).length, 0);
  const [second] = lines(`${root}/runs/2027-01-01/0512.json`);
  assert.deepEqual(second.topics[0].hot[0], { id: '1', run: '0112', likes: 50, comments: 5, reposts: 1 });
  assert.equal(second.topics[0].hot[1].run, '0512');
  const [day] = lines(`${root}/days/2027-01-01.json`);
  assert.deepEqual(day.runs.map((r) => r.run), ['0112', '0512']);
  assert.equal(day.boards.ok, 2);
});

test('only new topics are crawled, and older ones again after a few hours', async () => {
  const root = tmp();
  const answers = { [urls.board]: boardData('甲') };
  const titles = async (at) => (await run(root, at, answers)).topics.map((t) => t.title);
  assert.deepEqual(await titles('2026-12-31T15:07:00Z'), ['甲']); // 23:07 in Beijing
  answers[urls.board] = boardData('甲', '乙');
  assert.deepEqual(await titles('2026-12-31T16:07:00Z'), ['乙']); // the next day
  assert.deepEqual(await titles('2026-12-31T16:37:00Z'), []);
  assert.deepEqual(await titles('2026-12-31T19:02:00Z'), ['甲']);
});

test('topics there was no time for come first in the next run, on the board or not', async () => {
  const root = tmp();
  const first = await run(root, '2027-01-01T01:07:00Z', { [urls.board]: boardData('甲', '乙') }, { contentMinutes: 0.05 });
  assert.deepEqual(first.topics.map((t) => t.title), ['甲']);
  assert.deepEqual(first.left, ['乙']);
  assert.equal(first.ok, true);
  const second = await run(root, '2027-01-01T01:37:00Z', { [urls.board]: boardData('丙') });
  assert.deepEqual(second.topics.map((t) => t.title), ['乙', '丙']);
});

test('comments are for the most discussed posts only', async () => {
  const { asked } = await run(tmp(), '2027-01-01T01:12:00Z', {
    [urls.board]: boardData('甲'),
    [urls.hot('甲')]: page(...[5, 9, 0, 7, 8].map((n, i) => mblog(i, { comments_count: n }))),
    [urls.realtime('甲')]: page(mblog(10, { comments_count: 99 })),
  });
  assert.deepEqual(asked.filter((u) => u.includes('hotflow')), [1, 4, 3].map(urls.comments));
});

test('long texts are fetched for hot posts, and later for a post that becomes hot', async () => {
  const root = tmp();
  const long = mblog(1, { isLongText: true });
  const answers = { [urls.board]: boardData('甲'), [urls.realtime('甲')]: page(long), [urls.longText(1)]: { longTextContent: '全文' } };
  await run(root, '2027-01-01T01:12:00Z', answers);
  assert.equal(lines(`${root}/posts/2027-01-01/0912.jsonl`)[0].truncated, true);
  await run(root, '2027-01-01T05:12:00Z', answers);
  assert.deepEqual(lines(`${root}/posts/2027-01-01/1312.jsonl`), []);
  answers[urls.hot('甲')] = page(long);
  await run(root, '2027-01-01T09:12:00Z', answers);
  assert.equal(lines(`${root}/posts/2027-01-01/1712.jsonl`)[0].text, '全文');
});

test('when blocked, what was found is still written and the run has failed', async () => {
  const root = tmp();
  const summary = await run(root, '2027-01-01T01:12:00Z', {
    [urls.board]: boardData('甲', '乙'),
    [urls.hot('甲')]: page(mblog(1, { isLongText: true, comments_count: 2 })),
    [urls.realtime('甲')]: new Blocked('three in a row'),
  });
  assert.equal(summary.ok, false);
  assert.equal(summary.stopped, 'three in a row');
  assert.deepEqual(summary.missed.map((m) => m.what), ['topic_realtime', 'long_text', 'comments']);
  assert.deepEqual(summary.left, ['乙']);
  assert.equal(summary.asked.length, 3);
  assert.equal(lines(`${root}/posts/2027-01-01/0912.jsonl`)[0].truncated, true);
});

test('a failed board is recorded, and the topics left over are still crawled', async () => {
  const root = tmp();
  await run(root, '2027-01-01T01:07:00Z', { [urls.board]: boardData('甲', '乙') }, { contentMinutes: 0.05 });
  const { ok, topics } = await run(root, '2027-01-01T01:37:00Z', { [urls.board]: new RequestFailed('http 418') });
  assert.equal(ok, false);
  assert.deepEqual(topics.map((t) => t.title), ['乙']);
  const boards = lines(`${root}/boards/2027-01-01.jsonl`);
  assert.equal(boards[1].error, 'http 418');
  assert.deepEqual(lines(`${root}/days/2027-01-01.json`)[0].boards, { ok: 1, missed: [boards[1].at] });
});

test('the log says how far the run is, and what failed', async () => {
  const log = [];
  await run(tmp(), '2027-01-01T01:12:00Z', {
    [urls.board]: boardData('甲', '乙'),
    [urls.hot('甲')]: page(mblog(1, { comments_count: 1 }), mblog(2)),
    [urls.comments(1)]: { total_number: 1, data: [{ id: 9, text: 'c', user: { id: 5 } }] },
    [urls.hot('乙')]: new RequestFailed('http 418'),
  }, { log: (line) => log.push(line) });
  assert.deepEqual(log, [
    '热搜榜：2 条',
    '要抓的话题：上次没抓完 0 个，新上榜 2 个，更新 0 个',
    '话题 1/2 甲',
    '  新微博 2 条，热评 1 组',
    '话题 2/2 乙',
    '  没抓到 topic_hot 乙：http 418',
    '  新微博 0 条，热评 0 组，没抓到 1 项',
    '失败：2 个话题，2 条微博，1 组热评，5 次请求中 1 次没抓到，用时 12 秒',
  ]);
});
