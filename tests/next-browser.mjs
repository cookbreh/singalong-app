// Tries the app in a real browser, with a stand-in for YouTube's player (youtube-stand-in.js). It needs no internet.
// Run it from the repository's folder: node tests/next-browser.mjs
// Its name keeps it out of "node --test", which has to work without a browser.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('..', import.meta.url).pathname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.zip': 'application/zip' };
const TITLES = { songOneAAAA: 'Bijelo Dugme - Đurđevdan (Official Video)', songTwoAAAA: 'Second Song', longSongAAA: 'A Long Song' };

/* ---------- The app's files, and what stands in for the internet ---------- */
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

const outside = []; // requests that nothing here answers: there should be none
const json = (route, status, data = {}) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
async function standIns(context) {
  const player = await readFile(join(ROOT, 'tests/youtube-stand-in.js'), 'utf8');
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    const url = new URL(route.request().url());
    if (url.href.startsWith('https://www.youtube.com/iframe_api')) return route.fulfill({ contentType: 'text/javascript', body: player });
    if (url.href.startsWith('https://www.youtube.com/oembed')) {
      const id = new URL(url.searchParams.get('url')).searchParams.get('v');
      if (/^(blocked|playFail)/.test(id)) return json(route, 401);
      if (/^(removed|unknown)/.test(id)) return json(route, 404);
      return json(route, 200, { title: TITLES[id] || 'Song ' + id, author_name: 'A Singer' });
    }
    if (url.hostname === 'lrclib.net') return json(route, 404); // no lyrics
    if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) return route.fulfill({ contentType: 'text/css', body: '' });
    outside.push(url.href);
    route.abort();
  });
}

/* ---------- Checks ---------- */
let failed = 0;
function check(name, ok, details = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${details && !ok ? ': ' + details : ''}`);
}
// True when `test` (run in the page) becomes true in time
const comes = (page, test, arg, timeout = 8000) =>
  page.waitForFunction(test, arg, { timeout, polling: 50 }).then(
    () => true,
    () => false,
  );
const status = (page) => page.locator('#controls [data-status]').textContent();

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await standIns(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(APP + '#song=songOneAAAA');
  check('a song opens', await comes(page, () => document.body.dataset.view === 'sing' && !document.getElementById('rec').disabled), await status(page));
  check('its title is shown', (await page.locator('#songTitle').textContent()) === 'Bijelo Dugme - Đurđevdan');
  const box = await page.locator('#screen').boundingBox();
  check('the player is at least 200 x 200', box.width >= 200 && box.height >= 200, `${box.width} x ${box.height}`);

  await page.click('#play');
  check('Play makes the time move', await comes(page, () => document.getElementById('now').textContent === '0:01'));
  check('the song ends', await comes(page, () => window.standIn.state === 0 && document.getElementById('play').textContent === 'Play'));

  check('no errors in the page', !errors.length, errors.join(' | '));
  check('nothing asked from the internet', !outside.length, outside.join(' '));
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
