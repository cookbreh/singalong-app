// Tries the app in a real browser, with a stand-in for YouTube's player (youtube-stand-in.js). It needs no internet.
// Run it from the repository's folder: node tests/next-browser.mjs
// Its name keeps it out of "node --test", which has to work without a browser.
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

/* ---------- Helpers ---------- */
const SHOTS = process.env.SHOTS; // a folder for pictures, if they are wanted
const song = (key, by = '') => ({ kind: 'yt', key, title: TITLES[key] || 'Song ' + key, author: 'A Singer', by });
const READY = 'Put on headphones, then press Record.';
const text = (page, id) => page.locator('#' + id).textContent();
const listed = (page) =>
  page.evaluate(() =>
    JSON.parse(localStorage.getItem('sing.next') || '[]')
      .map((s) => s.key)
      .join(),
  );
const opened = (page) => page.evaluate(() => window.standIn.opened.join());
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const titleIs = (page, title, timeout) => comes(page, (t) => document.getElementById('songTitle').textContent === t, title, timeout);
const moves = (page) => comes(page, () => window.standIn.state === 1 && document.getElementById('now').textContent !== '0:00');
const says = (page, part, timeout) =>
  comes(page, (t) => document.querySelector('#controls [data-status]').textContent.includes(t), part, timeout);
const setList = (page, songs) =>
  page.evaluate((list) => {
    localStorage.setItem('sing.next', JSON.stringify(list));
    dispatchEvent(new Event('storage'));
  }, songs);
// The end of a long song without waiting for it
const toTheEnd = (page) =>
  page.evaluate(() => {
    window.standIn.seekTo(298.5);
    window.standIn.playVideo();
  });

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const errors = [];
// A new page with a song open. wait: ms until the next song starts (the app's own 8 seconds if not given)
async function start({ id = 'songOneAAAA', wait, songs = [], viewport = { width: 1366, height: 768 }, colorScheme = 'light' } = {}) {
  const context = await browser.newContext({ viewport, colorScheme, hasTouch: viewport.width < 500 });
  await standIns(context);
  if (wait) await context.addInitScript((ms) => (window.nextWait = ms), wait);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(APP);
  await setList(page, songs);
  await page.goto(APP + '#song=' + id);
  await page.reload(); // a new address after # alone doesn't load the page again
  if (!(await comes(page, () => document.body.dataset.view === 'sing' && !document.getElementById('rec').disabled)))
    check('a song opens', false, await status(page));
  return page;
}

try {
  /* ---------- The app's own wait of 8 seconds ---------- */
  {
    const page = await start({ songs: [song('songTwoAAAA', 'Ana'), song('songThrAAAA')] });
    check('its title is shown', (await text(page, 'songTitle')) === 'Bijelo Dugme - Đurđevdan');
    check('the line says what comes next', (await text(page, 'nextLine')) === 'Next: Ana, Second Song');
    await page.click('#play');
    check('Play makes the time move', await comes(page, () => document.getElementById('now').textContent === '0:01'));
    check('the song ends', await comes(page, () => window.standIn.state === 0));
    const ended = Date.now();
    check('then the status says what comes next', await says(page, 'Next: Ana, Second Song. It starts in a few seconds.'));
    check('with a Stop button', (await page.locator('#controls [data-status] button').textContent()) === 'Stop');
    await sleep(6500 - (Date.now() - ended));
    check(
      'after 6.5 seconds nothing has started',
      (await opened(page)) === 'songOneAAAA' && (await listed(page)) === 'songTwoAAAA,songThrAAAA',
    );
    check('the next song opens by itself', await titleIs(page, 'Second Song', 4000));
    const took = (Date.now() - ended) / 1000;
    check('about 8 seconds after the end', took > 7.5 && took < 10, took + ' s');
    check('and plays', await moves(page));
    check('the list is one shorter', (await listed(page)) === 'songThrAAAA' && (await text(page, 'nextLine')) === 'Next: Third Song');
    check('the status is calm again', (await status(page)) === READY, await status(page));
    check('the third song follows', (await titleIs(page, 'Third Song', 15000)) && (await moves(page)));
    check(
      'the list is empty and shows only its one line',
      (await listed(page)) === '' && (await text(page, 'nextLine')) === 'Add the next song',
    );
    check('"Sing now" is hidden', await page.locator('#nextNow').isHidden());
    await comes(page, () => window.standIn.state === 0);
    await sleep(9000);
    check(
      'after the last song nothing more opens',
      (await opened(page)) === 'songOneAAAA,songTwoAAAA,songThrAAAA' && (await status(page)) === READY,
    );
    await page.context().close();
  }

  /* ---------- Stop, and Play again ---------- */
  {
    const page = await start({ wait: 1500, songs: [song('songTwoAAAA')] });
    await page.click('#play');
    await says(page, 'It starts in a few seconds.');
    await page.click('#controls [data-status] button');
    await sleep(3000);
    check('Stop keeps the next song from starting', (await opened(page)) === 'songOneAAAA' && (await listed(page)) === 'songTwoAAAA');
    check('after Stop the status is calm', (await status(page)) === READY, await status(page));
    check('after Stop the focus is on "Sing now"', await page.evaluate(() => document.activeElement.id === 'nextNow'));
    await page.click('#nextNow');
    check('"Sing now" starts the next song', (await titleIs(page, 'Second Song')) && (await moves(page)) && (await listed(page)) === '');
    await page.context().close();
  }
  {
    const page = await start({ id: 'longSongAAA', wait: 1500, songs: [song('songTwoAAAA')] });
    await toTheEnd(page);
    await says(page, 'It starts in a few seconds.');
    await page.click('#play');
    await sleep(3000);
    check(
      'Play during the wait keeps the next song from starting',
      (await opened(page)) === 'longSongAAA' && (await listed(page)) === 'songTwoAAAA',
    );
    check('and the status is calm', (await status(page)) === READY, await status(page));
    await toTheEnd(page);
    check('at the next end it starts', await titleIs(page, 'Second Song'));
    await page.context().close();
  }

  /* ---------- Videos that can't play ---------- */
  {
    const page = await start({ wait: 1500, songs: [song('blockedAAAA'), song('playFailAAA'), song('songTwoAAAA')] });
    await page.click('#play');
    check(
      'a blocked video is skipped with a message',
      await comes(page, () => document.getElementById('toast').textContent.includes("Skipped, it can't play here: Song blockedAAAA.")),
    );
    check(
      'a video that fails at Play says why and what comes next',
      await says(page, "This video's owner only allows it on YouTube itself. Next: Second Song. It starts in a few seconds."),
    );
    check('then the next one plays', (await titleIs(page, 'Second Song')) && (await moves(page)));
    check('each was opened once', (await opened(page)) === 'songOneAAAA,blockedAAAA,playFailAAA,songTwoAAAA', await opened(page));
    await page.context().close();
  }
  {
    const page = await start({ wait: 1500, songs: [song('blockedAAAA'), song('blockedBBBB'), song('removedAAAA')] });
    await page.click('#play');
    check(
      'a list of only unplayable videos ends',
      await comes(page, () => !localStorage.getItem('sing.next') || localStorage.getItem('sing.next') === '[]', null, 15000),
    );
    await sleep(21000);
    check(
      'nothing opens again in 21 seconds',
      (await opened(page)) === 'songOneAAAA,blockedAAAA,blockedBBBB,removedAAAA',
      await opened(page),
    );
    const view = await page.evaluate(() => document.body.dataset.view);
    const last = await page.locator('#v-song [data-status]').textContent();
    check(
      'the app stands on the Song page and says why',
      view === 'song' && last === 'This video was removed or is private.',
      view + ': ' + last,
    );
    await page.context().close();
  }
  {
    const page = await start({ id: 'longSongAAA', wait: 1500 });
    await page.click('#play');
    await page.evaluate(() => window.standIn.fail(150));
    await sleep(2500);
    check(
      'an error with an empty list only says the reason',
      (await status(page)) === "This video's owner only allows it on YouTube itself." && (await opened(page)) === 'longSongAAA',
    );
    await page.context().close();
  }

  /* ---------- The list: add, remove, reload ---------- */
  {
    const page = await start({ wait: 1500 });
    await page.click('#next summary');
    await page.fill('#nextLink', 'https://youtu.be/songTwoAAAA');
    await page.fill('#nextBy', 'Ana');
    await page.click('#nextForm button');
    check(
      'a pasted link is added',
      await comes(page, () => document.getElementById('nextMsg').textContent === 'Added: Second Song.'),
      await text(page, 'nextMsg'),
    );
    check('with the name of who sings', (await text(page, 'nextLine')) === 'Next: Ana, Second Song');
    await page.fill('#nextLink', 'https://www.youtube.com/watch?v=songTwoAAAA');
    await page.click('#nextForm button');
    check(
      'the same song twice is refused',
      await comes(page, () => document.getElementById('nextMsg').textContent === 'This song is already on the list.'),
      await text(page, 'nextMsg'),
    );
    await page.fill('#nextLink', 'https://youtu.be/blockedAAAA');
    await page.click('#nextForm button');
    check(
      'a blocked video is refused',
      await comes(page, () =>
        document.getElementById('nextMsg').textContent.startsWith("This video's owner only allows it on YouTube itself."),
      ),
      await text(page, 'nextMsg'),
    );
    await page.fill('#nextLink', 'https://youtu.be/songThrAAAA');
    await page.click('#nextForm button');
    await comes(page, () => document.getElementById('nextMsg').textContent === 'Added: Third Song.');
    check(
      'two songs are on the list',
      (await listed(page)) === 'songTwoAAAA,songThrAAAA' && (await page.locator('#nextSongs li').count()) === 2,
    );
    await page.click('#nextSongs li:first-child button');
    check('Remove takes one away', (await listed(page)) === 'songThrAAAA' && (await text(page, 'nextLine')) === 'Next: Third Song');
    await page.goto(APP);
    await page.reload();
    check(
      'the list survives a reload',
      (await listed(page)) === 'songThrAAAA' && (await text(page, 'nextStart')) === 'Sing next: Third Song',
    );
    await page.click('#nextStart');
    check('and starts from the Song page', (await titleIs(page, 'Third Song')) && (await moves(page)) && (await listed(page)) === '');
    await page.context().close();
  }

  /* ---------- While someone records ---------- */
  {
    const page = await start({ wait: 1500, songs: [song('songTwoAAAA')] });
    await page.click('#rec');
    check(
      'recording starts',
      await comes(page, () => document.body.classList.contains('recording') && window.standIn.state === 1),
      await status(page),
    );
    check('the list is hidden while recording', await page.locator('#next').isHidden());
    check('at the end of the song Edit opens', await comes(page, () => document.body.dataset.view === 'edit'), await status(page));
    await sleep(3000);
    check('and the next song does not start', (await opened(page)) === 'songOneAAAA' && (await listed(page)) === 'songTwoAAAA');
    await page.click('#listen');
    await comes(page, () => window.standIn.state === 1);
    await comes(page, () => window.standIn.state === 0);
    await sleep(3000);
    const view = await page.evaluate(() => document.body.dataset.view);
    check('a song that ends in Edit does not start the next', view === 'edit' && (await opened(page)) === 'songOneAAAA', view);
    check('"Sing now" is there in Edit', await page.locator('#nextNow').isVisible());
    await page.click('#nextNow');
    check(
      'and starts the next song from Edit',
      (await titleIs(page, 'Second Song')) && (await moves(page)) && (await page.evaluate(() => document.body.dataset.view)) === 'sing',
    );
    await page.evaluate(() => document.body.classList.add('phone'));
    check('the phone in a duet does not show the list', await page.locator('#next').isHidden());
    await page.context().close();
  }

  /* ---------- Keys, and three screens in light and dark ---------- */
  const SIZES = [
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 },
    { width: 390, height: 844 },
  ];
  for (const viewport of SIZES)
    for (const colorScheme of ['light', 'dark']) {
      const name = `${viewport.width}x${viewport.height} ${colorScheme}`;
      const songs = [song('blockedAAAA'), song('longSongAAA', 'Ana'), song('songTwoAAAA', 'Ana'), song('songThrAAAA')];
      const page = await start({ wait: 600000, songs, viewport, colorScheme });
      await page.click('#nextNow');
      await comes(page, () => !document.getElementById('toast').hidden);
      await titleIs(page, 'A Long Song');
      await moves(page);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/skipped ${name}.png` });
      await toTheEnd(page);
      check(`${name}: the wait shows`, await says(page, 'Next: Ana, Second Song. It starts in a few seconds.'), await status(page));
      await page.click('#next summary');
      await sleep(600); // it scrolls into view
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/wait ${name}.png`, fullPage: true });
      // The player keeps its size, and nothing of the list or the messages lies on it
      const free = await page.evaluate(() => {
        const screen = document.getElementById('screen');
        screen.scrollIntoView({ block: 'center' });
        const { left, top, width, height } = screen.getBoundingClientRect();
        const next = document.getElementById('next').getBoundingClientRect();
        const apart = next.top >= top + height || next.left >= left + width || next.bottom <= top || next.right <= left;
        const points = [0.05, 0.5, 0.95].flatMap((x) => [0.05, 0.5, 0.95].map((y) => [left + width * x, top + height * y]));
        const seen = points.filter(([x, y]) => y < 0 || y > innerHeight || screen.contains(document.elementFromPoint(x, y)));
        return { width, height, apart, seen: seen.length };
      });
      check(`${name}: the player is at least 200 x 200`, free.width >= 200 && free.height >= 200, `${free.width} x ${free.height}`);
      check(`${name}: nothing covers the player`, free.apart && free.seen === 9, JSON.stringify(free));
      check(
        `${name}: the page is not wider than the screen`,
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      );
      if (viewport.width === 1366 && colorScheme === 'light') {
        // Every new control is reached with Tab and has a name
        await page.evaluate(() => document.getElementById('rec').focus());
        const reached = [];
        for (let i = 0; i < 40; i++) {
          await page.keyboard.press('Tab');
          reached.push(
            await page.evaluate(() => {
              const e = document.activeElement;
              const stop = e.closest('[data-status]') && 'stop';
              return [
                stop || e.id || e.closest('#nextSongs,#nextForm,summary')?.id || e.closest('summary')?.firstElementChild.id || e.tagName,
                e.ariaLabel || e.placeholder || e.textContent.trim().slice(0, 40),
              ].join('=');
            }),
          );
        }
        const wanted = [
          'stop=Stop',
          'nextLine=Next: Ana, Second Song',
          'nextSongs=Remove Second Song',
          'nextSongs=Remove Third Song',
          'nextLink=A song to sing next',
          'nextBy=Who sings it? (optional)',
          'nextForm=Add',
          'nextNow=Sing now',
        ];
        const missing = wanted.filter((w) => !reached.includes(w));
        check(
          'Tab reaches every new control, and each has a name',
          !missing.length,
          `missing ${missing.join(' | ')} in ${reached.join(' | ')}`,
        );
        await page.locator('#controls [data-status] button').focus();
        await page.keyboard.press('Enter');
        check('Stop works with the keyboard', (await status(page)) === READY);
      }
      await page.context().close();
    }

  check('no errors in the page', !errors.length, errors.join(' | '));
  check('nothing asked from the internet', !outside.length, outside.join(' '));
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
