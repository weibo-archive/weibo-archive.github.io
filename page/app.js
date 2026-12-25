import { getCourse, getDays, getListed, getMonth, getMonths, getPosts, getTitleFiles, getTitles, timeOf, weiboSearch } from "./source.js";

const main = document.getElementById("main");
const searchBox = document.querySelector("#top input");

/* ---------- small helpers ---------- */

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ms = (time) => Date.parse(`${time.length > 10 ? time : `${time}T00:00`}Z`);
const dayText = (t) => `${+t.slice(0, 4)}年${+t.slice(5, 7)}月${+t.slice(8, 10)}日`;
const weekday = (t) => `星期${"日一二三四五六"[new Date(ms(t.slice(0, 10))).getUTCDay()]}`;
const timeText = (t) => `${+t.slice(5, 7)}月${+t.slice(8, 10)}日 ${t.slice(11, 16)}`;
const monthText = (m) => `${+m.slice(0, 4)}年${+m.slice(5)}月`;
const big = (n) => (n >= 1e4 ? `${+(n / 1e4).toFixed(n >= 1e6 ? 0 : 1)}万` : n);
const rankText = (r) => (r ? `第 ${r}` : "置顶");
const shortDay = (t) => `${+t.slice(5, 7)}月${+t.slice(8, 10)}日`;
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const bestText = (best) => (best ? `最高第 ${best}` : "曾置顶");
const topicUrl = (date, title) => `#/t/${date}/${encodeURIComponent(title)}`;
const dayUrl = (date) => `#/d/${date}`;
const failed = (e) => {
  console.error(e);
  return e.notReady
    ? `<div class="wait" role="alert"><h1>正在整理<wbr>往年的存档</h1><p>2021 年以来的热搜正在编目，第一次要花几个小时。整理好就能在这里翻看，请稍后再来。</p></div>`
    : `<p class="note" role="alert">${e.reason || "没有加载出来，可能是网络不太顺。"}<button class="act" data-again>再试一次</button></p>`;
};
const problem = (reason) => Object.assign(new Error(reason), { reason });

// Large headlines may only break between words, not inside one.
const words = window.Intl?.Segmenter && new Intl.Segmenter("zh", { granularity: "word" });
const headline = (title) =>
  words ? [...words.segment(title)].map((w) => esc(w.segment)).join("<wbr>") : esc(title);

// Each visit to a view gets a new token, so late answers of an old one are dropped.
let view = 0;

/* ---------- posts ---------- */

const weight = (p) => p.likes + p.comments + p.reposts;
const plain = (text) => text.replace(/#[^#\n]{1,60}#/g, "").replace(/\s+/g, " ").trim();

/** Accounts often publish the very same text. It is shown once, under the most read one. */
function group(posts) {
  const groups = new Map();
  for (const p of [...posts].sort((a, b) => weight(b) - weight(a))) {
    const body = plain(p.text).slice(0, 80);
    const key = body.length > 20 ? body : p.key;
    if (!groups.has(key)) groups.set(key, p);
  }
  return [...groups.values()];
}

const textHtml = (text) =>
  text
    .split(/(#[^#\n]{1,60}#)/)
    .map((part, i) => (i % 2 ? `<span class="tag">${esc(part)}</span>` : esc(part)))
    .join("");

function postHtml(p, open) {
  const long = !open.has(p.key) && (p.text.length > 200 || p.text.split("\n").length > 7);
  const facts = [
    shortDay(p.time),
    p.likes && `赞 ${big(p.likes)}`,
    p.comments && `评论 ${big(p.comments)}`,
    p.pics && "有图",
    p.video && "有视频",
    p.ad && "推广",
  ].filter(Boolean);
  return `<article class="post" data-key="${esc(p.key)}">
    <b>${esc(p.user)}</b>
    <p class="text ${long ? "cut" : ""}">${textHtml(p.text.replace(/\n\s*\n/g, "\n"))}</p>
    ${long ? '<button class="act" data-expand>展开全文</button>' : ""}
    ${p.truncated && p.link ? `<a class="act full" href="${esc(p.link)}" target="_blank" rel="noreferrer">只存到开头，去微博看全文</a>` : ""}
    ${p.quote ? `<blockquote><b>${esc(p.quote.user)}</b>：${esc(p.quote.text)}</blockquote>` : ""}
    <p class="dim">${facts.join("　")}${
      p.link ? `　<a href="${esc(p.link)}" target="_blank" rel="noreferrer">原微博</a>` : ""
    }</p>
    ${repliesHtml(p.replies)}
  </article>`;
}

function repliesHtml(replies) {
  if (!replies.length) return "";
  const rest = replies.length - 2;
  return `<ul class="replies">${replies
    .map(
      (c, i) =>
        `<li ${i < 2 ? "" : "hidden"}>${c.user ? `${esc(c.user)}：` : ""}${esc(c.text)}${c.likes ? ` <span class="dim">赞 ${big(c.likes)}</span>` : ""}</li>`
    )
    .join("")}${rest > 0 ? `<li><button class="act" data-replies>还有 ${rest} 条热评</button></li>` : ""}</ul>`;
}

/** Shows posts in a box, the most read first. Returns a function that shows a new set of them. */
function feed(list) {
  const open = new Set(); // Posts the reader expanded, they stay so when more are loaded.
  list.onclick = ({ target }) => {
    if (target.matches("[data-expand]")) {
      open.add(target.closest(".post").dataset.key);
      target.previousElementSibling.classList.remove("cut");
      target.remove();
    } else if (target.matches("[data-replies]")) {
      target.closest("ul").querySelectorAll("[hidden]").forEach((li) => (li.hidden = false));
      target.parentElement.remove();
    }
  };
  return (posts) => {
    const all = group(posts);
    // Most real-time results have no reaction at all. They are kept, out of the way.
    let quiet = all.filter((p) => weight(p) < 10);
    if (all.length - quiet.length < 3 || quiet.length < 3) quiet = [];
    const wasOpen = list.querySelector(".quiet")?.open;
    const html = (some) => some.map((p) => postHtml(p, open)).join("");
    list.innerHTML =
      html(all.filter((p) => !quiet.includes(p))) +
      (quiet.length
        ? `<details class="quiet" ${wasOpen ? "open" : ""}><summary>还有 ${quiet.length} 条没什么人看的微博</summary>${html(quiet)}</details>`
        : "");
  };
}

/* ---------- topics of a day ---------- */

const unfolded = new Set(); // Days with all topics open, to come back to them.
const lists = new Map(); // Titles by day: { top, rest }, as far as the page has shown them.

const titlesHtml = (day, titles) =>
  `<div class="titles">${titles.map((t) => `<a href="${esc(topicUrl(day, t))}">${headline(t)}</a>`).join("")}</div>`;

main.addEventListener(
  "toggle",
  ({ target }) => {
    const day = target.dataset.rest;
    if (!day) return;
    unfolded[target.open ? "add" : "delete"](day);
    if (target.open && !target.querySelector(".titles")) target.insertAdjacentHTML("beforeend", titlesHtml(day, lists.get(day).rest));
  },
  true
);

/** Every topic of a day: what was in the top ten, the newest first, and the rest. */
async function readDay(month, day) {
  const topics = [...(await getListed(month, day))].map(([title, topic]) => ({ title, ...topic }));
  const top = topics.filter((t) => t.since).sort((a, b) => (a.since === b.since ? a.best - b.best : a.since < b.since ? 1 : -1));
  const rest = topics.filter((t) => !t.since).sort((a, b) => (a.best === b.best ? 0 : a.best - b.best));
  lists.set(day, { top: top.map((t) => t.title), rest: rest.map((t) => t.title) });
}

function dayHtml(day) {
  const { top, rest } = lists.get(day);
  const open = unfolded.has(day);
  return `${top.length ? titlesHtml(day, top) : ""}${
    rest.length ? `<details data-rest="${day}" ${open ? "open" : ""}><summary class="act"></summary>${open ? titlesHtml(day, rest) : ""}</details>` : ""
  }`;
}

const daysOf = (month) => [...new Set(month.snaps.map((s) => s.time.slice(0, 10)))];

/** What a day is called on the front page, by the clock in Beijing. */
function dayTitle(day) {
  const today = timeOf(Date.now()).slice(0, 10);
  const name = ["今天", "昨天", "前天"][(ms(today) - ms(day)) / DAY] || "";
  return `${name ? `${name} ` : ""}<span>${day.slice(0, 4) === today.slice(0, 4) ? shortDay(day) : dayText(day)}</span>`;
}

const DAYS_PER_LOAD = 3;
const AHEAD = 2500; // How far below the screen, in pixels, the next days are made ready.
let home = null; // What was loaded, to come back to it.

/** All days, one below the other, loaded as the reader gets there. */
async function showHome(token, back) {
  if (!back || !home) {
    const months = [...(await getMonths())].reverse();
    // days: those on the page, queue: the next ones, months: not read yet. All newest first.
    const fresh = { days: [], queue: [], months };
    await loadDays(fresh);
    if (token !== view) return;
    home = fresh;
  }
  const { days } = home;
  main.innerHTML = '<div class="wrap front"><div class="next"></div></div>';
  const next = main.querySelector(".next");

  // Years of topics are too much to keep on the page. Days far from the screen are
  // emptied, at the same height, and filled again when they come near.
  const near = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const day = days[target.dataset.at];
        if (isIntersecting === !day.height) continue;
        if (isIntersecting) fill(target, day);
        else {
          day.height = target.offsetHeight;
          target.style.height = `${day.height}px`;
          target.lastElementChild.replaceChildren();
        }
      }
    },
    { rootMargin: `${1.2 * AHEAD}px 0px` }
  );
  const fill = (section, day) => {
    section.lastElementChild.innerHTML = dayHtml(day.day);
    section.style.height = "";
    day.height = 0;
  };
  const add = (from) => {
    days.slice(from).forEach((day, i) => {
      next.insertAdjacentHTML("beforebegin", `<section class="one-day" data-at="${from + i}"><h2><a href="${dayUrl(day.day)}">${dayTitle(day.day)}</a></h2><div></div></section>`);
      const section = next.previousElementSibling;
      if (day.height) section.style.height = `${day.height}px`;
      else fill(section, day);
      near.observe(section);
    });
  };
  add(0);

  let busy = false;
  const more = async () => {
    if (busy) return;
    busy = true;
    try {
      while (token === view && next.getBoundingClientRect().top < innerHeight + AHEAD) {
        if (!home.queue.length && !home.months.length) {
          next.innerHTML = `<p class="note">${dayText(days[days.length - 1].day)}开始存档，更早的没有了。</p>`;
          return; // And stays busy, there is nothing more to do.
        }
        next.innerHTML = '<p class="note">正在读取更早的热搜…</p>';
        const count = days.length;
        await loadDays(home);
        if (token !== view) return;
        add(count);
        // Lets the page react between two loads.
        await new Promise((resolve) => setTimeout(resolve));
      }
      busy = false;
      // Asks again where the end is, for a fast scroll may be there already and is no change.
      end.unobserve(next);
      end.observe(next);
    } catch (e) {
      if (token !== view) return;
      next.innerHTML = failed(e);
      next.querySelector("[data-again]").onclick = () => {
        busy = false;
        more();
      };
    }
  };
  const end = new IntersectionObserver((entries) => entries[entries.length - 1].isIntersecting && more(), { rootMargin: `${AHEAD}px 0px` });
  end.observe(next);
}

/** Moves the next days from the queue to those on the page. After an error nothing is lost. */
async function loadDays({ days, queue, months }) {
  while (queue.length < DAYS_PER_LOAD && months.length) {
    const month = await getMonth(months[0]);
    months.shift();
    queue.push(...daysOf(month).reverse().map((day) => ({ month: month.month, day })));
  }
  const some = queue.slice(0, DAYS_PER_LOAD);
  await Promise.all(some.map(async ({ month, day }) => readDay(await getMonth(month), day)));
  queue.splice(0, some.length);
  days.push(...some.map(({ day }) => ({ day, height: 0 })).filter(({ day }) => lists.get(day).top.length + lists.get(day).rest.length));
}

async function showDay(token, wanted) {
  const months = await getMonths();
  const name = months.filter((m) => m <= wanted.slice(0, 7)).pop() || months[0];
  const month = await getMonth(name);
  const days = daysOf(month);
  const day = days.filter((d) => d <= wanted).pop() || days[0];
  await readDay(month, day);
  if (token !== view) return;
  document.title = `${dayText(day)} - 微博热搜存档`;
  // Going a day back from the first one of a month leads to the last one of the month before.
  const at = months.indexOf(name);
  const before = days[days.indexOf(day) - 1] || months[at - 1];
  const after = days[days.indexOf(day) + 1] || months[at + 1];
  main.innerHTML = `<div class="wrap front">
    <div class="day">
      <button aria-label="前一天" ${before ? "" : "disabled"}>‹</button>
      <h1>${dayText(day)} ${weekday(day)}</h1>
      <button aria-label="后一天" ${after ? "" : "disabled"}>›</button>
    </div>
    <p class="other">${day === wanted ? "" : `<span class="dim" role="status">${dayText(wanted)}没有存档，先看这一天。</span>`}<a class="act" href="${dayUrl(name)}">选别的日子</a></p>
    ${dayHtml(day)}</div>`;
  const [back, next] = main.querySelectorAll(".day button");
  const turn = async (to, edge) => go(dayUrl(to.length > 7 ? to : (await getMonth(to)).snaps.at(edge).time.slice(0, 10)));
  back.onclick = () => turn(before, -1);
  next.onclick = () => turn(after, 0);
}

/* ---------- search ---------- */

const HITS_PER_PAGE = 200;
const limits = new Map(); // By address, to come back to the same length.

/** Resolves when the page is long enough to be scrolled to y, and goes on searching. */
async function showSearch(token, query, year, y) {
  const hash = location.hash;
  document.title = `${query} - 微博热搜存档`;
  main.innerHTML = `<div class="wrap"><p class="dateline" role="status">正在找“${esc(query)}”…</p><p class="years"></p><div class="hits"></div><div class="next"></div></div>`;
  const [status, years, hits, next] = main.firstElementChild.children;
  const word = query.toLowerCase();
  // Most searches have no letters, and then need no lowercase copy of every title.
  const fold = word === word.toUpperCase() ? (title) => title : (title) => title.toLowerCase();
  const mark = (title) => {
    const i = title.toLowerCase().indexOf(word);
    return `${esc(title.slice(0, i))}<mark>${esc(title.slice(i, i + word.length))}</mark>${esc(title.slice(i + word.length))}`;
  };
  const date = parseDate(query);
  if (date?.length > 4) status.insertAdjacentHTML("afterend", `<p class="to-date"><a class="act" href="${dayUrl(date)}">看${date.length > 7 ? dayText(date) : monthText(date)}的热搜</a></p>`);
  const files = await getTitleFiles();
  if (token !== view) return;

  const counts = new Map(); // By year, of the years searched so far.
  const groups = []; // Months with hits, newest first.
  let shown = 0;
  let limit = limits.get(hash) || HITS_PER_PAGE;
  let done = 0;

  const hitRow = ({ month, titles, first, best }, i) => `<a class="hit" href="${esc(topicUrl(month, titles[i]))}">
    <span class="dim">${shortDay(timeOf(first[i]))}</span><span class="name">${mark(titles[i])}</span>
    <span class="dim">${bestText(best[i])}</span></a>`;

  // Adds what is not on the page yet, up to the limit.
  const draw = () => {
    for (const group of groups) {
      if (shown >= limit) break;
      const rows = group.rows.slice(group.shown, group.shown + limit - shown);
      if (!rows.length) continue;
      if (!group.section) {
        hits.insertAdjacentHTML("beforeend", `<section><h2>${monthText(group.data.month)}</h2></section>`);
        group.section = hits.lastElementChild;
      }
      group.section.insertAdjacentHTML("beforeend", rows.map((i) => hitRow(group.data, i)).join(""));
      group.shown += rows.length;
      shown += rows.length;
    }
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    const base = `#/s/${encodeURIComponent(query)}`;
    const link = (to, name, on) => `<a href="${esc(to)}" ${on ? 'aria-current="true"' : ""}>${name}</a>`;
    years.innerHTML = total
      ? link(base, "全部", !year) +
        [...counts].filter(([its, n]) => n || its === year).map(([its]) => link(`${base}/${its}`, its, its === year)).join("")
      : "";
    const searching = done < files.length;
    status.textContent = total
      ? `${searching ? "正在找，已经" : ""}找到 ${total} 个话题`
      : searching ? `正在找“${query}”…` : `没有找到含“${query}”的话题`;
    const rest = groups.reduce((n, g) => n + g.rows.length, 0) - shown;
    next.innerHTML = rest ? `<button class="more">再看一些</button>` : "";
    if (rest)
      next.firstElementChild.onclick = () => {
        limit += HITS_PER_PAGE;
        limits.set(hash, limit);
        draw();
      };
  };

  const load = async () => {
    while (done < files.length) {
      // One file ahead, so that the next one is mostly there already.
      if (files[done + 1]) getTitles(files[done + 1]).catch(() => {});
      const months = await getTitles(files[done]);
      if (token !== view) return;
      for (const data of months) {
        const rows = [];
        for (let i = data.titles.length - 1; i >= 0; i--) if (fold(data.titles[i]).includes(word)) rows.push(i);
        const its = data.month.slice(0, 4);
        counts.set(its, (counts.get(its) || 0) + rows.length);
        if (rows.length && (!year || its === year)) groups.push({ data, rows, shown: 0 });
      }
      done++;
      draw();
      if (document.documentElement.scrollHeight >= y + innerHeight) ready();
    }
  };
  const attempt = () =>
    load().catch((e) => {
      if (token !== view) return;
      status.textContent = status.textContent.replace("正在找，已经", "");
      next.insertAdjacentHTML("beforeend", failed(e));
      next.querySelector("[data-again]").onclick = attempt;
    });
  let ready;
  const long = new Promise((resolve) => (ready = resolve));
  await Promise.race([long, attempt()]);
}

/* ---------- one topic ---------- */

const SNAPS_PER_LOAD = 3;

/** When a topic was listed and how high it got. Not for how long: too much is not stored to know. */
function lede(seen, around) {
  const [first, last] = [seen[0].snap.time, seen[seen.length - 1].snap.time];
  const day = first.slice(0, 4) === last.slice(0, 4) ? shortDay : dayText;
  const when = around
    ? `${monthText(around)}前后`
    : `${dayText(first)}${first.slice(0, 10) === last.slice(0, 10) ? "" : `到${day(last)}`}`;
  return `${when}，${bestText(higher(seen).rank)}`;
}

/** The best entry. Pinned ones have no rank and come last. */
const higher = (seen) => seen.reduce((a, b) => ((b.rank || 99) < (a.rank || 99) ? b : a));

/** Months around the one in the address, while the topic goes on, but not for years. */
const MONTHS_AROUND = 3;
async function monthsWith(title, all, at) {
  const load = (i) => (all[i] ? getMonth(all[i]) : null);
  const found = await Promise.all([load(at - 1), load(at), load(at + 1)]);
  for (let i = 2; i <= MONTHS_AROUND && found[0]?.topics.has(title); i++) found.unshift(await load(at - i));
  for (let i = 2; i <= MONTHS_AROUND && found[found.length - 1]?.topics.has(title); i++) found.push(await load(at + i));
  const near = found.filter(Boolean);
  const goesOn = (month, edge) => all.indexOf(month.month) !== edge && month.topics.has(title);
  return { near, cut: near.length > 3 && (goesOn(near[0], 0) || goesOn(near[near.length - 1], all.length - 1)) };
}

async function showTopic(token, date, title) {
  document.title = `${title} - 微博热搜存档`;
  main.innerHTML = `<div class="wrap"><div class="story"><h1>${headline(title)}</h1><p class="note">正在读取…</p></div></div>`;
  const all = await getMonths();
  const monthName = date.slice(0, 7);
  const at = all.indexOf(monthName);
  if (at < 0) throw problem("没有这个月份的存档。");
  const { near, cut } = await monthsWith(title, all, at);
  if (token !== view) return;
  const seen = near.flatMap((m) => m.topics.get(title) || []);
  if (!seen.length) {
    main.querySelector(".note").innerHTML = `${monthText(monthName)}前后没有存到这个话题。<a class="act" href="#/s/${encodeURIComponent(title)}">在所有月份里找</a>`;
    return;
  }
  // The posts of the day the reader came from are the first to be shown.
  const its = seen.filter((s) => s.snap.time.startsWith(date));
  const best = higher(its.length ? its : seen).snap.time.slice(0, 10);

  main.innerHTML = `<div class="wrap">
    <div class="story">
      <h1>${headline(title)}</h1>
      <p class="lede">${lede(seen, cut && monthName)}</p>
      <div class="links">
        <a class="act" href="${dayUrl(best)}">那天的热搜</a>
        <a class="act" href="${esc(weiboSearch(title))}" target="_blank" rel="noreferrer">去微博搜索</a>
      </div>
    </div>
    <section class="feed"><h2>当时的微博</h2><div class="posts"></div><div id="next"></div></section>
    <details class="course" hidden><summary class="more"></summary><div></div></details>
  </div>`;
  showCourse(near.flatMap((m) => m.snaps), seen, title);
  // Finer steps, where they were kept. The page is complete without.
  getCourse(title, seen)
    .then((fine) => {
      if (!fine || token !== view) return;
      main.querySelector(".lede").textContent = lede(fine.seen, cut && monthName);
      showCourse(fine.snaps, fine.seen, title);
    })
    .catch(() => {});
  await showPosts(token, title, its, seen);
}

/** How the rank changed: a line for a day or two, and beyond that a list of days. */
function showCourse(snaps, seen, title) {
  const box = main.querySelector(".course");
  const [name, body] = box.children;
  const [first, last] = [seen[0].snap, seen[seen.length - 1].snap];
  if (ms(last.time) - ms(first.time) <= 48 * HOUR) {
    if (seen.length < 3) return;
    name.textContent = "排名变化";
    body.innerHTML = '<svg class="chart" role="img" aria-label="排名随时间变化"></svg>';
    chart(body.firstElementChild, snaps.slice(snaps.indexOf(first), snaps.indexOf(last) + 1), seen);
  } else {
    const days = new Map();
    for (const s of seen) {
      const day = s.snap.time.slice(0, 10);
      days.set(day, [...(days.get(day) || []), s]);
    }
    name.textContent = "上过热搜的日子";
    body.innerHTML = [...days]
      .map(([day, its]) => `<a class="hit" href="${esc(topicUrl(day, title))}"><span class="name">${dayText(day)}</span><span class="dim">${bestText(higher(its).rank)}</span></a>`)
      .join("");
  }
  box.hidden = false;
}

/** The posts of a topic, those of `its` boards first, and then of all others it was seen on. */
async function showPosts(token, title, its, seen) {
  // The best, last and first boards come first, then the ones between.
  // The new crawler reads a topic about every 4 hours, so boards close by share their posts.
  const queue = [];
  const add = (some) => {
    if (!some.length) return;
    for (const { snap } of new Set([higher(some), some[some.length - 1], some[0], ...some])) {
      const close = snap.repo && queue.length > 2 && queue.some((q) => q.repo && Math.abs(ms(q.time) - ms(snap.time)) < 2 * HOUR);
      if (!close && !queue.includes(snap)) queue.push(snap);
    }
  };
  add(its);
  const ofDay = queue.length;
  add(seen);
  const posts = new Map();
  let read = 0;
  const show = feed(main.querySelector(".posts"));
  const next = document.getElementById("next");

  const load = async () => {
    next.innerHTML = '<p class="note">正在读取微博…</p>';
    do {
      const end = read + SNAPS_PER_LOAD;
      const batch = queue.slice(read, read < ofDay ? Math.min(end, ofDay) : end);
      const lists = await Promise.all(batch.map((snap) => getPosts(snap, title)));
      if (token !== view) return;
      read += batch.length;
      // The same post is collected again and again, keep its latest numbers.
      batch.forEach((snap, i) =>
        lists[i].forEach((p) => {
          const known = posts.get(p.key);
          if (!known || known.from < snap.time) posts.set(p.key, { ...p, from: snap.time });
        })
      );
    } while (!posts.size && read < queue.length && read < 4 * SNAPS_PER_LOAD);
    show([...posts.values()]);
    next.innerHTML = "";
    if (read < queue.length) {
      next.innerHTML = '<button class="more">再看一些微博</button>';
      next.firstElementChild.onclick = attempt;
    } else if (!posts.size) next.innerHTML = '<p class="note">这个话题没有存到微博。</p>';
  };
  const attempt = () =>
    load().catch((e) => {
      if (token !== view) return;
      next.innerHTML = failed(e);
      next.querySelector("[data-again]").onclick = attempt;
    });
  await attempt();
}

/* ---------- the line of ranks ---------- */

/** The line and the area under it. Both break where the topic was off the board. */
function coursePath(snaps, ranks, x, y, floor) {
  const parts = [];
  let part = null;
  for (const snap of snaps) {
    const rank = ranks.get(snap);
    if (rank === undefined) part = null;
    else {
      if (!part) parts.push((part = []));
      part.push([x(snap.time).toFixed(1), y(rank).toFixed(1)]);
    }
  }
  const line = (points) => `M${points.map((p) => p.join(" ")).join("L")}`;
  return `<path class="area" d="${parts.map((p) => `${line(p)}L${p[p.length - 1][0]} ${floor}L${p[0][0]} ${floor}Z`).join("")}"/>
    <path class="line" d="${parts.map((p) => line(p) + (p.length < 2 ? "h0.01" : "")).join("")}"/>`;
}

const watching = new WeakMap();
function chart(svg, span, seen) {
  watching.get(svg)?.disconnect();
  const from = ms(span[0].time);
  const to = ms(span[span.length - 1].time);
  const length = Math.max(1, to - from);
  const lowest = Math.max(50, ...seen.map((s) => s.rank));
  const ranks = new Map(seen.map((s) => [s.snap, s.rank]));
  const best = seen.reduce((a, b) => (b.rank < a.rank ? b : a));
  const draw = () => {
    const W = svg.clientWidth, H = 210, L = 30, R = 12, T = 26, B = 24;
    if (!W) return;
    const x = (time) => L + ((W - L - R) * (time - from)) / length;
    const y = (rank) => T + ((H - T - B) * rank) / lowest;
    let out = "";
    for (const r of [1, 25, 50])
      out += `<line x1="${L}" x2="${W - R}" y1="${y(r)}" y2="${y(r)}" stroke="var(--line)"/><text x="${L - 8}" y="${y(r) + 4}" text-anchor="end">${r}</text>`;
    // Midnights, as many as fit, or else both ends.
    const days = [];
    for (let t = Math.ceil(from / 864e5) * 864e5; t <= to; t += 864e5) days.push(t);
    const every = Math.ceil(days.length / Math.max(1, Math.floor(W / 80)));
    days.forEach((t, i) => {
      if (i % every) return;
      const d = new Date(t);
      out += `<line x1="${x(t)}" x2="${x(t)}" y1="${T}" y2="${H - B}" stroke="var(--line)" stroke-dasharray="2 3"/><text x="${x(t)}" y="${H - 5}" text-anchor="${x(t) > W - 50 ? "end" : x(t) < L + 30 ? "start" : "middle"}">${d.getUTCMonth() + 1}月${d.getUTCDate()}日</text>`;
    });
    if (!days.length)
      out += `<text x="${L}" y="${H - 5}">${span[0].time.slice(11)}</text><text x="${W - R}" y="${H - 5}" text-anchor="end">${span[span.length - 1].time.slice(11)}</text>`;
    out += coursePath(span, ranks, (t) => x(ms(t)), y, H - B);
    for (const { snap, rank } of seen)
      out += `<circle cx="${x(ms(snap.time))}" cy="${y(rank)}" r="${snap === best.snap ? 5 : seen.length > 60 ? 0 : 2}"><title>${timeText(snap.time)}，${rankText(rank)}</title></circle>`;
    const bx = x(ms(best.snap.time));
    out += `<text class="peak" x="${bx}" y="${y(best.rank) - 10}" text-anchor="${bx > W - 60 ? "end" : bx < 60 ? "start" : "middle"}">${rankText(best.rank)}</text>`;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = out;
  };
  const observer = new ResizeObserver(draw);
  observer.observe(svg);
  watching.set(svg, observer);
}

/* ---------- a year of days ---------- */

/** Understands 2022-12-7, 2022年12月7日, 20221207, 2022-12 and 2022. */
function parseDate(text) {
  const t = text.normalize("NFKC").trim();
  const [, y, m, d] =
    t.match(/^(\d{4})(\d\d)(\d\d)?$/) ||
    t.match(/^(\d{4})(?:\D+(\d{1,2})(?:\D+(\d{1,2}))?)?\D*$/) ||
    [];
  if (!y || (m && (m < 1 || m > 12)) || (d && (d < 1 || d > daysIn(`${y}-${m}`)))) return null;
  return [y, m, d].filter(Boolean).map((n) => n.padStart(2, "0")).join("-");
}
const daysIn = (month) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate();

async function showYear(token, wanted) {
  const [months, days] = await Promise.all([getMonths(), getDays().catch(() => null)]);
  if (token !== view) return;
  const years = [...new Set(months.map((m) => m.slice(0, 4)))].reverse();
  const year = years.includes(wanted.slice(0, 4)) ? wanted.slice(0, 4) : years[0];
  // Without counts, any day of a stored month can be tried.
  const countsOf = (m) => (months.includes(m) ? days?.[m] || Array(daysIn(m)).fill(null) : Array(daysIn(m)).fill(0));
  const open = wanted.length === 7 ? wanted : [...months].reverse().find((m) => m.startsWith(year));
  document.title = `${year}年 - 微博热搜存档`;

  main.innerHTML = `<div class="wrap">
    ${wanted && !wanted.startsWith(year) ? `<p class="gap dim" role="status">${+wanted.slice(0, 4)}年没有存档。</p>` : ""}
    <p class="years">${years.map((y) => `<a href="${dayUrl(y)}" ${y === year ? 'aria-current="true"' : ""}>${y}</a>`).join("")}</p>
    <div class="year-grid">${Array.from({ length: 12 }, (_, i) => {
      const m = `${year}-${String(i + 1).padStart(2, "0")}`;
      const has = months.includes(m);
      return `<div class="month ${m === open ? "open" : ""}" ${has ? `data-month="${m}"` : ""}>
        <h2><button ${has ? "" : "disabled"} aria-expanded="${m === open}">${i + 1}月</button></h2>
        <div class="grid">${[..."日一二三四五六"].map((d) => `<small>${d}</small>`).join("")}${"<span></span>".repeat(new Date(ms(`${m}-01`)).getUTCDay())}${countsOf(m)
          .map((n, d) => {
            const day = `${m}-${String(d + 1).padStart(2, "0")}`;
            return n === 0 ? `<span>${d + 1}</span>` : `<a href="${dayUrl(day)}" aria-label="${dayText(day)}">${d + 1}</a>`;
          })
          .join("")}</div></div>`;
    }).join("")}</div>
  </div>`;
  // On a phone the year is an overview first, and a month opens at a tap.
  main.querySelectorAll("[data-month]").forEach(
    (el) =>
      (el.onclick = (e) => {
        if (e.target.closest("a") || el.classList.contains("open")) return;
        main.querySelectorAll(".month").forEach((other) => {
          other.classList.toggle("open", other === el);
          other.querySelector("button").setAttribute("aria-expanded", other === el);
        });
        el.scrollIntoView({ block: "nearest" });
        history.replaceState(null, "", dayUrl(el.dataset.month));
        here = location.hash;
      })
  );
}

/* ---------- addresses ---------- */

//  #/                         front page
//  #/s/<words>                search
//  #/t/2026-12/<title>        a topic
//  #/t/2026-12-24/<title>     a topic, with the posts of that day first
//  #/d, #/d/2026, #/d/2026-12  the days of a year, with a month opened
//  #/d/2026-12-24             a day
//
// Older links still work:
//  #/l/...                    was a ranking by time on the board, now the front page
//  #/d/2026-12-24T23:51       was a single board, now its day
//  #/d/2026-12-24T23:51/<title>  was a topic on that board, now the topic
function modern(hash) {
  if (hash.startsWith("#/l")) return "#/";
  const [, day, title] = hash.match(/^#\/d\/(\d{4}-\d\d-\d\d)[^/]*(?:\/(.+))?$/) || [];
  return day ? (title ? `#/t/${day}/${title}` : dayUrl(day)) : hash;
}

// The page is drawn anew on every step, so the browser cannot restore where the
// reader was on going back. Steps made by a link are told apart from those.
history.scrollRestoration = "manual";
const positions = new Map();
let here = null;
let forward = false;
addEventListener("scroll", () => here !== null && positions.set(here, scrollY), { passive: true });
document.addEventListener("click", (e) => {
  const link = e.target.closest('a[href^="#/"]');
  if (link && !e.metaKey && !e.ctrlKey) forward = true;
  if (e.target.closest("[data-again]") && !e.target.onclick) route();
});
function go(hash) {
  forward = true;
  if (location.hash === hash) route();
  else location.hash = hash;
}

async function route() {
  const token = ++view;
  const hash = modern(location.hash);
  if (hash !== location.hash) history.replaceState(null, "", hash || "#/");
  const [, page = "", a, b] = hash.split("/");
  const decode = (s) => {
    try {
      return s && decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  const y = forward ? 0 : positions.get(hash) || 0;
  forward = false;
  here = null;

  document.title = "微博热搜存档";
  document.body.classList.toggle("endless", !["s", "t", "d"].includes(page));
  const word = page === "s" ? decode(a) || "" : "";
  if (document.activeElement !== searchBox) searchBox.value = word;
  document.querySelectorAll("[data-nav]").forEach((link) => {
    if (link.dataset.nav === ({ d: "board", "": "home" }[page])) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  try {
    if (page === "s" && word) await showSearch(token, word, /^\d{4}$/.test(b) ? b : "", y);
    else if (page === "t" && b) await showTopic(token, a, decode(b));
    else if (page === "d") await (a?.length === 10 ? showDay(token, a) : showYear(token, a || ""));
    else {
      if (!main.childElementCount) main.innerHTML = '<p class="wrap note">正在读取最近的榜单…</p>';
      await showHome(token, y > 0);
    }
  } catch (e) {
    if (token === view) main.innerHTML = `<div class="wrap">${failed(e)}</div>`;
  }
  if (token !== view) return;
  scrollTo(0, y);
  here = hash;
}

/* ---------- search box ---------- */

let typing;
const search = () => {
  clearTimeout(typing);
  const word = searchBox.value.trim().replace(/^#|#$/g, "").replaceAll("/", " ");
  const hash = word ? `#/s/${encodeURIComponent(word)}` : "#/";
  if (hash === location.hash) return;
  // One step back leaves the search, not one letter of it.
  if (location.hash.startsWith("#/s/")) {
    history.replaceState(null, "", hash);
    forward = true;
    route();
  } else if (word) go(hash);
};
searchBox.oninput = (e) => {
  clearTimeout(typing);
  if (!e.isComposing) typing = setTimeout(search, 350);
};
searchBox.addEventListener("compositionend", () => (typing = setTimeout(search, 350)));
document.querySelector("#top form").onsubmit = (e) => {
  e.preventDefault();
  search();
  searchBox.blur();
};

addEventListener("hashchange", route);
route();
