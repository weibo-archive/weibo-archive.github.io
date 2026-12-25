import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBoard, parseComments, parseHtml, parsePost } from '../src/parse.js';
import { boardData, mblog, user } from './helpers.js';

test('text keeps line breaks and emoji, and gives up its topics and links', () => {
  const html = '看<a href="https://m.weibo.cn/search?x"><span class="surl-text">#话题#</span></a><br />' +
    '<span class="url-icon"><img alt="[doge]" src="x"></span> <a href="/n/某人">@某人</a> ' +
    '<a href="https://weibo.cn/sinaurl?u=https%3A%2F%2Fexample.com%2Fa"><span>网页链接</span></a> 1 &lt; 2';
  assert.deepEqual(parseHtml(html), {
    text: '看#话题#\n[doge] @某人 网页链接 1 < 2',
    tags: ['话题'],
    links: [{ text: '网页链接', url: 'https://example.com/a' }],
  });
});

test('an emoji name cannot smuggle markup into the text', () => {
  assert.equal(parseHtml('<img alt="<b>x</b>">').text, '<b>x</b>');
});

test('board: ads and the pinned entry take no rank, categories are split from heat', () => {
  const data = boardData('置顶', '一', '广告', '二');
  const [pinned, one, ad, two] = data.cards[0].card_group;
  Object.assign(pinned, { pic: 'https://x/img_search_stick%403x.png', desc_extr: undefined });
  Object.assign(one, { icon: 'https://simg.s.weibo.com/moter/flags/2_0.png' });
  Object.assign(ad, { promotion: {}, desc_extr: '' });
  Object.assign(two, { desc_extr: '综艺 294542', icon: 'https://simg.s.weibo.com/moter/flags/32_0.png' });
  assert.deepEqual(parseBoard(data).hot, [
    { title: '置顶', pinned: true },
    { rank: 1, title: '一', heat: 999, tag: '热', flag: 2 },
    { title: '广告', ad: true },
    { rank: 2, title: '二', heat: 294542, kind: '综艺', flag: 32 },
  ]);
});

test('board: a page without the hot list is an error, not an empty board', () => {
  assert.throws(() => parseBoard({ cards: [] }), /not found/);
  assert.throws(() => parseBoard(null), /not found/);
});

test('post: fields are named and empty ones left out', () => {
  const m = mblog(7, {
    region_name: '发布于 浙江', edit_count: 2, pic_ids: ['p1'], source: '汽车博主',
    user: user(9, { verified_type: 0, verified_reason: '汽车博主' }),
    page_info: { type: 'video', page_title: '视频', object_id: 'o', play_count: '3万次播放',
      page_pic: { url: 'c.jpg' }, media_info: { duration: 7.5, stream_url: 'expires' } },
  });
  assert.deepEqual(parsePost(m, { seen: 'S', topic: 'T' }), {
    id: '7', bid: 'b7', seen: 'S', topic: 'T', at: '2026-12-25T00:16:38+08:00', text: 'post 7',
    user: { id: '9', name: 'user9', vtype: 0, verified: '汽车博主', followers: '12' },
    region: '浙江', edits: 2, likes: 3, comments: 0, reposts: 1, pics: ['p1'],
    video: { title: '视频', cover: 'c.jpg', seconds: 7.5, plays: '3万次播放', oid: 'o' },
  });
});

test('post: a long text that could not be fetched is marked, a reposted post is nested', () => {
  const m = mblog(1, { isLongText: true, retweeted_status: mblog(2, { user: null }) });
  assert.equal(parsePost(m).truncated, true);
  assert.equal(parsePost(m).repost_of.id, '2');
  const full = parsePost(m, { longText: '全文' });
  assert.equal(full.text, '全文');
  assert.equal(full.truncated, undefined);
});

test('comments: five at most, and nothing about who wrote them', () => {
  const comment = (id, by) => ({ id, created_at: 'Fri Dec 25 00:16:38 +0800 2026', text: `c${id}`, like_count: 1,
    total_number: 0, source: '来自广东', user: user(by) });
  const out = parseComments({ total_number: 9, data: [comment(1, 1), ...[2, 3, 4, 5, 6].map((i) => comment(i, 5))] }, mblog(7), 'AT');
  assert.equal(out.total, 9);
  assert.equal(out.top.length, 5);
  assert.deepEqual(out.top[0], { id: '1', at: '2026-12-25T00:16:38+08:00', text: 'c1', likes: 1, replies: 0, by_author: true });
  assert.equal(out.top[1].by_author, undefined);
  assert.doesNotMatch(JSON.stringify(out), /user\d|广东/);
});
