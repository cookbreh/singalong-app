// Tries copying recordings between two devices in a real browser: two pages that keep nothing in common.
// A stand-in passes on the first notes instead of the public relays, and the QR code is read as text. It needs no internet.
// Run it from the repository's folder: node tests/share-browser.mjs
// Its name keeps it out of "node --test", which has to work without a browser.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('..', import.meta.url).pathname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (request, reply) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname)).replace(/\/$/, '/index.html');
  try {
    const body = await readFile(join(ROOT, path));
    reply.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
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
const QR = `export function qrCode(text) {
  window.qrText = text;
  return document.createElement('i');
}`;

let failed = 0;
function check(name, ok, seen = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + JSON.stringify(seen)}`);
}

// Without the flag, Chromium hides the pages' addresses from each other, and no computer here would tell them
const browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
const pages = [];
const errors = [];
async function device(recordings) {
  const context = await browser.newContext();
  await context.route('**/*', (route) => (route.request().url().startsWith(APP) ? route.continue() : route.abort()));
  await context.route('**/app/introduce.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: INTRODUCE }));
  await context.route('**/app/qr.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: QR }));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.exposeFunction('passOn', (note) =>
    Promise.all(pages.filter((p) => p !== page).map((p) => p.evaluate((n) => window.hearers?.forEach((hear) => hear(n)), note))),
  );
  pages.push(page);
  await page.goto(APP);
  // The recordings are put where the app keeps them, then the page starts again and finds them
  await page.evaluate(
    (list) =>
      new Promise((ok, no) => {
        const request = indexedDB.open('singalong');
        request.onerror = no;
        request.onsuccess = () => {
          const t = request.result.transaction(['takes', 'sound'], 'readwrite');
          for (const [id, seconds] of list) {
            const pcm = Float32Array.from({ length: seconds * 8000 }, (_, n) => Math.sin(n / 9) / 2);
            const song = { kind: 'yt', key: 'songOneAAAA', title: 'Song of ' + id, author: '' };
            t.objectStore('takes').put({ id, song, start: 1.5, sr: 8000, length: seconds, made: seconds, fx: { vol: 100 } });
            t.objectStore('sound').put(pcm, id);
          }
          t.oncomplete = ok;
        };
      }),
    recordings,
  );
  await page.reload();
  return page;
}
const listed = (page) => page.locator('#takes .open').allTextContents();
const stored = (page) =>
  page.evaluate(
    () =>
      new Promise((ok) => {
        const request = indexedDB.open('singalong');
        request.onsuccess = () => {
          const t = request.result.transaction(['takes', 'sound']);
          const takes = t.objectStore('takes').getAll();
          const sound = t.objectStore('sound').getAll();
          t.oncomplete = () =>
            ok({
              takes: takes.result.map((x) => `${x.id} ${x.length} ${x.start} ${x.sr}`).sort(),
              sound: sound.result.map((pcm) => pcm.length + ' ' + Math.max(...pcm).toFixed(2)).sort(),
            });
        };
      }),
  );

try {
  const pc = await device([
    ['a', 2],
    ['both', 3],
  ]);
  const phone = await device([
    ['b', 4],
    ['both', 3],
  ]);
  check('the computer lists its two recordings', (await listed(pc)).length === 2);

  await pc.click('#moreBtn');
  await pc.click('#setBtn');
  await pc.click('#shareBtn');
  check('the code is shown in its own window', await pc.locator('#shareDlg').evaluate((d) => d.open));
  const address = await pc.evaluate(() => window.qrText);
  check('the code holds the address with a secret', /#copy=[\w-]{20,}$/.test(address), address);

  await phone.goto(APP + address.slice(address.indexOf('#')));
  const ask = phone.locator('#v-song [data-status]');
  await ask.getByRole('button', { name: 'Copy recordings' }).waitFor();
  check(
    'the other device asks before it does anything',
    (await ask.textContent()).startsWith('Did you just scan this on your own device?'),
  );
  check('nothing was sent before the answer', (await stored(phone)).takes.length === 2);
  check('the secret is gone from the address', !(await phone.evaluate(() => location.hash)));
  await ask.getByRole('button').click();

  const done = (page, where) =>
    page
      .locator(where)
      .filter({ hasText: /^Done\./ })
      .waitFor({ timeout: 30000 });
  await Promise.all([done(pc, '#shareMsg'), done(phone, '#v-song [data-status]')]);
  check(
    'the computer says what it got and sent',
    (await pc.textContent('#shareMsg')) === 'Done. Received: 1. Sent: 1.',
    await pc.textContent('#shareMsg'),
  );
  check('the phone says the same', (await ask.textContent()) === 'Done. Received: 1. Sent: 1.', await ask.textContent());
  check('the code is hidden after its one use', await pc.locator('#shareCode').isHidden());
  await pc.keyboard.press('Escape');
  for (const [name, page] of [
    ['computer', pc],
    ['phone', phone],
  ]) {
    check(
      `the ${name} lists three recordings, newest first`,
      (await listed(page)).map((t) => t.split('Song of ')[1][0]).join('') === 'bba',
      await listed(page),
    );
    const { takes, sound } = await stored(page);
    check(`the ${name} keeps all three with their details`, takes.join() === 'a 2 1.5 8000,b 4 1.5 8000,both 3 1.5 8000', takes);
    check(`the ${name} keeps their sound whole`, sound.join() === '16000 0.50,24000 0.50,32000 0.50', sound);
  }
  await phone.reload();
  check('after a reload the phone still has them', (await listed(phone)).length === 3);
  check('no errors in the pages', !errors.length, errors);
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
