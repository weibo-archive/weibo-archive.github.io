import { boardOf, getBoardDetails, getCourse, getMonth, getMonths, getPosts, weiboSearch } from "./source.js";

const main = document.getElementById("main");

/* ---------- small helpers ---------- */

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const dayText = (t) => `${+t.slice(0, 4)}年${+t.slice(5, 7)}月${+t.slice(8, 10)}日`;
const timeText = (t) => `${+t.slice(5, 7)}月${+t.slice(8, 10)}日 ${t.slice(11, 16)}`;
const monthText = (m) => `${+m.slice(0, 4)}年${+m.slice(5)}月`;
const big = (n) => (n >= 1e4 ? `${+(n / 1e4).toFixed(1)}万` : n);
const rankText = (r) => (r ? `第 ${r}` : "置顶");
const topicUrl = (month, title) => `#/t/${month}/${encodeURIComponent(title)}`;
const boardUrl = (time, title) => `#/d/${time}${title ? `/${encodeURIComponent(title)}` : ""}`;
const failed = (e) => `<p class="note">没有加载出来（${esc(e.message)}）。请检查网络后刷新。</p>`;

// Each visit to a view gets a new token, so late answers of an old one are dropped.
let view = 0;

/* ---------- shared pieces ---------- */

function row(month, snap, { title, rank }, url, current) {
  const before = month.snaps[month.snaps.indexOf(snap) - 1];
  let change = "";
  if (before) {
    const seen = month.topics.get(title);
    const was = seen.find((s) => s.snap === before);
    if (!was) change = seen[0].snap === snap ? '<small class="new">新</small>' : '<small class="up">回榜</small>';
    else if (rank && was.rank > rank) change = `<small class="up">↑${was.rank - rank}</small>`;
    else if (was.rank && was.rank < rank) change = `<small>↓${rank - was.rank}</small>`;
  }
  return `<a class="row ${rank > 0 && rank < 4 ? "high" : ""}" href="${esc(url)}" ${current ? "aria-current=true" : ""}>
    <i>${rank || "顶"}</i><span data-title="${esc(title)}">${esc(title)}</span>${change}</a>`;
}

function postHtml(p) {
  const long = p.text.length > 170;
  return `<article class="post">
    <header><b>${esc(p.user)}</b><span class="dim">${timeText(p.time)}</span>${
      p.link ? `<a class="dim" href="${esc(p.link)}" target="_blank" rel="noreferrer">原微博</a>` : ""
    }</header>
    ${p.notes.length ? `<p class="dim">${p.notes.map(esc).join("，")}</p>` : ""}
    <p class="text ${long ? "cut" : ""}">${esc(p.text)}</p>
    ${long ? '<button class="link" data-expand>展开全文</button>' : ""}
    ${p.pics ? `<p class="dim">配图 ${p.pics} 张，微博不允许在外站显示</p>` : ""}
    ${p.video ? `<p class="dim">视频：${esc(p.video)}</p>` : ""}
    ${p.quote ? `<blockquote><b>${esc(p.quote.user)}</b>：${esc(p.quote.text)}</blockquote>` : ""}
    <div class="dim">赞 ${big(p.likes)}　评论 ${big(p.comments)}　转发 ${big(p.reposts)}</div>
    ${p.replies.length ? repliesHtml(p.replies) : ""}
  </article>`;
}

function repliesHtml(replies) {
  const item = (c) =>
    `<li>${c.user ? `<b>${esc(c.user)}</b>：` : ""}${esc(c.text)} <span class="dim">赞 ${big(c.likes)}</span></li>`;
  const rest = replies.length - 3;
  return `<ul class="replies">${replies
    .map((c, i) => (i < 3 ? item(c) : item(c).replace("<li>", "<li hidden>")))
    .join("")}${rest > 0 ? `<li><button class="link" data-replies>再看 ${rest} 条评论</button></li>` : ""}</ul>`;
}

document.addEventListener("click", ({ target }) => {
  if (target.closest("[data-expand]")) {
    target.previousElementSibling.classList.remove("cut");
    target.remove();
  } else if (target.closest("[data-replies]")) {
    target.closest("ul").querySelectorAll("[hidden]").forEach((li) => (li.hidden = false));
    target.parentElement.remove();
  }
});
/* ---------- home: search and the latest board ---------- */

const MONTHS_PER_SEARCH = 12;
let query = "";

async function showHome(token) {
  const months = await getMonths();
  if (token !== view) return;
  main.innerHTML = `<div class="hero"><div class="wrap">
      <h1>找一个上过热搜的话题</h1>
      <input type="search" aria-label="搜索话题" placeholder="输入话题里的词" value="${esc(query)}">
      <p>存档从${monthText(months[0])}开始</p>
    </div></div><div class="wrap" id="results"></div>`;
  const input = main.querySelector("input");
  const results = document.getElementById("results");
  let search = 0;
  let timer;

  const latest = async () => {
    const mine = ++search;
    results.innerHTML = '<p class="note">正在读取最近的榜单…</p>';
    const month = await getMonth(months[months.length - 1]);
    if (token !== view || mine !== search) return;
    const snap = month.snaps[month.snaps.length - 1];
    const long = [...month.topics]
      .filter(([, seen]) => seen.length > 1 && seen.some((s) => s.rank))
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 12);
    results.innerHTML = `<section><h2>最近一榜<span class="dim">${timeText(snap.time)}</span></h2>
        <div class="grid">${boardOf(month, snap)
          .map((b) => row(month, snap, b, topicUrl(month.month, b.title)))
          .join("")}</div></section>
      ${
        long.length
          ? `<section><h2>${monthText(month.month)}在榜最多<span class="dim">共存档 ${month.snaps.length} 次</span></h2>
        <div class="grid">${long
          .map(([title, seen]) => `<a class="long" href="${esc(topicUrl(month.month, title))}"><span>${esc(title)}</span><span class="dim">${seen.length} 次</span></a>`)
          .join("")}</div></section>`
          : ""
      }`;
  };

  const find = async () => {
    const mine = ++search;
    const alive = () => token === view && mine === search;
    const word = query.toLowerCase();
    const mark = (title) => {
      const i = title.toLowerCase().indexOf(word);
      return i < 0 ? esc(title) : `${esc(title.slice(0, i))}<mark>${esc(title.slice(i, i + word.length))}</mark>${esc(title.slice(i + word.length))}`;
    };
    results.innerHTML = `<section><h2 role="status"></h2><div class="hits"></div><div class="next"></div></section>`;
    const [status, hits, next] = results.firstElementChild.children;
    let left = [...months].reverse();
    let found = 0;

    // Newest first. Months are read a few at a time, but always listed in order.
    const load = async () => {
      const batch = left.slice(0, MONTHS_PER_SEARCH);
      left = left.slice(MONTHS_PER_SEARCH);
      next.innerHTML = "";
      for (let i = 0; i < batch.length; i += 4) {
        const loaded = await Promise.all(batch.slice(i, i + 4).map(getMonth));
        if (!alive()) return;
        for (const month of loaded) {
          const matches = [...month.topics].filter(([title]) => title.toLowerCase().includes(word)).reverse();
          found += matches.length;
          hits.insertAdjacentHTML(
            "beforeend",
            matches
              .map(([title, seen]) => {
                const best = Math.min(...seen.map((s) => s.rank));
                return `<a class="hit" href="${esc(topicUrl(month.month, title))}"><b>${mark(title)}</b><br>
                  <span class="dim">${dayText(seen[0].snap.time)}，最高${rankText(best)}，在榜 ${seen.length} 次</span></a>`;
              })
              .join("")
          );
        }
        const oldest = loaded[loaded.length - 1].month;
        const more = i + 4 < batch.length;
        status.textContent = `${more ? "正在找，已" : ""}找到 ${found} 个话题`;
        status.insertAdjacentHTML("beforeend", `<span class="dim">已搜到${monthText(oldest)}</span>`);
      }
      if (left.length) {
        next.innerHTML = `<button class="more">继续往前找</button>`;
        next.firstElementChild.onclick = () => load().catch(problem);
      }
    };
    const problem = (e) => alive() && (next.innerHTML = failed(e));
    status.textContent = "正在找…";
    await load().catch(problem);
  };

  const refresh = () =>
    (query ? find() : latest()).catch((e) => token === view && (results.innerHTML = failed(e)));
  input.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      query = input.value.trim().replace(/^#|#$/g, "");
      refresh();
    }, 250);
  };
  await refresh();
}

/* ---------- one topic ---------- */

const SNAPS_PER_LOAD = 3;

async function showTopic(token, monthName, title) {
  main.innerHTML = '<p class="wrap note">正在读取…</p>';
  // A topic can run over the end of a month.
  const all = await getMonths();
  const at = all.indexOf(monthName);
  if (at < 0) throw new Error("没有这个月份");
  const near = await Promise.all([at - 1, at, at + 1].filter((i) => all[i]).map((i) => getMonth(all[i])));
  if (token !== view) return;
  const seen = near.flatMap((m) => m.topics.get(title) || []);
  if (!seen.length) {
    main.innerHTML = `<p class="wrap note">${monthText(monthName)}前后没有存到“${esc(title)}”。</p>`;
    return;
  }
  document.title = `${title} - 微博热搜存档`;
  const first = seen[0];
  const last = seen[seen.length - 1];
  const higher = (a, b) => (b.rank < a.rank ? b : a);
  const best = seen.reduce(higher);
  const onBoard = seen.filter((s) => !s.later);
  const snaps = near.flatMap((m) => m.snaps);
  const span = snaps.slice(snaps.indexOf(first.snap), snaps.indexOf(last.snap) + 1);

  main.innerHTML = `<div class="hero"><div class="wrap">
      <h1>${esc(title)}</h1>
      <div class="stats">
        <div><b>${rankText(best.rank)}</b>最高排名</div>
        <div><b>${seen.length} 次</b>存档时在榜</div>
        <div><b>${timeText(first.snap.time)}</b>首次存到</div>
        ${seen.length > 1 ? `<div><b>${timeText(last.snap.time)}</b>最后存到</div>` : ""}
        <div id="heat" hidden></div>
      </div>
      <div class="links">
        ${onBoard.length ? `<a href="${esc(boardUrl(onBoard.reduce(higher).snap.time, title))}">看当时的榜单</a>` : ""}
        <a href="${esc(weiboSearch(title))}" target="_blank" rel="noreferrer">去微博搜索</a>
        <button data-elsewhere>找其他月份的同名话题</button>
      </div>
    </div></div>
    <div class="wrap">
      <section id="course" hidden><h2>排名变化</h2><svg role="img" aria-label="排名随时间变化"></svg></section>
      <section><h2>微博<span class="dim" role="status"></span></h2><div id="posts"></div><div id="next"></div></section>
    </div>`;
  main.querySelector("[data-elsewhere]").onclick = () => {
    query = title;
    location.hash = "#/";
  };
  const course = document.getElementById("course");
  const show = (span, seen) => {
    if (seen.length < 2) return;
    course.hidden = false;
    chart(course.querySelector("svg"), span, seen);
  };
  show(span, seen);
  // Finer steps and the heat, where they were kept. The page is complete without.
  getCourse(title, seen)
    .then((fine) => {
      if (!fine || token !== view) return;
      const { snaps, seen } = fine;
      show(snaps.slice(snaps.indexOf(seen[0].snap), snaps.indexOf(seen[seen.length - 1].snap) + 1), seen);
      const top = Math.max(...seen.map((s) => s.heat || 0));
      if (!top) return;
      const heat = document.getElementById("heat");
      heat.hidden = false;
      heat.innerHTML = `<b>${big(top)}</b>最高热度`;
    })
    .catch(() => {});

  // The best, last and first snapshots come first, then the ones between.
  const queue = [...new Set([best, last, first, ...seen])].map((s) => s.snap);
  const posts = new Map();
  let read = 0;
  const status = main.querySelector("h2 [role=status]");
  const next = document.getElementById("next");

  const load = async () => {
    next.innerHTML = '<p class="note">正在读取微博…</p>';
    const batch = queue.slice(read, read + SNAPS_PER_LOAD);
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
    const sorted = [...posts.values()].sort((a, b) => (a.time < b.time ? 1 : -1));
    const days = [...new Set(sorted.map((p) => p.time.slice(0, 10)))];
    document.getElementById("posts").innerHTML = days
      .map(
        (day) =>
          `<div class="day">${dayText(day)}</div>${sorted.filter((p) => p.time.startsWith(day)).map(postHtml).join("")}`
      )
      .join("");
    status.textContent = `${posts.size} 条，来自 ${read} 次存档`;
    next.innerHTML = "";
    if (read < queue.length) {
      next.innerHTML = `<button class="more">再读 ${Math.min(SNAPS_PER_LOAD, queue.length - read)} 次存档（还有 ${queue.length - read} 次）</button>`;
      next.firstElementChild.onclick = attempt;
    } else if (!posts.size) next.innerHTML = '<p class="note">当时没有存到微博。</p>';
  };
  const attempt = () =>
    load().catch((e) => {
      if (token !== view) return;
      next.innerHTML = `${failed(e)}<button class="more">重试</button>`;
      next.lastElementChild.onclick = attempt;
    });
  await attempt();
}

const watching = new WeakMap();
function chart(svg, span, seen) {
  watching.get(svg)?.disconnect();
  const ms = (snap) => Date.parse(`${snap.time}Z`);
  const from = ms(span[0]);
  const length = Math.max(1, ms(span[span.length - 1]) - from);
  const lowest = Math.max(50, ...seen.map((s) => s.rank));
  const ranks = new Map(seen.map((s) => [s.snap, s.rank]));
  const draw = () => {
    const W = svg.clientWidth, H = 240, L = 40, R = 12, T = 14, B = 30;
    if (!W) return;
    const x = (snap) => L + ((W - L - R) * (ms(snap) - from)) / length;
    const y = (rank) => T + ((H - T - B) * rank) / lowest;
    let out = "";
    for (const r of [1, 10, 20, 30, 40, 50])
      out += `<line x1="${L}" x2="${W - R}" y1="${y(r)}" y2="${y(r)}" stroke="var(--line)"/><text x="${L - 8}" y="${y(r) + 4}" text-anchor="end">${r}</text>`;
    out += `<text x="${L}" y="${H - 6}">${timeText(span[0].time)}</text><text x="${W - R}" y="${H - 6}" text-anchor="end">${timeText(span[span.length - 1].time)}</text>`;
    // The line breaks where the topic was off the board.
    let path = "", on = false;
    for (const snap of span) {
      const rank = ranks.get(snap);
      if (rank === undefined) on = false;
      else {
        path += `${on ? "L" : "M"}${x(snap).toFixed(1)} ${y(rank).toFixed(1)}`;
        on = true;
      }
    }
    out += `<path d="${path}" fill="none" stroke="var(--red)" stroke-width="3" stroke-linejoin="round"/>`;
    for (const { snap, rank } of seen)
      out += `<circle cx="${x(snap)}" cy="${y(rank)}" r="4" fill="var(--red)"><title>${timeText(snap.time)}，${rankText(rank)}</title></circle>`;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = out;
  };
  const observer = new ResizeObserver(draw);
  observer.observe(svg);
  watching.set(svg, observer);
}

/* ---------- board by date ---------- */

async function showBoard(token, time, title) {
  const months = await getMonths();
  // Any prefix of a time works: a month, a day, or nothing for the latest.
  let name = (time || "").slice(0, 7);
  if (!months.includes(name)) name = months.filter((m) => m < name).pop() || (name ? months[0] : months[months.length - 1]);
  const month = await getMonth(name);
  if (token !== view) return;
  const upTo = month.snaps.filter((s) => !time || s.time.slice(0, time.length) <= time);
  const snap = upTo[upTo.length - 1] || month.snaps[0];
  const day = snap.time.slice(0, 10);
  const today = month.snaps.filter((s) => s.time.startsWith(day));
  const at = months.indexOf(name);
  const board = boardOf(month, snap);
  const reading = board.find((b) => b.title === title);
  const shown = reading || board.find((b) => b.rank === 1) || board[0];
  const dayCount = new Date(Date.UTC(+name.slice(0, 4), +name.slice(5), 0)).getUTCDate();
  const perDay = {};
  for (const s of month.snaps) perDay[s.time.slice(0, 10)] = (perDay[s.time.slice(0, 10)] || 0) + 1;

  const listTop = main.querySelector(".list") && scrollY;
  main.innerHTML = `<div class="wrap ${reading ? "reading" : ""}">
    <div class="bar">
      <button data-go="${months[at - 1] || ""}" aria-label="上一个有存档的月份" ${at ? "" : "disabled"}>‹</button>
      <strong>${monthText(name)}</strong>
      <button data-go="${months[at + 1] || ""}" aria-label="下一个有存档的月份" ${months[at + 1] ? "" : "disabled"}>›</button>
      <span class="dim">小字是当天存档次数</span>
    </div>
    <div class="days">${Array.from({ length: dayCount }, (_, i) => {
      const d = `${name}-${String(i + 1).padStart(2, "0")}`;
      return `<button data-go="${d}" aria-pressed="${d === day}" ${perDay[d] ? "" : "disabled"}>${i + 1}<small>${perDay[d] || "无"}</small></button>`;
    }).join("")}</div>
    <div class="times">${today
      .map((s) => `<button data-go="${s.time}" aria-pressed="${s === snap}">${s.time.slice(11)}</button>`)
      .join("")}</div>
    <div class="cols">
      <div class="list">${board
        .map((b) => row(month, snap, b, boardUrl(snap.time, b.title), b === shown))
        .join("")}</div>
      <div class="reader" tabindex="-1">
        <a class="back" href="${boardUrl(snap.time)}">‹ 返回榜单</a>
        <h1>${esc(shown.title)}</h1>
        <p class="dim">${timeText(snap.time)}，${rankText(shown.rank)}　<a href="${esc(topicUrl(name, shown.title))}">看这个话题的全部经过</a></p>
        <div id="posts"><p class="note">正在读取微博…</p></div>
      </div>
    </div></div>`;
  main.querySelector('.times [aria-pressed="true"]').scrollIntoView({ block: "nearest", inline: "center" });
  if (listTop && innerWidth > 760) scrollTo(0, listTop);
  main.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => (location.hash = boardUrl(b.dataset.go))));

  getBoardDetails(snap)
    .then((details) => {
      if (token !== view) return;
      main.querySelectorAll(".list [data-title]").forEach((el) => {
        const { heat, kind } = details.get(el.dataset.title) || {};
        const text = [kind, heat && `热度 ${big(heat)}`].filter(Boolean).join(" ");
        if (text) el.insertAdjacentHTML("beforeend", `<br><small>${esc(text)}</small>`);
      });
    })
    .catch(() => {});

  const box = document.getElementById("posts");
  try {
    const posts = await getPosts(snap, shown.title);
    if (token !== view) return;
    const part = (kind, name) => {
      const some = posts.filter((p) => p.kind === kind);
      return some.length ? `<section><h2>${name}</h2>${some.map(postHtml).join("")}</section>` : "";
    };
    box.innerHTML = part("hot", "热门") + part("realtime", "实时") || '<p class="note">当时没有存到微博。</p>';
  } catch (e) {
    if (token === view) box.innerHTML = failed(e);
  }
}

/* ---------- addresses ---------- */

//  #/                         search
//  #/t/2026-12/<title>        a topic
//  #/d/2026-12-24T23:51       a board, any prefix of the time works
//  #/d/2026-12-24T23:51/<title>
async function route() {
  const token = ++view;
  const [, page = "", a, b] = location.hash.split("/");
  let title;
  try {
    title = b && decodeURIComponent(b);
  } catch {
    title = b;
  }
  document.title = "微博热搜存档";
  document.querySelectorAll("[data-nav]").forEach((link) => {
    if ((link.dataset.nav === "board") === (page === "d")) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (page !== "d" || (title && innerWidth <= 760)) scrollTo(0, 0);
  try {
    if (page === "t" && title) await showTopic(token, a, title);
    else if (page === "d") await showBoard(token, a, title);
    else await showHome(token);
  } catch (e) {
    if (token === view) main.innerHTML = `<div class="wrap">${failed(e)}</div>`;
  }
}
addEventListener("hashchange", route);
route();
