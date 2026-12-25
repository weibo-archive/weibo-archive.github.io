import { Blocked, RequestFailed, sleep } from './client.js';
import { counts, parseBoard, parseComments, parsePost, postsIn } from './parse.js';
import { beijing, dayOf, runOf } from './time.js';

const API = 'https://m.weibo.cn/api/container/getIndex?containerid=';
const search = (type, title) =>
  `${API}${encodeURIComponent(`100103type=${type}&q=#${title}#&t=10`)}&page_type=searchall`;

export const urls = {
  board: `${API}${encodeURIComponent('106003type=25&t=3&disable_hot=1&filter_type=realtimehot')}`,
  hot: (title) => search(60, title),
  realtime: (title) => search(61, title),
  longText: (id) => `https://m.weibo.cn/statuses/extend?id=${id}`,
  comments: (id) => `https://m.weibo.cn/comments/hotflow?id=${id}&mid=${id}&max_id_type=0`,
};

/** Too large a share of missing requests makes a run a failed one. */
const MAX_MISSED_SHARE = 0.1;

const minutes = (n) => n * 60_000;

/**
 * One run: the hot search board every few minutes and, in between, the posts,
 * long texts and comments of every topic on it. Everything found is written,
 * also when Weibo stops answering halfway.
 */
export async function crawl({
  client, store, boards = 6, boardMinutes = 10, contentMinutes = 55, maxTopics = Infinity,
  now = () => new Date(), wait = sleep, stopped = () => false, log = console.log,
}) {
  const startedAt = now().getTime();
  const start = beijing(now());
  const day = dayOf(start);
  const run = runOf(start);
  const seen = store.seen(day);

  const topics = new Map(); // title -> { title, rank, hot, realtime }
  const found = new Map(); // post id -> { m, topic, seen }, in the order found
  const posts = [];
  const comments = [];
  const missed = [];
  let boardsTaken = 0;
  let boardsFailed = 0;
  let requested = 0;
  let stopReason;

  const elapsed = () => now().getTime() - startedAt;
  const boardDueIn = () => (boardsTaken < boards ? boardsTaken * minutes(boardMinutes) - elapsed() : Infinity);

  async function takeBoard() {
    boardsTaken = Math.max(boardsTaken, Math.floor(elapsed() / minutes(boardMinutes))) + 1;
    const at = beijing(now());
    try {
      const board = parseBoard(await client.get(urls.board));
      store.appendBoard(dayOf(at), { at, ...board });
      for (const { title, rank, ad } of board.hot) {
        if (!ad && !topics.has(title) && topics.size < maxTopics) topics.set(title, { title, rank, hot: [], realtime: [] });
      }
      log(`board ${at}: ${board.hot.length} titles`);
    } catch (error) {
      boardsFailed++;
      store.appendBoard(dayOf(at), { at, error: error.message });
      log(`board ${at} failed: ${error.message}`);
      if (error instanceof Blocked) throw error;
    }
  }

  /** Fetches one thing for the content part. Returns undefined, and notes it, when that fails. */
  async function get(what, key, url) {
    if (stopped()) throw new Blocked('asked to stop');
    if (boardDueIn() <= 0) await takeBoard();
    requested++;
    if (elapsed() > minutes(contentMinutes)) {
      missed.push({ what, key, why: 'out of time' });
      return undefined;
    }
    try {
      return await client.get(url);
    } catch (error) {
      missed.push({ what, key, why: error.message });
      if (error instanceof RequestFailed) return undefined;
      throw error;
    }
  }

  async function crawlTopic(topic) {
    for (const list of ['hot', 'realtime']) {
      const data = await get(`topic_${list}`, topic.title, urls[list](topic.title));
      for (const m of postsIn(data)) {
        const id = String(m.id);
        const old = seen.get(id);
        const isNew = !old || (m.edit_count ?? 0) > old.edits || (old.truncated && old.run !== run);
        if (isNew) {
          seen.set(id, { ...old, run, edits: m.edit_count ?? 0, truncated: Boolean(m.isLongText) });
          found.set(id, { m, topic: topic.title, seen: beijing(now()), store: true });
        } else if (!found.has(id)) {
          found.set(id, { m, store: false });
        }
        topic[list].push({ id, run: seen.get(id).run, ...counts(m) });
      }
    }
  }

  const done = { topics: new Set(), posts: new Set(), comments: new Set() };

  function savePost(id, { m, topic, seen: at }, longText) {
    if (done.posts.has(id)) return;
    done.posts.add(id);
    posts.push(parsePost(m, { seen: at, topic, longText }));
  }

  async function content() {
    // Later boards add topics, so go round until nothing is left.
    for (;;) {
      const topic = [...topics.values()].find((t) => !done.topics.has(t.title));
      if (topic) {
        done.topics.add(topic.title);
        await crawlTopic(topic);
        continue;
      }
      const post = [...found].find(([id, f]) => f.store && !done.posts.has(id));
      if (post) {
        const [id, f] = post;
        const data = f.m.isLongText ? await get('long_text', id, urls.longText(id)) : undefined;
        savePost(id, f, data?.longTextContent);
        continue;
      }
      const commented = [...found].find(([id, { m }]) => !done.comments.has(id) && wantsComments(m, seen.get(id)));
      if (!commented) return;
      const [id, { m }] = commented;
      done.comments.add(id);
      const data = await get('comments', id, urls.comments(id));
      if (data?.data?.length) comments.push(parseComments(data, m, beijing(now())));
    }
  }

  try {
    await takeBoard();
    for (;;) {
      await content();
      const due = boardDueIn();
      if (due === Infinity || stopped()) break;
      await wait(Math.min(Math.max(due, 0), 5000));
      if (boardDueIn() <= 0) await takeBoard();
    }
  } catch (error) {
    stopReason = error.message;
    log(`stopped early: ${error.message}`);
    if (!(error instanceof Blocked)) log(error.stack);
  }

  // Posts whose long text was never asked for still have their first lines.
  for (const [id, f] of found) if (f.store) savePost(id, f);

  const ok = !stopReason && boardsFailed <= boards / 2 && topics.size > 0 && missed.length <= requested * MAX_MISSED_SHARE;
  const summary = { start, end: beijing(now()), ok, ...(stopReason && { stopped: stopReason }), topics: [...topics.values()], missed };
  store.writeRun(day, run, { ...summary, posts, comments });
  log(`${ok ? 'ok' : 'FAILED'}: ${topics.size} topics, ${posts.length} posts, ${comments.length} comment lists, ` +
    `${missed.length} of ${requested} missed, ${boardsFailed} boards failed`);
  return summary;
}

/** Once a day per post, and again when the discussion has at least doubled. */
function wantsComments(m, { commentTotal } = {}) {
  if (!m.comments_count) return false;
  if (commentTotal === undefined) return true;
  return m.comments_count >= commentTotal * 2 && m.comments_count >= commentTotal + 20;
}
