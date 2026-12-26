// Tries "Mostly lyrics" in a real browser, with a stand-in for YouTube's player (youtube-stand-in.js). It measures that the lyrics
// get more room, that the video stays in sight and not smaller than YouTube allows, and that the song plays on.
// It needs no internet. Run it from the repository's folder: node tests/mostly-browser.mjs
// Its name keeps it out of "node --test", which has to work without a browser.
// With a folder as the last argument it also puts pictures there.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('..', import.meta.url).pathname;
const PICTURES = process.argv[2];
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
).join('\n');

let failed = 0;
function check(name, ok, seen = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + JSON.stringify(seen)}`);
}

const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const errors = [];
async function open(width, height, hash = '', reducedMotion = 'reduce') {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion,
    permissions: ['microphone', 'camera'],
    hasTouch: width < 640,
    deviceScaleFactor: PICTURES ? 2 : 1,
  });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    const url = new URL(route.request().url());
    if (url.href.startsWith('https://www.youtube.com/iframe_api')) return route.fulfill({ contentType: 'text/javascript', body: player });
    if (url.href.startsWith('https://www.youtube.com/oembed'))
      return json(route, 200, { title: 'A Singer - A Song', author_name: 'A Singer' });
    if (url.hostname === 'lrclib.net') return json(route, 200, [{ trackName: 'A Song', artistName: 'A Singer', syncedLyrics: LYRICS }]);
    route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(APP + hash);
  return page;
}
const ready = (page) => page.waitForFunction(() => window.standIn?.state === 5 && document.querySelector('#lines button'));
// room: the lyrics' area that is on the screen without scrolling
const look = (page) =>
  page.evaluate(() => {
    const seen = (id) => {
      const e = document.getElementById(id);
      const box = e.getBoundingClientRect();
      return {
        x: box.x,
        y: box.y,
        right: box.right,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
        shown: e.checkVisibility({ visibilityProperty: true }),
      };
    };
    const [screen, lines, rec, time, box, camView] = ['screen', 'lines', 'rec', 'time', 'mostlyBox', 'camView'].map(seen);
    const covers = new Set();
    for (let i = 0; i <= 10; i++)
      for (let k = 0; k <= 10; k++) {
        const e = document.elementFromPoint(screen.x + 1 + ((screen.width - 2) * i) / 10, screen.y + 1 + ((screen.height - 2) * k) / 10);
        if (!e?.closest('#screen')) covers.add(e?.id || e?.tagName || 'outside');
      }
    const meet = (a, b) => a.shown && b.shown && a.x < b.right - 1 && b.x < a.right - 1 && a.y < b.bottom - 1 && b.y < a.bottom - 1;
    const last = seen('len').shown ? seen('len') : seen('now');
    const numbers = { ...time, right: last.right }; // not the empty room beside them
    const cur = document.querySelector('#lines .cur')?.getBoundingClientRect();
    return {
      room: Math.round(lines.width * Math.max(0, Math.min(innerHeight, lines.bottom) - Math.max(0, lines.y))),
      video: [screen.width, screen.height],
      videoSeen: screen.shown && !covers.size,
      covers: [...covers],
      rec: rec.shown && rec.bottom <= innerHeight && rec.right <= innerWidth,
      box: box.shown && box.right <= innerWidth,
      clash:
        meet(numbers, box) || meet(box, rec) || meet(box, camView) || meet(numbers, camView) || meet(screen, box) || meet(screen, lines),
      wide: document.documentElement.scrollWidth > innerWidth,
      line: !cur || (cur.top >= lines.y - 1 && cur.bottom <= Math.min(innerHeight, lines.bottom) + 1),
    };
  });
const fine = (now) => now.videoSeen && Math.min(...now.video) >= 200 && now.rec && !now.clash && !now.wide;
const picture = (page, name) => PICTURES && page.screenshot({ path: join(PICTURES, name + '.png') });

try {
  for (const [name, width, height, more] of [
    ['phone', 390, 664, 1.3],
    ['small phone', 360, 640, 1.3],
    ['phone on its side', 844, 390, 1],
    ['tablet', 820, 1180, 1.05],
    ['small laptop', 1024, 700, 1.1],
    ['small tablet', 700, 1000, 1.05],
    ['computer', 1440, 900, 1.2],
  ]) {
    const page = await open(width, height, '#song=longSongAAA');
    await ready(page);
    const usual = await look(page);
    check(`${name}: the box is there and off`, usual.box && !usual.clash && !(await page.isChecked('#mostly')), usual);
    await picture(page, `${name} usual`);
    await page.check('#mostly');
    let now = await look(page);
    check(`${name}: the video is small, but all of it is seen`, fine(now) && now.video[1] <= usual.video[1], now);
    check(`${name}: the lyrics have more room`, now.room > usual.room * more, { usual: usual.room, now: now.room });
    await picture(page, `${name} mostly`);

    await page.uncheck('#mostly');
    const top = () => page.evaluate(() => rec.getBoundingClientRect().top);
    const before = await top();
    await page.click('#rec');
    await page.waitForFunction(() => document.body.classList.contains('recording') && standIn.state === 1);
    await page.evaluate(() => standIn.seekTo(20));
    await page.waitForTimeout(900);
    const recording = await look(page);
    if (width > 640 && height > 700)
      check(`${name}: the video stays as large`, recording.video.join() === usual.video.join(), [usual.video, recording.video]);
    if (width > 640 && height > 500)
      check(`${name}: Stop is where Record was`, Math.abs((await top()) - before) < 1, [before, await top()]);
    check(`${name}: the box is there while recording`, recording.box && !recording.clash, recording);
    await picture(page, `${name} usual recording`);
    await page.check('#mostly');
    await page.waitForTimeout(400);
    now = await look(page);
    check(`${name}: recording goes on with the small video`, fine(now) && now.line, now);
    check(`${name}: and with more lyrics`, now.room > recording.room * more, { usual: recording.room, now: now.room });
    await picture(page, `${name} mostly recording`);
    check(
      `${name}: the song played on, in the same player`,
      await page.evaluate(
        () => standIn.state === 1 && standIn.opened.length === 1 && standIn.box.isConnected && standIn.getCurrentTime() > 21,
      ),
    );
    await page.click('#rec');
    await page.waitForFunction(() => document.body.dataset.view === 'edit');
    check(`${name}: Edit is as always`, (await look(page)).video[0] > 200);

    await page.reload();
    await ready(page);
    check(`${name}: the choice is still there after a reload`, (await page.isChecked('#mostly')) && fine(await look(page)));
    await page.selectOption('#cam', 'own');
    await page.waitForSelector('#camView:not([hidden])');
    now = await look(page);
    check(`${name}: the camera's picture has its place`, fine({ ...now, rec: true }), now); // on its side a phone may need to scroll to Record
    await page.uncheck('#mostly');
    now = await look(page);
    check(`${name}: also with the large video`, now.videoSeen && !now.clash && !now.wide, now);
    await page.context().close();
  }
  for (const [name, width, height] of [
    ['phone', 390, 664],
    ['computer', 1440, 900],
  ]) {
    const page = await open(width, height);
    const silence = Buffer.alloc(44 + 8000 * 20, 128); // 20 seconds, 8 bit
    silence.write('RIFF', 0);
    silence.writeUInt32LE(silence.length - 8, 4);
    silence.write('WAVEfmt ', 8);
    [16, 0x10001, 8000, 8000, 0x80001].forEach((value, i) => silence.writeUInt32LE(value, 16 + 4 * i));
    silence.write('data', 36);
    silence.writeUInt32LE(silence.length - 44, 40);
    await page.setInputFiles('#songFile', { name: 'A Song.wav', mimeType: 'audio/wav', buffer: silence });
    await page.waitForSelector('#rec:not([disabled])');
    check(`${name}, audio file: its box is there`, await page.isVisible('#screen'));
    await page.check('#mostly');
    const now = await look(page);
    check(`${name}, audio file: only the lyrics and the buttons`, !(await page.isVisible('#screen')) && !now.clash && !now.wide, now);
    check(`${name}, audio file: Play and the time bar stay`, (await page.isVisible('#play')) && (await page.isVisible('#seek')));
    await picture(page, `${name} file`);
    await page.context().close();
  }
  {
    const page = await open(1440, 900, '#song=longSongAAA');
    await ready(page);
    await page.click('#bigBtn');
    const big = await look(page);
    await page.evaluate(() => document.getElementById('mostly').click());
    const now = await look(page);
    check('the big screen has its own layout', !now.box && now.video.join() === big.video.join() && now.room === big.room, { big, now });
    await page.context().close();
  }
  for (const motion of ['no-preference', 'reduce']) {
    const page = await open(1440, 900, '#song=longSongAAA', motion);
    await ready(page);
    await page.evaluate(() => (standIn.seekTo(9.5), standIn.playVideo()));
    // Watches a change from one line to the next: how long each line of the ones in sight waits, and where they end
    const glide = await page.evaluate(async () => {
      const rows = [...document.querySelectorAll('#lines button')];
      const now = () => rows.findIndex((row) => row.matches('.cur'));
      const frame = () => new Promise(requestAnimationFrame);
      while (now() < 11) await frame();
      for (const first = now(); now() === first; ) await frame();
      const cur = now();
      const moves = rows.slice(cur, cur + 4).map((row) => {
        const move = row.getAnimations().find((a) => a.effect.getKeyframes().some((frame) => frame.translate));
        return move && Math.round(move.effect.getKeyframes()[1].offset * move.effect.getTiming().duration);
      });
      standIn.pauseVideo();
      const stop = performance.now() + 5000;
      while (performance.now() < stop && rows.some((row) => row.getAnimations().length)) await frame();
      const room = document.getElementById('lines').getBoundingClientRect();
      const { top, height } = rows[cur].getBoundingClientRect();
      return { moves, place: (top - room.top) / room.height, still: !rows.some((row) => row.getAnimations().length), height };
    });
    const { moves } = glide;
    if (motion === 'reduce') check('with less motion the lines stand there at once', !moves.some(Boolean), glide);
    else check('the lines glide one after the other', moves[0] === 0 && moves.every((wait, k) => !k || wait > moves[k - 1]), glide);
    check(`and the line to sing ends in the upper half (${motion})`, glide.still && glide.place > 0.3 && glide.place < 0.42, glide);
    await page.context().close();
  }
  check('no errors in the pages', !errors.length, errors);
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
