// Everything that knows where the archive lives and how it is stored.
// The rest of the page only sees the shapes returned from here.

const RAW = "https://raw.githubusercontent.com";
const INDEX = `${RAW}/weibo-archive/weibo-archive.github.io/index`; // derived, see index_builder/
const DATA = `${RAW}/yetanothercheer/Archive/main`; // snapshots of 2021 to 2026

const cache = new Map();
function getJson(url) {
  if (!cache.has(url)) {
    const request = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${r.status}`);
      return r.json();
    });
    request.catch(() => cache.delete(url));
    cache.set(url, request);
  }
  return cache.get(url);
}

/** "2026-12-24T23:51" in Beijing time, for a snapshot path of any era. */
const beijing = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 16);
export const timeOfPath = (path) =>
  beijing(Date.parse(path.split("/").pop().replace(/\.json$/, "")));

/** ["2021-09", ..., "2026-12"] */
export const getMonths = () => getJson(`${INDEX}/months.json`);

/**
 * One month of boards, without any posts.
 * snaps:  [{ path, time }]            oldest first
 * topics: Map(title => [{ snap, rank }]) rank 0 is the pinned entry
 */
const months = new Map();
export async function getMonth(month) {
  if (!months.has(month)) {
    const raw = await getJson(`${INDEX}/${month}.json`);
    const snaps = raw.snaps.map((path) => ({ path, time: timeOfPath(path) }));
    const topics = new Map();
    for (const [title, flat] of Object.entries(raw.topics)) {
      const seen = [];
      for (let i = 0, snap = 0; i < flat.length; i += 2) {
        snap += flat[i];
        seen.push({ snap: snaps[snap], rank: flat[i + 1] });
      }
      topics.set(title, seen);
    }
    months.set(month, { month, snaps, topics });
  }
  return months.get(month);
}

/** Titles on the board of one snapshot, by rank. */
export function boardOf(month, snap) {
  const board = [];
  for (const [title, seen] of month.topics)
    for (const s of seen) if (s.snap === snap) board.push({ title, rank: s.rank });
  return board.sort((a, b) => a.rank - b.rank);
}

const count = (v) => (Number.isFinite(+v) ? +v : 0);

/** Snapshots written by the first two crawlers (2021 to 2026). */
function readPost(post, kind) {
  return {
    key: `${post.user}|${post.created_at}`,
    kind,
    user: post.user,
    text: post.text || "",
    time: beijing(Date.parse(post.created_at)),
    likes: count(post.attitudes_count),
    comments: count(post.comments_count),
    reposts: count(post.reposts_count),
    // Only the number: sinaimg.cn answers 403 to other sites.
    pics: (post.pic_ids || []).length,
    // Kept by the crawler in early 2022 only.
    link: /^\d+$/.test(post.id) ? `https://m.weibo.cn/detail/${post.id}` : null,
    replies: (post.comments || []).map((c) => ({
      user: c.user,
      text: c.text,
      likes: count(c.like_count),
    })),
  };
}

/** Posts collected for a topic in one snapshot. */
export async function getPosts(snap, title) {
  const url = `${DATA}/${snap.path.split("/").map(encodeURIComponent).join("/")}`;
  const { archive } = await getJson(url);
  const topic = archive.find((t) => t.title === title);
  if (!topic) return [];
  return ["hot", "realtime"].flatMap((kind) =>
    (Array.isArray(topic[kind]) ? topic[kind] : []).map((p) => readPost(p, kind))
  );
}

export const weiboSearch = (title) =>
  `https://s.weibo.com/weibo?q=${encodeURIComponent(`#${title}#`)}`;
