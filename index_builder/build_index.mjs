// Builds the files the web page searches in.
//
//   months.json    ["2021-09", ..., "2027-01"]
//   2027-01.json   { "snaps": [id, ...], "topics": { title: [snap, rank, snap, rank, ...] } }
//
//   titles.json    { "2025": version, "2026-12": version, ... }
//   titles/2025.json   { "version", "months": { "2025-01": { titles, first, times, best } } }
//
//   stats.json     { "snaps", "topics", "first", "last" }, how much there is and from when
//   days.json      { "2021-09": [0, 0, 0, 5, 24, ...], ... }, snapshots on each day of a month,
//                  without the latest board if it is only there for now
//   longest/2026.json   { "2026": period, "2026-12": period, ... }, topics by time on the board
//   longest/week.json   the period of the last 7 days
//                  A period is { "from", "to", "covered", "topics": [[title, minutes, month], ...] }
//   years/12.json  { "12-25": { "2021": [title, ...], ... }, ... }, the leading topics of
//                  that day in every year, for "on this day"
//
// The month files of all years are too much to download for a search, so titles/
// repeats only what a search shows. Every finished year is one file, and the newest
// year has a file a month, because only its last one keeps changing. Topics are in
// the order they came up. "first" is in minutes since the topic before, starting from
// the beginning of the month, "times" is how often it was listed, "best" its best rank.
//
// "snap" is the distance to the previous snapshot the topic was listed in.
// "rank" is the position on the board, 0 being a pinned entry. Months are in
// Beijing time. A snapshot id is one of:
//
//   2026.12.wb.beta/<time>.json       a file in weibo-archive/data-2021-2026
//   data-2027/2027-01-01T09:20        a line of boards/2027-01-01.jsonl in weibo-archive/data-2027
//
// The new crawler takes a board every 30 minutes, which would make the index too
// large to search in. So only the first board of each hour is a snapshot. A topic
// that was missing there but listed later in the same hour gets its best rank + 100.
// The very latest board is a snapshot too, so that the page can show it, until a
// newer one comes in.
//
//   node build_index.mjs <index folder> <repo> ... [--month=2027-01 ...]
//
// Repos are urls or paths. One named after a single year, like
// data-2027, has the new format. data-2021-2026 has the files of the old crawler.
// What the index folder already has is not read again. Months are handled one at a
// time to keep the disk usage small.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const args = process.argv.slice(2);
const only = args.filter(a => a.startsWith('--month=')).map(a => a.slice(8));
const [out, ...repos] = args.filter(a => !a.startsWith('--'));
if (!repos.length) {
    console.error('Usage: node build_index.mjs <index folder> <repo> ... [--month=2027-01 ...]');
    process.exit(1);
}

const git = (cwd, args, input) => execFileSync('git', ['-c', 'gc.auto=0', ...args], {
    cwd, input, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'inherit'],
});

// File names only, contents are fetched when they are checked out.
function clone(repo) {
    const dir = mkdtempSync(join(tmpdir(), 'archive-'));
    git('.', ['clone', '-q', '--depth', '1', '--filter=blob:none', '--no-checkout', '-b', 'main', repo, dir]);
    return dir;
}

function withFiles(repo, paths, read) {
    if (!paths.length) return;
    const dir = clone(repo);
    git(dir, ['checkout', '-q', 'HEAD', '--pathspec-from-file=-', '--pathspec-file-nul'], paths.join('\0'));
    for (const path of paths) read(path, readFileSync(join(dir, path), 'utf8'));
    rmSync(dir, { recursive: true });
}

let failed = 0;
const skip = (what, error) => {
    failed++;
    console.error(`Skipped ${what}: ${error.message}`);
};

const timeOf = (id) => {
    const time = id.split('/').pop().replace(/\.json$/, '');
    return Date.parse(id.startsWith('data-') ? `${time}+08:00` : time);
};
const monthOf = (id) => new Date(timeOf(id) + 8 * 3600e3).toISOString().slice(0, 7);

/* Each source tells which files a month has, and reads what `known` lacks into
   it. `known` maps a snapshot id to its board, [[title, rank], ...]. */

const oldArchive = (repo, names) => ({
    months: new Set(names.filter(isSnapshot).map(monthOf)),
    update(month, known) {
        const missing = names.filter(p => isSnapshot(p) && monthOf(p) === month && !known.has(p));
        withFiles(repo, missing, (path, text) => {
            try {
                known.set(path, JSON.parse(text).archive.map((t, rank) => [t.title, rank]));
            } catch (error) {
                skip(path, error);
            }
        });
    },
});
const isSnapshot = (path) => /^\d{4}\.\d{2}\.wb\.\w+\/.+\.json$/.test(path);

const newData = (repo, names, name) => {
    const days = names.map(p => p.match(/^boards\/(\d{4}-\d{2}-\d{2})\.jsonl$/)?.[1]).filter(Boolean);
    return {
        months: new Set(days.map(d => d.slice(0, 7))),
        update(month, known) {
            // The last known day may have grown since.
            const done = [...known.keys()].filter(id => id.startsWith(`${name}/`)).map(id => id.split('/')[1].slice(0, 10));
            const last = done.sort().pop() ?? '';
            const missing = days.filter(d => d.startsWith(month) && (d >= last || !done.includes(d)));
            // They are read again, and may no longer have the latest board.
            for (const id of known.keys()) if (missing.some(d => id.startsWith(`${name}/${d}`))) known.delete(id);
            withFiles(repo, missing.map(d => `boards/${d}.jsonl`), (path, text) => {
                const boards = [];
                text.split('\n').forEach((line, i) => {
                    if (!line) return;
                    try {
                        const { at, hot } = JSON.parse(line);
                        if (!hot) return; // Not fetched, the line has the reason.
                        const board = hot.filter(t => !t.ad && (t.pinned || t.rank)).map(t => [t.title, t.pinned ? 0 : t.rank]);
                        boards.push({ id: `${name}/${at.slice(0, 16)}`, hour: at.slice(0, 13), board });
                    } catch (error) {
                        skip(`${path}:${i + 1}`, error);
                    }
                });
                const isNewest = path === `boards/${days.at(-1)}.jsonl`;
                const hours = new Map();
                boards.forEach(({ id, hour, board }, i) => {
                    if (!hours.has(hour)) hours.set(hour, { id, board, later: new Map() });
                    else if (isNewest && i === boards.length - 1) hours.set('latest', { id, board, later: new Map() });
                    else {
                        const { board: first, later } = hours.get(hour);
                        for (const [title, rank] of board) {
                            if (first.some(b => b[0] === title)) continue;
                            later.set(title, Math.min(rank + 100, later.get(title) ?? Infinity));
                        }
                    }
                });
                for (const { id, board, later } of hours.values()) known.set(id, [...board, ...later]);
            });
        },
    };
};

const readJson = (path, fallback) => existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;

function titlesOf(month) {
    const { snaps, topics } = readJson(join(out, `${month}.json`));
    const start = Date.parse(`${month}-01T00:00+08:00`);
    const list = Object.entries(topics).map(([title, flat]) => ({
        title,
        first: Math.floor((timeOf(snaps[flat[0]]) - start) / 60e3),
        times: flat.length / 2,
        best: flat.reduce((best, rank, i) => i % 2 ? Math.min(best, rank % 100) : best, 99),
    })).sort((a, b) => a.first - b.first);
    return {
        titles: list.map(t => t.title),
        first: list.map((t, i) => t.first - (i ? list[i - 1].first : 0)),
        times: list.map(t => t.times),
        best: list.map(t => t.best),
    };
}

/** Brings titles/ up to date after `month` was written. */
function updateTitles(months, month, changed) {
    const newest = months[months.length - 1].slice(0, 4);
    const fileOf = m => m.startsWith(newest) ? m : m.slice(0, 4);
    const listed = join(out, 'titles.json');
    const old = readJson(listed, {});
    const versions = {};
    mkdirSync(join(out, 'titles'), { recursive: true });
    for (const name of new Set(months.map(fileOf))) {
        versions[name] = old[name];
        if (old[name] && !(changed && name === fileOf(month))) continue;
        const content = Object.fromEntries(months.filter(m => fileOf(m) === name).map(m => [m, titlesOf(m)]));
        const version = createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 12);
        versions[name] = version;
        writeFileSync(join(out, 'titles', `${name}.json`), JSON.stringify({ version, months: content }));
    }
    writeFileSync(listed, JSON.stringify(versions));
    // The months of a year that has just ended are in one file now.
    for (const name of Object.keys(old)) if (!versions[name]) rmSync(join(out, 'titles', `${name}.json`), { force: true });
}

const HOUR = 3600e3;
const beijing = (t) => new Date(t + 8 * HOUR).toISOString().slice(0, 16);

/**
 * How long topics were listed between two times, estimated. A board speaks for the
 * time halfway to the boards around it, but for an hour to each side at most. So it
 * does not matter how often boards were stored, and a gap counts for nobody.
 */
function timeOnBoard(months, from, to) {
    const topics = new Map();
    let covered = 0;
    for (const { month, snaps, topics: all } of months) {
        const times = snaps.map(timeOf);
        const sides = times.map((t, i) => {
            if (t < from || t > to) return null;
            const before = Math.min(HOUR, t - from, i ? (t - times[i - 1]) / 2 : HOUR);
            const after = Math.min(HOUR, to - t, i + 1 < times.length ? (times[i + 1] - t) / 2 : HOUR);
            covered += before + after;
            return [before, after];
        });
        for (const [title, flat] of Object.entries(all)) {
            let time = 0;
            for (let i = 0, snap = 0; i < flat.length; i += 2) {
                snap += flat[i];
                // Pinned entries are placed by hand and stay all day.
                if (!sides[snap] || !(flat[i + 1] % 100)) continue;
                const [before, after] = sides[snap];
                time += flat[i + 1] > 100 ? after : before + after;
            }
            if (!time) continue;
            const known = topics.get(title);
            if (!known) topics.set(title, { time, month, most: time });
            else {
                known.time += time;
                if (time > known.most) Object.assign(known, { month, most: time });
            }
        }
    }
    return { from, to, covered, topics };
}

const period = ({ from, to, covered, topics }) => ({
    from: beijing(from),
    to: beijing(to),
    covered: to > from ? +(covered / (to - from)).toFixed(3) : 0,
    topics: [...topics].sort((a, b) => b[1].time - a[1].time).slice(0, 50).map(([title, t]) => [title, Math.round(t.time / 60e3), t.month]),
});

/** Periods of all months and years, from the oldest month on. */
function longestTopics() {
    const years = {};
    const add = (month, data, first, last) => {
        const [y, m] = month.split('-').map(Number);
        const start = (y, m) => Date.UTC(y, m, 1) - 8 * HOUR;
        const part = timeOnBoard([{ month, ...data }], Math.max(first, start(y, m - 1)), Math.min(last, start(y, m)));
        const year = years[y] ??= { from: Math.max(first, start(y, 0)), to: Math.min(last, start(y + 1, 0)), covered: 0, topics: new Map(), months: {} };
        year.months[month] = period(part);
        year.covered += part.covered;
        for (const [title, topic] of part.topics) {
            const known = year.topics.get(title);
            if (!known) year.topics.set(title, { ...topic });
            else {
                known.time += topic.time;
                if (topic.most > known.most) Object.assign(known, { month: topic.month, most: topic.most });
            }
        }
    };
    const write = () => {
        mkdirSync(join(out, 'longest'), { recursive: true });
        for (const [y, year] of Object.entries(years))
            writeFileSync(join(out, 'longest', `${y}.json`), JSON.stringify({ [y]: period(year), ...year.months }));
    };
    return { add, write };
}

/** Writes what is taken from all months together. */
function summarize() {
    const months = readJson(join(out, 'months.json'), []);
    const all = new Set();
    const years = {};
    const perDay = {};
    let count = 0;
    const edge = (month, at) => month ? timeOf(readJson(join(out, `${month}.json`)).snaps.at(at)) : 0;
    const filled = months.filter(m => readJson(join(out, `${m}.json`)).snaps.length);
    const first = edge(filled[0], 0);
    const last = edge(filled.at(-1), -1);
    const longest = longestTopics();
    const recent = [];
    for (const month of months) {
        const { snaps, topics } = readJson(join(out, `${month}.json`));
        if (!snaps.length) continue;
        const days = snaps.map(id => new Date(timeOf(id) + 8 * 3600e3).toISOString());
        // The latest board may only be there until the next one. Counting it would
        // make the numbers go up and down.
        const passing = month === filled.at(-1) && snaps.at(-1).startsWith('data-') && days.at(-2)?.slice(0, 13) === days.at(-1).slice(0, 13);
        const lasting = passing ? days.slice(0, -1) : days;
        count += lasting.length;
        longest.add(month, { snaps, topics }, first, last);
        if (filled.slice(-2).includes(month)) recent.push({ month, snaps, topics });
        perDay[month] = Array(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate()).fill(0);
        for (const day of lasting) perDay[month][day.slice(8, 10) - 1]++;
        const points = new Map();
        for (const [title, flat] of Object.entries(topics)) {
            all.add(title);
            for (let i = 0, snap = 0; i < flat.length; i += 2) {
                snap += flat[i];
                const rank = flat[i + 1];
                if (!rank || rank > 50) continue; // Pinned ones are placed by hand.
                const day = days[snap].slice(5, 10);
                if (!points.has(day)) points.set(day, new Map());
                points.get(day).set(title, (points.get(day).get(title) ?? 0) + 51 - rank);
            }
        }
        const file = years[month.slice(5)] ??= {};
        for (const [day, titles] of [...points].sort())
            (file[day] ??= {})[month.slice(0, 4)] = [...titles].sort((a, b) => b[1] - a[1]).slice(0, 3).map(t => t[0]);
    }
    mkdirSync(join(out, 'years'), { recursive: true });
    for (const [month, days] of Object.entries(years)) writeFileSync(join(out, 'years', `${month}.json`), JSON.stringify(days));
    writeFileSync(join(out, 'days.json'), JSON.stringify(perDay));
    longest.write();
    if (filled.length) writeFileSync(join(out, 'longest', 'week.json'), JSON.stringify(period(timeOnBoard(recent, last - 7 * 24 * HOUR, last))));
    writeFileSync(join(out, 'stats.json'), JSON.stringify({ snaps: count, topics: all.size, first: beijing(first), last: beijing(last) }));
}

mkdirSync(out, { recursive: true });
for (const repo of repos) {
    const name = basename(repo).replace(/\.git$/, '');
    const dir = clone(repo);
    const names = git(dir, ['ls-tree', '-r', '-z', '--name-only', 'HEAD']).split('\0');
    rmSync(dir, { recursive: true });
    const source = /^data-\d{4}$/.test(name) ? newData(repo, names, name) : oldArchive(repo, names);

    // Newest first, that is what people look for while the first run is going on.
    for (const month of [...source.months].sort().reverse()) {
        if (only.length && !only.includes(month)) continue;
        const file = join(out, `${month}.json`);
        const known = new Map();
        if (existsSync(file)) {
            const old = JSON.parse(readFileSync(file, 'utf8'));
            old.snaps.forEach(id => known.set(id, []));
            for (const [title, flat] of Object.entries(old.topics)) {
                for (let i = 0, snap = 0; i < flat.length; i += 2) {
                    snap += flat[i];
                    known.get(old.snaps[snap]).push([title, flat[i + 1]]);
                }
            }
        }
        const before = known.size;
        source.update(month, known);

        const snaps = [...known.keys()].sort((a, b) => timeOf(a) - timeOf(b));
        const seen = new Map();
        snaps.forEach((id, snap) => {
            const done = new Set();
            for (const [title, rank] of known.get(id).sort((a, b) => a[1] - b[1])) {
                if (typeof title !== 'string' || done.has(title)) continue;
                done.add(title);
                if (!seen.has(title)) seen.set(title, { last: 0, flat: [] });
                const entry = seen.get(title);
                entry.flat.push(snap - entry.last, rank);
                entry.last = snap;
            }
        });
        // fromEntries, so that a topic named "__proto__" is only a name.
        const topics = Object.fromEntries([...seen].map(([title, { flat }]) => [title, flat]));
        const text = JSON.stringify({ snaps, topics });
        const changed = !existsSync(file) || readFileSync(file, 'utf8') !== text;
        writeFileSync(file, text);

        // After every month, so that an interrupted run leaves a usable index.
        const listed = join(out, 'months.json');
        const months = [...new Set(readJson(listed, [])).add(month)].sort();
        writeFileSync(listed, JSON.stringify(months));
        updateTitles(months, month, changed);
        console.log(`${name} ${month}: ${snaps.length} snapshots (${snaps.length - before} new), ${seen.size} topics`);
    }
}
summarize();
if (failed) console.error(`${failed} boards could not be read`);
