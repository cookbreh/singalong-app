// Tries the layouts of the big screen in a real browser, with a stand-in for YouTube's player (youtube-stand-in.js).
// It measures that the video stands in the middle, that nothing lies over anything, that the two buttons never move,
// that another layout doesn't start the video again, and what moves there: the words, the lamps, the buttons that hide.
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
  key: 'longNext00' + i,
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
// A new page with a song on the Sing page. lyrics: false if none are found, or other ones. pictures: every video has one
async function start(width, height, lyrics = true, { reducedMotion = 'reduce', pictures } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    const url = new URL(route.request().url());
    if (url.href.startsWith('https://www.youtube.com/iframe_api')) return route.fulfill({ contentType: 'text/javascript', body: player });
    if (url.href.startsWith('https://www.youtube.com/oembed'))
      return json(route, 200, { title: 'A Singer - A Song', author_name: 'A Singer' });
    if (url.hostname === 'lrclib.net')
      return json(
        route,
        200,
        lyrics ? [{ trackName: 'A Song', artistName: 'A Singer', syncedLyrics: lyrics.text || LYRICS.join('\n') }] : [],
      );
    if (url.hostname === 'i.ytimg.com' && pictures)
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><path fill="#fff" d="M0 0h320v180H0z"/></svg>',
      });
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
    // What lies over something else, or outside of the window. Of a line only its words count, as far as they are seen
    const over = () => {
      const all = [
        '#screen',
        '#bigBtn',
        '#layoutBtn',
        '#controls [data-status]',
        '#nextLine',
        '#nextNow',
        '.lister',
        '#toast',
        '#lyrBar > *',
      ]
        .flatMap((s) => [...document.querySelectorAll(s)].map((e) => [s, e]))
        .filter(([, e]) => e.checkVisibility())
        .map(([s, e]) => [s, e.getBoundingClientRect()]);
      const words = [...document.querySelectorAll('#lines button')].map((e) => {
        const range = document.createRange();
        range.selectNodeContents(e);
        const { left, right, top, bottom } = range.getBoundingClientRect();
        return ['a line', { left, right, top: Math.max(top, lines.top), bottom: Math.min(bottom, lines.bottom) }];
      });
      const cross = (a, b) =>
        Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      return [
        ...all
          .filter(([, r]) => r.width && (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight))
          .map(([s]) => s + ' outside'),
        ...all.flatMap(([s, a], i) => [...all.slice(i + 1), ...words].filter(([, b]) => cross(a, b)).map(([t]) => `${s} and ${t}`)),
      ];
    };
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
      over: over(),
      buttons: ['bigBtn', 'layoutBtn'].map((id) => Object.values(box(id).toJSON()).map(Math.round).join()).join(' | '),
      next: ((e) => e.checkVisibility() && e.scrollWidth <= e.clientWidth + 1)(document.getElementById('nextLine')), // no word is cut
      line: !line || (line.top >= lines.top && line.bottom <= lines.bottom),
    };
  });
// As app/playlist.js puts it there while it asks which songs a list has: after a song, or when the phone of a duet adds one.
// Without `place` it goes away
const smallPlayer = (page, place) =>
  page.evaluate((place) => {
    document.querySelector('.lister')?.remove();
    const more = document.getElementById('more');
    more.ontoggle = null; // nothing is really looked for
    more.open = place === '#more';
    if (!place) return;
    const box = Object.assign(document.createElement('div'), { className: 'lister' });
    document.querySelector(place).append(box);
    box.scrollIntoView({ block: 'center' });
  }, place);
// mark: a warning. button: with a button, like "Stop" while the next song is about to start
const tell = (page, text, mark, button, className = 'text') =>
  page.evaluate(
    async ([text, mark, button, className]) => {
      const { say } = await import('./base.js' + new URL(document.querySelector('script[type=module]').src).search);
      say(text, mark, button && { textContent: button, className, onclick() {} });
    },
    [text, mark, button, className],
  );
// A message with a button, one of the longest
const message = (page) =>
  page.evaluate(async () => {
    const { toast } = await import('./base.js' + new URL(document.querySelector('script[type=module]').src).search);
    toast('These lyrics are for a version 12 s longer. Use − and + below them if they don’t match.', { label: 'Undo', act() {} });
  });
const BLOCKED = "This video's owner only allows it on YouTube itself.";
const seen = (p) => p.inside && !p.covers.length && Math.min(...p.size) >= 200;
const middle = (distance) => Math.abs(distance) <= 2;

try {
  const large = async ([width, height]) => {
    const page = await start(width, height);
    const before = await sing(page);
    const usual = await page.textContent('#controls [data-status]');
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
    const { buttons } = await look(page); // where they stand from now on
    const { x, y, width: w, height: h } = await page.locator('#layoutBtn').boundingBox();
    await page.mouse.move(x + w / 2, y + h / 2); // and there the mouse stays
    for (const name of ['below', 'lyrics', 'video']) {
      const at = `${width} ${name}`;
      check(`${at}: is the layout now`, (await layout(page)) === name, await layout(page));
      // Nothing covers anything, and the buttons are where they were
      const still = async (what, inTheMiddle, next = false) => {
        await page.waitForTimeout(400); // the lyrics glide to their new place
        const now = await look(page);
        const ok = seen(now) && now.line && !now.over.length && now.next === next && now.buttons === buttons;
        check(`${at}: ${what}`, ok && (!inTheMiddle || middle(name === 'below' ? now.x : now.y)), { ...now, buttonsBefore: buttons });
        return now;
      };
      await still('the video is in the middle, and all is seen', true);
      await message(page);
      const now = await look(page);
      check(`${at}: a message covers nothing`, seen(now) && !now.over.length && now.buttons === buttons, now);
      await page.evaluate(() => (document.getElementById('toast').hidden = true));
      await smallPlayer(page, '#more');
      check(`${at}: the small player after a song has its own place`, (await still('and all the rest stays', true)).small);
      await smallPlayer(page, '#controls');
      check(`${at}: so has the one for a song from a phone`, (await still('and all the rest stays then')).small);
      await smallPlayer(page);
      await tell(page, BLOCKED + ' Choose another upload of it.', true, 'Try again');
      await still('a warning covers nothing');
      await tell(page, 'Phone connected. Put on headphones.', false, 'Show the picture', 'text film'); // see camera.js
      await still('a phone as camera changes nothing', true);
      const wait = BLOCKED + ' The next song starts in a few seconds.';
      await tell(page, wait, false, 'Stop');
      await still('only while the next song is about to start, it is named', false, height > 710);
      await tell(page, usual);
      // On a slow computer the buttons may be gone by now. A real movement brings them back, see `touched` in main.js
      for (const step of [-9, 0]) await page.mouse.move(x + w / 2 + step, y + h / 2);
      await page.waitForFunction(() => !document.body.classList.contains('quiet'));
      await page.mouse.down();
      await page.mouse.up();
      check(`${at}: after a click on Layout, the keys are for the song`, await page.evaluate(() => document.activeElement.id === 'lines'));
    }
    check(`${width}: three clicks on the same spot lead back to the first layout`, (await layout(page)) === 'below', await layout(page));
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
  };
  const sizes = [
    [1920, 1080],
    [1366, 768],
    [1280, 720],
  ];
  await Promise.all(sizes.map(large)); // at the same time, each in a window of its own
  {
    const page = await start(1920, 1080);
    await page.click('#bigBtn');
    await page.focus('#layoutBtn');
    await page.keyboard.press('Enter');
    check(
      'the keyboard changes the layout and stays on the button',
      await page.evaluate(() => document.body.dataset.layout === 'lyrics' && document.activeElement.id === 'layoutBtn'),
    );
    await page.reload();
    await ready(page);
    check('the choice is still there after a reload', (await layout(page)) === 'lyrics', await layout(page));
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
      check(
        `${at}: the video is in the middle and fully seen`,
        middle(now.x) && (lyrics || middle(now.y)) && seen(now) && !now.over.length && !now.next,
        now,
      );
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
    check('844 on its side: the video and the way back are seen', seen(now) && !now.over.length && bottom <= 390, { ...now, bottom });
    await page.context().close();
  }
  // Small windows: a message and YouTube's small player have less room there
  const small = async ([width, height, lyrics, name]) => {
    const page = await start(width, height, lyrics);
    await page.evaluate((name) => (document.body.dataset.layout = name) && standIn.seekTo(20), name);
    await page.click('#bigBtn');
    await page.waitForTimeout(400);
    const { buttons } = await look(page);
    const at = `${width}x${height} ${lyrics ? name : 'without lyrics'}`;
    const still = async (what) => {
      await page.waitForTimeout(400); // the lyrics glide to their new place
      const now = await look(page);
      const whole = await page.evaluate(() => {
        const [line, lines] = [
          document.querySelector('#lines .cur') || document.querySelector('#lines button'),
          document.getElementById('lines'),
        ];
        const [a, b] = [line, lines].map((e) => e.getBoundingClientRect());
        return a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
      });
      check(`${at}: ${what}`, seen(now) && !now.over.length && whole && now.buttons === buttons, { ...now, whole, buttonsBefore: buttons });
    };
    await message(page);
    await still('a message covers nothing');
    await page.evaluate(() => (document.getElementById('toast').hidden = true));
    await smallPlayer(page, '#more');
    await still('the small player covers nothing, and the line is whole');
    await page.context().close();
  };
  await Promise.all(
    [
      [390, 844, true, 'lyrics'],
      [844, 390, true, 'lyrics'],
      [1000, 700, true, 'lyrics'],
      [1000, 700, true, 'video'],
      [844, 390, false, 'lyrics'],
      [800, 600, false, 'lyrics'],
    ].map(small),
  );
  {
    // A line, a break until second 12, and a long line
    const text = '[00:01.00] La la la la\n[00:05.00]\n[00:12.00] A long line that needs more room\n[00:16.00] The end';
    const page = await start(1366, 768, { text }, { reducedMotion: 'no-preference', pictures: true });
    const at = (seconds, plays) =>
      page.evaluate(([t, plays]) => standIn.seekTo(t) || (plays ? standIn.playVideo() : standIn.pauseVideo()), [seconds, plays]);
    const words = () =>
      page.evaluate(() => [...document.querySelectorAll('#lines .cur span')].map((e) => +getComputedStyle(e, '::after').opacity));
    const large = () => page.evaluate(() => document.querySelector('#lines .on').textContent.trim());
    const hidden = () =>
      page.evaluate(
        () =>
          ['#bigBtn', '#layoutBtn', '#lyrBar'].filter((s) => !document.querySelector(s).checkVisibility({ visibilityProperty: true }))
            .length,
      );
    check('on the Sing page the song lights the page only a little', await page.evaluate(() => parseFloat(getComputedStyle(document.body).getPropertyValue('--veil')) >= 84 || !matchMedia('(prefers-color-scheme:dark)').matches)); // prettier-ignore
    await page.click('#bigBtn');
    await page.waitForFunction(() => document.querySelector('#room i').style.backgroundImage.includes('/longSongAAA/'));
    check(
      "the song's picture lights the room, behind everything",
      (await look(page)).covers.length === 0 && (await page.isVisible('#room')),
    );
    await page.waitForSelector('#lines .on');
    check('before the song, its first line is the large one', (await large()) === 'La la la la' && !(await words()).length, await large());
    await at(1.9, true);
    await page.waitForFunction(() => document.querySelectorAll('#lines .cur span').length);
    await page.waitForTimeout(300);
    const first = await words();
    check('the words light up one after the other', first.length === 4 && first[0] === 1 && first[3] === 0, first);
    await page.waitForTimeout(1500);
    check(
      'all of them by the end',
      (await words()).every((o) => o === 1),
      await words(),
    );
    check('the buttons are still there', (await hidden()) === 0);
    await page.waitForFunction(() => document.body.classList.contains('quiet'), null, { timeout: 5000 });
    await page.waitForTimeout(1200);
    check('after a while they hide, and the video and the lyrics stay', (await hidden()) === 3 && seen(await look(page)), await hidden());
    check(
      'in the break the next line is the large one',
      (await large()).startsWith('A long line') && !(await words()).length,
      await large(),
    );
    await page.mouse.move(300, 300);
    await page.mouse.move(340, 340);
    check('the mouse brings the buttons back', (await hidden()) === 0, await hidden());
    await at(9.8, true);
    await page.waitForFunction(() => document.querySelectorAll('#cue i').length === 1);
    const cue = await page.evaluate(() => {
      const [cue, line] = ['#cue', '#lines .on'].map((s) => document.querySelector(s).getBoundingClientRect());
      return cue.bottom <= line.top + 1 && Math.abs(cue.x + cue.width / 2 - innerWidth / 2) < 2;
    });
    check('three lamps go out one by one, above the line that comes', cue);
    await at(12.8, true);
    await page.waitForFunction(() => document.querySelectorAll('#lines .cur span').length === 7);
    await at(12.8, false);
    await page.waitForTimeout(300);
    const still = await words();
    await page.waitForTimeout(500);
    check('a pause stops the words', still[0] === 1 && still.at(-1) === 0 && still.join() === (await words()).join(), [
      still,
      await words(),
    ]);
    await page.waitForTimeout(3000);
    check('and the buttons stay while the song rests', (await hidden()) === 0);
    await at(15.4, false);
    await page.click('#bigBtn');
    await page.waitForTimeout(300);
    await page.click('#bigBtn');
    await page.waitForTimeout(300);
    const again = await words();
    check(
      'left and entered again in the middle of a line: its words are lit up to where the song is',
      again.length === 7 && again[5] === 1,
      again,
    );
    await page.context().close();
  }
  {
    const page = await start(1366, 768, { text: 'La la la la\nA long line that needs more room\nThe end' });
    await page.click('#bigBtn');
    await page.evaluate(() => standIn.seekTo(150) || standIn.playVideo());
    await page.waitForFunction(() => document.querySelector('#lines .cur'));
    await page.waitForTimeout(300);
    check('lyrics without times: no word lights up', (await page.locator('#lines span').count()) === 0);
    check(
      'a room without a picture has its own light',
      await page.evaluate(() => getComputedStyle(document.querySelector('#room i')).backgroundImage.startsWith('radial')),
    );
    await page.context().close();
  }
  check('no errors in the pages', !errors.length, errors);
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
