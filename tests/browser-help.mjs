// What the tests of the songs to sing next share (next-browser.mjs, more-browser.mjs): the app's files, stand-ins for the internet,
// a browser, and small questions to the page. It isn't called "-browser", because it is no test itself.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('..', import.meta.url).pathname;
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.zip': 'application/zip',
};
const TITLES = {
  songOneAAAA: 'Bijelo Dugme - Đurđevdan (Official Video)',
  songTwoAAAA: 'Second Song',
  songThrAAAA: 'Third Song',
  longSongAAA: 'A Long Song',
  longDugmeAA: 'Bijelo Dugme - Đurđevdan (Official Video)',
  longNobodyA: 'Evening',
  longLabelAA: 'Morning',
  longPlainAA: 'Bijelo Dugme - Tajna',
  mixLabelAAA: 'Azra - Balkan',
  mixOtherAAA: 'Plavi Orkestar - Suada',
  mixAgainAAA: 'Bijelo Dugme - Đurđevdan (uživo)',
  mixWordless: 'Bijelo Dugme - Bez teksta',
  mixSelmaAAA: 'Bijelo Dugme - Selma',
  mixLipeAAAA: 'Bijelo Dugme - Lipe cvatu',
  mixRuzicaAA: 'Bijelo Dugme - Ružica',
};
const AUTHORS = { longNobodyA: '', longLabelAA: 'Croatia Records', mixLabelAAA: 'Croatia Records' }; // the channels
// YouTube's mix for songOneAAAA: only the last three have the same singer and lyrics
const MIX = ['mixOtherAAA', 'mixAgainAAA', 'blockedAAAA', 'mixWordless', 'mixSelmaAAA', 'mixLipeAAAA', 'mixRuzicaAA'];
export const LISTS = {
  RDsongOneAAAA: ['songOneAAAA', ...MIX],
  // More than one press shows, and only the first ones have the singer
  RDlongDugmeAA: ['longDugmeAA', ...MIX, ...Array.from({ length: 12 }, (_, i) => 'moreSong' + (100 + i))],
  RDlongLabelAA: ['longLabelAA', 'mixLabelAAA', 'mixSelmaAAA'],
  RDlongPlainAA: ['longPlainAA', ...MIX],
  RDlongNobodyA: ['longNobodyA', ...MIX],
  PLmine: ['mixOtherAAA', 'mixSelmaAAA', 'songTwoAAAA', 'mixLipeAAAA', 'mixRuzicaAA'],
};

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
export const APP = `http://127.0.0.1:${server.address().port}/app/`;

export const outside = []; // requests that nothing here answers: there should be none
export const lrclib = []; // for which songs lyrics were looked up
export const google = []; // what was asked from YouTube's search, which never answers here
const json = (route, status, data = {}) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
// slow: ms until a video is ready. noApi: YouTube can't be reached
async function standIns(context, { slow = 100, noApi = false } = {}) {
  const player = (await readFile(join(ROOT, 'tests/youtube-stand-in.js'), 'utf8')).replace('SLOW = 100', 'SLOW = ' + slow);
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    const url = new URL(route.request().url());
    if (url.href.startsWith('https://www.youtube.com/iframe_api'))
      return noApi ? route.abort() : route.fulfill({ contentType: 'text/javascript', body: player });
    if (url.href.startsWith('https://www.youtube.com/oembed')) {
      const id = new URL(url.searchParams.get('url')).searchParams.get('v');
      if (/^(blocked|playFail)/.test(id)) return json(route, 401);
      if (/^(removed|unknown)/.test(id)) return json(route, 404);
      return json(route, 200, { title: TITLES[id] || 'Song ' + id, author_name: AUTHORS[id] ?? 'A Singer' });
    }
    if (url.hostname === 'lrclib.net') {
      const name = url.searchParams.get('track_name');
      lrclib.push(name);
      // These lyrics come late, and only they know the singer
      if (name === 'Morning')
        return void setTimeout(
          () =>
            json(route, 200, [{ trackName: name, artistName: 'Bijelo Dugme', duration: 300, syncedLyrics: '[00:00.50] La la la' }]).catch(
              () => {},
            ),
          1500,
        );
      if (name === 'Tajna') return json(route, 200, [{ trackName: name, artistName: 'Bijelo Dugme', plainLyrics: 'La la la\nLa la\nLa' }]);
      if (!['Suada', 'Selma', 'Lipe cvatu', 'Ružica'].includes(name)) return json(route, 404); // no lyrics
      return json(route, 200, [{ trackName: name, artistName: url.searchParams.get('artist_name'), syncedLyrics: '[00:00.50] La la la' }]);
    }
    if (url.hostname === 'i.ytimg.com')
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) return route.fulfill({ contentType: 'text/css', body: '' });
    if (url.hostname === 'www.googleapis.com') return google.push(url.pathname); // and no answer, ever
    outside.push(url.href);
    route.abort();
  });
}

/* ---------- Checks ---------- */
const failed = [];
let checks = 0;
export function check(name, ok, details = '') {
  checks++;
  const line = `${ok ? 'ok  ' : 'FAIL'} ${name}${details && !ok ? ': ' + details : ''}`;
  if (!ok) failed.push(line);
  console.log(line);
}
// True when `test` (run in the page) becomes true in time
export const comes = (page, test, arg, timeout = 20000) =>
  page.waitForFunction(test, arg, { timeout, polling: 50 }).then(
    () => true,
    () => false,
  );
export const status = (page) => page.locator('#controls [data-status]').textContent();

/* ---------- Helpers ---------- */
export const SHOTS = process.env.SHOTS; // a folder for pictures, if they are wanted
export const song = (key, by = '', title) => ({ kind: 'yt', key, title: title || TITLES[key] || 'Song ' + key, author: 'A Singer', by });
export const READY = ''; // nothing to say: "Record" says what to do
// The field for the next song is only there in Party mode, or if a song is on the list
export async function openNext(page) {
  await page.evaluate(() => (document.getElementById('next').style.display = 'block'));
  await page.click('#next summary');
}
export const WAITING = 'The next song starts in a few seconds.';
export const BLOCKED = "This video's owner only allows it on YouTube itself.";
export const text = (page, id) => page.locator('#' + id).textContent();
export const view = (page) => page.evaluate(() => document.body.dataset.view);
export const listed = (page) =>
  page.evaluate(() =>
    JSON.parse(localStorage.getItem('sing.next') || '[]')
      .map((s) => s.key)
      .join(),
  );
export const opened = (page) => page.evaluate(() => window.standIn.opened.join());
export const toast = (page) =>
  page.evaluate(() => (document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent));
export const play = (page) => page.evaluate(() => document.getElementById('play').click()); // hidden with YouTube, the space key clicks it
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
export const later = (page, seconds = 17) => page.clock.fastForward(seconds * 1000); // the page's clocks jump ahead
export const titleIs = (page, title, timeout) => comes(page, (t) => document.getElementById('songTitle').textContent === t, title, timeout);
export const moves = (page) => comes(page, () => window.standIn.state === 1 && document.getElementById('now').textContent !== '0:00');
export const says = (page, part, timeout) =>
  comes(page, (t) => document.querySelector('#controls [data-status]').textContent.includes(t), part, timeout);
export const saysOnly = (page, all, timeout = 2000) =>
  comes(page, (t) => document.querySelector('#controls [data-status]').textContent === t, all, timeout);
export const setList = (page, songs) =>
  page.evaluate((list) => {
    localStorage.setItem('sing.next', JSON.stringify(list));
    dispatchEvent(new Event('storage'));
  }, songs);
// The end of a long song without waiting for it
export const toTheEnd = (page) =>
  page.evaluate(() => {
    window.standIn.seekTo(298.5);
    window.standIn.playVideo();
  });
// Plays the short song to its end: then the app waits before the next one
export async function toTheWait(page) {
  await play(page);
  return says(page, WAITING);
}

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
export const errors = [];
// A new page with a song open (id: null for none). realTime: the page's clocks can't be moved ahead with later()
export async function start({
  id = 'songOneAAAA',
  songs = [],
  viewport = { width: 1366, height: 768 },
  colorScheme = 'light',
  realTime,
  key,
  lists,
  ...net
} = {}) {
  const context = await browser.newContext({ viewport, colorScheme, hasTouch: viewport.width < 500 });
  await standIns(context, net);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  if (!realTime) await page.clock.install();
  await page.addInitScript((all) => (window.lists = all), lists);
  await page.goto(APP);
  if (key) await page.evaluate(() => localStorage.setItem('sing.ytKey', '"a-key-for-tests"'));
  await setList(page, songs);
  if (id) await page.goto(APP + '#song=' + id);
  await page.reload(); // a new address after # alone doesn't load the page again
  if (id && !(await comes(page, () => document.body.dataset.view === 'sing' && !document.getElementById('rec').disabled)))
    check('a song opens', false, await status(page));
  return page;
}

// The end of a test: says how it went, and stops everything
export async function finish() {
  check('no errors in the page', !errors.length, errors.join(' | '));
  check('nothing asked from the internet', !outside.length, outside.join(' '));
  await browser.close();
  server.close();
  // The failures once more: GitHub's log keeps only the end of a long test
  console.log(failed.length ? `${failed.join('\n')}\n${failed.length} of ${checks} failed` : `All ${checks} passed`);
  process.exit(failed.length ? 1 : 0);
}
