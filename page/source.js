// Everything that knows where the archive lives and how it is stored.
// The rest of the page only sees the shapes returned from here.

const RAW = "https://raw.githubusercontent.com";
const INDEX = `${RAW}/weibo-archive/data-2027/index`; // derived, see index_builder/. In the data repository of this year.
const OLD = `${RAW}/weibo-archive/data-2021-2026/main`; // whole snapshots, 2021 to 2026
const NEW = (repo) => `${RAW}/weibo-archive/${repo}/main`; // data-2027 and later

// The front page can be scrolled through all years, so what was not used for long is let go.
const KEEP_FILES = 60;
const KEEP_MONTHS = 8;
function keep(map, key, value, most) {
  map.delete(key);
  map.set(key, value);
  if (map.size > most) map.delete(map.keys().next().value);
  return value;
}

const cache = new Map();
function get(url, parse) {
  const known = cache.get(url);
  if (known) return keep(cache, url, known, KEEP_FILES);
  const request = fetch(url).then(async (r) => {
    if (!r.ok) throw new Error(`${r.status}`);
    return parse(await r.text());
  });
  request.catch(() => cache.delete(url));
  return keep(cache, url, request, KEEP_FILES);
}
const getJson = (url) => get(url, JSON.parse);
const getLines = (url) =>
  get(url, (text) => text.split("\n").filter(Boolean).map((line) => JSON.parse(line)));

/* Times are "2026-12-24T23:51", always in Beijing time. */
const beijing = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 16);

/** ["2021-09", ..., "2026-12"] */
export const getMonths = () => getJson(`${INDEX}/months.json`).catch(notReady);

/** The index is missing only until the archive was read for the first time. */
function notReady(error) {
  if (error.message === "404") error.notReady = true;
  throw error;
}

/** { "2021-09": [0, 0, 0, 5, ...] }: how many boards each day of a month has. */
export const getDays = () => getJson(`${INDEX}/days.json`);

function readSnap(id) {
  const [folder, name] = id.split("/");
  return folder.startsWith("data-")
    ? { id, time: name, repo: folder }
    : { id, time: beijing(Date.parse(name.replace(/\.json$/, ""))) };
}

/**
 * One month of boards, without any posts.
 * snaps:  [{ id, time, repo }]                 oldest first, repo only for the new format
 * topics: Map(title => [{ snap, rank, later }]) rank 0 is pinned, later means it was
 *         not on that board but came up within the same hour
 */
const months = new Map();
export async function getMonth(month) {
  if (months.has(month)) return keep(months, month, months.get(month), KEEP_MONTHS);
  const url = `${INDEX}/${month}.json`;
  const raw = await getJson(url);
  cache.delete(url); // Kept below in a better shape.
  const snaps = raw.snaps.map(readSnap);
  const topics = new Map();
  for (const [title, flat] of Object.entries(raw.topics)) {
    const seen = [];
    for (let i = 0, snap = 0; i < flat.length; i += 2) {
      snap += flat[i];
      seen.push({ snap: snaps[snap], rank: flat[i + 1] % 100, later: flat[i + 1] >= 100 });
    }
    topics.set(title, seen);
  }
  return keep(months, month, { month, snaps, topics }, KEEP_MONTHS);
}

/* Titles for the search. A file only changes together with its version, so it is
   kept in the browser until then, and the next search has nothing to download. */
const STORE = "titles";
const openStore = async () => {
  try {
    return await caches.open(STORE);
  } catch {
    return null; // Private windows and the like. The search works without.
  }
};

/** Files with the titles of all months: [{ name, version }], newest first. */
export async function getTitleFiles() {
  const versions = await getJson(`${INDEX}/titles.json`).catch(notReady);
  const files = Object.keys(versions).sort().reverse().map((name) => ({ name, version: versions[name] }));
  const current = new Set(files.map(storedAs));
  openStore()
    .then(async (store) => {
      for (const { url } of (await store?.keys()) || []) if (!current.has(url)) store.delete(url);
    })
    .catch(() => {});
  return files;
}
const storedAs = ({ name, version }) => `${INDEX}/titles/${name}.json?${version}`;

/** [{ month, titles, first, best }], newest month first. */
const titles = new Map();
export function getTitles(file) {
  const key = storedAs(file);
  if (!titles.has(key)) {
    const request = readTitles(file, key);
    request.catch(() => titles.delete(key));
    titles.set(key, request);
  }
  return titles.get(key);
}
async function readTitles(file, key) {
  const store = await openStore();
  const stored = await store?.match(key).catch(() => null);
  let data = await stored?.json().catch(() => null);
  if (!data) {
    const response = await fetch(`${INDEX}/titles/${file.name}.json`);
    if (!response.ok) throw new Error(`${response.status}`);
    const text = await response.text();
    data = JSON.parse(text);
    // GitHub may still hand out the previous file for some minutes.
    if (data.version === file.version) store?.put(key, new Response(text)).catch(() => {});
  }
  return Object.entries(data.months)
    .map(([month, { titles, first, best }]) => {
      let at = Date.parse(`${month}-01T00:00+08:00`);
      return { month, titles, best, first: first.map((minutes) => (at += minutes * 60e3)) };
    })
    .reverse();
}
export const timeOf = beijing;

const dayOf = (snap) => snap.time.slice(0, 10);

const boardFiles = (snaps) => [...new Set(snaps.filter((s) => s.repo).map((s) => `${NEW(s.repo)}/boards/${dayOf(s)}.jsonl`))];

/**
 * What was on the boards of a day, the hottest first: [{ title, best }], with the best
 * rank, Infinity if only pinned. Boards of 2021 to 2026 have no heat, there the best
 * rank counts, and then on how many boards a topic was.
 */
export async function getListed({ snaps, topics }, day) {
  const listed = new Map();
  for (const [title, all] of topics) {
    const seen = all.filter((s) => dayOf(s.snap) === day);
    if (!seen.length) continue;
    listed.set(title, {
      title,
      best: Math.min(...seen.filter((s) => s.rank).map((s) => s.rank), Infinity),
      boards: seen.length,
      heat: 0,
      high: Infinity, // The best rank among the boards with heat.
    });
  }
  // The index has only one board an hour and no heat, so the new format is read in full.
  // Without a file there is still what the index has.
  const files = boardFiles(snaps.filter((s) => dayOf(s) === day));
  const boards = (await Promise.all(files.map((file) => getLines(file).catch(() => [])))).flat();
  const heats = new Map(); // By rank, over the day.
  const ads = new Set();
  for (const { hot } of boards)
    for (const { title, rank, heat, pinned, ad } of hot || []) {
      if (ad) ads.add(title);
      if (ad || pinned) continue;
      if (heat) heats.set(rank, [...(heats.get(rank) || []), heat]);
      const topic = listed.get(title);
      if (!topic) continue;
      topic.high = Math.min(topic.high, rank);
      topic.heat = Math.max(topic.heat, heat || 0);
    }
  // On the day the crawlers changed some topics did best on an old board. They take the
  // place that this rank usually has that day.
  const usual = (rank) => {
    const known = (heats.get(rank) || [0]).sort((a, b) => a - b);
    return known[known.length >> 1];
  };
  for (const topic of listed.values()) {
    // Old boards rank an advertisement by where it was put.
    if (!topic.heat && ads.has(topic.title)) topic.best = Infinity;
    if (topic.best < topic.high) topic.heat = Math.max(topic.heat, usual(topic.best));
    topic.best = Math.min(topic.best, topic.high);
  }
  const byRank = (a, b) => (a.best === b.best ? 0 : a.best - b.best);
  return [...listed.values()].sort((a, b) => b.heat - a.heat || byRank(a, b) || b.boards - a.boards);
}

/**
 * Every board of the days a topic was listed, half an hour apart, or null if
 * there is only the old format or it would be too much to download.
 */
export async function getCourse(title, seen) {
  if (seen.some((s) => !s.snap.repo)) return null;
  const files = boardFiles(seen.map((s) => s.snap));
  if (files.length > 5) return null;
  const boards = (await Promise.all(files.map(getLines))).flat().filter((l) => l.hot);
  const snaps = [];
  const listed = [];
  for (const { at, hot } of boards) {
    const snap = { time: at.slice(0, 16) };
    snaps.push(snap);
    const entry = hot.find((t) => t.title === title && !t.ad);
    if (entry) listed.push({ snap, rank: entry.pinned ? 0 : entry.rank });
  }
  return listed.length ? { snaps, seen: listed } : null;
}

/* ---------- posts ---------- */

const count = (v) => (Number.isFinite(+v) ? +v : 0);

/** Posts collected for a topic around one snapshot. `from` of the list is when, if known. */
export const getPosts = (snap, title) => (snap.repo ? newPosts(snap, title) : oldPosts(snap, title));

async function oldPosts(snap, title) {
  const url = `${OLD}/${snap.id.split("/").map(encodeURIComponent).join("/")}`;
  const { archive } = await getJson(url);
  const topic = archive.find((t) => t.title === title);
  if (!topic) return [];
  return ["hot", "realtime"].flatMap((kind) =>
    (Array.isArray(topic[kind]) ? topic[kind] : []).map((post) => ({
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
    }))
  );
}

/* The crawler reads the posts of a topic when it is first listed and about every
   4 hours after that, so the round of a board mostly lacks the topic. The one before
   has it, or a later one if there was no time left. Rounds are half an hour apart. */
const ROUNDS_BEFORE = 16;
const ROUNDS_AFTER = 6;

const missing = (fallback) => (error) => {
  if (error.message !== "404") throw error;
  return fallback;
};
const nextDay = (day, step) => new Date(Date.parse(`${day}T00:00Z`) + step * 864e5).toISOString().slice(0, 10);

/** The round to show for a topic at some time: { day, run, topic }, or null. */
async function findRound(base, time, title) {
  const roundsOf = async (day) => {
    const { runs } = await getJson(`${base}/days/${day}.json`).catch(missing({ runs: [] }));
    return runs.map(({ run }) => ({ day, run, time: `${day}T${run.slice(0, 2)}:${run.slice(-2)}` }));
  };
  const read = async (round) => {
    const { topics } = await getJson(`${base}/runs/${round.day}/${round.run}.json`).catch(missing({ topics: [] }));
    return { ...round, topic: topics.find((t) => t.title === title) };
  };
  // A few at a time, the closest first.
  const search = async (rounds) => {
    for (let i = 0; i < rounds.length; i += 4) {
      const found = (await Promise.all(rounds.slice(i, i + 4).map(read))).find((r) => r.topic);
      if (found) return found;
    }
    return null;
  };
  const day = time.slice(0, 10);
  const today = await roundsOf(day);
  const before = today.filter((r) => r.time <= time).reverse();
  const after = today.filter((r) => r.time > time);
  return (
    (await search(before.slice(0, ROUNDS_BEFORE))) ||
    (before.length < ROUNDS_BEFORE &&
      (await search((await roundsOf(nextDay(day, -1))).reverse().slice(0, ROUNDS_BEFORE - before.length)))) ||
    (await search(after.slice(0, ROUNDS_AFTER))) ||
    (after.length < ROUNDS_AFTER &&
      (await search((await roundsOf(nextDay(day, 1))).slice(0, ROUNDS_AFTER - after.length)))) ||
    null
  );
}

async function newPosts(snap, title) {
  const base = NEW(snap.repo);
  const round = await findRound(base, snap.time, title);
  if (!round) return [];
  const { day, run, topic } = round;

  const refs = ["hot", "realtime"].flatMap((kind) => (topic[kind] || []).map((ref) => ({ ...ref, kind })));
  const stored = [...new Set(refs.map((r) => r.run))];
  const read = async (folder, names, key) => {
    const found = new Map();
    const files = await Promise.all(names.map((r) => getLines(`${base}/${folder}/${day}/${r}.jsonl`)));
    for (const lines of files) for (const line of lines) found.set(line[key], line);
    return found;
  };
  // Comments are usually taken in the round that found the post. A round without
  // any may have no file, which must not hide the posts.
  const [posts, comments] = await Promise.all([
    read("posts", stored, "id"),
    Promise.all(
      [...new Set([...stored, run])].sort().map((r) => read("comments", [r], "post").catch(() => new Map()))
    ).then((maps) => new Map(maps.flatMap((m) => [...m]))),
  ]);
  const list = refs
    .filter((ref) => posts.has(ref.id))
    .map((ref) => {
      const post = posts.get(ref.id);
      return {
        key: ref.id,
        kind: ref.kind,
        user: post.user?.name || "",
        text: post.truncated ? (post.text || "").replace(/\s*(\.{3}|…)\s*全文\s*$/, "…") : post.text || "",
        truncated: post.truncated,
        time: post.at.slice(0, 16),
        likes: count(ref.likes),
        comments: count(ref.comments),
        reposts: count(ref.reposts),
        pics: (post.pics || []).length,
        link: /^\d+$/.test(ref.id) ? `https://m.weibo.cn/detail/${ref.id}` : null,
        ad: post.ad,
        video: post.video && (post.video.title || "无标题"),
        quote: post.repost_of && {
          user: post.repost_of.user?.name || "",
          text: post.repost_of.text || "",
        },
        replies: (comments.get(ref.id)?.top || []).map((c) => ({
          user: c.by_author ? "博主" : null, // Names of commenters are not kept.
          text: c.text,
          likes: count(c.likes),
        })),
      };
    });
  return list;
}

export const weiboSearch = (title) =>
  `https://s.weibo.com/weibo?q=${encodeURIComponent(`#${title}#`)}`;
