// Builds the files the web page searches in.
//
//   months.json    ["2021-09", ..., "2027-01"]
//   2027-01.json   { "snaps": [id, ...], "topics": { title: [snap, rank, snap, rank, ...] } }
//
// "snap" is the distance to the previous snapshot the topic was listed in.
// "rank" is the position on the board, 0 being a pinned entry. Months are in
// Beijing time. A snapshot id is one of:
//
//   2026.12.wb.beta/<time>.json       a file in yetanothercheer/Archive
//   data-2027/2027-01-01T09:20        a line of boards/2027-01-01.jsonl in weibo-archive/data-2027
//
// The new crawler takes a board every 10 minutes, which would make the index too
// large to search in. So only the first board of each hour is a snapshot. A topic
// that was missing there but listed later in the same hour gets its best rank + 100.
//
//   node build_index.mjs <index folder> <repo> ... [--month=2027-01 ...]
//
// Repos are urls or paths. One whose name starts with "data-" has the new format.
// What the index folder already has is not read again. Months are handled one at a
// time to keep the disk usage small.
import { execFileSync } from 'node:child_process';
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

mkdirSync(out, { recursive: true });
for (const repo of repos) {
    const name = basename(repo).replace(/\.git$/, '');
    const dir = clone(repo);
    const names = git(dir, ['ls-tree', '-r', '-z', '--name-only', 'HEAD']).split('\0');
    rmSync(dir, { recursive: true });
    const source = name.startsWith('data-') ? newData(repo, names, name) : oldArchive(repo, names);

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
        writeFileSync(file, JSON.stringify({ snaps, topics }));

        // After every month, so that an interrupted run leaves a usable index.
        const listed = join(out, 'months.json');
        const months = new Set(existsSync(listed) ? JSON.parse(readFileSync(listed, 'utf8')) : []);
        writeFileSync(listed, JSON.stringify([...months.add(month)].sort()));
        console.log(`${name} ${month}: ${snaps.length} snapshots (${snaps.length - before} new), ${seen.size} topics`);
    }
}
if (failed) console.error(`${failed} boards could not be read`);
