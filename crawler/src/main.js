import { parseArgs } from 'node:util';
import { Client } from './client.js';
import { crawl, urls } from './crawl.js';
import { Store } from './store.js';

const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    minutes: { type: 'string', default: '8' },
    'refresh-hours': { type: 'string', default: '4' },
    'commented-posts': { type: 'string', default: '3' },
    'max-topics': { type: 'string', default: 'Infinity' },
  },
});
if (!values.out) {
  console.error('usage: node src/main.js --out <archive folder> [--minutes 8] [--refresh-hours 4] [--commented-posts 3] [--max-topics 3]');
  process.exit(2);
}

// When the machine is being shut down, stop asking and write what there is.
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true; });

const { ok } = await crawl({
  client: new Client({ visitUrl: urls.board }),
  store: new Store(values.out),
  contentMinutes: Number(values.minutes),
  refreshHours: Number(values['refresh-hours']),
  commentedPosts: Number(values['commented-posts']),
  maxTopics: Number(values['max-topics']),
  stopped: () => stopping,
});
process.exitCode = ok ? 0 : 1;
