// Tries the duet in a real browser: a computer and a phone in one room, linked by the QR code's secret.
// Stand-ins take the place of YouTube (youtube-stand-in.js) and of the public relays. It needs no internet.
// Run it from the repository's folder: node tests/duet-browser.mjs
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
const YOUTUBE = await readFile(join(ROOT, 'tests/youtube-stand-in.js'), 'utf8');
const syncedLyrics = Array.from(
  { length: 60 },
  (_, i) => `[0${Math.floor(i / 20)}:${String((i % 20) * 3).padStart(2, '0')}.00]Line ${i + 1}`,
).join('\n');
const SONGS = ['Song One', 'Song Two'].map((trackName) => ({ trackName, artistName: 'A Singer', duration: 300, syncedLyrics }));

let failed = 0;
function check(name, ok, seen = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + JSON.stringify(seen)}`);
}

/* ---------- The two devices ---------- */
// Without the first flag, Chromium hides the pages' addresses from each other, and no computer here would tell them
const args = ['--disable-features=WebRtcHideLocalIpsWithMdns', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];
const browser = await chromium.launch({ args });
const errors = [];
const notes = []; // everything the relays got to see
const listeners = new Set(); // { socket, id, topic }
async function device(name, options) {
  const context = await browser.newContext({ permissions: ['microphone'], ...options });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/iframe_api') return route.fulfill({ contentType: 'text/javascript', body: YOUTUBE });
    if (url.pathname === '/oembed') return route.fulfill({ json: { title: 'Song ' + url.href.slice(-3), author_name: 'A Singer' } });
    if (url.hostname === 'lrclib.net') return route.fulfill({ json: SONGS });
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
const comes = (page, test, arg, timeout = 15000) =>
  page.waitForFunction(test, arg, { timeout, polling: 50 }).then(
    () => true,
    () => false,
  );
const status = (page) => page.textContent('#controls [data-status]');
const says = (page, text) => comes(page, (t) => document.querySelector('#controls [data-status]').textContent.includes(t), text);
const reads = (page, id, text) => comes(page, ([i, t]) => document.getElementById(i).textContent.trim() === t, [id, text]);
const plays = (page, id) => comes(page, (i) => window.standIn?.id === i && standIn.state === 1, id);
const list = (page) =>
  page.evaluate(() =>
    JSON.parse(localStorage.getItem('sing.next') || '[]')
      .map((s) => s.key)
      .join(),
  );
// The app's own files, as the page has them
const own = (page, file, run) =>
  page.evaluate(
    async ([name, code]) => eval(code)(await import(`./${name}?v=${document.querySelector('[name=singalong-version]').content}`)),
    [file, String(run)],
  );
const takes = (page) =>
  own(page, 'storage.js', async ({ loadTakes }) => (await loadTakes()).filter((t) => !t.deleted).sort((a, b) => a.made - b.made));
const time = (page) => own(page, 'player.js', ({ clock }) => ({ song: clock.time(), at: performance.timeOrigin + performance.now() }));
// How many seconds the phone's song is away from the computer's
async function apart() {
  const [a, b] = await Promise.all([time(pc), time(phone)]);
  return Math.abs(b.song - a.song - (b.at - a.at) / 1000);
}

const pc = await device('computer', { viewport: { width: 1280, height: 800 } });
const phone = await device('phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
try {
  /* ---------- Joining ---------- */
  await pc.goto(APP);
  await pc.click('#duetBtn');
  check('the computer shows a code', await comes(pc, () => document.querySelector('#duetCode svg')));
  const secret = await pc.evaluate(() => sessionStorage.getItem('duet'));
  await phone.goto(APP + '#duet=' + secret);
  check('the phone asks for Join', (await says(phone, 'press Join')) && (await phone.isVisible('#join')));
  check('before that it has no pages', !(await phone.isVisible('#tab-song')));
  await phone.tap('#join');
  check('they find each other', (await says(phone, 'Ready.')) && (await pc.isVisible('#duetDlg .on')), await status(phone));

  /* ---------- Songs from the phone ---------- */
  await phone.tap('#tab-song');
  for (const id of ['longSongOne', 'longSongTwo']) {
    await phone.fill('#nextLink', 'https://youtu.be/' + id);
    await phone.fill('#nextBy', 'Ana');
    await phone.tap('#nextForm button');
    await comes(pc, (i) => localStorage.getItem('sing.next')?.includes(i), id);
    await comes(phone, () => !document.getElementById('nextLink').value); // the answer empties the field
  }
  check('the phone adds songs to the computer', (await list(pc)) === 'longSongOne,longSongTwo', await list(pc));
  await comes(phone, () => document.querySelectorAll('#nextSongs li').length === 2);
  await phone.tap('#nextSongs li button');
  check('Sing now on the phone plays the song on the computer', await plays(pc, 'longSongOne'));
  check(
    'the phone has its title and lyrics',
    (await reads(phone, 'songTitle', 'Song One')) && (await comes(phone, () => document.querySelectorAll('#lines button').length === 60)),
  );

  /* ---------- Recording ---------- */
  check('and it is recorded on both', (await says(pc, 'Recording both voices')) && (await says(phone, 'Recording, 0:0')));
  await phone.tap('#tab-song');
  check('meanwhile the phone offers Stop, and no Play', (await reads(phone, 'rec', 'Stop')) && !(await phone.isVisible('#play')));
  await phone.tap('#tab-sing');
  await new Promise((ok) => setTimeout(ok, 1500));
  const far = [await apart(), await apart(), await apart()].sort()[1];
  check('both songs stand at the same moment', far < 0.05, far);
  const line = (page) => page.evaluate(() => document.querySelector('#lines .cur')?.textContent);
  // They go to the next line up to 0.02 s apart, so look again if it was just then. Each line stays for longer than this
  let lines;
  for (let i = 0; i < 5 && !(lines?.[0] && lines[0] === lines[1]); i++) {
    if (i) await new Promise((ok) => setTimeout(ok, 200));
    lines = await Promise.all([line(pc), line(phone)]);
  }
  check('and both show the same line', lines[0] && lines[0] === lines[1], lines);
  await phone.tap('#tab-song');
  await phone.tap('#rec');
  check(
    'Stop asks first',
    (await comes(phone, () => !document.getElementById('toast').hidden)) && (await status(pc)).startsWith('Recording'),
  );
  await new Promise((ok) => setTimeout(ok, 1000)); // quick taps don't count as an answer
  await phone.tap('#toast button');
  check('then both voices are on the computer', await says(pc, 'Both voices play'), await status(pc));
  const [first, second, ...more] = await takes(pc);
  check('as two recordings that belong together', second?.sungWith === first?.id && !more.length, [first, second, more]);
  check('and the phone keeps nothing', (await takes(phone)).length === 0);

  /* ---------- From Edit, and another code ---------- */
  await phone.tap('#play');
  check('Play on the phone lets the voices play in Edit', (await reads(pc, 'listen', 'Pause')) && (await reads(phone, 'play', 'Pause')));
  await phone.tap('#play');
  await reads(phone, 'play', 'Play');
  await phone.tap('#rec');
  check('Record on the phone begins again from Edit', (await says(pc, 'Recording both voices')) && (await says(phone, 'Recording, 0:0')));
  await phone.tap('#tab-song');
  await phone.tap('#rec');
  await comes(phone, () => document.getElementById('toast').textContent.startsWith('Stop the recording'));
  await new Promise((ok) => setTimeout(ok, 1000));
  await phone.tap('#toast button');
  check('and both voices come again', (await says(pc, 'Both voices play')) && (await takes(pc)).length === 4, await status(pc));
  await phone.tap('#nextSongs li button');
  check('Sing now opens the next song from there', await plays(pc, 'longSongTwo'));
  await reads(phone, 'songTitle', 'Song Two');
  await says(phone, 'Recording, 0:0');
  await pc.click('#rec');
  check('Stop on the computer stops both', await says(pc, 'Both voices play'), await status(pc));
  await phone.evaluate(() => (location.hash = '#duet=AAAAAAAAAAAAAAAAAAAAAA'));
  check(
    'another code in the same tab: the phone asks for Join again',
    (await says(phone, 'press Join')) && !(await phone.isVisible('#tab-song')),
  );
  const told = notes.filter((note) => note.includes(secret) || /Song|Line|candidate|127\.0/.test(note));
  check('the relays saw no secret, song or address', notes.length && !told.length, [notes.length, told]);
  check('no errors in the pages', !errors.length, errors);
} catch (e) {
  check('the test runs to its end', false, e.message);
}
await browser.close();
server.close();
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
