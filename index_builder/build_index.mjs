// Builds the files the web page searches in.
//
//   months.json    ["2021-09", ..., "2027-01"]
//   2027-01.json   { "snaps": [id, ...], "topics": { title: [snap, rank, snap, rank, ...] } }
//
//   titles.json    { "2025": version, "2026-12": version, ... }
//   titles/2025.json   { "version", "months": { "2025-01": { titles, first, times, best } } }
//
//   stats.json     { "snaps", "topics", "first", "last" }, how much there is and from when
//   days.json      { "2021-09": [0, 0, 0, 5, 24, ...], ... }, snapshots on each day of a month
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
// The new crawler takes a board every 10 minutes, which would make the index too
// large to search in. So only the first board of each hour is a snapshot. A topic
// that was missing there but listed later in the same hour gets its best rank + 100.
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
            withFiles(repo, missing.map(d => `boards/${d}.jsonl`), (path, text) => {
                const hours = new Map();
                text.split('\n').forEach((line, i) => {
                    if (!line) return;
                    try {
                        const { at, hot } = JSON.parse(line);
                        if (!hot) return; // Not fetched, the line has the reason.
                        const hour = at.slice(0, 13);
                        const board = hot.filter(t => !t.ad && (t.pinned || t.rank)).map(t => [t.title, t.pinned ? 0 : t.rank]);
                        if (!hours.has(hour)) hours.set(hour, { id: `${name}/${at.slice(0, 16)}`, board, later: new Map() });
                        const { board: first, later } = hours.get(hour);
                        for (const [title, rank] of board) {
                            if (first.some(b => b[0] === title)) continue;
                            later.set(title, Math.min(rank + 100, later.get(title) ?? Infinity));
                        }
                    } catch (error) {
                        skip(`${path}:${i + 1}`, error);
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

/** Writes what is taken from all months together. */
function summarize() {
    const months = readJson(join(out, 'months.json'), []);
    const all = new Set();
    const years = {};
    const perDay = {};
    const times = [];
    let count = 0;
    for (const month of months) {
        const { snaps, topics } = readJson(join(out, `${month}.json`));
        if (!snaps.length) continue;
        const days = snaps.map(id => new Date(timeOf(id) + 8 * 3600e3).toISOString());
        count += snaps.length;
        times.push(days[0], days[days.length - 1]);
        perDay[month] = Array(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate()).fill(0);
        for (const day of days) perDay[month][day.slice(8, 10) - 1]++;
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
    times.sort();
    const [first, last] = [times[0], times[times.length - 1]].map(t => t?.slice(0, 16));
    writeFileSync(join(out, 'stats.json'), JSON.stringify({ snaps: count, topics: all.size, first, last }));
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
