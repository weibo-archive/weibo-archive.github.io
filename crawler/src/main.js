import { parseArgs } from 'node:util';
import { Client } from './client.js';
import { crawl, urls } from './crawl.js';
import { Store } from './store.js';

const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    boards: { type: 'string', default: '6' },
    'board-minutes': { type: 'string', default: '10' },
    'content-minutes': { type: 'string', default: '55' },
    'max-topics': { type: 'string', default: 'Infinity' },
  },
});
if (!values.out) {
  console.error('usage: node src/main.js --out <archive folder> [--boards 1] [--max-topics 3]');
  process.exit(2);
}

// When the machine is being shut down, stop asking and write what there is.
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true; });

const { ok } = await crawl({
  client: new Client({ visitUrl: urls.board }),
  store: new Store(values.out),
  boards: Number(values.boards),
  boardMinutes: Number(values['board-minutes']),
  contentMinutes: Number(values['content-minutes']),
  maxTopics: Number(values['max-topics']),
  stopped: () => stopping,
});
process.exitCode = ok ? 0 : 1;
