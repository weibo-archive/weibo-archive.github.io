import { Blocked, RequestFailed } from './client.js';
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

/** A topic that was begun in time may go on for this long after it. */
const GRACE_MINUTES = 2;

const minutes = (n) => n * 60_000;

/**
 * One run: the hot search board once, then the topics that need it. Those are,
 * in this order, the ones the previous run had no time for, the ones that are
 * new on the board, and the ones last crawled `refreshHours` ago or longer.
 * Everything found is written, also when Weibo stops answering halfway.
 */
export async function crawl({
  client, store, contentMinutes = 8, refreshHours = 4, commentedPosts = 3, maxTopics = Infinity,
  now = () => new Date(), stopped = () => false, log = console.log,
}) {
  const startedAt = now().getTime();
  const start = beijing(now());
  const day = dayOf(start);
  const run = runOf(start);
  const seen = store.seen(day);
  const { crawledAt, left: leftBefore } = store.history(day);

  const topics = [];
  const posts = [];
  const comments = [];
  const missed = [];
  let requested = 0;
  let stopReason;

  const elapsed = () => now().getTime() - startedAt;

  async function takeBoard() {
    try {
      const board = parseBoard(await client.get(urls.board));
      store.appendBoard(day, { at: start, ...board });
      log(`热搜榜：${board.hot.length} 条`);
      return board.hot.filter((item) => !item.ad);
    } catch (error) {
      if (error instanceof Blocked) stopReason = error.message;
      store.appendBoard(day, { at: start, error: error.message });
      log(`热搜榜失败：${error.message}`);
      return undefined;
    }
  }

  /** Which topics to crawl now, most urgent first. */
  function choose(board) {
    const rankOf = new Map(board.map(({ title, rank }) => [title, rank]));
    const age = (title) => startedAt - crawledAt.get(title);
    const leftover = leftBefore.filter((title) => !crawledAt.has(title));
    const fresh = board.map((item) => item.title).filter((title) => !crawledAt.has(title));
    const stale = board
      .map((item) => item.title)
      // A few minutes of slack, as no two runs start at the same minute.
      .filter((title) => crawledAt.has(title) && age(title) >= minutes(refreshHours * 60 - 10))
      .sort((a, b) => age(b) - age(a));
    log(`要抓的话题：上次没抓完 ${leftover.length} 个，新上榜 ${fresh.filter((t) => !leftover.includes(t)).length} 个，更新 ${stale.length} 个`);
    return [...new Set([...leftover, ...fresh, ...stale])].map((title) => ({ title, rank: rankOf.get(title) }));
  }

  /** Fetches one thing. Returns undefined, and notes it, when that fails. */
  async function get(what, key, url) {
    requested++;
    if (!stopReason && stopped()) stopReason = 'asked to stop';
    let why = stopReason;
    if (!why && elapsed() > minutes(contentMinutes + GRACE_MINUTES)) why = 'out of time';
    if (!why) {
      try {
        return await client.get(url);
      } catch (error) {
        if (error instanceof Blocked) stopReason = error.message;
        else if (!(error instanceof RequestFailed)) throw error;
        why = error.message;
        log(`  没抓到 ${what} ${key}：${why}`);
      }
    }
    missed.push({ what, key, why });
    return undefined;
  }

  /** Returns whether anything came back at all. */
  async function crawlTopic({ title, rank }) {
    const before = { posts: posts.length, comments: comments.length, missed: missed.length };
    const pages = {
      hot: await get('topic_hot', title, urls.hot(title)),
      realtime: await get('topic_realtime', title, urls.realtime(title)),
    };
    if (pages.hot === undefined && pages.realtime === undefined) return false;

    const hot = postsIn(pages.hot);
    const hotIds = new Set(hot.map((m) => String(m.id)));
    const at = beijing(now());
    for (const m of new Map([...hot, ...postsIn(pages.realtime)].map((m) => [String(m.id), m])).values()) {
      const id = String(m.id);
      const old = seen.get(id);
      const edits = m.edit_count ?? 0;
      if (old && edits <= old.edits && !(old.truncated && hotIds.has(id))) continue;
      // Long texts cost a request each, so the passing realtime posts keep their first lines only.
      const expand = m.isLongText && (hotIds.has(id) || (old && !old.truncated));
      const longText = expand ? (await get('long_text', id, urls.longText(id)))?.longTextContent : undefined;
      const post = parsePost(m, { seen: at, topic: title, longText });
      posts.push(post);
      seen.set(id, { ...old, run, edits, truncated: Boolean(post.truncated) });
    }

    const discussed = hot
      .filter((m) => m.comments_count > 0)
      .sort((a, b) => b.comments_count - a.comments_count)
      .slice(0, commentedPosts)
      .filter((m) => wantsComments(m, seen.get(String(m.id))));
    for (const m of discussed) {
      const data = await get('comments', String(m.id), urls.comments(m.id));
      if (!data?.data?.length) continue;
      const row = parseComments(data, m, beijing(now()));
      comments.push(row);
      seen.get(row.post).commentTotal = row.total;
    }

    const list = (data) => postsIn(data).map((m) => ({ id: String(m.id), run: seen.get(String(m.id)).run, ...counts(m) }));
    topics.push({ title, rank, hot: list(pages.hot), realtime: list(pages.realtime) });
    log(`  新微博 ${posts.length - before.posts} 条，热评 ${comments.length - before.comments} 组` +
      (missed.length > before.missed ? `，没抓到 ${missed.length - before.missed} 项` : ''));
    return true;
  }

  const board = await takeBoard();
  const queue = choose(board ?? []).slice(0, maxTopics);
  const left = [];
  try {
    for (const [i, topic] of queue.entries()) {
      if (stopReason || stopped() || elapsed() > minutes(contentMinutes)) {
        left.push(...queue.slice(i));
        break;
      }
      log(`话题 ${i + 1}/${queue.length} ${topic.title}`);
      if (!(await crawlTopic(topic))) left.push(topic);
    }
  } catch (error) {
    // A bug or an answer of an unknown shape. Keep what there is, and fail.
    stopReason = error.message;
    log(error.stack);
  }

  const ok = Boolean(board) && !stopReason && missed.length <= requested * MAX_MISSED_SHARE;
  const summary = {
    start, end: beijing(now()), ok, ...(stopReason && { stopped: stopReason }),
    topics, left: left.map((topic) => topic.title), missed,
  };
  store.writeRun(day, run, { ...summary, posts, comments });
  if (stopReason) log(`提前结束：${stopReason}`);
  if (left.length) log(`没来得及抓的话题：${left.length} 个，下次优先`);
  log(`${ok ? '完成' : '失败'}：${topics.length} 个话题，${posts.length} 条微博，${comments.length} 组热评，` +
    `${requested} 次请求中 ${missed.length} 次没抓到，用时 ${Math.round(elapsed() / 1000)} 秒`);
  return summary;
}

/** Once a day per post, and again when the discussion has at least doubled. */
function wantsComments(m, { commentTotal } = {}) {
  if (commentTotal === undefined) return true;
  return m.comments_count >= commentTotal * 2 && m.comments_count >= commentTotal + 20;
}
