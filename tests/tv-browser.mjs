// Tries the song on a TV in a real browser: a computer or a phone with the app, and the TV's page (tv.html), linked by four letters.
// Stand-ins take the place of YouTube (youtube-stand-in.js), of the public relays, and of the browser's own list of TVs.
// Run it from the repository's folder: node tests/tv-browser.mjs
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
const SITE = `http://127.0.0.1:${server.address().port}/`;
const APP = SITE + 'app/';
const YOUTUBE = await readFile(join(ROOT, 'tests/youtube-stand-in.js'), 'utf8');
const syncedLyrics = Array.from(
  { length: 60 },
  (_, i) => `[0${Math.floor(i / 20)}:${String((i % 20) * 3).padStart(2, '0')}.00]Line ${i + 1}`,
).join('\n');
const SONGS = ['Song One', 'Song Two'].map((trackName) => ({ trackName, artistName: 'A Singer', duration: 300, syncedLyrics }));

const PICTURE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><path fill="#c33" d="M0 0h160v180H0z"/><path fill="#27a" d="M160 0h160v180H160z"/></svg>';

let failed = 0;
function check(name, ok, seen = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + JSON.stringify(seen)}`);
}

/* ---------- The devices ---------- */
// Without the first flag, Chromium hides the pages' addresses from each other, and no computer here would tell them
const args = ['--disable-features=WebRtcHideLocalIpsWithMdns', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];
const browser = await chromium.launch({ args });
const errors = [];
const notes = []; // everything the relays got to see
const listeners = new Set(); // { socket, id, topic }
async function device(name, options, before) {
  const context = await browser.newContext(options);
  if (before) await context.addInitScript(before);
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/iframe_api') return route.fulfill({ contentType: 'text/javascript', body: YOUTUBE });
    if (url.pathname === '/oembed') return route.fulfill({ json: { title: 'Song ' + url.href.slice(-3), author_name: 'A Singer' } });
    if (url.hostname === 'lrclib.net') return route.fulfill({ json: SONGS });
    if (url.hostname === 'i.ytimg.com') return route.fulfill({ contentType: 'image/svg+xml', body: PICTURE });
    return route.abort();
  });
  // A relay passes every note on to those who asked for its topic
  await context.routeWebSocket(/^wss:/, (socket) => {
    socket.onMessage((message) => {
      const [kind, id, filter] = JSON.parse(message);
      if (kind === 'REQ') listeners.add({ socket, id, topic: filter['#x'][0] });
      if (kind !== 'EVENT') return;
      notes.push(message);
      for (const one of listeners) if (one.topic === id.tags[0][1]) one.socket.send(JSON.stringify(['EVENT', one.id, id]));
    });
    socket.onClose(() => listeners.forEach((one) => one.socket === socket && listeners.delete(one)));
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(name + ': ' + e.message));
  return page;
}
const TV = { viewport: { width: 1920, height: 1080 } };
const PC = { viewport: { width: 1280, height: 800 }, permissions: ['microphone'] };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['microphone'] };
const comes = (page, test, arg, timeout = 15000) =>
  page.waitForFunction(test, arg, { timeout, polling: 50 }).then(
    () => true,
    () => false,
  );
const status = (page) => page.textContent('#controls [data-status]');
const says = (page, text, timeout) =>
  comes(page, (t) => document.querySelector('#controls [data-status]').textContent.includes(t), text, timeout);
const shows = (page, id, text) => comes(page, ([i, t]) => document.getElementById(i).textContent.includes(t), [id, text]);
const plays = (page, id) => comes(page, (i) => window.standIn?.id === i && standIn.state === 1, id);
const stands = (page, id) => comes(page, (i) => window.standIn?.id === i && standIn.state === 2, id);
const connected = (page, timeout) => comes(page, () => document.body.classList.contains('tv'), null, timeout);
const line = (page) => page.evaluate(() => document.querySelector('#lines .cur')?.textContent);
// Both pages go to the next line up to 0.1 s apart, so look again if it was just then. Each line stays for 3 seconds
async function sameLine(...pages) {
  const all = () => Promise.all(pages.map(line));
  const same = (lines) => lines[0]?.startsWith('Line') && lines.every((l) => l === lines[0]);
  return same(await all()) || (await new Promise((ok) => setTimeout(ok, 300)), same(await all()));
}
async function letters(page) {
  await comes(page, () => /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/.test(document.getElementById('letters').textContent));
  return page.textContent('#letters');
}
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); // a folder, if pictures are wanted
const quiet = (ms) => new Promise((ok) => setTimeout(ok, ms));
const canRecordNow = (page) => page.isEnabled('#rec');
const canRecord = (page) => comes(page, () => !document.getElementById('rec').disabled); // never while the song plays on the TV
async function type(page, code) {
  if (!(await page.isVisible('#tvDlg'))) await page.click('#tvBtn');
  await page.fill('#tvCode', code.toLowerCase());
  await page.click('#tvForm button');
}

const tv = await device('tv', TV);
const pc = await device('computer', PC);
try {
  /* ---------- Joining ---------- */
  await tv.goto(SITE + 'tv/');
  const code = await letters(tv);
  check('the TV shows four letters and a code to scan', code && (await tv.isVisible('#qr svg')), code);
  await shot(tv, 'tv-letters');
  await pc.addInitScript(() => location.protocol === 'http:' && localStorage.setItem('sing.tvWords', 'true')); // what an older version kept after YouTube had failed once
  await pc.goto(APP + '#song=longSongOne');
  await canRecord(pc);
  check('TV stands beside Duet', await pc.evaluate(() => duetBtn.nextElementSibling === tvBtn));
  await pc.evaluate(() => standIn.playVideo());
  await comes(pc, () => standIn.getCurrentTime() > 1);
  await type(pc, code);
  check('the computer finds the TV', (await connected(pc)) && (await pc.isVisible('#tvDlg .on')), await pc.textContent('#tvMsg'));
  await quiet(400);
  await shot(pc, 'pc-connected');
  await pc.click('#tvGo');
  check('the song moves to the TV', (await comes(tv, () => window.standIn?.id === 'longSongOne')) && (await stands(pc, 'longSongOne')));
  await shot(tv, 'tv-ok');
  check('nothing plays there before OK', (await says(pc, 'Press OK')) && (await tv.isVisible('#ok')), await status(pc));
  await pc.click('#play');
  await quiet(500);
  check('not even with Play', await tv.evaluate(() => standIn.state !== 1));
  await tv.keyboard.press('Enter');
  check('after OK it is ready', await says(pc, 'The TV plays this song'), await status(pc));

  /* ---------- The song on the TV ---------- */
  await pc.click('#play');
  check('Play here plays there', (await plays(tv, 'longSongOne')) && (await pc.evaluate(() => standIn.state !== 1)));
  check('it goes on where it stood', await tv.evaluate(() => standIn.getCurrentTime() >= 1));
  await comes(tv, () => document.querySelector('#lines .cur'));
  check('both show the same line', await sameLine(tv, pc), [await line(tv), await line(pc)]);
  check('nothing can be recorded', await pc.isDisabled('#rec'));
  await pc.evaluate(() => [...document.querySelectorAll('#lines button')][20].click());
  check('a click on a line jumps there', (await comes(tv, () => standIn.getCurrentTime() > 59)) && (await shows(tv, 'lines', 'Line 21')));
  await quiet(700);
  await shot(tv, 'tv-song');
  await shot(pc, 'pc-song');
  await pc.click('#play');
  check('Pause stops it', await stands(tv, 'longSongOne'));

  /* ---------- The lyrics glide, and nothing jumps ---------- */
  const rows = () =>
    tv.evaluate(() =>
      [...document.querySelectorAll('#lines p')].map((p) => [p.offsetTop, p.offsetHeight, getComputedStyle(p).fontSize].join()),
    );
  const before = await rows();
  check('all lines have one size', new Set(before.map((row) => row.split(',')[2])).size === 1, before.slice(0, 3));
  const paused = () => comes(pc, () => document.getElementById('play').textContent.trim() === 'Play'); // the computer knows it too
  await paused();
  await pc.click('#play');
  const moves = await tv.evaluate(async () => {
    const until = performance.now() + 15000;
    while (document.querySelector('#lines .cur').textContent !== 'Line 22' && performance.now() < until)
      await new Promise(requestAnimationFrame);
    const [now, next, later] = ['Line 22', 'Line 23', 'Line 26'].map((t) =>
      [...document.querySelectorAll('#lines p')].find((p) => p.textContent === t),
    );
    const list = [];
    for (const end = performance.now() + 1400; performance.now() < end; await new Promise(requestAnimationFrame))
      list.push([now, next, later].map((p) => p.getBoundingClientRect().top));
    return list;
  });
  const steps = (i) => moves.slice(1).map((row, k) => moves[k][i] - row[i]);
  const way = (i) => moves[0][i] - moves[moves.length - 1][i];
  check('the next line comes up', way(1) > 20, way(1));
  check('in many small steps', Math.max(...steps(1)) < way(1) * 0.6 && steps(1).filter((step) => step > 0.2).length > 5, steps(1));
  const half = (i) => moves.findIndex((row) => moves[0][i] - row[i] > way(i) / 2);
  check('the lines below follow later', half(2) > half(0), [half(0), half(2)]);
  check('no line has another place or size than before', JSON.stringify(before) === JSON.stringify(await rows()));

  /* ---------- Mostly lyrics ---------- */
  const box = () =>
    tv.evaluate(() => [
      standIn.box.offsetWidth,
      standIn.box.offsetHeight,
      parseFloat(getComputedStyle(document.getElementById('lines')).fontSize),
    ]);
  const [wide, , letter] = await box();
  await pc.click('#tvBtn');
  check('the music comes from the TV, whatever an older version kept', await pc.isChecked('#tvVideo'));
  await shot(pc, 'pc-choice');
  await pc.click('#tvGo');
  await pc.check('#mostly');
  check('"Mostly lyrics" goes for the TV', await comes(tv, () => document.body.classList.contains('mostly')));
  const [small, high, larger] = await box();
  check('the video is small there, and the lyrics are larger', small < wide * 0.7 && small >= 200 && high >= 200 && larger > letter * 1.3, [
    small,
    high,
    larger,
  ]);
  check('and the song plays on', await tv.evaluate(() => standIn.state === 1));
  await quiet(1200);
  await shot(tv, 'tv-mostly');
  await pc.click('#tvBtn');
  check('the window says the same', await pc.isChecked('#tvMostly'));
  await pc.check('#tvVideo');
  await pc.click('#tvGo');
  check('and back', (await comes(tv, () => !document.body.classList.contains('mostly'))) && !(await pc.isChecked('#mostly')));
  await pc.click('#play');
  await stands(tv, 'longSongOne');

  /* ---------- Pages that are loaded again ---------- */
  await tv.reload();
  check('the TV comes back without letters', (await comes(tv, () => window.standIn?.id === 'longSongOne')) && (await says(pc, 'Press OK')));
  await tv.keyboard.press('Enter');
  check('and the song stands where it was', await comes(tv, () => standIn.getCurrentTime() > 59));
  await pc.reload();
  check('the computer comes back by itself', await connected(pc));
  check('with its song', await says(pc, 'The TV plays this song'), await status(pc));

  /* ---------- Three devices: a phone in a duet with the computer ---------- */
  const third = await device('phone in a duet', PHONE);
  await pc.click('#duetBtn');
  await comes(pc, () => document.querySelector('#duetCode svg'));
  await third.goto(`${APP}#duet=${await pc.evaluate(() => sessionStorage.getItem('duet'))}`);
  await says(third, 'press Join');
  await third.tap('#join');
  await comes(pc, () => document.body.classList.contains('duet'));
  await pc.click('#duetGo');
  await pc.click('#play');
  await plays(tv, 'longSongOne');
  await quiet(1500);
  check('a phone in a duet with the computer follows the TV', await sameLine(tv, pc, third), await line(third));
  await third.tap('#tab-song');
  await third.tap('#play');
  check('and its Pause stops the TV', await stands(tv, 'longSongOne'));
  await third.context().close();
  await comes(pc, () => !document.body.classList.contains('duet'));

  /* ---------- Only the lyrics ---------- */
  await pc.click('#tvBtn');
  await pc.check('#tvWords');
  await pc.click('#tvGo');
  check('Only the lyrics: the song comes back here', await canRecord(pc), await status(pc));
  check(
    'and its video leaves the TV',
    await comes(tv, () => !document.getElementById('player')?.offsetParent && !standIn.box.offsetParent),
  );
  await pc.click('#rec');
  check('now it can be recorded', (await says(pc, 'Recording, 0:0')) && (await plays(pc, 'longSongOne')));
  await comes(tv, () => document.querySelector('#lines .cur'));
  await quiet(1500);
  check('the TV follows', (await sameLine(tv, pc)) && (await tv.evaluate(() => standIn.state !== 1)), [await line(tv), await line(pc)]);
  await shot(tv, 'tv-only-lyrics');
  await pc.click('#rec');
  check('the recording opens on Edit', await comes(pc, () => document.body.dataset.view === 'edit'));
  await pc.click('#tvBtn');
  await pc.check('#tvVideo');
  await pc.click('#tvGo');
  check('Edit stays here', await pc.evaluate(() => document.body.dataset.view === 'edit' && !ytBox.hidden));

  /* ---------- The next song ---------- */
  await pc.click('#tab-song');
  await pc.fill('#link', 'https://youtu.be/shortSongTwo'.slice(0, 28));
  await pc.press('#link', 'Enter');
  const second = 'shortSongTw';
  check('another song opens on the TV', await comes(tv, (id) => standIn.id === id, second), await status(pc));
  await says(pc, 'The TV plays this song');
  await pc.evaluate(() => {
    localStorage.setItem('sing.next', JSON.stringify([{ kind: 'yt', key: 'longSongOne', title: 'Song One', author: '' }]));
    dispatchEvent(new Event('storage'));
  });
  await pc.click('#play');
  check('at its end the computer names the next one', await says(pc, 'The next song starts in a few seconds'), await status(pc));
  check('the TV too', (await shows(tv, 'next', 'Next: Song One')) && (await tv.evaluate(() => document.body.classList.contains('pause'))));
  await shot(tv, 'tv-between');
  await pc.click('#nextNow');
  check('"Sing now" plays it there at once', await plays(tv, 'longSongOne'), await status(pc));

  /* ---------- A TV that can't play YouTube's videos for long ---------- */
  await tv.evaluate(() => standIn.fail(5));
  await quiet(600);
  check('YouTube stops on the TV: it tries once more', (await plays(tv, 'longSongOne')) && (await tv.evaluate(() => standIn.opened.length > 2)) && !(await canRecordNow(pc))); // prettier-ignore
  await tv.evaluate(() => standIn.fail(5));
  check('it stops again: the song comes here', (await canRecord(pc)) && (await pc.isChecked('#tvWords')), await status(pc));
  check('and the TV keeps the lyrics', await comes(tv, () => document.body.classList.contains('words')));

  /* ---------- The end ---------- */
  await pc.click('#tvBtn');
  await pc.click('#tvEnd');
  check(
    'Disconnect: the TV shows new letters',
    (await comes(tv, (old) => ![old, ''].includes(document.getElementById('letters').textContent), code)) && (await letters(tv)),
  );
  check(
    'and the computer sings alone',
    (await comes(pc, () => !document.body.classList.contains('tv'))) && (await pc.isVisible('#tvDlg .off')),
  );
  await shot(pc, 'pc-window');
  await tv.goto('about:blank');
  await pc.goto('about:blank');
  await tv.goto(APP + 'tv.html');
  await letters(tv);
  await pc.goto(APP);
  await quiet(1000);
  check('the next time nothing happens by itself', !(await pc.evaluate(() => document.body.classList.contains('tv'))));
  await pc.click('#tvBtn');
  check('but one press on TV is enough', await connected(pc), await pc.textContent('#tvMsg'));
  check('and the music is for the TV again', await pc.isChecked('#tvVideo'));
  const seen = notes.map((note) => JSON.parse(note)[1]);
  check('the relays saw no letters, song or lyrics', seen.length && !/Line|Song|tv /.test(seen.map(({ content }) => atob(content)).join()));

  /* ---------- A phone, and a TV without direct connections ---------- */
  await tv.context().close();
  await pc.context().close();
  const lgTv = await device('tv without direct connections', TV, () => delete window.RTCPeerConnection);
  const phone = await device('phone', PHONE);
  await lgTv.goto(APP + 'tv.html');
  const code2 = await letters(lgTv);
  await lgTv.setViewportSize({ width: 960, height: 540 }); // as some sticks count
  await phone.goto(`${APP}#tv=${code2}`);
  check('a phone scans the code, and they meet through the relays', await connected(phone, 30000), await phone.textContent('#tvMsg'));
  await lgTv.keyboard.press('Enter');
  await phone.tap('#tvGo');
  await phone.fill('#link', 'https://youtu.be/longSongTwo');
  await phone.press('#link', 'Enter');
  check(
    'its song opens on the TV',
    (await says(phone, 'The TV plays this song', 20000)) && (await lgTv.isVisible('#stage')),
    await status(phone),
  );
  await shot(phone, 'phone-song');
  notes.length = 0;
  await phone.tap('#play');
  check('Play goes through too', await plays(lgTv, 'longSongTwo'));
  await comes(lgTv, () => document.querySelector('#lines .cur'));
  await quiet(4000);
  check('both show the same line', await sameLine(lgTv, phone), [await line(lgTv), await line(phone)]);
  await shot(lgTv, 'tv-small');
  check('YouTube has the room that it wants', await lgTv.evaluate(() => standIn.box.offsetWidth >= 200 && standIn.box.offsetHeight >= 200));
  check('the relays get few notes', notes.length <= 6 * 8, notes.length / 6);
  await lgTv.reload();
  check('after a reload they meet again', await comes(lgTv, () => window.standIn?.id === 'longSongTwo', null, 30000));

  /* ---------- Choose a TV ---------- */
  // The browser draws tv.html itself and brings the messages. Here a channel between two pages of one computer does it
  await phone.context().close();
  await lgTv.context().close();
  const chooser = await device('computer that chooses', PC, () => {
    const channel = new BroadcastChannel('screen');
    const line = { state: 'connected', send: (text) => channel.postMessage(text), terminate() {} };
    channel.onmessage = ({ data }) => line.onmessage?.({ data });
    if (location.pathname.endsWith('tv.html'))
      Object.defineProperty(navigator, 'presentation', {
        value: { receiver: { connectionList: Promise.resolve({ connections: [line] }) } },
      });
    else
      window.PresentationRequest = class {
        start = async () => line;
      };
  });
  const screen = await chooser.context().newPage();
  await chooser.goto(APP + '#song=longSongOne');
  await canRecord(chooser);
  await chooser.click('#tvBtn');
  await chooser.click('#tvChoose');
  await screen.goto(APP + 'tv.html');
  check('Choose a TV needs no letters', await connected(chooser));
  await chooser.click('#tvGo');
  await says(chooser, 'The TV plays this song');
  await chooser.click('#play');
  check('and no OK', await plays(screen, 'longSongOne'));
  check('no error in the pages', !errors.length, errors);
} catch (e) {
  failed++;
  console.log('FAIL the test stopped:', e.message);
}
await browser.close();
server.close();
console.log(failed ? `${failed} FAILED` : 'All passed');
process.exit(failed ? 1 : 0);
