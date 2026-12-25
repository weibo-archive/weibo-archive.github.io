// Builds the files the web page searches in, from the names and titles in Archive.
//
//   months.json    ["2021-09", ..., "2026-12"]
//   2026-12.json   { "snaps": [path, ...], "topics": { title: [snap, rank, snap, rank, ...] } }
//
// "snap" is the distance to the previous snapshot the topic was listed in,
// "rank" is the position on the board, 0 being the pinned entry. Months are in
// Beijing time.
//
//   node build_index.mjs <archive repo url or path> <index folder> [month ...]
//
// Snapshots already in the index folder are not read again, so a run after a
// new snapshot only downloads that one. Without months, all of them are updated.
// Months are handled one at a time to keep the disk usage small.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [repo, out, ...only] = process.argv.slice(2);
if (!repo || !out) {
    console.error('Usage: node build_index.mjs <archive repo> <index folder> [month ...]');
    process.exit(1);
}

const git = (cwd, args, input) => execFileSync('git', ['-c', 'gc.auto=0', ...args], {
    cwd, input, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'inherit'],
});

// File names only, contents are fetched when they are checked out.
function clone() {
    const dir = mkdtempSync(join(tmpdir(), 'archive-'));
    git('.', ['clone', '-q', '--depth', '1', '--filter=blob:none', '--no-checkout', '-b', 'main', repo, dir]);
    return dir;
}

const timeOf = (path) => Date.parse(path.split('/').pop().replace(/\.json$/, ''));
const monthOf = (path) => new Date(timeOf(path) + 8 * 3600e3).toISOString().slice(0, 7);

const names = clone();
const byMonth = {};
for (const path of git(names, ['ls-tree', '-r', '-z', '--name-only', 'HEAD']).split('\0')) {
    if (/^\d{4}\.\d{2}\.wb\.\w+\/.+\.json$/.test(path)) (byMonth[monthOf(path)] ??= []).push(path);
}
rmSync(names, { recursive: true });

mkdirSync(out, { recursive: true });
let failed = 0;
for (const month of only.length ? only : Object.keys(byMonth).sort().reverse()) {
    const snaps = (byMonth[month] ?? []).sort((a, b) => timeOf(a) - timeOf(b));
    const file = join(out, `${month}.json`);

    // Boards known from the previous run: path => titles by rank.
    const boards = new Map();
    if (existsSync(file)) {
        const old = JSON.parse(readFileSync(file, 'utf8'));
        old.snaps.forEach(path => boards.set(path, []));
        for (const [title, flat] of Object.entries(old.topics)) {
            for (let i = 0, snap = 0; i < flat.length; i += 2) {
                snap += flat[i];
                boards.get(old.snaps[snap])[flat[i + 1]] = title;
            }
        }
    }

    const missing = snaps.filter(path => !boards.has(path));
    if (missing.length) {
        const dir = clone();
        git(dir, ['checkout', 'HEAD', '--pathspec-from-file=-', '--pathspec-file-nul'], missing.join('\0'));
        for (const path of missing) {
            try {
                boards.set(path, JSON.parse(readFileSync(join(dir, path), 'utf8')).archive.map(t => t.title));
            } catch (error) {
                failed++;
                console.error(`Skipped ${path}: ${error.message}`);
            }
        }
        rmSync(dir, { recursive: true });
    }

    const kept = snaps.filter(path => boards.has(path));
    const seen = new Map();
    kept.forEach((path, snap) => {
        const done = new Set();
        boards.get(path).forEach((title, rank) => {
            if (typeof title !== 'string' || done.has(title)) return;
            done.add(title);
            if (!seen.has(title)) seen.set(title, { last: 0, flat: [] });
            const entry = seen.get(title);
            entry.flat.push(snap - entry.last, rank);
            entry.last = snap;
        });
    });
    // fromEntries, so that a topic named "__proto__" is only a name.
    const topics = Object.fromEntries([...seen].map(([title, { flat }]) => [title, flat]));
    writeFileSync(file, JSON.stringify({ snaps: kept, topics }));
    // After every month, so that an interrupted run leaves a usable index.
    writeFileSync(join(out, 'months.json'),
        JSON.stringify(Object.keys(byMonth).sort().filter(m => existsSync(join(out, `${m}.json`)))));
    console.log(`${month}: ${kept.length} snapshots (${missing.length} new), ${seen.size} topics`);
}

if (failed) console.error(`${failed} snapshots could not be read`);
