import { chromium } from 'playwright-core';

const HOME = 'https://m.weibo.cn/';
const BACKOFF_SECONDS = [30, 60, 120];
const MAX_VISITS = 4;
const MAX_FAILURES_IN_A_ROW = 3;

/** One request could not be completed. The crawl goes on without it. */
export class RequestFailed extends Error {}

/** Weibo keeps refusing us. The crawl must stop. */
export class Blocked extends Error {}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Opens a page in Chrome, as any visitor would, and returns the anonymous
 * visitor cookies that Weibo hands out. No account is involved.
 */
export async function visitWithChrome(url) {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'networkidle', timeout: 45_000 });
    await page.waitForFunction(() => document.body?.innerText.startsWith('{"ok":1'), null, { timeout: 20_000 });
    const cookies = await context.cookies(HOME);
    return {
      cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; '),
      userAgent: await page.evaluate(() => navigator.userAgent),
    };
  } finally {
    await browser.close();
  }
}

/** Sends requests to m.weibo.cn one at a time, slowly, and backs off when refused. */
export class Client {
  #identity = null;
  #visits = 0;
  #failuresInARow = 0;

  constructor({ visitUrl, visit = visitWithChrome, fetch = globalThis.fetch, wait = sleep, log = console.log }) {
    Object.assign(this, { visitUrl, visit, fetch, wait, log });
    this.requests = 0;
  }

  async #becomeVisitor() {
    if (this.#visits >= MAX_VISITS) throw new Blocked('visitor identity keeps expiring');
    this.#visits++;
    try {
      this.#identity = await this.visit(this.visitUrl);
    } catch (error) {
      throw new RequestFailed(`no visitor identity: ${error.message.split('\n')[0]}`);
    }
  }

  async #request(url) {
    await this.wait(1000 + Math.random() * 2000);
    this.requests++;
    let response;
    try {
      response = await this.fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(30_000),
        headers: {
          accept: 'application/json, text/plain, */*',
          cookie: this.#identity.cookie,
          referer: HOME,
          'user-agent': this.#identity.userAgent,
          'x-requested-with': 'XMLHttpRequest',
        },
      });
      if (response.status === 302) return { expired: true };
      if (response.status !== 200) {
        await response.body?.cancel();
        return { refused: `http ${response.status}` };
      }
      const body = await response.json();
      return body.ok === -100 ? { expired: true } : { body };
    } catch (error) {
      return { refused: error instanceof SyntaxError ? 'not json' : `network: ${error.cause?.code ?? error.name}` };
    }
  }

  /**
   * Returns the response's `data`, or null when Weibo says there is nothing there.
   * Throws RequestFailed for this one request, or Blocked when it is time to stop.
   */
  async get(url) {
    try {
      const data = await this.#getWithRetries(url);
      this.#failuresInARow = 0;
      return data;
    } catch (error) {
      if (!(error instanceof RequestFailed)) throw error;
      if (++this.#failuresInARow >= MAX_FAILURES_IN_A_ROW) {
        throw new Blocked(`${this.#failuresInARow} requests failed in a row, last: ${error.message}`);
      }
      throw error;
    }
  }

  async #getWithRetries(url) {
    if (!this.#identity) await this.#becomeVisitor();
    let renewed = false;
    for (let attempt = 0; ; ) {
      const { body, expired, refused } = await this.#request(url);
      if (body) return body.ok === 1 ? body.data : null;
      if (expired) {
        if (renewed) throw new RequestFailed('needs login');
        renewed = true;
        this.log('visitor identity expired, getting a new one');
        await this.#becomeVisitor();
        continue;
      }
      if (attempt === BACKOFF_SECONDS.length) throw new RequestFailed(refused);
      this.log(`${refused}, waiting ${BACKOFF_SECONDS[attempt]}s`);
      await this.wait(BACKOFF_SECONDS[attempt++] * 1000);
    }
  }
}
