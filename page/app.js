import { boardOf, getBoardDetails, getCourse, getDays, getLongest, getMonth, getMonths, getPosts, getStats, getTitleFiles, getTitles, getYearsBefore, timeOf, weiboSearch } from "./source.js";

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
const bestText = (best) => (best ? `最高第 ${best}` : "曾置顶");
const topicUrl = (month, title) => `#/t/${month}/${encodeURIComponent(title)}`;
const boardUrl = (time, title) => `#/d/${time}${title ? `/${encodeURIComponent(title)}` : ""}`;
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

/* ---------- lists of topics ---------- */

/** What changed since the board before. After a long gap nearly all is new, so it says nothing. */
function changeOf(month, snap, title, rank) {
  const before = month.snaps[month.snaps.indexOf(snap) - 1];
  if (!before || ms(snap.time) - ms(before.time) > 2.5 * 3600e3) return "";
  const seen = month.topics.get(title);
  const was = seen.find((s) => s.snap === before);
  if (!was) return seen[0].snap === snap ? "新" : "回榜";
  if (!rank || !was.rank || was.rank === rank) return "";
  return was.rank > rank ? `↑${was.rank - rank}` : `↓${rank - was.rank}`;
}

/** The mark after a title sticks to its last characters, so that it never has a line of its own. */
function marked(title, mark) {
  const letters = [...title];
  const end = letters.splice(-2).join("");
  return `<span><span class="name">${esc(letters.join(""))}</span><span class="end"><span class="name">${esc(end)}</span><small class="change">${mark}</small></span></span>`;
}

const row = (month, snap, { title, rank }, url, current) =>
  `<a class="row ${rank > 0 && rank < 4 ? "high" : ""}" href="${esc(url)}" ${current ? 'aria-current="true"' : ""}>
    <i>${rank || "顶"}</i>${marked(title, changeOf(month, snap, title, rank))}
    <small data-heat="${esc(title)}"></small></a>`;

const addHeat = (token, snap) =>
  getBoardDetails(snap)
    .then((details) => {
      if (token !== view) return;
      main.querySelectorAll("[data-heat]").forEach((el) => {
        const { heat, tag } = details.get(el.dataset.heat) || {};
        if (heat) el.textContent = `${el.dataset.label || ""}${big(heat)}`;
        // One mark is enough: what Weibo stressed, or else how the rank changed.
        const change = el.closest(".row")?.querySelector(".change");
        if (!tag || !change) return;
        if (tag !== "新") change.innerHTML = `<b class="seal">${esc(tag)}</b>`;
        else if (!change.textContent) change.textContent = tag;
      });
    })
    .catch(() => {});

/* ---------- posts ---------- */

const weight = (p) => p.likes + p.comments + p.reposts;
const plain = (text) => text.replace(/#[^#\n]{1,60}#/g, "").replace(/\s+/g, " ").trim();

/** Accounts often publish the very same text. It is shown once, under the most read one. */
function group(posts) {
  const groups = new Map();
  for (const p of [...posts].sort((a, b) => weight(b) - weight(a))) {
    const body = plain(p.text).slice(0, 80);
    const same = body.length > 20 && groups.get(body);
    if (same) {
      if (p.user !== same.user && !same.others.includes(p.user)) same.others.push(p.user);
    } else groups.set(body.length > 20 ? body : p.key, { ...p, others: [] });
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
    timeText(p.time),
    p.likes && `赞 ${big(p.likes)}`,
    p.comments && `评论 ${big(p.comments)}`,
    p.reposts && `转发 ${big(p.reposts)}`,
    p.pics && `配图 ${p.pics} 张`,
    p.video && (p.video.endsWith("的微博视频") ? "有视频" : `视频：${p.video}`),
    ...p.notes,
  ].filter(Boolean);
  return `<article class="post" data-key="${esc(p.key)}">
    <header><b>${esc(p.user)}</b>${p.about ? `<span class="dim">${esc(p.about)}</span>` : ""}</header>
    <p class="text ${long ? "cut" : ""}">${textHtml(p.text.replace(/\n\s*\n/g, "\n"))}</p>
    ${long ? '<button class="act" data-expand>展开全文</button>' : ""}
    ${p.truncated && p.link ? `<a class="act full" href="${esc(p.link)}" target="_blank" rel="noreferrer">只存到开头，去微博看全文</a>` : ""}
    ${p.quote ? `<blockquote><b>${esc(p.quote.user)}</b>：${esc(p.quote.text)}</blockquote>` : ""}
    <p class="dim">${facts.map(esc).join("　")}${
      p.link ? `　<a href="${esc(p.link)}" target="_blank" rel="noreferrer">原微博</a>` : ""
    }</p>
    ${p.others.length ? `<p class="dim">还有 ${p.others.length} 个账号发了同样的内容：${esc(p.others.slice(0, 5).join("、"))}${p.others.length > 5 ? " 等" : ""}</p>` : ""}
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

/** A list of posts that can be sorted. Returns a function that shows a new set of them. */
let sort = "read";
function feed(section) {
  const open = new Set(); // Posts the reader expanded, they stay so when more are loaded.
  let posts = [];
  const list = section.querySelector(".posts");
  const buttons = section.querySelectorAll("[data-sort]");
  const draw = () => {
    buttons.forEach((b) => b.setAttribute("aria-pressed", b.dataset.sort === sort));
    const all = group(posts);
    if (sort === "time") {
      all.sort((a, b) => (a.time < b.time ? -1 : 1));
      list.innerHTML = all.map((p) => postHtml(p, open)).join("");
      return;
    }
    // Most real-time results have no reaction at all. They are kept, out of the way.
    let quiet = all.filter((p) => weight(p) < 10);
    if (all.length - quiet.length < 3 || quiet.length < 3) quiet = [];
    const wasOpen = list.querySelector(".quiet")?.open;
    list.innerHTML =
      all.filter((p) => !quiet.includes(p)).map((p) => postHtml(p, open)).join("") +
      (quiet.length
        ? `<details class="quiet" ${wasOpen ? "open" : ""}><summary>另有 ${quiet.length} 条几乎没人互动的微博</summary>${quiet.map((p) => postHtml(p, open)).join("")}</details>`
        : "");
  };
  list.addEventListener("click", ({ target }) => {
    if (target.matches("[data-expand]")) {
      open.add(target.closest(".post").dataset.key);
      target.previousElementSibling.classList.remove("cut");
      target.remove();
    } else if (target.matches("[data-replies]")) {
      target.closest("ul").querySelectorAll("[hidden]").forEach((li) => (li.hidden = false));
      target.parentElement.remove();
    }
  });
  buttons.forEach(
    (b) =>
      (b.onclick = () => {
        sort = b.dataset.sort;
        draw();
      })
  );
  return (next) => {
    posts = next;
    draw();
  };
}
const feedHtml = (name) => `<h2>${name}<span class="dim" role="status"></span>
    <span class="sort"><button data-sort="read">按热度</button><button data-sort="time">按时间</button></span></h2>
  <div class="posts"></div>`;

/* ---------- longest on the board ---------- */

const HOUR = 3600e3;
const lengthText = (minutes) =>
  minutes < 60 ? "不到 1 小时" : minutes < 72 * 60 ? `约 ${Math.round(minutes / 60)} 小时` : `约 ${+(minutes / 1440).toFixed(1)} 天`;
const periodText = (p) => (p.length > 4 ? monthText(p) : `${p}年`);
const shortDay = (t) => `${+t.slice(5, 7)}月${+t.slice(8, 10)}日`;

/** What the numbers cover and how far they can be trusted. */
function coverText({ from, to, covered }) {
  // A period ends at midnight, which is the day before for a reader.
  const until = new Date(ms(to) - 1).toISOString();
  const days = from.slice(0, 10) === until.slice(0, 10) ? shortDay(from) : `${shortDay(from)}至${shortDay(until)}`;
  return `${days}，${
    covered < 0.8 ? `其中只有约 ${Math.max(1, Math.round(covered * 100))}% 的时间存到了，实际可能更久` : "按估算的时长排，没存到的时段不算"
  }`;
}
const longestRows = (topics, numbered) =>
  topics
    .map(
      ([title, minutes, month], i) => `<a class="row ${numbered ? (i < 3 ? "high" : "") : "plain"}" href="${esc(topicUrl(month, title))}">
      ${numbered ? `<i>${i + 1}</i>` : ""}<span class="name">${esc(title)}</span><small>${lengthText(minutes)}</small></a>`
    )
    .join("");

/** On the front page: the week, the month and the year, or the ones before if these have just begun. */
let chosen = "month";
async function showLongest(token, now) {
  const box = main.querySelector(".longest");
  const [year, month, day] = [now.slice(0, 4), now.slice(0, 7), +now.slice(8, 10)];
  const newMonth = day <= 3;
  const newYear = month.endsWith("-01");
  const before = new Date(ms(`${month}-01`) - 1).toISOString().slice(0, 7);
  const periods = {
    week: ["最近 7 天", "week"],
    month: newMonth ? ["上月", before] : ["本月", month],
    year: newYear ? ["去年", `${year - 1}`] : ["本年", year],
  };
  const draw = async () => {
    const wanted = chosen;
    const [name, period] = periods[wanted];
    const data = await getLongest(period).catch(() => null);
    if (token !== view || wanted !== chosen) return;
    if (!data?.topics.length && box.hidden) {
      // Nothing for the first choice, so start with one that has something.
      const next = { month: "year", year: "week" }[wanted];
      if (next) {
        chosen = next;
        await draw();
      }
      return;
    }
    box.innerHTML = `<h2>${wanted === "week" ? name : periodText(period)}在榜最久
      <span class="sort">${Object.entries(periods)
        .map(([key, [text]]) => `<button data-period="${key}" aria-pressed="${key === wanted}">${text}</button>`)
        .join("")}</span></h2>
      ${
        data?.topics.length
          ? `<p class="cover dim">${coverText(data)}</p><div class="columns">${longestRows(data.topics.slice(0, 12))}</div>`
          : '<p class="note">这段时间还没有数据。</p>'
      }
      <a class="act" href="#/l/${period}">看完整排行，或选别的年月</a>`;
    box.hidden = false;
  };
  box.onclick = async ({ target }) => {
    if (!target.dataset.period) return;
    chosen = target.dataset.period;
    await draw();
    box.querySelector(`[data-period=${chosen}]`)?.focus({ preventScroll: true });
  };
  await draw();
}

async function showRanking(token, wanted) {
  const months = await getMonths();
  if (token !== view) return;
  const years = [...new Set(months.map((m) => m.slice(0, 4)))].reverse();
  const period = wanted === "week" || months.includes(wanted) || years.includes(wanted) ? wanted : months[months.length - 1];
  const year = period === "week" ? "" : period.slice(0, 4);
  const link = (to, text) => `<a href="#/l/${to}" ${to === period ? 'aria-current="true"' : ""}>${text}</a>`;
  const name = `${period === "week" ? "最近 7 天" : periodText(period)}在榜最久`;
  document.title = `${name} - 微博热搜存档`;
  main.innerHTML = `<div class="wrap">
    <p class="years periods">${link("week", "最近 7 天")}${years.map((y) => `<a href="#/l/${y}" ${y === year ? 'aria-current="true"' : ""}>${y}</a>`).join("")}</p>
    ${
      year
        ? `<p class="years months">${link(year, "全年")}${Array.from({ length: 12 }, (_, i) => {
            const m = `${year}-${String(i + 1).padStart(2, "0")}`;
            return months.includes(m) ? link(m, `${i + 1}月`) : `<span class="dim">${i + 1}月</span>`;
          }).join("")}</p>`
        : ""
    }
    <div class="ranking"><h1>${name}</h1><p class="cover dim">正在读取…</p><div class="columns"></div></div></div>`;
  const box = main.querySelector(".ranking");
  const data = await getLongest(period).catch((e) => {
    throw e.message === "404" ? problem("排行还没有算好，请稍后再来。") : e;
  });
  if (token !== view) return;
  box.querySelector(".cover").textContent = data?.topics.length ? coverText(data) : "这段时间没有数据。";
  box.querySelector(".columns").innerHTML = longestRows(data?.topics || [], true);
}

/* ---------- front page ---------- */

async function showHome(token) {
  const months = await getMonths();
  const month = await getMonth(months[months.length - 1]);
  if (token !== view) return;
  const snap = month.snaps[month.snaps.length - 1];
  const board = boardOf(month, snap);
  const top = board.filter((b) => b.rank).slice(0, 5);
  const rest = board.filter((b) => !top.includes(b));
  // On the first of a month, the day before is in another file.
  const around = snap.time.slice(8, 10) === "01" && months.length > 1 ? [await getMonth(months[months.length - 2]), month] : [month];
  if (token !== view) return;
  const lately = around.flatMap((m) => m.snaps).filter((s) => ms(snap.time) - ms(s.time) <= DAY);
  const seenLately = (title) => around.flatMap((m) => m.topics.get(title) || []).filter((s) => lately.includes(s.snap));
  const reach = reaches(lately);
  const stay = (b) => {
    const seen = seenLately(b.title);
    if (seen.length < 2) return "刚上榜";
    const time = seen.reduce((sum, s) => sum + reach.get(s.snap)[1] - (s.later ? ms(s.snap.time) : reach.get(s.snap)[0]), 0);
    const best = Math.min(...seen.map((s) => s.rank || Infinity));
    return `近一天在榜${lengthText(time / 60e3)}${best < b.rank ? `，最高第 ${best}` : ""}`;
  };
  const url = (title) => esc(topicUrl(month.month, title));
  const heat = (b) => `<span data-heat="${esc(b.title)}" data-label="热度 "></span>`;
  const [lead, ...second] = top;

  main.innerHTML = `<div class="wrap">
    <div class="front">
      ${
        lead
          ? `<div class="lead"><a href="${url(lead.title)}">
        <p class="kicker"><b>头条</b><span>${timeText(snap.time)} 排第 1</span>${heat(lead)}<span>${stay(lead)}</span></p>
        <h1>${headline(lead.title)}</h1>
        <p class="excerpt" data-excerpt="${esc(lead.title)}" data-length="220"></p>
        <div class="voices"></div></a></div>`
          : ""
      }
      <div class="second">${second
        .map(
          (b) => `<a href="${url(b.title)}"><i>${b.rank}</i><div><h3>${headline(b.title)}</h3>
          <p class="facts dim"><span>${changeOf(month, snap, b.title, b.rank).replace("新", "")}</span>${heat(b)}<span>${stay(b)}</span></p>
          <p class="excerpt" data-excerpt="${esc(b.title)}" data-length="46"></p></div></a>`
        )
        .join("")}</div>
    </div></div>
    <div id="years" hidden></div>
    <div class="wrap">
    <section><h2>榜上其他话题</h2><div class="columns">${rest
      .map((b) => row(month, snap, b, topicUrl(month.month, b.title)))
      .join("")}</div></section>
    <section class="longest" hidden></section></div>`;
  addHeat(token, snap);
  showYears(token, snap.time.slice(0, 10));
  showLongest(token, snap.time);
  top.forEach(async ({ title }) => {
    const posts = await getPosts(snap, title).catch(() => []);
    if (token !== view) return;
    const [best, ...others] = group(posts).filter((p) => plain(p.text).length > 20 && !p.notes.includes("推广"));
    const el = [...main.querySelectorAll("[data-excerpt]")].find((e) => e.dataset.excerpt === title);
    if (!best || !el) return;
    const quote = (p, length) => {
      const text = p.text
        .replaceAll(`#${title}#`, "")
        .replace(/#([^#\n]{1,60})#/g, "$1 ")
        .replace(/\S{1,20}的微博视频/g, "")
        .replace(/\s+/g, " ")
        .replace(/【\s*】/g, "")
        .trim();
      return text.length > length ? `${text.slice(0, length)}…` : text;
    };
    el.textContent = `${best.user}：${quote(best, +el.dataset.length)}`;
    // Two more voices under the leading story, where there is room beside the others.
    if (title === lead.title)
      main.querySelector(".voices").innerHTML = others
        .slice(0, 2)
        .map((p) => `<div><b>${esc(p.user)}</b><p>${esc(quote(p, 130))}</p>${p.likes ? `<small class="dim">赞 ${big(p.likes)}</small>` : ""}</div>`)
        .join("");
  });
}

async function showYears(token, day) {
  const years = await getYearsBefore(day).catch(() => []);
  if (token !== view || !years.length) return;
  const box = document.getElementById("years");
  box.innerHTML = `<div class="wrap"><h2>往年今日<span class="dim">${+day.slice(5, 7)}月${+day.slice(8)}日的热搜</span></h2><div class="grid">${years
    .map(
      ([year, titles]) => `<div><a class="year" href="${boardUrl(`${year}${day.slice(4)}`)}">${year}</a>${titles
        .map((title) => `<a href="${esc(topicUrl(`${year}${day.slice(4, 7)}`, title))}">${headline(title)}</a>`)
        .join("")}</div>`
    )
    .join("")}</div></div>`;
  box.hidden = false;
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
  if (date?.length > 4) status.insertAdjacentHTML("afterend", `<p class="to-date"><a class="act" href="${boardUrl(date)}">按日期看${date.length > 7 ? dayText(date) : monthText(date)}</a></p>`);
  const files = await getTitleFiles();
  if (token !== view) return;

  const counts = new Map(); // By year, of the years searched so far.
  const groups = []; // Months with hits, newest first.
  let shown = 0;
  let limit = limits.get(hash) || HITS_PER_PAGE;
  let done = 0;

  const hitRow = ({ month, titles, first, times, best }, i) => `<a class="hit" href="${esc(topicUrl(month, titles[i]))}">
    <span class="dim">${timeText(timeOf(first[i]))}</span><span class="name">${mark(titles[i])}</span>
    <span class="dim">${times[i] > 1 ? `${times[i]} 次在榜，` : ""}${bestText(best[i])}</span></a>`;

  // Adds what is not on the page yet, up to the limit.
  const draw = () => {
    for (const group of groups) {
      if (shown >= limit) break;
      const rows = group.rows.slice(group.shown, group.shown + limit - shown);
      if (!rows.length) continue;
      if (!group.section) {
        hits.insertAdjacentHTML("beforeend", `<section><h2>${monthText(group.data.month)}<span class="dim">${group.rows.length} 个话题</span></h2></section>`);
        group.section = hits.lastElementChild;
      }
      group.section.insertAdjacentHTML("beforeend", rows.map((i) => hitRow(group.data, i)).join(""));
      group.shown += rows.length;
      shown += rows.length;
    }
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    const base = `#/s/${encodeURIComponent(query)}`;
    const link = (to, name, n, on) => `<a href="${esc(to)}" ${on ? 'aria-current="true"' : ""}>${name}<span class="dim">${n}</span></a>`;
    years.innerHTML = total
      ? link(base, "全部", total, !year) +
        [...counts].filter(([its, n]) => n || its === year).map(([its, n]) => link(`${base}/${its}`, its, n, its === year)).join("")
      : "";
    const what = `${total ? `找到 ${total} 个` : "没有找到"}含“${query}”的话题`;
    const last = [...counts.keys()].pop();
    status.textContent =
      done < files.length
        ? last ? `${what}，已经找到 ${last} 年，还在往前找…` : `正在找“${query}”…`
        : `${what}，${last} 年以来的存档都找过了`;
    const rest = groups.reduce((n, g) => n + g.rows.length, 0) - shown;
    next.innerHTML = rest ? `<button class="more">再显示 ${Math.min(rest, HITS_PER_PAGE)} 个，还有 ${rest} 个</button>` : "";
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
      status.textContent = status.textContent.replace("还在往前找…", "更早的还没找");
      next.insertAdjacentHTML("beforeend", failed(e));
      next.querySelector("[data-again]").onclick = attempt;
    });
  let ready;
  const long = new Promise((resolve) => (ready = resolve));
  await Promise.race([long, attempt()]);
}

/* ---------- one topic ---------- */

const SNAPS_PER_LOAD = 3;

function lede(seen, snaps, heat) {
  const first = seen[0].snap.time;
  const last = seen[seen.length - 1].snap.time;
  const best = seen.reduce((a, b) => (b.rank < a.rank ? b : a));
  const heatText = heat ? `，最高热度 <b>${big(heat)}</b>` : "";
  if (seen.length === 1)
    return `${dayText(first)} ${first.slice(11)} 存档时在榜，排<b>${rankText(best.rank)}</b>${heatText}。只存到这一次。`;
  // How often boards were stored in between tells how much may be missing.
  const hours = (ms(last) - ms(first)) / 3600e3 / Math.max(1, snaps.length - 1);
  return `${dayText(first)} ${first.slice(11)} 首次存到，${timeText(last)} 最后一次存到，其间 ${snaps.length} 次存档里有 <b>${seen.length} 次</b>在榜。
    ${timeText(best.snap.time)} 排到最高的<b>${rankText(best.rank)}</b>${heatText}。${
      hours > 2.5 ? `<span class="dim">当时平均 ${Math.round(hours)} 小时才存一次，中间的变化可能没有记到。</span>` : ""
    }`;
}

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

async function showTopic(token, monthName, title) {
  document.title = `${title} - 微博热搜存档`;
  main.innerHTML = `<div class="wrap"><div class="story"><h1>${headline(title)}</h1><p class="note">正在查它的上榜经过…</p></div></div>`;
  const all = await getMonths();
  const at = all.indexOf(monthName);
  if (at < 0) throw problem("没有这个月份的存档。");
  const { near, cut } = await monthsWith(title, all, at);
  if (token !== view) return;
  const seen = near.flatMap((m) => m.topics.get(title) || []);
  const elsewhere = `<a class="act" href="#/s/${encodeURIComponent(title)}">在所有月份里找</a>`;
  if (!seen.length) {
    main.querySelector(".note").innerHTML = `${monthText(monthName)}前后没有存到这个话题。${elsewhere}`;
    return;
  }
  const higher = (a, b) => (b.rank < a.rank ? b : a);
  const onBoard = seen.filter((s) => !s.later);
  const between = (snaps, seen) =>
    snaps.slice(snaps.indexOf(seen[0].snap), snaps.indexOf(seen[seen.length - 1].snap) + 1);
  const snaps = near.flatMap((m) => m.snaps);

  main.innerHTML = `<div class="wrap">
    <div class="story">
      <h1>${headline(title)}</h1>
      <p class="lede"></p>
      <div class="links">
        ${onBoard.length ? `<a class="act" href="${esc(boardUrl(onBoard.reduce(higher).snap.time, title))}">当时的榜单</a>` : ""}
        <a class="act" href="${esc(weiboSearch(title))}" target="_blank" rel="noreferrer">去微博搜索</a>
        ${elsewhere}
      </div>
      <div class="course"></div>
    </div>
    <section class="feed"></section>
  </div>`;
  const text = main.querySelector(".lede");
  const course = main.querySelector(".course");
  const showPosts = topicPosts(token, title, main.querySelector(".feed"));

  // A line is clear for a day or two. Beyond that, every day gets its own row.
  const showCourse = (snaps, seen) => {
    const heat = Math.max(...seen.map((s) => s.heat || 0));
    const span = between(snaps, seen);
    if (ms(seen[seen.length - 1].snap.time) - ms(seen[0].snap.time) <= 48 * HOUR) {
      text.innerHTML = lede(seen, span, heat);
      if (seen.length < 3) return; // The text says it all.
      course.innerHTML = '<svg class="chart" role="img" aria-label="排名随时间变化"></svg>';
      chart(course.firstElementChild, span, seen);
    } else {
      const days = daysOf(snaps, seen);
      text.innerHTML = `${daysLede(days, seen, snaps, heat)}${
        cut ? `<span class="dim">这里只算了${monthText(monthName)}和前后 ${MONTHS_AROUND} 个月，再早或再晚的没有算进来。</span>` : ""
      }`;
      dayRows(course, days, snaps, monthName, (day) => {
        // Tall enough to be scrolled to before the posts are there.
        const section = main.querySelector(".feed");
        section.style.minHeight = "100vh";
        showPosts(seenOn(day), day);
        section.scrollIntoView();
      });
    }
  };
  const seenOn = (day) => seen.filter((s) => s.snap.time.startsWith(day));
  showCourse(snaps, seen);
  // Finer steps and the heat, where they were kept. The page is complete without.
  getCourse(title, seen)
    .then((fine) => {
      if (fine && token === view) showCourse(fine.snaps, fine.seen);
    })
    .catch(() => {});
  await showPosts(seen);
}

/** The posts of a topic, from all of its boards or those of one day. */
function topicPosts(token, title, section) {
  let turn = 0;
  let allSeen;
  return async function showPosts(seen, day) {
    const mine = ++turn;
    const old = () => token !== view || mine !== turn;
    const best = seen.reduce((a, b) => (b.rank < a.rank ? b : a));
    section.innerHTML = `${feedHtml(day ? `${shortDay(day)}的微博` : "当时的微博")}${
      day ? `<p class="only"><button class="act" data-all>看所有日子的微博</button><a class="act" href="${esc(boardUrl(best.snap.time, title))}">看当天的榜单</a></p>` : ""
    }<div id="next"></div>`;
    if (day)
      section.querySelector("[data-all]").onclick = () => {
        main.querySelector(".course [aria-pressed=true]")?.setAttribute("aria-pressed", false);
        showPosts(allSeen);
      };
    else allSeen = seen;
    section.querySelector(".posts").before(...section.querySelectorAll(".only"));

    // The best, last and first snapshots come first, then the ones between.
    // The new crawler reads a topic about every 4 hours, so boards close by share their posts.
    const queue = [];
    for (const { snap } of new Set([best, seen[seen.length - 1], seen[0], ...seen])) {
      const close = snap.repo && queue.length > 2 && queue.some((q) => q.repo && Math.abs(ms(q.time) - ms(snap.time)) < 2 * HOUR);
      if (!close) queue.push(snap);
    }
    const posts = new Map();
    let read = 0;
    const show = feed(section);
    const status = section.querySelector("[role=status]");
    const next = document.getElementById("next");

    const load = async () => {
      next.innerHTML = '<p class="note">正在读取微博…</p>';
      const batch = queue.slice(read, read + SNAPS_PER_LOAD);
      const lists = await Promise.all(batch.map((snap) => getPosts(snap, title)));
      if (old()) return;
      read += batch.length;
      // The same post is collected again and again, keep its latest numbers.
      batch.forEach((snap, i) =>
        lists[i].forEach((p) => {
          const known = posts.get(p.key);
          if (!known || known.from < snap.time) posts.set(p.key, { ...p, from: snap.time });
        })
      );
      show([...posts.values()]);
      status.textContent = posts.size ? `${posts.size} 条` : "";
      next.innerHTML = "";
      if (read < queue.length) {
        next.innerHTML = `<button class="more">还有 ${queue.length - read} 次存档没读，继续读</button>`;
        next.firstElementChild.onclick = attempt;
      } else if (!posts.size) next.innerHTML = '<p class="note">这个话题只存到了榜单，没有存到微博。</p>';
    };
    const attempt = () =>
      load().catch((e) => {
        if (old()) return;
        next.innerHTML = failed(e);
        next.querySelector("[data-again]").onclick = attempt;
      });
    await attempt();
  };
}

/* ---------- a topic day by day ---------- */

const DAY = 24 * HOUR;
const dayName = (t) => new Date(t).toISOString().slice(0, 10);

/**
 * The time each board speaks for: halfway to its neighbours, an hour to each side at
 * most, like in the index. What is left over was not stored.
 */
function reaches(snaps) {
  const times = snaps.map((s) => ms(s.time));
  return new Map(
    snaps.map((snap, i) => [
      snap,
      [
        times[i] - Math.min(HOUR, i ? (times[i] - times[i - 1]) / 2 : HOUR),
        times[i] + Math.min(HOUR, i + 1 < times.length ? (times[i + 1] - times[i]) / 2 : HOUR),
      ],
    ])
  );
}

/** Days a topic was listed: [{ day, best, time, blocks: [{ from, to, rank, at }] }], times in minutes of the day. */
function daysOf(snaps, seen) {
  const reach = reaches(snaps);
  const days = new Map();
  for (const { snap, rank, later } of seen) {
    let [from, to] = reach.get(snap);
    if (later) from = ms(snap.time);
    // Around midnight a block belongs to both days.
    for (let start = Math.floor(from / DAY) * DAY; start < to; start += DAY) {
      const day = dayName(start);
      const block = { from: Math.max(0, from - start) / 60e3, to: Math.min(DAY, to - start) / 60e3, rank, at: snap.time };
      // But a day needs a board of its own.
      if (!days.has(day) && !snap.time.startsWith(day)) continue;
      if (!days.has(day)) days.set(day, { day, best: { rank, at: snap.time }, time: 0, blocks: [] });
      const known = days.get(day);
      known.blocks.push(block);
      known.time += block.to - block.from;
      if (snap.time.startsWith(day) && rank < known.best.rank) known.best = { rank, at: snap.time };
    }
  }
  return [...days.values()];
}

function daysLede(days, seen, snaps, heat) {
  const best = seen.reduce((a, b) => (b.rank < a.rank ? b : a));
  const reach = reaches(snaps);
  // A stay goes on until a board lacks the topic or too long nothing was stored.
  let stay, longest = { length: 0 }, last;
  for (const { snap } of seen) {
    const [from, to] = reach.get(snap);
    stay = last && from - last < 60e3 ? stay : { from: snap.time, start: from };
    last = to;
    stay.length = to - stay.start;
    if (stay.length > longest.length) longest = stay;
  }
  const total = days.reduce((n, d) => n + d.time, 0);
  const [from, to] = [days[0].day, days[days.length - 1].day];
  const oneYear = from.slice(0, 4) === to.slice(0, 4);
  const until = oneYear ? shortDay(to) : dayText(to);
  const when = (t) => (oneYear ? timeText(t) : `${dayText(t)} ${t.slice(11)}`);
  return `${dayText(from)}到${until}，有 <b>${days.length} 天</b>上过榜，加起来${lengthText(total)}。
    ${when(best.snap.time)} 排到最高的<b>${rankText(best.rank)}</b>${heat ? `，最高热度 <b>${big(heat)}</b>` : ""}。
    最长的一次从${when(longest.from)} 起，连续${lengthText(longest.length / 60e3)}。`;
}

/** One row a day, from midnight to midnight, and a word on the days in between. */
function dayRows(box, days, snaps, monthName, pick) {
  const stored = new Map();
  for (const [snap, [from, to]] of reaches(snaps)) {
    for (let start = Math.floor(from / DAY) * DAY; start < to; start += DAY) {
      const day = dayName(start);
      if (!stored.has(day)) stored.set(day, []);
      stored.get(day).push([Math.max(0, from - start) / 60e3, Math.min(DAY, to - start) / 60e3]);
    }
  }
  const height = (rank) => 40 - (34 * (Math.min(rank, 50) - 1)) / 49;
  const lane = ({ day, blocks }) => {
    let gaps = "", end = 0;
    for (const [from, to] of [...(stored.get(day) || []), [1440, 1440]]) {
      if (from - end > 1) gaps += `<rect class="gap" x="${end}" width="${from - end}" y="0" height="42"/>`;
      end = Math.max(end, to);
    }
    return `<svg viewBox="0 0 1440 42" preserveAspectRatio="none" aria-hidden="true">${gaps}${blocks
      .map(({ from, to, rank }) => {
        const top = 42 - height(rank);
        return `<rect class="bar" x="${from}" width="${to - from}" y="${top}" height="${height(rank)}"/><path class="line" d="M${from} ${top}H${to}"/>`;
      })
      .join("")}</svg>`;
  };
  const facts = (d) => `<b>${d.best.rank ? `第 ${d.best.rank}` : "置顶"}</b><small>${lengthText(d.time)}</small>`;
  const row = (d) => `<button class="day-row" data-day="${d.day}" aria-pressed="false" aria-label="${dayText(d.day)}，最高${rankText(d.best.rank)}，在榜${lengthText(d.time)}">
    <span>${shortDay(d.day)}<small>${weekday(d.day).replace("星期", "周")}</small></span>${lane(d)}<span class="facts">${facts(d)}</span></button>`;
  const pause = (a, b) => {
    const count = Math.round((ms(b) - ms(a)) / DAY) - 1;
    if (count < 1) return "";
    let without = 0;
    for (let t = ms(a) + DAY; t < ms(b); t += DAY) if (!stored.has(dayName(t))) without++;
    return `<p class="pause">${without === count ? `${count} 天没有存档` : `${count} 天没上榜${without ? `，其中 ${without} 天没有存档` : ""}`}</p>`;
  };
  const rows = (list) => list.map((d, i) => (i ? pause(list[i - 1].day, d.day) : "") + row(d)).join("");

  // Many days are put away by month, except the month the reader came for.
  const months = [...new Set(days.map((d) => d.day.slice(0, 7)))];
  const open = months.includes(monthName) ? monthName : months[0];
  const body =
    days.length <= 14 || months.length < 2
      ? rows(days)
      : months
          .map((m) => {
            const its = days.filter((d) => d.day.startsWith(m));
            const best = Math.min(...its.map((d) => d.best.rank));
            return `<details ${m === open ? "open" : ""}><summary><b>${monthText(m)}</b>${its.length} 天上榜，${bestText(best)}，${lengthText(its.reduce((n, d) => n + d.time, 0))}</summary>${rows(its)}</details>`;
          })
          .join("");
  box.innerHTML = `<p class="dim key">一行是一天。红块越宽，在榜越久；越高，排名越靠前。灰底是没存到的时段。点一天看当天的微博。</p>
    <div class="hours" aria-hidden="true"><span></span><div>${[0, 6, 12, 18, 24].map((h) => `<small style="left:${(100 * h) / 24}%">${h} 点</small>`).join("")}</div><span></span></div>${body}`;

  box.onclick = (e) => {
    const chosen = e.target.closest(".day-row");
    if (!chosen) return;
    box.querySelectorAll(".day-row").forEach((r) => r.setAttribute("aria-pressed", r === chosen));
    pick(chosen.dataset.day);
  };
  // Reads out the rank under the pointer.
  box.querySelectorAll(".day-row").forEach((el) => {
    const d = days.find((d) => d.day === el.dataset.day);
    const out = el.querySelector(".facts");
    const svg = el.querySelector("svg");
    svg.onpointermove = (e) => {
      const { left, width } = svg.getBoundingClientRect();
      const minute = (1440 * (e.clientX - left)) / width;
      const block = d.blocks.find((b) => minute >= b.from && minute <= b.to);
      out.innerHTML = block ? `<b>${rankText(block.rank)}</b><small>${block.at.slice(11)}</small>` : facts(d);
    };
    svg.onpointerleave = () => (out.innerHTML = facts(d));
  });
}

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

/** Understands 2022-12-7, 2022年12月7日, 20221207, 2022-12, 2022 and, in a known year, 12-7. */
function parseDate(text, year) {
  const t = text.normalize("NFKC").trim();
  const [, y, m, d] =
    t.match(/^(\d{4})(\d\d)(\d\d)?$/) ||
    t.match(/^(\d{4})(?:\D+(\d{1,2})(?:\D+(\d{1,2}))?)?\D*$/) ||
    (year && `${year}-${t}`.match(/^(\d{4})-(\d{1,2})\D+(\d{1,2})\D*$/)) ||
    [];
  if (!y || (m && (m < 1 || m > 12)) || (d && (d < 1 || d > daysIn(`${y}-${m}`)))) return null;
  return [y, m, d].filter(Boolean).map((n) => n.padStart(2, "0")).join("-");
}
const daysIn = (month) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate();

const dateForm = `<form class="jump"><input aria-label="输入日期" placeholder="输入日期，如 20221207" enterkeyhint="go" autocomplete="off" />
  <button>去这天</button><span role="alert"></span></form>`;
function useDateForm(year) {
  const form = main.querySelector(".jump");
  const [input, , note] = form.children;
  input.oninput = () => (note.textContent = "");
  form.onsubmit = (e) => {
    e.preventDefault();
    const date = parseDate(input.value, year);
    if (date) go(boardUrl(date));
    else note.textContent = input.value.trim() ? "没看懂这个日期，可以写成 2022-12-7" : "";
  };
}

async function showYear(token, wanted) {
  const [months, days] = await Promise.all([getMonths(), getDays().catch(() => null)]);
  if (token !== view) return;
  const years = [...new Set(months.map((m) => m.slice(0, 4)))].reverse();
  const year = years.includes(wanted.slice(0, 4)) ? wanted.slice(0, 4) : years[0];
  // Without counts, any day of a stored month can be tried.
  const countsOf = (m) => (months.includes(m) ? days?.[m] || Array(daysIn(m)).fill(null) : Array(daysIn(m)).fill(0));
  const stored = (y) => months.filter((m) => m.startsWith(y)).flatMap(countsOf).filter(Boolean).length;
  const shade = (n) => (n > 20 ? 48 : n > 12 ? 34 : n > 5 ? 22 : 11);
  const open = wanted.length === 7 ? wanted : [...months].reverse().find((m) => m.startsWith(year));
  document.title = `${year}年 - 微博热搜存档`;

  main.innerHTML = `<div class="wrap">
    ${wanted && !wanted.startsWith(year) ? `<p class="gap dim" role="status">${+wanted.slice(0, 4)}年没有存档。</p>` : ""}
    <div class="pick"><p class="years">${years
      .map((y) => `<a href="${boardUrl(y)}" ${y === year ? 'aria-current="true"' : ""}>${y}${days ? `<span class="dim">${stored(y)} 天</span>` : ""}</a>`)
      .join("")}</p>${dateForm}</div>
    <div class="year-grid">${Array.from({ length: 12 }, (_, i) => {
      const m = `${year}-${String(i + 1).padStart(2, "0")}`;
      const has = months.includes(m);
      return `<div class="month ${m === open ? "open" : ""}" ${has ? `data-month="${m}"` : ""}>
        <h2><button ${has ? "" : "disabled"} aria-expanded="${m === open}">${i + 1}月</button>${has ? "" : '<span class="dim">没有存档</span>'}</h2>
        <div class="grid">${[..."日一二三四五六"].map((d) => `<small>${d}</small>`).join("")}${"<span></span>".repeat(new Date(ms(`${m}-01`)).getUTCDay())}${countsOf(m)
          .map((n, d) => {
            const day = `${m}-${String(d + 1).padStart(2, "0")}`;
            const label = `${dayText(day)}${n ? `，存了 ${n} 次` : ""}`;
            return n === 0
              ? `<span>${d + 1}</span>`
              : `<a href="${boardUrl(day)}" title="${label}" aria-label="${label}" style="--n:${n ? shade(n) : 0}%">${d + 1}</a>`;
          })
          .join("")}</div></div>`;
    }).join("")}</div>
    ${days ? `<p class="legend dim">那天存的次数　少${[11, 22, 34, 48].map((n) => `<i style="--n:${n}%"></i>`).join("")}多　没有底色的日子没存到</p>` : ""}
  </div>`;
  useDateForm(year);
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
        history.replaceState(null, "", boardUrl(el.dataset.month));
        here = location.hash;
      })
  );
}

/* ---------- board by date ---------- */

/** Most of a day has been on the board by the evening, when most people read it. */
const evening = (snaps) => {
  const off = (s) => Math.abs(+s.time.slice(11, 13) * 60 + +s.time.slice(14, 16) - 20 * 60);
  return snaps.reduce((a, b) => (off(b) < off(a) ? b : a));
};

const partOfDay = (time) => (100 * (+time.slice(11, 13) * 60 + +time.slice(14, 16))) / 1440;

/** The day as a line to pick a time on, by tapping, dragging or with the arrow keys. */
function useClock(snaps, snap) {
  const track = main.querySelector(".track");
  const knob = track.querySelector("b");
  let at = snaps.indexOf(snap);
  const move = (to) => {
    at = Math.max(0, Math.min(snaps.length - 1, to));
    const { time } = snaps[at];
    knob.style.left = `${partOfDay(time)}%`;
    knob.textContent = time.slice(11);
    track.setAttribute("aria-valuenow", at);
    track.setAttribute("aria-valuetext", time.slice(11));
  };
  const commit = () => snaps[at] !== snap && go(boardUrl(snaps[at].time));
  const follow = (e) => {
    const { left, width } = track.getBoundingClientRect();
    const x = (100 * (e.clientX - left)) / width;
    const off = (s) => Math.abs(partOfDay(s.time) - x);
    move(snaps.indexOf(snaps.reduce((a, b) => (off(b) < off(a) ? b : a))));
  };
  let held = false;
  track.onpointerdown = (e) => {
    held = true;
    track.setPointerCapture(e.pointerId);
    follow(e);
  };
  track.onpointermove = (e) => held && follow(e);
  track.onpointerup = () => {
    held = false;
    commit();
  };
  track.onpointercancel = () => {
    held = false;
    move(snaps.indexOf(snap));
  };
  track.onkeydown = (e) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    move(at + step);
    commit();
  };
  move(at);
}

async function showBoard(token, time, title) {
  if (time.length < 10) return showYear(token, time);
  const months = await getMonths();
  const wanted = time.slice(0, 7);
  const name = months.includes(wanted) ? wanted : months.filter((m) => m < wanted).pop() || months[0];
  const month = await getMonth(name);
  if (token !== view) return;
  const days = [...new Set(month.snaps.map((s) => s.time.slice(0, 10)))];
  const day = days.filter((d) => d <= time.slice(0, 10)).pop() || days[0];
  const today = month.snaps.filter((s) => s.time.startsWith(day));
  const snap =
    time.length > 10 && time.startsWith(day)
      ? today.filter((s) => s.time.slice(0, time.length) <= time).pop() || today[0]
      : evening(today);
  const at = months.indexOf(name);
  const board = boardOf(month, snap);
  const reading = title && board.find((b) => b.title === title);
  const shown = reading || board.find((b) => b.rank === 1) || board[0];
  if (!shown) throw problem("这一榜是空的。");
  const place = board.indexOf(shown);

  // Going a day back from the first one of a month leads to the last one of the month before.
  const dayBefore = days[days.indexOf(day) - 1] || (months[at - 1] ? `${months[at - 1]}-last` : "");
  const dayAfter = days[days.indexOf(day) + 1] || (months[at + 1] ? `${months[at + 1]}-first` : "");
  const missed =
    time.slice(0, 10) !== day
      ? `${dayText(time)}没有存档，这是离它最近的一天。`
      : "";
  const turn = (step) => today[today.indexOf(snap) + step]?.time || "";
  const neighbour = (b, label) =>
    b ? `<a href="${esc(boardUrl(snap.time, b.title))}"><small>${label}</small>${esc(b.title)}</a>` : "";

  main.innerHTML = `<div class="wrap ${reading ? "reading" : ""}">
    <div class="day">
      <button data-go="${dayBefore}" aria-label="前一个有存档的日子" ${dayBefore ? "" : "disabled"}>‹</button>
      <h1>${dayText(day)} ${weekday(day)}</h1>
      <button data-go="${dayAfter}" aria-label="后一个有存档的日子" ${dayAfter ? "" : "disabled"}>›</button>
    </div>
    ${missed ? `<p class="gap dim" role="status">${missed}</p>` : ""}
    <div class="pick"><a class="act" href="${boardUrl(name)}">${+day.slice(0, 4)}年全年日历</a>${dateForm}</div>
    <div class="clock">
      <button data-go="${turn(-1)}" aria-label="这天的上一次存档" ${turn(-1) ? "" : "disabled"}>‹</button>
      <div class="track" role="slider" tabindex="0" aria-label="这天的 ${today.length} 次存档" aria-valuemin="0" aria-valuemax="${today.length - 1}">
        ${today.map((s) => `<i style="left:${partOfDay(s.time)}%"></i>`).join("")}<b></b>
        ${[0, 6, 12, 18, 24].map((h) => `<small style="left:${(100 * h) / 24}%">${h} 点</small>`).join("")}
      </div>
      <button data-go="${turn(1)}" aria-label="这天的下一次存档" ${turn(1) ? "" : "disabled"}>›</button>
    </div>
    <div class="cols">
      <div class="list">${board
        .map((b) => row(month, snap, b, boardUrl(snap.time, b.title), b === shown))
        .join("")}</div>
      <div class="reader" tabindex="-1">
        <a class="back act" href="${boardUrl(snap.time)}" data-back>‹ ${timeText(snap.time)} 的榜单</a>
        <h1>${headline(shown.title)}</h1>
        <p class="dim">${timeText(snap.time)} 排${rankText(shown.rank)}<span data-heat="${esc(shown.title)}" data-label="，热度 "></span>　<a href="${esc(topicUrl(name, shown.title))}">看它的上榜经过</a></p>
        <div class="feed">${feedHtml("微博")}<p class="note" id="next">正在读取微博…</p></div>
        <div class="turn">${neighbour(board[place - 1], "上一条")}${neighbour(board[place + 1], "下一条")}</div>
      </div>
    </div></div>`;
  useDateForm(day.slice(0, 4));
  useClock(today, snap);
  main.querySelectorAll("[data-go]").forEach(
    (b) =>
      (b.onclick = async () => {
        let to = b.dataset.go;
        const edge = to.match(/-(first|last)$/)?.[1];
        if (edge) to = (await getMonth(to.slice(0, 7))).snaps.at(edge === "first" ? 0 : -1).time.slice(0, 10);
        go(boardUrl(to));
      })
  );
  addHeat(token, snap);

  const section = main.querySelector(".feed");
  const note = document.getElementById("next");
  const load = async () => {
    try {
      const posts = await getPosts(snap, shown.title);
      if (token !== view) return;
      const once = new Map(posts.map((p) => [p.key, p]));
      feed(section)([...once.values()]);
      note.hidden = once.size > 0;
      if (posts.from && Math.abs(ms(posts.from) - ms(snap.time)) > HOUR / 2)
        section.querySelector("[role=status]").textContent = `${timeText(posts.from)} 抓的`;
      note.textContent = "这个话题只存到了榜单，没有存到微博。";
    } catch (e) {
      if (token !== view) return;
      note.innerHTML = failed(e);
      note.querySelector("[data-again]").onclick = load;
    }
  };
  // Not awaited, the board itself is ready and its scroll position can be restored.
  load();
}

/* ---------- addresses ---------- */

//  #/                         front page
//  #/s/<words>                search
//  #/t/2026-12/<title>        a topic
//  #/l/week, #/l/2026, #/l/2026-12  topics by time on the board
//  #/d, #/d/2026, #/d/2026-12  the days of a year, with a month opened
//  #/d/2026-12-24             a day, on the board of its evening
//  #/d/2026-12-24T23:51       a board
//  #/d/2026-12-24T23:51/<title>

// The page is drawn anew on every step, so the browser cannot restore where the
// reader was on going back. Steps made by a link are told apart from those.
history.scrollRestoration = "manual";
const positions = new Map();
let here = null;
let forward = false;
addEventListener("scroll", () => here !== null && positions.set(here, scrollY), { passive: true });
document.addEventListener("click", (e) => {
  const link = e.target.closest('a[href^="#/"]');
  if (link && !e.metaKey && !e.ctrlKey) forward = !("back" in link.dataset);
  if (e.target.closest("[data-again]") && !e.target.onclick) route();
});
function go(hash) {
  forward = true;
  if (location.hash === hash) route();
  else location.hash = hash;
}

async function route() {
  const token = ++view;
  const hash = location.hash;
  const [, page = "", a, b] = hash.split("/");
  const decode = (s) => {
    try {
      return s && decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  const wide = innerWidth > 760;
  // On a wide screen the board stays in place while its topics are read.
  const stay = wide && page === "d" && b && main.querySelector(".cols");
  // So does the page while another time of the same day is picked.
  const sameDay = page === "d" && !b && a?.length > 10 && here?.startsWith(`#/d/${a.slice(0, 10)}`) && main.querySelector(".clock");
  const onClock = document.activeElement?.matches(".track");
  const y = stay || (sameDay && forward) ? scrollY : forward ? 0 : positions.get(hash) || 0;
  forward = false;
  here = null;

  document.title = "微博热搜存档";
  const word = page === "s" ? decode(a) || "" : "";
  if (document.activeElement !== searchBox) searchBox.value = word;
  document.querySelectorAll("[data-nav]").forEach((link) => {
    if (link.dataset.nav === ({ d: "board", l: "ranking", "": "home" }[page])) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  try {
    if (page === "s" && word) await showSearch(token, word, /^\d{4}$/.test(b) ? b : "", y);
    else if (page === "t" && b) await showTopic(token, a, decode(b));
    else if (page === "l") await showRanking(token, a || "");
    else if (page === "d") {
      await showBoard(token, a || "", decode(b));
      if (onClock && token === view) main.querySelector(".track")?.focus({ preventScroll: true });
    }
    else {
      if (!main.childElementCount) main.innerHTML = '<p class="wrap note">正在读取最近的榜单…</p>';
      await showHome(token);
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

/* ---------- masthead ---------- */

function lunar(day) {
  try {
    const date = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", { dateStyle: "long", timeZone: "UTC" }).format(new Date(ms(day)));
    return date.match(/\D{2}年\D+$/)?.[0] || "";
  } catch {
    return "";
  }
}
function masthead(day, stats) {
  const [left, right] = document.querySelectorAll("#top .ear");
  const old = lunar(day);
  left.innerHTML = `<b>${dayText(day)}</b><span>${weekday(day)}</span>${old ? `<span>农历${old}</span>` : ""}`;
  if (stats)
    right.innerHTML = `<b>第 ${stats.snaps.toLocaleString("en")} 次存档</b><span>收录 ${stats.topics.toLocaleString("en")} 个话题</span><span>${monthText(stats.first.slice(0, 7))}起</span>`;
}
masthead(new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10));
getStats().then((stats) => masthead(stats.last.slice(0, 10), stats)).catch(() => {});

addEventListener("hashchange", route);
route();
