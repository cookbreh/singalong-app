// Tries the direct connection of link.js between two pages in a real browser: a big file, its progress, and a break in the middle.
// A stand-in passes on the first notes instead of the public relays. It needs no internet.
// Run it from the repository's folder: node tests/link-browser.mjs
// Its name keeps it out of "node --test", which has to work without a browser.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, normalize } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('..', import.meta.url).pathname;
const MB = 1024 * 1024;
const server = createServer(async (request, reply) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname));
  try {
    reply.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }).end(await readFile(join(ROOT, path)));
  } catch {
    reply.writeHead(404).end();
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const APP = `http://127.0.0.1:${server.address().port}/app/`;
const INTRODUCE = `export function introduce(topic, hear) {
  (window.hearers ||= new Set()).add(hear);
  return { say: (note) => window.passOn(note), close: () => window.hearers.delete(hear) };
}`;

let failed = 0;
function check(name, ok, seen = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + JSON.stringify(seen)}`);
}

// Without the flag, Chromium hides the pages' addresses from each other, and no computer here would tell them
const browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
const errors = [];
// Two pages that share nothing, linked. The phone sends, as in a duet. progress: whether the pages ask for it
async function pair(progress = true) {
  const pages = [];
  for (const me of ['pc', 'phone']) {
    const context = await browser.newContext();
    await context.route('**/*', (route) => (route.request().url().startsWith(APP) ? route.continue() : route.abort()));
    await context.route(APP + 'empty.html', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><title>link</title>' }),
    );
    await context.route('**/app/introduce.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: INTRODUCE }));
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.exposeFunction('passOn', (note) =>
      Promise.all(pages.filter((p) => p !== page).map((p) => p.evaluate((n) => window.hearers?.forEach((hear) => hear(n)), note))),
    );
    // So the test can cut a connection
    await page.addInitScript(() => {
      window.peers = [];
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(...all) {
          super(...all);
          window.peers.push(this);
        }
      };
    });
    await page.goto(APP + 'empty.html');
    pages.push(page);
    await page.evaluate(
      async ([me, progress]) => {
        const { openLink } = await import('./link.js?v=20');
        Object.assign(window, { states: [], steps: [], got: [], messages: [] });
        const onProgress = (bytes, size, about) => window.steps.push([bytes, size, about?.name]);
        window.link = await openLink('a secret for the test', me, {
          onState: (linked) => window.states.push(linked),
          onSecret() {},
          onMessage: (message) => window.messages.push(message),
          onFile: async (file, about) => {
            const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
            window.got.push({ about, size: file.size, hash: [...hash.slice(0, 8)].join() });
          },
          ...(progress ? { onProgress, waits: () => window.wait } : {}),
        });
      },
      [me, progress],
    );
  }
  for (const page of pages) await page.waitForFunction(() => window.states.at(-1) === true, null, { timeout: 30000 });
  return pages;
}
// The phone makes a file of this size and sends it. Answers its hash and how long the sending took
const send = (phone, megabytes, name) =>
  phone.evaluate(
    async ([megabytes, name]) => {
      const bytes = new Uint8Array(megabytes * 1024 * 1024);
      for (let n = 0; n < bytes.length; n += 4099) bytes[n] = n % 251; // not all the same, and fast to make
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const start = performance.now();
      await window.link.sendFile(new Blob([bytes]), { name });
      return { seconds: (performance.now() - start) / 1000, hash: [...hash.slice(0, 8)].join() };
    },
    [megabytes, name],
  );
const rising = (steps) => steps.every(([bytes], n) => n === 0 || bytes >= steps[n - 1][0]);

try {
  {
    const [pc, phone] = await pair();
    const { hash } = await send(phone, 1, 'small');
    await pc.waitForFunction(() => window.got.length === 1);
    const [file] = await pc.evaluate(() => window.got);
    check(
      'a small file arrives whole, with what is said about it',
      file.hash === hash && file.size === MB && file.about.name === 'small',
      file,
    );
    for (const [name, page] of [
      ['sending', phone],
      ['receiving', pc],
    ]) {
      const steps = await page.evaluate(() => window.steps);
      check(
        `the ${name} page hears of the progress, up to the end`,
        steps.length > 10 && rising(steps) && steps.at(-1).join() === `${MB},${MB},small`,
        steps.at(-1),
      );
    }
    await phone.evaluate(() => window.link.say({ hello: 1 }));
    await pc.waitForFunction(() => window.messages.length === 1);
    check(
      'small messages still arrive, and none of the file talk reaches the app',
      (await pc.evaluate(() => JSON.stringify(window.messages))) === '[{"hello":1}]' &&
        (await phone.evaluate(() => window.messages.length)) === 0,
    );

    const big = await send(phone, 60, 'big');
    await pc.waitForFunction(() => window.got.length === 2, null, { timeout: 120000 });
    const [, video] = await pc.evaluate(() => window.got);
    check('60 MB arrive whole', video.hash === big.hash && video.size === 60 * MB, video);
    console.log(
      `     60 MB took ${big.seconds.toFixed(1)} s: ${(60 / big.seconds).toFixed(1)} MB a second, between two pages on this machine`,
    );
    // While a song is recorded, the file waits, and the line is free for the song's clock
    const held = send(phone, 30, 'held');
    const have = () => pc.evaluate(() => window.steps.at(-1).join());
    await pc.waitForFunction((part) => window.steps.at(-1)[2] === 'held' && window.steps.at(-1)[0] > part, 5 * MB);
    await phone.evaluate(() => (window.wait = true));
    await new Promise((go) => setTimeout(go, 1000));
    const stopped = await have();
    await new Promise((go) => setTimeout(go, 1000));
    check('a file waits when it should', stopped === (await have()) && parseInt(stopped) < 30 * MB, [stopped, await have()]);
    await phone.evaluate(() => (window.wait = false));
    const { hash: heldHash } = await held;
    await pc.waitForFunction(() => window.got.length === 3);
    const third = await pc.evaluate(() => window.got[2]);
    check(
      'and goes on where it stopped, whole',
      third.hash === heldHash &&
        third.size === 30 * MB &&
        rising((await pc.evaluate(() => window.steps)).filter((step) => step[2] === 'held')),
      third,
    );

    const heap = await pc.evaluate(() => performance.memory?.usedJSHeapSize / 1024 / 1024);
    console.log(
      `     the receiving page's own memory afterwards: ${heap?.toFixed(0)} MB (the test also read the whole file once, to check it)`,
    );
    await pc.context().close();
    await phone.context().close();
  }
  {
    const [pc, phone] = await pair();
    const sending = send(phone, 40, 'broken');
    await pc.waitForFunction((part) => window.steps.at(-1)?.[0] > part, 12 * MB, { timeout: 60000 });
    const had = await pc.evaluate(() => {
      window.peers.at(-1).close(); // the connection is cut on the receiving page, in the middle of the file
      return window.steps.at(-1)[0];
    });
    await phone.waitForFunction(() => window.states.includes(false), null, { timeout: 30000 });
    const { hash } = await sending;
    await pc.waitForFunction(() => window.got.length === 1, null, { timeout: 120000 });
    const [file] = await pc.evaluate(() => window.got);
    check(
      'after a break the file still arrives whole, once',
      file.hash === hash && file.size === 40 * MB && (await pc.evaluate(() => window.got.length)) === 1,
      file,
    );
    const steps = await pc.evaluate(() => window.steps);
    check('the receiving page never starts again from the beginning', rising(steps) && had > 12 * MB, had);
    const sent = await phone.evaluate(() => window.steps.map(([bytes]) => bytes));
    // What was on its way at the cut is sent again. That may be nothing, if the other page had kept up
    const after = Math.min(...sent.slice(sent.findIndex((bytes) => bytes > 12 * MB)));
    check('the sending page goes on from what the other one has', after > 12 * MB, after);
    console.log(`     cut at ${(had / MB).toFixed(1)} MB, ${((sent.length * sent[0]) / MB - 40).toFixed(1)} MB were sent again`);
    await pc.context().close();
    await phone.context().close();
  }
  {
    const [pc, phone] = await pair(false);
    const { hash } = await send(phone, 2, 'quiet');
    await pc.waitForFunction(() => window.got.length === 1);
    check('pages that do not ask for progress work as before', (await pc.evaluate(() => window.got[0].hash)) === hash);
  }
  check('no errors in the pages', !errors.length, errors);
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
