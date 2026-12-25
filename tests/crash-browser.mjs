// Closes a real browser hard in the middle of a recording, as a crash does, and looks what is left after a new start. First with the
// computer's own camera, then with a phone as the camera. The cameras and the microphone are the browser's own fake ones, and
// youtube-stand-in.js stands in for YouTube's player. It needs no internet, but Linux. Run it from the repository's folder:
// node tests/crash-browser.mjs
// Its name keeps it out of "node --test", which has to work without a browser.
import { createServer } from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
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
const PLAYER = await readFile(join(ROOT, 'tests/youtube-stand-in.js'), 'utf8');
const listeners = new Set(); // the relays that introduce the phone to the computer
async function standIns(context) {
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/iframe_api') return route.fulfill({ contentType: 'text/javascript', body: PLAYER });
    if (url.pathname === '/oembed') return route.fulfill({ json: { title: 'A Long Song', author_name: 'A Singer' } });
    if (url.hostname === 'lrclib.net') return route.fulfill({ status: 404, json: {} });
    return route.abort();
  });
  await context.routeWebSocket(/^wss:/, (socket) => {
    socket.onMessage((message) => {
      const [kind, id, filter] = JSON.parse(message);
      if (kind === 'REQ') listeners.add({ socket, id, topic: filter['#x'][0] });
      if (kind !== 'EVENT') return;
      for (const other of listeners) if (other.topic === id.tags[0][1]) other.socket.send(JSON.stringify(['EVENT', other.id, id]));
    });
    socket.onClose(() => listeners.forEach((one) => one.socket === socket && listeners.delete(one)));
  });
}

let failed = 0;
let checks = 0;
function check(name, ok, details = '') {
  checks++;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${details !== '' && !ok ? ': ' + JSON.stringify(details) : ''}`);
}
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
// waitForFunction doesn't wait for a test that is async: it takes the promise for a yes
const comes = async (page, test, arg, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(50)) {
    if (await page.evaluate(test, arg).catch(() => false)) return true;
  }
  return false;
};
const args = ['--disable-features=WebRtcHideLocalIpsWithMdns', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];

/* ---------- A computer whose browser can be closed hard ---------- */
async function computer(profile, session = {}) {
  const context = await chromium.launchPersistentContext(profile, { args, viewport: { width: 1280, height: 800 } });
  await standIns(context);
  // A browser that opens its tabs again after a crash also gives them this back
  await context.addInitScript((kept) => {
    if (!sessionStorage.length) for (const [key, value] of Object.entries(kept)) sessionStorage.setItem(key, value);
  }, session);
  const page = context.pages()[0];
  page.on('pageerror', (e) => check('no error in the page', false, e.message));
  return page;
}
// Its main process and all that this one started get no chance to save anything
function crash(profile) {
  const all = readdirSync('/proc')
    .filter((name) => /^\d+$/.test(name))
    .flatMap((pid) => {
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
        const parent = +stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1];
        return [{ pid: +pid, parent, command: readFileSync(`/proc/${pid}/cmdline`, 'utf8') }];
      } catch {
        return []; // it has just ended
      }
    });
  const main = all.find(({ command }) => command.includes('--user-data-dir=' + profile) && !command.includes('--type='));
  const family = [main.pid];
  for (const pid of family) family.push(...all.filter(({ parent }) => parent === pid).map((one) => one.pid));
  for (const pid of family) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* it ended with the others */
    }
  }
  return sleep(500);
}
const openSong = async (page) => {
  await page.goto(APP + '#song=longSongAAA');
  await comes(page, () => document.body.dataset.view === 'sing' && !document.getElementById('rec').disabled);
};
const counts = (page, text) => comes(page, (t) => document.querySelector('#controls [data-status]').textContent === t, text, 25000);
// What this browser keeps: the recordings, how long the sound of each is, how much of its video plays, and the parts of unfinished ones
const kept = (page) =>
  page.evaluate(async () => {
    const db = await new Promise((ok) => (indexedDB.open('singalong').onsuccess = (e) => ok(e.target.result)));
    const ask = (store, what, key) =>
      new Promise((ok) => (db.transaction(store).objectStore(store)[what](key).onsuccess = (e) => ok(e.target.result)));
    const takes = [];
    for (const { id, length, video, song } of await ask('takes', 'getAll')) {
      const sound = await ask('sound', 'get', id);
      const file = await ask('files', 'get', 'video:' + id);
      let plays = 0;
      if (file) {
        const film = Object.assign(document.createElement('video'), { muted: true, src: URL.createObjectURL(file) });
        await new Promise((ok) => (film.onloadeddata = film.onerror = ok));
        film.currentTime = 1e9;
        await Promise.race([new Promise((ok) => (film.onseeked = ok)), new Promise((ok) => setTimeout(ok, 3000))]);
        plays = film.currentTime;
      }
      takes.push({
        id,
        title: song.title,
        length,
        sound: sound.length,
        loud: sound.some((v) => Math.abs(v) > 0.05),
        noted: !!video,
        plays,
      });
    }
    const parts = (await ask('files', 'getAllKeys')).filter(Array.isArray).length;
    db.close();
    return { takes, parts };
  });
const settled = async (page, test, ms = 8000) => {
  let now;
  for (const end = Date.now() + ms; ; await sleep(200)) if (test((now = await kept(page))) || Date.now() > end) return now;
};
const list = (page) => page.locator('#takes li').count();

/* ---------- 1. The computer's own camera ---------- */
async function own() {
  const profile = await mkdtemp(join(tmpdir(), 'singalong-crash-'));
  let page = await computer(profile);
  await openSong(page);
  await page.selectOption('#cam', 'own');
  await comes(page, () => document.getElementById('camView').videoWidth > 0);
  await page.click('#rec');
  await counts(page, 'Recording, 0:03');
  const other = await page.context().newPage();
  await other.goto(APP);
  await sleep(1000);
  check('another tab leaves a recording alone that still runs', (await list(other)) === 0);
  await other.close();
  await page.bringToFront();
  await counts(page, 'Recording, 0:07');
  await crash(profile);

  page = await computer(profile);
  await page.goto(APP);
  check(
    'own camera: the recording is in the list after the crash',
    await comes(page, () => document.querySelector('#takes li'), null, 5000),
  );
  const { takes, parts } = await settled(page, ({ takes: [take], parts: left }) => take?.noted && !left);
  const [take = {}] = takes;
  check('own camera: it is one recording with the right song', takes.length === 1 && take.title === 'A Long Song', takes);
  check('own camera: at most two seconds of the voice are lost', take.length > 5 && take.length < 8.5 && take.loud, take);
  check('own camera: at most two seconds of the video are lost', take.plays > 5, take);
  check('own camera: no parts are left', parts === 0, parts);
  check('own camera: the page says it', /page closed while you recorded/.test(await page.locator('#toast').textContent()));
  await page.screenshot({ path: join(process.env.SHOTS || tmpdir(), 'crash-own.png') });
  await page.locator('#toast button').click();
  check(
    'own camera: "Listen" opens it',
    await comes(page, () => document.body.dataset.view === 'edit' && !document.getElementById('film').hidden),
  );

  // A recording that ends as usual
  await page.evaluate(() => {
    window.stops = [];
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (value, key) {
      if (Array.isArray(key)) this.transaction.addEventListener('complete', () => window.stops.push(key[2]));
      return put.call(this, value, key);
    };
  });
  await page.click('#again');
  await page.selectOption('#cam', 'own');
  await comes(page, () => document.getElementById('camView').videoWidth > 0);
  await page.click('#rec');
  await counts(page, 'Recording, 0:03');
  await page.click('#rec');
  const after = await settled(page, ({ takes: all, parts: left }) => all.length === 2 && all.every(({ noted }) => noted) && !left);
  check('a usual Stop saves voice and video, and no parts are left', after.takes.length === 2 && after.parts === 0, after);
  const kinds = await page.evaluate(() => window.stops);
  check(
    'sound and video went to the disk while it was recorded',
    ['sound', 'film'].every((kind) => kinds.filter((k) => k === kind).length > 2),
    kinds,
  );
  await page.goto(APP);
  await sleep(1000);
  check('the next start finds nothing unfinished', (await list(page)) === 2 && (await page.locator('#toast').isHidden()));

  // YouTube reports an error while the voice is recorded, and once in the moment after Stop
  for (const [when, stop] of [
    ['while you record', false],
    ['right after Stop', true],
  ]) {
    await page.goto(APP);
    await openSong(page);
    const before = await list(page);
    await page.click('#rec');
    await counts(page, 'Recording, 0:02');
    await page.evaluate((press) => {
      if (press) document.getElementById('rec').click();
      window.standIn.fail(100);
    }, stop);
    const ended = await comes(
      page,
      () => document.body.dataset.view === 'edit' && !document.body.classList.contains('recording'),
      null,
      5000,
    );
    const { parts: left } = await settled(page, ({ parts: some }) => !some);
    const more = (await list(page)) - before;
    check(`YouTube fails ${when}: the recording ends and is saved once`, ended && more === 1 && !left, { ended, more, left });
  }

  const { takes: both } = await kept(page);
  await page.evaluate(async (id) => {
    const { deleteTake, savePart } = await import('./storage.js?v=43');
    await savePart(id, 'about', 0, {});
    await deleteTake(id);
  }, both[0].id);
  check('a deleted recording leaves no parts that could bring it back', (await kept(page)).parts === 0);
  await page.context().close();
  await rm(profile, { recursive: true, force: true });
}

/* ---------- 2. A phone as the camera. It films on while the computer's browser is gone ---------- */
async function phoneFilms() {
  const profile = await mkdtemp(join(tmpdir(), 'singalong-crash-'));
  let page = await computer(profile);
  await openSong(page);
  await page.selectOption('#cam', 'phone');
  await comes(page, () => document.querySelector('#cameraCode svg'));
  const browser = await chromium.launch({ args });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await standIns(context);
  const phone = await context.newPage();
  await phone.goto(APP + '#camera=' + (await page.evaluate(() => sessionStorage.camera)));
  await comes(phone, () => document.body.dataset.view === 'camera');
  await phone.tap('#lensOn');
  await comes(page, () => document.getElementById('camView').videoWidth > 0);
  await page.click('#camGo');
  await page.click('#rec');
  await counts(page, 'Recording, 0:06');
  // The phone's first piece is only the head of its file. The first pictures follow after 6 to 8 seconds
  const pictures = await comes(
    page,
    async () => {
      const { loadParts } = await import('./storage.js?v=43');
      const { state } = await import('./base.js?v=43');
      return (await loadParts(state.id, 'film')).some(({ file }) => file.size > 4000);
    },
    null,
    20000,
  );
  check('phone films: its pictures are on the disk while it is recorded', pictures);
  const sung = Number((await page.textContent('#controls [data-status]')).split(':').pop()); // seconds
  const session = await page.evaluate(() => ({ ...sessionStorage }));
  await crash(profile);
  await sleep(2000);

  page = await computer(profile, session);
  await page.goto(APP + '#song=longSongAAA');
  check(
    'phone films: the recording is in the list after the crash',
    await comes(page, () => document.querySelector('#takes li'), null, 5000),
  );
  const first = await settled(page, ({ takes: [take] }) => take?.noted);
  check('phone films: the video until the crash is there', first.takes[0]?.plays > 3, first);
  check(
    'phone films: the phone is connected again',
    await comes(phone, () => !document.querySelector('#v-camera [data-status]').textContent, null, 25000),
  );
  const { takes, parts } = await settled(page, ({ takes: [take], parts: left }) => take?.plays > sung + 2 && !left);
  // What is longer than the recording was filmed while the browser was gone
  check('phone films: the rest of the video came after the start', takes[0]?.plays > sung + 2, { sung, first: first.takes, takes });
  check('phone films: one recording, and no parts are left', takes.length === 1 && parts === 0, { n: takes.length, parts });
  await browser.close();
  await page.context().close();
  await rm(profile, { recursive: true, force: true });
}

/* ---------- 3. A long recording is saved. Chromium 159 closed completely when the video wasn't whole yet (storage.js) ---------- */
async function longOne() {
  let closed = 0;
  let opened = 0;
  for (let i = 0; i < 4; i++) {
    const profile = await mkdtemp(join(tmpdir(), 'singalong-crash-'));
    const page = await computer(profile);
    await page.goto(APP);
    const saved = await page
      .evaluate(
        async (minutes) => {
          const { saveTake, loadFile, loadSound } = await import('./storage.js?v=43');
          const { saveVideo } = await import('./video.js?v=43');
          // A piece of video for every second of five minutes, and the voice
          const parts = [];
          for (let second = 0; second < 300; second++) {
            const bytes = new Uint8Array(60000);
            crypto.getRandomValues(bytes);
            parts.push(new Blob([bytes]));
            if (second % 20 === 0) await new Promise((ok) => setTimeout(ok, 5));
          }
          const pcm = new Float32Array(minutes * 60 * 48000).fill(0.1);
          await new Promise((ok) => setTimeout(ok, 800));
          const take = { id: 'long', song: { kind: 'youtube', key: 'longSongAAA', title: 'A Long Song' }, start: 0, sr: 48000, made: 1 };
          const type = 'video/webm';
          const voice = saveTake(take, pcm);
          await new Promise((ok) => setTimeout(ok)); // as after Stop: the video is put together while the voice is on its way
          await Promise.all([voice, saveVideo(take, { type, parts: [] }, new Blob(parts, { type }))]);
          const again = async () => (await loadFile('video:long')).size === 300 * 60000 && (await loadSound('long')).length === pcm.length;
          return Promise.race([again(), new Promise((ok) => setTimeout(ok, 10000))]);
        },
        [5, 11][i % 2],
      ) // a voice of more than ten minutes is saved in another way
      .catch(() => 'closed');
    if (saved === 'closed') closed++;
    if (saved === true) opened++;
    await page
      .context()
      .close()
      .catch(() => {});
    await rm(profile, { recursive: true, force: true });
  }
  check('the browser stays open while a long recording is saved', closed === 0, `it closed ${closed} times of 4`);
  check('voice and video of a long recording can be opened again', opened === 4, `${opened} times of 4`);
}

await Promise.all([own(), phoneFilms()]);
await longOne();
console.log(`${checks - failed} of ${checks} checks passed`);
process.exit(failed ? 1 : 0);
