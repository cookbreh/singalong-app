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
  mixOtherAAA: 'Plavi Orkestar - Suada',
  mixAgainAAA: 'Bijelo Dugme - Đurđevdan (uživo)',
  mixWordless: 'Bijelo Dugme - Bez teksta',
  mixSelmaAAA: 'Bijelo Dugme - Selma',
  mixLipeAAAA: 'Bijelo Dugme - Lipe cvatu',
  mixRuzicaAA: 'Bijelo Dugme - Ružica',
};
// YouTube's mix for songOneAAAA: only the last three have the same singer and lyrics
const MIX = ['mixOtherAAA', 'mixAgainAAA', 'blockedAAAA', 'mixWordless', 'mixSelmaAAA', 'mixLipeAAAA', 'mixRuzicaAA'];
const LISTS = {
  RDsongOneAAAA: ['songOneAAAA', ...MIX],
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
const APP = `http://127.0.0.1:${server.address().port}/app/`;

const outside = []; // requests that nothing here answers: there should be none
const lrclib = []; // for which songs lyrics were looked up
const google = []; // what was asked from YouTube's search, which never answers here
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
      return json(route, 200, { title: TITLES[id] || 'Song ' + id, author_name: 'A Singer' });
    }
    if (url.hostname === 'lrclib.net') {
      const name = url.searchParams.get('track_name');
      lrclib.push(name);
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
let failed = 0;
let checks = 0;
function check(name, ok, details = '') {
  checks++;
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
const song = (key, by = '', title) => ({ kind: 'yt', key, title: title || TITLES[key] || 'Song ' + key, author: 'A Singer', by });
const READY = 'Put on headphones, then press Record.';
const WAITING = 'The next song starts in a few seconds.';
const BLOCKED = "This video's owner only allows it on YouTube itself.";
const text = (page, id) => page.locator('#' + id).textContent();
const view = (page) => page.evaluate(() => document.body.dataset.view);
const listed = (page) =>
  page.evaluate(() =>
    JSON.parse(localStorage.getItem('sing.next') || '[]')
      .map((s) => s.key)
      .join(),
  );
const opened = (page) => page.evaluate(() => window.standIn.opened.join());
const toast = (page) => page.evaluate(() => (document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent));
const play = (page) => page.evaluate(() => document.getElementById('play').click()); // hidden with YouTube, the space key clicks it
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const later = (page, seconds = 17) => page.clock.fastForward(seconds * 1000); // the page's clocks jump ahead
const titleIs = (page, title, timeout) => comes(page, (t) => document.getElementById('songTitle').textContent === t, title, timeout);
const moves = (page) => comes(page, () => window.standIn.state === 1 && document.getElementById('now').textContent !== '0:00');
const says = (page, part, timeout) =>
  comes(page, (t) => document.querySelector('#controls [data-status]').textContent.includes(t), part, timeout);
const saysOnly = (page, all, timeout = 2000) =>
  comes(page, (t) => document.querySelector('#controls [data-status]').textContent === t, all, timeout);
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
// Plays the short song to its end: then the app waits before the next one
async function toTheWait(page) {
  await play(page);
  return says(page, WAITING);
}

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const errors = [];
// A new page with a song open (id: null for none). realTime: the page's clocks can't be moved ahead with later()
async function start({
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

try {
  /* ---------- The app's own wait of 15 seconds ---------- */
  {
    const page = await start({ realTime: true, songs: [song('songTwoAAAA', 'Ana'), song('songThrAAAA')] });
    check('its title is shown', (await text(page, 'songTitle')) === 'Bijelo Dugme - Đurđevdan');
    check('the line says what comes next', (await text(page, 'nextLine')) === 'Next: Ana, Second Song');
    await play(page);
    check('Play makes the time move', await comes(page, () => document.getElementById('now').textContent === '0:01'));
    check('the song ends', await comes(page, () => window.standIn.state === 0));
    const ended = Date.now();
    check('then the status says that the next song comes', await saysOnly(page, WAITING + ' Stop'), await status(page));
    const [line, deck] = [await page.locator('#nextLine').boundingBox(), await page.locator('#deck').boundingBox()];
    check('and the line "Next: …" is still seen below it', line.y + line.height <= deck.y + deck.height + 1, JSON.stringify([line, deck]));
    await sleep(13500 - (Date.now() - ended));
    check(
      'after 13.5 seconds nothing has started',
      (await opened(page)) === 'songOneAAAA' && (await listed(page)) === 'songTwoAAAA,songThrAAAA',
    );
    check('the next song opens by itself', await titleIs(page, 'Second Song', 4000));
    const took = (Date.now() - ended) / 1000;
    check('about 15 seconds after the end', took > 14.5 && took < 17, took + ' s');
    check('and plays', await moves(page));
    check('the list is one shorter', (await listed(page)) === 'songThrAAAA' && (await text(page, 'nextLine')) === 'Next: Third Song');
    check('the status is calm again', (await status(page)) === READY, await status(page));
    check('the third song follows', (await titleIs(page, 'Third Song', 25000)) && (await moves(page)));
    check(
      'the list is empty and shows only its one line',
      (await listed(page)) === '' && (await text(page, 'nextLine')) === 'Add the next song',
    );
    check('"Sing now" is hidden', await page.locator('#nextNow').isHidden());
    await comes(page, () => window.standIn.state === 0);
    await sleep(16000);
    check(
      'after the last song nothing more opens',
      (await opened(page)) === 'songOneAAAA,songTwoAAAA,songThrAAAA' && (await status(page)) === READY,
    );
    await page.context().close();
  }

  /* ---------- What keeps the next song from starting ---------- */
  const nothingStarted = async (page) => (await opened(page)) === 'songOneAAAA' && (await listed(page)) === 'songTwoAAAA';
  {
    const page = await start({ songs: [song('songTwoAAAA')] });
    await toTheWait(page);
    await page.click('#next summary');
    await later(page, 12);
    check('a look at the list does not end the wait', (await status(page)) === WAITING + ' Stop' && (await nothingStarted(page)));
    await page.click('#controls [data-status] button');
    check('after Stop the status is calm', await saysOnly(page, READY), await status(page));
    check('after Stop the focus is on "Sing now"', await page.evaluate(() => document.activeElement.id === 'nextNow'));
    await later(page);
    check('Stop keeps the next song from starting', await nothingStarted(page));
    await page.click('#nextNow');
    check('"Sing now" starts the next song', (await titleIs(page, 'Second Song')) && (await moves(page)) && (await listed(page)) === '');
    await page.context().close();
  }
  for (const [name, act, calm = READY] of [
    ['Play', (page) => play(page)],
    [
      'typing a link for the list',
      (page) =>
        page
          .click('#next summary')
          .then(() => page.fill('#nextLink', 'https://youtu.be/'))
          .then(() => sleep(400)),
    ],
    ['the Song page and back', (page) => page.click('#tab-song').then(() => page.click('#tab-sing'))],
    [
      'the space key',
      (page) =>
        page
          .locator('#lines')
          .focus()
          .then(() => page.keyboard.press(' ')),
    ],
    ['Record', (page) => page.click('#rec'), 'Recording'],
  ]) {
    const page = await start({ songs: [song('songTwoAAAA')] });
    await toTheWait(page);
    await act(page);
    const calmed = await says(page, calm, 3000);
    const stopGone = (await page.locator('#controls [data-status] button').count()) === 0;
    check(`${name} during the wait ends it, and the status says so`, calmed && stopGone, await status(page));
    if (name === 'Play' || name === 'the space key') await play(page); // pause, or its end starts a new wait
    if (name === 'Record') await comes(page, () => document.body.dataset.view === 'edit'); // the song of 3 seconds is over
    await later(page);
    check(`${name} during the wait keeps the next song from starting`, await nothingStarted(page), await opened(page));
    await page.context().close();
  }
  {
    const page = await start({ songs: [song('songTwoAAAA')] });
    await toTheWait(page);
    await page.click('#next summary');
    await page.click('#nextSongs button');
    check('the last song removed during the wait: the status is calm', await saysOnly(page, READY), await status(page));
    await later(page);
    check('and nothing opens', (await opened(page)) === 'songOneAAAA');
    await page.context().close();
  }
  {
    const page = await start({ id: 'longSongAAA', songs: [song('songTwoAAAA')] });
    await moves(play(page) && page);
    await toTheEnd(page);
    await says(page, WAITING);
    await play(page);
    await later(page, 20);
    check(
      'after Play during the wait the song goes on',
      (await opened(page)) === 'longSongAAA' && (await status(page)) === READY,
      await status(page),
    );
    await toTheEnd(page);
    await says(page, WAITING);
    await later(page);
    check('at its next end the next song starts', await titleIs(page, 'Second Song'));
    await page.context().close();
  }

  /* ---------- Videos that can't play ---------- */
  {
    const page = await start({ songs: [song('blockedAAAA'), song('playFailAAA'), song('songTwoAAAA')] });
    await toTheWait(page);
    await later(page);
    check(
      'a blocked video is skipped with a message',
      await comes(page, () => document.getElementById('toast').textContent.includes("Skipped, it can't play here: Song blockedAAAA.")),
    );
    check(
      'a video that fails at Play says why, and that the next song comes',
      await saysOnly(page, `${BLOCKED} ${WAITING} Stop`, 8000),
      await status(page),
    );
    await later(page);
    check('then the next one plays', (await titleIs(page, 'Second Song')) && (await moves(page)));
    check('each was opened once', (await opened(page)) === 'songOneAAAA,blockedAAAA,playFailAAA,songTwoAAAA', await opened(page));
    await page.context().close();
  }
  {
    const page = await start({ realTime: true, songs: [song('blockedAAAA'), song('blockedBBBB'), song('removedAAAA')] });
    await page.click('#nextNow');
    check('a list of only unplayable videos ends', await comes(page, () => localStorage.getItem('sing.next') === '[]', null, 15000));
    await sleep(21000);
    check(
      'nothing opens again in 21 seconds',
      (await opened(page)) === 'songOneAAAA,blockedAAAA,blockedBBBB,removedAAAA',
      await opened(page),
    );
    const last = await page.locator('#v-song [data-status]').textContent();
    check(
      'the app stands on the Song page and says why',
      (await view(page)) === 'song' && last === 'This video was removed or is private. Try another one.',
      last,
    );
    await page.context().close();
  }
  {
    const page = await start({ id: 'longSongAAA' });
    await play(page);
    await page.evaluate(() => window.standIn.fail(150));
    await later(page);
    const said = await page.locator('#v-song [data-status]').textContent();
    check(
      'an error with an empty list leads to the Song page, which says why',
      (await view(page)) === 'song' && said.startsWith(BLOCKED) && (await opened(page)) === 'longSongAAA',
      said,
    );
    await page.context().close();
  }
  {
    const keys = ['songTwoAAAA', 'songThrAAAA', 'songFouAAAA', 'songFivAAAA', 'songSixAAAA'];
    const page = await start({ id: null, noApi: true, songs: keys.map((key) => song(key)) });
    await page.click('#nextStart');
    const said = await comes(
      page,
      () => document.querySelector('#v-song [data-status]').textContent === "Couldn't reach YouTube. Check your internet connection.",
    );
    check('YouTube out of reach: the app says so', said, await page.locator('#v-song [data-status]').textContent());
    await later(page);
    check('and the list stays whole', (await listed(page)) === keys.join() && (await toast(page)) === '', await listed(page));
    await page.context().close();
  }
  {
    // With a key the Song page looks for another upload of a blocked video. For songs from the list that must not happen
    const page = await start({ key: true, songs: [song('blockedAAAA'), song('longSongAAA'), song('blockedBBBB')] });
    await page.click('#nextNow');
    check(
      'with a search key a blocked song is skipped too',
      (await titleIs(page, 'A Long Song')) && (await moves(page)),
      await status(page),
    );
    await toTheEnd(page);
    await says(page, WAITING);
    await later(page);
    const said = await comes(
      page,
      (t) =>
        document.body.dataset.view === 'song' &&
        !localStorage.getItem('sing.next')[2] &&
        document.querySelector('#v-song [data-status]').textContent === t,
      BLOCKED,
    );
    check(
      'and as the last one it leaves its reason on the Song page',
      said,
      [await view(page), await page.locator('#v-song [data-status]').textContent(), await listed(page), await opened(page)].join(' | '),
    );
    check(
      'no search was used and the song field is empty',
      !google.length && (await page.locator('#link').inputValue()) === '',
      google.join(),
    );
    await setList(page, [song('songTwoAAAA')]);
    await page.click('#nextStart');
    check('the list is not stuck afterwards', (await titleIs(page, 'Second Song')) && (await moves(page)));
    await page.context().close();
  }

  /* ---------- Someone does something else while a song from the list loads ---------- */
  {
    const page = await start({ slow: 1500, songs: [song('songTwoAAAA'), song('songThrAAAA')] });
    await page.click('#nextNow');
    await sleep(300);
    await page.goBack();
    check(
      'Back while it loads: the song chosen by hand opens',
      (await titleIs(page, 'Bijelo Dugme - Đurđevdan')) && (await comes(page, () => !document.getElementById('rec').disabled)),
    );
    await later(page);
    check('nothing is said about a skipped song', (await toast(page)) === '', await toast(page));
    check(
      'the list is whole and no other song opened',
      (await listed(page)) === 'songTwoAAAA,songThrAAAA' && (await opened(page)) === 'songOneAAAA,songTwoAAAA,songOneAAAA',
      (await listed(page)) + ' | ' + (await opened(page)),
    );
    await page.context().close();
  }
  {
    const page = await start({ slow: 1500, songs: [song('songTwoAAAA')] });
    await page.click('#nextNow');
    await sleep(300);
    await page.click('#tab-song');
    await comes(page, () => !document.getElementById('tab-sing').disabled && window.standIn.state === 5);
    await sleep(500);
    check(
      'the Song page while it loads: nothing plays with the player hidden',
      (await view(page)) === 'song' && (await page.evaluate(() => window.standIn.state)) === 5,
    );
    await page.context().close();
  }

  /* ---------- The list: add, remove, reload ---------- */
  {
    const page = await start();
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
    await page.fill('#nextLink', 'https://youtu.be/songFouAAAA');
    await page.click('#nextForm button');
    await comes(page, () => document.getElementById('nextMsg').textContent.startsWith('Added'));
    await page.click('#nextNow');
    check('"Sing now" clears the message of the list', (await titleIs(page, 'Third Song')) && (await text(page, 'nextMsg')) === '');
    await moves(page);
    await page.goto(APP);
    await page.reload();
    check(
      'the list survives a reload',
      (await listed(page)) === 'songFouAAAA' && (await text(page, 'nextStart')) === 'Sing next: Song songFouAAAA',
    );
    await page.click('#nextStart');
    check('and starts from the Song page', (await titleIs(page, 'Song songFouAAAA')) && (await moves(page)) && (await listed(page)) === '');
    await page.context().close();
  }
  {
    const page = await start({ songs: [song('songTwoAAAA', '', ' '), song('songThrAAAA')] });
    check(
      'a stored song without a title is left out',
      (await text(page, 'nextLine')) === 'Next: Third Song' && (await page.locator('#nextNow').isVisible()),
    );
    await page.context().close();
  }

  /* ---------- While someone records ---------- */
  {
    const page = await start({ songs: [song('songTwoAAAA')] });
    await page.click('#rec');
    check(
      'recording starts',
      await comes(page, () => document.body.classList.contains('recording') && window.standIn.state === 1),
      await status(page),
    );
    check('the list is hidden while recording', await page.locator('#next').isHidden());
    check('at the end of the song Edit opens', await comes(page, () => document.body.dataset.view === 'edit'), await status(page));
    await later(page);
    check('and the next song does not start', await nothingStarted(page));
    await page.check('#withSong'); // or only the voice plays
    await page.click('#listen');
    await comes(page, () => window.standIn.state === 1);
    await comes(page, () => window.standIn.state === 0);
    await later(page);
    check('a song that ends in Edit does not start the next', (await view(page)) === 'edit' && (await nothingStarted(page)));
    check('"Sing now" is there in Edit', await page.locator('#nextNow').isVisible());
    await page.click('#nextNow');
    check(
      'and starts the next song from Edit',
      (await titleIs(page, 'Second Song')) && (await moves(page)) && (await view(page)) === 'sing',
    );
    await page.evaluate(() => document.body.classList.add('phone'));
    check('the phone in a duet does not show the list', await page.locator('#next').isHidden());
    await page.context().close();
  }

  /* ---------- The list is empty: more songs from YouTube's mix ---------- */
  const offers = (page) => page.locator('#moreSongs b').allTextContents();
  const three = (page, title) => comes(page, (t) => document.getElementById('moreTitle').textContent.startsWith(t), title);
  const asks = (page) => page.evaluate(() => (window.listsAsked || []).join());
  {
    const page = await start({ realTime: true, lists: LISTS });
    lrclib.length = 0;
    await play(page);
    const seen = await page.waitForFunction(() => {
      const box = document.querySelector('.lister')?.getBoundingClientRect();
      if (!box?.height || !document.querySelector('.listStandIn')) return;
      const points = [0.05, 0.5, 0.95].flatMap((x) => [0.05, 0.5, 0.95].map((y) => [box.left + box.width * x, box.top + box.height * y]));
      const free = points.every(([x, y]) => document.elementFromPoint(x, y)?.className === 'listStandIn');
      return { width: box.width, height: box.height, free, over: window.standIn.state === 0 };
    });
    const box = await seen.jsonValue();
    check('the small player is only there after the song', box.over);
    check('it is at least 200 x 200 and fully seen', box.width >= 200 && box.height >= 200 && box.free, JSON.stringify(box));
    check('then three songs of the same singer are offered', await three(page, 'More from Bijelo Dugme'), await text(page, 'moreTitle'));
    const songs = await offers(page);
    check(
      'all with lyrics, and not the same song again',
      songs.map((s) => s.split(' - ')[1]).join() === 'Selma,Lipe cvatu,Ružica',
      songs.join(),
    );
    check('at most 6 songs were looked up for that', lrclib.length <= 6, lrclib.join());
    check('the small player is gone', (await page.locator('.lister').count()) === 0);
    check(
      'the first one comes next',
      (await text(page, 'nextLine')) === 'Next: Bijelo Dugme - Selma' && (await status(page)) === WAITING + ' Stop',
    );
    check('and is not kept on the list', (await listed(page)) === '');
    await sleep(13000);
    check('it does not start before 15 seconds', (await opened(page)) === 'songOneAAAA');
    check('it starts by itself', (await titleIs(page, 'Bijelo Dugme - Selma', 4000)) && (await moves(page)));
    check('the three songs are gone, and the next one is named', await page.locator('#more').isHidden());
    check('so it can be skipped', (await text(page, 'nextLine')) === 'Next: Bijelo Dugme - Lipe cvatu');
    await says(page, WAITING);
    check('at its end the mix goes on, without asking again', (await asks(page)) === 'RDsongOneAAAA', await asks(page));
    const more = await offers(page);
    check(
      'with a song of somebody else',
      (await text(page, 'moreTitle')) === 'More like this' && more.length === 3 && more[2].includes('Suada'),
      more.join(),
    );
    await page.context().close();
  }
  {
    const page = await start({ lists: LISTS });
    await toTheWait(page);
    await page.click('#controls [data-status] button');
    await later(page);
    check('Stop keeps an offered song from starting', (await opened(page)) === 'songOneAAAA' && (await status(page)) === READY);
    check('the three songs stay', (await offers(page)).length === 3 && (await page.locator('#more').isVisible()));
    await play(page);
    check('while the song plays again they are gone', await comes(page, () => !document.getElementById('more').offsetHeight));
    await says(page, WAITING);
    await page.click('#moreSongs li:nth-child(2) button');
    check('a click opens one', await titleIs(page, 'Bijelo Dugme - Lipe cvatu'));
    await later(page);
    check('and waits for you', (await page.evaluate(() => window.standIn.state)) === 5 && (await status(page)) === READY);
    await page.context().close();
  }
  {
    const page = await start({ lists: LISTS });
    await play(page);
    await page.waitForSelector('.listStandIn');
    await page.click('#next summary');
    await three(page, 'More from');
    await later(page);
    check(
      'a click while it looks for songs: they are offered, but none starts',
      (await opened(page)) === 'songOneAAAA' && (await status(page)) === READY,
    );
    await page.context().close();
  }
  {
    const many = Array.from({ length: 12 }, (_, i) => 'mixMany' + String(i).padStart(4, '0'));
    const page = await start({ lists: { RDsongOneAAAA: ['songOneAAAA', ...many] } });
    await play(page);
    for (let n = 1; n <= 5; n++) {
      await says(page, WAITING);
      await later(page);
      await comes(page, (count) => window.standIn.opened.length === count + 1, n);
      await saysOnly(page, READY);
    }
    await three(page, 'More');
    await comes(page, () => !document.getElementById('more').hidden);
    await sleep(300);
    await later(page, 40);
    check(
      'after five songs without a touch no other one starts',
      (await opened(page)).split(',').length === 6 && (await status(page)) === READY,
    );
    await page.click('#nextNow');
    check('"Sing now" goes on', await comes(page, () => window.standIn.opened.length === 7));
    check('and then they start by themselves again', await says(page, WAITING));
    await page.context().close();
  }
  {
    const page = await start({ lists: { ...LISTS, RDsongOneAAAA: undefined } });
    await play(page);
    await comes(page, () => window.standIn.state === 0);
    check(
      'YouTube knows no mix: after a moment nothing is offered',
      await comes(page, () => document.getElementById('more').hidden && window.listsAsked?.length > 1, null, 12000),
    );
    check('and the page is as before', (await status(page)) === READY && (await text(page, 'nextLine')) === 'Add the next song');
    await page.context().close();
  }
  {
    const page = await start({ id: null, lists: LISTS });
    const link = 'https://www.youtube.com/watch?v=songTwoAAAA&list=PLmine&index=3'; // as "Sing this" passes it on
    await page.evaluate((text) => (location.hash = 'song=' + encodeURIComponent(text)), link);
    await titleIs(page, 'Second Song');
    await comes(page, () => !document.getElementById('rec').disabled);
    await play(page);
    await says(page, WAITING);
    check('a link with a list: the songs come from that list', (await asks(page)) === 'PLmine', await asks(page));
    check(
      'first the ones after it',
      (await offers(page)).map((s) => s.split(' - ')[1]).join() === 'Lipe cvatu,Ružica,Suada',
      (await offers(page)).join(),
    );
    await page.context().close();
  }
  {
    const page = await start({ lists: LISTS });
    await page.click('#rec');
    await comes(page, () => document.body.dataset.view === 'edit');
    const line = await comes(page, () => document.getElementById('nextLine').textContent === 'Next: Bijelo Dugme - Selma');
    check(
      'after a recording, Edit names the song to sing next',
      line && (await page.locator('#nextNow').isVisible()) && (await page.locator('#more').isHidden()),
    );
    await later(page, 40);
    check('but nothing starts there', (await opened(page)) === 'songOneAAAA' && (await view(page)) === 'edit');
    await page.click('#nextNow');
    check('until you press "Sing now"', (await titleIs(page, 'Bijelo Dugme - Selma')) && (await moves(page)));
    await page.context().close();
  }
  for (const viewport of [
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 },
  ]) {
    const page = await start({ lists: LISTS, viewport });
    await page.click('#bigBtn');
    await play(page);
    await page.waitForSelector('.listStandIn');
    const small = await page.locator('.lister').boundingBox();
    const names = `big screen ${viewport.width}`;
    check(
      `${names}: the small player is fully seen`,
      small.height >= 200 && small.width >= 200 && small.y >= 0 && small.y + small.height <= viewport.height,
      JSON.stringify(small),
    );
    await says(page, WAITING);
    const size = await page.evaluate(() =>
      ['nextLine', 'controls'].map((id) =>
        parseFloat(getComputedStyle(document.querySelector(id === 'controls' ? '#controls [data-status]' : '#' + id)).fontSize),
      ),
    );
    check(
      `${names}: the next song and the wait are large`,
      size.every((s) => s >= viewport.width * 0.019),
      size.join(),
    );
    const [next, state] = [await page.locator('#nextLine').boundingBox(), await page.locator('#controls [data-status]').boundingBox()];
    check(
      `${names}: and on the screen`,
      [next, state].every((b) => b && b.y > 0 && b.y + b.height <= viewport.height),
      JSON.stringify([next, state]),
    );
    await later(page);
    check(`${names}: the next song starts`, (await titleIs(page, 'Bijelo Dugme - Selma')) && (await moves(page)));
    await page.context().close();
  }
  {
    const page = await start({});
    await page.click('#bigBtn');
    await play(page);
    check('big screen without a mix: the Song page opens', await comes(page, () => document.body.dataset.view === 'song', null, 12000));
    await page.context().close();
  }

  /* ---------- Keys, and three screens in light and dark ---------- */
  const SIZES = [
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 },
    { width: 390, height: 844 },
  ];
  const LONG = 'A Singer With A Long Name – A Song With A Very Long Title That Goes On (Live in Sarajevo 1988)';
  for (const viewport of SIZES)
    for (const colorScheme of ['light', 'dark']) {
      const name = `${viewport.width}x${viewport.height} ${colorScheme}`;
      const many = ['songTwoAAAA', 'songThrAAAA', 'songFouAAAA', 'songFivAAAA', 'songSixAAAA'].map((key, i) =>
        song(key, i % 2 ? '' : 'Ana', i && LONG),
      );
      const page = await start({ songs: [song('blockedAAAA'), song('longSongAAA', 'Ana'), ...many], viewport, colorScheme });
      await page.click('#nextNow');
      await comes(page, () => !document.getElementById('toast').hidden);
      await titleIs(page, 'A Long Song');
      await moves(page);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/skipped ${name}.png` });
      await toTheEnd(page);
      check(`${name}: the wait shows`, await saysOnly(page, WAITING + ' Stop', 8000), await status(page));
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/wait ${name}.png` });
      await page.click('#next summary');
      await sleep(700); // it scrolls into view
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/list ${name}.png` });
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/list ${name} whole page.png`, fullPage: true });
      // The player keeps its size, and nothing of the list or the messages lies on it
      const free = await page.evaluate(() => {
        const screen = document.getElementById('screen');
        screen.scrollIntoView({ block: 'center', behavior: 'instant' });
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
              const where =
                stop || e.id || e.closest('#nextSongs,#nextForm')?.id || e.closest('summary')?.firstElementChild.id || e.tagName;
              return where + '=' + (e.ariaLabel || e.placeholder || e.textContent.trim().slice(0, 40));
            }),
          );
        }
        const wanted = ['stop=Stop', 'nextLine=Next: Ana, Second Song', 'nextSongs=Remove Second Song'];
        wanted.push('nextLink=A song to sing next', 'nextBy=Who sings it? (optional)', 'nextForm=Add', 'nextNow=Sing now');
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

  // At 1366 x 768 everything fits beside the lyrics while the list is closed. Open, it scrolls the player partly away
  for (const count of [1, 5]) {
    const songs = ['songTwoAAAA', 'songThrAAAA', 'songFouAAAA', 'songFivAAAA', 'songSixAAAA'].slice(0, count).map((key) => song(key));
    const page = await start({ songs });
    const seen = () =>
      page.evaluate(() => {
        const [screen, deck, next] = ['screen', 'deck', 'next'].map((id) => document.getElementById(id).getBoundingClientRect());
        const part = Math.round(Math.min(screen.bottom, deck.bottom) - Math.max(screen.top, deck.top));
        return { part, all: Math.round(screen.height), fits: next.bottom <= deck.bottom + 1 };
      });
    const closed = await seen();
    await page.click('#next summary');
    await sleep(900); // it scrolls into view
    const open = await seen();
    const numbers = `closed ${closed.part} of ${closed.all} px of the player's height are seen, open ${open.part}`;
    check(`a list of ${count}: closed, the player and the line "Next: …" fit (${numbers})`, closed.part === closed.all && closed.fits);
    await page.context().close();
  }

  check('no errors in the page', !errors.length, errors.join(' | '));
  check('nothing asked from the internet', !outside.length, outside.join(' '));
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} of ${checks} failed` : `All ${checks} passed`);
process.exit(failed ? 1 : 0);
