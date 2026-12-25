import fs from 'node:fs';
import path from 'node:path';
import { dayBefore } from './time.js';

const jsonl = (rows) => rows.map((row) => JSON.stringify(row) + '\n').join('');

/** Reads and writes the archive's files. See FORMAT.md for the layout. */
export class Store {
  constructor(root) {
    this.root = root;
  }

  #file(...parts) {
    const file = path.join(this.root, ...parts);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    return file;
  }

  #rows(kind, day) {
    const dir = path.join(this.root, kind, day);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).sort().flatMap((name) =>
      fs.readFileSync(path.join(dir, name), 'utf8').split('\n').filter(Boolean)
        .map((line) => ({ run: path.basename(name, '.jsonl'), ...JSON.parse(line) })),
    );
  }

  /** What earlier runs of the day already hold: post id -> run, edits, truncated, commentTotal. */
  seen(day) {
    const seen = new Map();
    for (const { id, run, edits = 0, truncated = false } of this.#rows('posts', day)) seen.set(id, { run, edits, truncated });
    for (const { post, total } of this.#rows('comments', day)) if (seen.has(post)) seen.get(post).commentTotal = total;
    return seen;
  }

  /**
   * Which topics the runs of this day and the day before have crawled:
   * title -> time of the last one, and the titles the latest run had no time for.
   */
  history(day) {
    const crawledAt = new Map();
    let left = [];
    for (const d of [dayBefore(day), day]) {
      const dir = path.join(this.root, 'runs', d);
      if (!fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir).sort()) {
        const run = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
        for (const { title } of run.topics) crawledAt.set(title, Date.parse(run.start));
        left = run.left ?? [];
      }
    }
    return { crawledAt, left };
  }

  appendBoard(day, row) {
    fs.appendFileSync(this.#file('boards', `${day}.jsonl`), JSON.stringify(row) + '\n');
    this.#updateDay(day, ({ boards }) => {
      if (row.error) boards.missed.push(row.at);
      else boards.ok++;
    });
  }

  writeRun(day, run, { posts, comments, ...summary }) {
    fs.writeFileSync(this.#file('posts', day, `${run}.jsonl`), jsonl(posts));
    fs.writeFileSync(this.#file('comments', day, `${run}.jsonl`), jsonl(comments));
    fs.writeFileSync(this.#file('runs', day, `${run}.json`), JSON.stringify({ v: 1, run, ...summary }) + '\n');
    const { start, end, ok, topics, left, missed } = summary;
    this.#updateDay(day, ({ runs }) => {
      runs.push({
        run, start, end, ok,
        topics: topics.length, posts: posts.length, comments: comments.length, left: left.length, missed: missed.length,
      });
    });
  }

  #updateDay(day, change) {
    const file = this.#file('days', `${day}.json`);
    const content = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, 'utf8'))
      : { v: 1, date: day, runs: [], boards: { ok: 0, missed: [] } };
    change(content);
    fs.writeFileSync(file, JSON.stringify(content) + '\n');
  }
}
