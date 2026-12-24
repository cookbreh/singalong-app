// Tries the layouts of the big screen in a real browser, with a stand-in for YouTube's player (youtube-stand-in.js).
// It measures that the video stands in the middle, that nothing covers it, and that another layout doesn't start it again.
// It needs no internet. Run it from the repository's folder: node tests/layout-browser.mjs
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
const player = await readFile(join(ROOT, 'tests/youtube-stand-in.js'), 'utf8');
const json = (route, status, data = {}) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
const LYRICS = Array.from(
  { length: 40 },
  (_, i) => `[00:${String(i).padStart(2, '0')}.00] ${i % 3 ? 'La la la' : 'A long line that needs more room'}`,
);
const NEXT = ['Another Singer - Everything For An Evening', 'Two', 'Three', 'Four'].map((title, i) => ({
  kind: 'yt',
  key: 'longNext' + i,
  title,
  author: 'x',
  added: Date.now(),
}));

let failed = 0;
function check(name, ok, seen = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + JSON.stringify(seen)}`);
}

const browser = await chromium.launch();
const errors = [];
// A new page with a song on the Sing page. lyrics: false if none are found
async function start(width, height, lyrics = true) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    const url = new URL(route.request().url());
    if (url.href.startsWith('https://www.youtube.com/iframe_api')) return route.fulfill({ contentType: 'text/javascript', body: player });
    if (url.href.startsWith('https://www.youtube.com/oembed'))
      return json(route, 200, { title: 'A Singer - A Song', author_name: 'A Singer' });
    if (url.hostname === 'lrclib.net')
      return json(route, 200, lyrics ? [{ trackName: 'A Song', artistName: 'A Singer', syncedLyrics: LYRICS.join('\n') }] : []);
    route.abort();
  });
  await context.addInitScript((next) => localStorage.setItem('sing.next', JSON.stringify(next)), NEXT);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(APP + '#song=longSongAAA');
  await ready(page);
  return page;
}
const ready = (page) => page.waitForFunction(() => window.standIn?.state === 5 && document.querySelector('#lines button'));
const layout = (page) => page.evaluate(() => document.body.dataset.layout);
const sing = (page) =>
  page.evaluate(() =>
    ['screen', 'controls', 'lines'].map((id) => Object.values(document.getElementById(id).getBoundingClientRect().toJSON())).join(),
  );
// Where the player is. x and y: how far its centre is from the middle of the page's width and of the window's height
const look = (page) =>
  page.evaluate(() => {
    const box = (id) => document.getElementById(id).getBoundingClientRect();
    const [screen, all, lines] = ['screen', 'page', 'lines'].map(box);
    const line = document.querySelector('#lines .cur')?.getBoundingClientRect();
    const small = document.querySelector('.lister')?.getBoundingClientRect();
    const covers = new Set();
    for (let i = 0; i <= 20; i++)
      for (let k = 0; k <= 20; k++) {
        const e = document.elementFromPoint(screen.x + 1 + ((screen.width - 2) * i) / 20, screen.y + 1 + ((screen.height - 2) * k) / 20);
        if (!e?.closest('#screen')) covers.add(e?.id || e?.tagName || 'outside');
      }
    return {
      x: screen.x + screen.width / 2 - all.x - all.width / 2,
      y: screen.y + screen.height / 2 - innerHeight / 2,
      size: [screen.width, screen.height],
      covers: [...covers],
      inside: screen.x >= 0 && screen.y >= 0 && screen.right <= innerWidth && screen.bottom <= innerHeight,
      small:
        !!small && small.width >= 200 && small.height >= 200 && small.y >= 0 && small.right <= innerWidth && small.bottom <= innerHeight,
      next: ((e) => e.scrollWidth <= e.clientWidth + 1)(document.getElementById('nextLine')), // no word is cut
      apart: document.querySelector('#controls [data-status]').getBoundingClientRect().bottom <= box('next').top,
      line: !line || (line.top >= lines.top && line.bottom <= lines.bottom),
    };
  });
// As app/playlist.js puts it there while it asks which songs a list has. Without `place` it goes away
const smallPlayer = (page, place) =>
  page.evaluate((place) => {
    document.querySelector('.lister')?.remove();
    document.getElementById('more').open = place === '#more'; // as after a song
    if (!place) return;
    const box = Object.assign(document.createElement('div'), { className: 'lister' });
    document.querySelector(place).append(box);
    box.scrollIntoView({ block: 'center' });
  }, place);
const warn = (page, text) =>
  page.evaluate((text) => {
    const status = document.querySelector('#controls [data-status]');
    window.usual ??= status.textContent;
    status.textContent = text || usual;
    status.classList.toggle('warn', !!text);
  }, text);
const seen = (p) => p.inside && !p.covers.length && Math.min(...p.size) >= 200;
const middle = (distance) => Math.abs(distance) <= 2;

try {
  for (const [width, height] of [
    [1920, 1080],
    [1280, 720],
  ]) {
    const page = await start(width, height);
    const before = await sing(page);
    check(`${width}: the Sing page has no layout button`, !(await page.isVisible('#layoutBtn')));
    await page.evaluate(() => {
      standIn.seekTo(20);
      window.moved = 0; // how often the player was taken out of the page or put into it: a real one would load again
      const has = (node) => node.contains(standIn.box);
      new MutationObserver((all) => (moved += all.filter((m) => [...m.addedNodes, ...m.removedNodes].some(has)).length)).observe(document, {
        childList: true,
        subtree: true,
      });
      window.first = standIn;
    });
    await page.click('#bigBtn');
    for (const name of ['lyrics', 'video', 'below']) {
      const at = `${width} ${name}`;
      check(`${at}: is the layout now`, (await layout(page)) === name, await layout(page));
      await page.waitForTimeout(400);
      let now = await look(page);
      check(`${at}: the video is in the middle`, middle(name === 'below' ? now.x : now.y), now);
      check(`${at}: it is fully seen and large enough`, seen(now), now);
      check(`${at}: the line of now is seen`, now.line, now);
      await page.evaluate(async () => {
        const { toast } = await import('./base.js' + new URL(document.querySelector('script[type=module]').src).search);
        toast('These lyrics are for a version 12 s longer. Use − and + below them if they don’t match.', { label: 'Undo', act() {} });
      });
      now = await look(page);
      check(`${at}: a message doesn't cover it`, seen(now), now);
      await page.evaluate(() => (document.getElementById('toast').hidden = true));
      await page.click('#next summary');
      await smallPlayer(page, '#nextForm');
      now = await look(page);
      check(`${at}: the list of songs and YouTube's small player leave it alone`, seen(now) && now.small, now);
      await page.click('#next summary');
      await smallPlayer(page, '#more');
      now = await look(page);
      check(`${at}: so does the small player after a song`, seen(now) && now.small && middle(name === 'below' ? now.x : now.y), now);
      await smallPlayer(page);
      await warn(page, "This video's owner only allows it on YouTube itself. The next song starts in a few seconds.");
      await page.waitForTimeout(700); // the lyrics glide to their new place
      now = await look(page);
      check(`${at}: a warning leaves the video, the line of now and the next song in sight`, seen(now) && now.line && now.apart, now);
      await warn(page, '');
      await page.click('#layoutBtn');
      check(`${at}: after a click on Layout, the keys are for the song`, await page.evaluate(() => document.activeElement.id === 'lines'));
    }
    const played = await page.evaluate(() => ({
      moved,
      same: first === standIn,
      opened: standIn.opened.length,
      state: standIn.state,
      time: standIn.getCurrentTime(),
    }));
    check(
      `${width}: the video played on, in the same player`,
      !played.moved && played.same && played.opened === 1 && played.state === 1 && played.time > 21,
      played,
    );
    await page.evaluate(() => standIn.seekTo(0) || standIn.pauseVideo());
    if (width === 1920) await page.click('#bigBtn');
    else await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.fullscreenElement && !document.body.classList.contains('big'));
    await page.waitForTimeout(200);
    const after = await sing(page);
    check(`${width}: leaving the big screen brings back the Sing page`, after === before, { before, after });
    await page.context().close();
  }
  {
    const page = await start(1920, 1080);
    await page.click('#bigBtn');
    await page.focus('#layoutBtn');
    await page.keyboard.press('Enter');
    check(
      'the keyboard changes the layout and stays on the button',
      await page.evaluate(() => document.body.dataset.layout === 'video' && document.activeElement.id === 'layoutBtn'),
    );
    await page.reload();
    await ready(page);
    check('the choice is still there after a reload', (await layout(page)) === 'video', await layout(page));
    await page.context().close();
  }
  for (const [width, height, lyrics] of [
    [1920, 1080, false],
    [1280, 720, false],
    [820, 1180, true],
    [390, 844, true],
  ]) {
    const page = await start(width, height, lyrics);
    await page.click('#bigBtn');
    for (const name of ['lyrics', 'video', 'below']) {
      await page.evaluate((name) => (document.body.dataset.layout = name), name);
      const now = await look(page);
      const at = `${width} ${lyrics ? 'upright' : 'without lyrics'}, ${name}`;
      check(`${at}: the video is in the middle and fully seen`, middle(now.x) && (lyrics || middle(now.y)) && seen(now) && now.next, now);
    }
    if (lyrics) {
      check(`${width} upright: there is one layout, and no button for it`, !(await page.isVisible('#layoutBtn')));
      const { bottom } = await page.locator('#lyrMore').evaluate((e) => e.getBoundingClientRect().toJSON());
      const high = await page.evaluate(() => document.documentElement.scrollHeight);
      check(`${width} upright: all of it fits into the window`, bottom <= height && high <= height, { bottom, high });
    }
    await page.context().close();
  }
  {
    const page = await start(844, 390); // a phone on its side: without a keyboard, the button is the only way back
    await page.click('#bigBtn');
    const { bottom } = await page.evaluate(() => document.getElementById('bigBtn').getBoundingClientRect().toJSON());
    const now = await look(page);
    check('844 on its side: the video and the way back are seen', seen(now) && bottom <= 390, { ...now, bottom });
    await page.context().close();
  }
  check('no errors in the pages', !errors.length, errors);
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
