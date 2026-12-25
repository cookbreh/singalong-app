// Tries a phone that is only the camera, in a real browser: the computer has no camera, the phone films, the computer records the voice.
// Stand-ins take the place of YouTube (youtube-stand-in.js) and of the public relays. It needs no internet.
// Run it from the repository's folder: node tests/phone-as-camera-browser.mjs
// Its name keeps it out of "node --test", which has to work without a browser.
//
// How far the voice lies beside the picture is measured in the downloaded file. The phone's camera films a clock (black and white blocks),
// and the computer's microphone hears clicks at known moments of the same clock.
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir, uptime } from 'node:os';
import { extname, join, normalize } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('..', import.meta.url).pathname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const files = new Map(); // downloaded files, for the page that measures them
const server = createServer(async (request, reply) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname)).replace(/\/$/, '/index.html');
  try {
    const body = path === '/empty' ? '' : files.get(path) || (await readFile(join(ROOT, path)));
    const type = path === '/empty' ? 'text/html' : TYPES[extname(path)] || 'application/octet-stream';
    reply.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }).end(body);
  } catch {
    reply.writeHead(404).end();
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const HOME = `http://127.0.0.1:${server.address().port}`;
const APP = HOME + '/app/';
const YOUTUBE = await readFile(join(ROOT, 'tests/youtube-stand-in.js'), 'utf8');

// A line every 2 seconds
const words = Array.from({ length: 60 }, (_, i) => `[0${Math.floor(i / 30)}:${String((i % 30) * 2).padStart(2, '0')}.00]Line ${i + 1}`);
const LYRICS = { id: 1, trackName: 'A Long Song', artistName: 'A Singer', duration: 300, syncedLyrics: words.join('\n') };

let failed = 0;
let checks = 0;
function check(name, ok, seen = '') {
  checks++;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + JSON.stringify(seen)}`);
}

/* ---------- What the pages get before the app starts ---------- */
// The clock of both pages, in milliseconds, and its picture: 20 bits as blocks, 8 in a row, then the same 20 the other way round
function wallClock() {
  window.wall = () => performance.timeOrigin + performance.now();
  // When the microphone hears a click in this second: the distances between them are never the same
  window.clickIn = (second) => second * 1000 + ((second % 11) ** 2 % 11) * 30;
  window.drawWall = (g) => {
    const { width, height } = g.canvas;
    const time = Math.round(wall()) % 2 ** 20;
    const bits = time ^ (time >> 1); // neighbours differ in one block only
    for (let i = 0; i < 40; i++) {
      g.fillStyle = ((bits >> (i % 20)) & 1) === (i < 20 ? 1 : 0) ? '#fff' : '#000';
      g.fillRect(((i % 8) * width) / 8, (Math.floor(i / 8) * height) / 5, width / 8 + 1, height / 5 + 1);
    }
  };
  // The time in a picture, or null
  window.readWall = (picture, width, height) => {
    const g = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    g.drawImage(picture, 0, 0, width, height);
    const light = (i) => {
      const { data } = g.getImageData((((i % 8) + 0.5) * width) / 8 - 1, ((Math.floor(i / 8) + 0.5) * height) / 5 - 1, 3, 3);
      return data.reduce((sum, v, k) => sum + (k % 4 < 3 ? v : 0), 0) / 27;
    };
    let bits = 0;
    for (let i = 0; i < 20; i++) {
      const [is, not] = [light(i), light(i + 20)];
      if (Math.abs(is - not) < 80) return null;
      if (is > not) bits |= 1 << i;
    }
    let time = 0;
    for (; bits; bits >>= 1) time ^= bits;
    const near = Math.round(wall());
    return near - (((((near % 2 ** 20) - time) % 2 ** 20) + 2 ** 20) % 2 ** 20);
  };
}
// The computer: no camera, and a microphone that hears a click every second. It is 0.1 s late, and says so.
// How late the browser itself makes it is measured where the app gets the sound: heardAt has the moment of every click
function computer({ camera, loud = 1, deaf }) {
  const LATE = 0.1;
  const media = navigator.mediaDevices;
  const real = media.getUserMedia.bind(media);
  window.asked = [];
  media.getUserMedia = async (wanted) => {
    window.asked.push(wanted.video ? 'camera' : 'microphone');
    if (wanted.video && camera) return real(wanted);
    if (wanted.video) throw new DOMException('Requested device not found', 'NotFoundError');
    if (deaf) throw new DOMException('Requested device not found', 'NotFoundError');
    const ctx = new AudioContext();
    await ctx.resume();
    const out = ctx.createMediaStreamDestination();
    const silence = new ConstantSourceNode(ctx, { offset: 0 }); // without it, Chromium repeats a bit of the last click before the next one
    silence.connect(out);
    silence.start();
    const click = ctx.createBuffer(1, ctx.sampleRate / 100, ctx.sampleRate);
    click.getChannelData(0).forEach((_, i, all) => (all[i] = 0.9 * Math.sin((2 * Math.PI * 1500 * i) / ctx.sampleRate)));
    const ear = (window.ear = new GainNode(ctx, { gain: loud }));
    ear.connect(out);
    const offsets = [];
    let next = Math.ceil(wall() / 1000) + 1;
    setInterval(() => {
      offsets.push(wall() / 1000 - ctx.currentTime);
      if (offsets.length > 50) offsets.shift();
      const offset = [...offsets].sort()[offsets.length >> 1];
      if (offsets.length < 20 || clickIn(next) > wall() + 500) return;
      if (clickIn(next) < wall() + 50) return next++; // the page was busy
      const source = new AudioBufferSourceNode(ctx, { buffer: click });
      source.connect(ear);
      source.start(clickIn(next++) / 1000 - offset + LATE);
    }, 20);
    const [track] = out.stream.getAudioTracks();
    const settings = track.getSettings.bind(track);
    track.getSettings = () => ({ ...settings(), latency: LATE });
    return out.stream;
  };
  const list = media.enumerateDevices.bind(media);
  if (!camera) media.enumerateDevices = async () => (await list()).filter((d) => d.kind !== 'videoinput');
  window.heardAt = [];
  window.soundClock = []; // [the moment, the clock minus the sound card's]: on a busy machine the sound stumbles, and this jumps
  window.AudioWorkletNode = class extends AudioWorkletNode {
    constructor(ctx, ...rest) {
      super(ctx, ...rest);
      let last = 0;
      this.port.addEventListener('message', ({ data: { t, pcm } }) => {
        window.soundClock.push([wall(), wall() - ctx.currentTime * 1000]);
        const i = pcm?.findIndex((v) => Math.abs(v) > 0.2);
        if (!(i >= 0) || t < last + 0.3) return;
        last = t;
        window.heardAt.push(wall() + (t + i / ctx.sampleRate - ctx.currentTime - LATE) * 1000);
      });
    }
  };
}
// The phone: its camera films the clock, and a microphone must never be asked for
function phoneCamera() {
  const media = navigator.mediaDevices;
  const hear = window.heardAt && media.getUserMedia; // it got a microphone from `computer`
  window.asked = [];
  window.cams = [];
  media.getUserMedia = async (wanted) => {
    if (wanted.audio && hear) return hear(wanted); // that notes it too
    window.asked.push(wanted.audio ? 'microphone' : 'camera');
    if (window.refuse) throw new DOMException('refused', window.refuse);
    if (wanted.audio) throw new DOMException('refused', 'NotAllowedError');
    const upright = innerHeight > innerWidth;
    const canvas = Object.assign(document.createElement('canvas'), { width: upright ? 180 : 320, height: upright ? 320 : 180 });
    const g = canvas.getContext('2d');
    // Not canvas.captureStream: that hands out a picture of its own when a recorder begins, which no camera does
    const track = new MediaStreamTrackGenerator({ kind: 'video' });
    track.getSettings = () => ({ facingMode: wanted.video.facingMode });
    const out = track.writable.getWriter();
    const see = () => {
      drawWall(g);
      // Chromium takes this for the machine's own clock if they are less than a minute apart. So on a machine that has just started
      // the pictures got wrong times. 10 days more, and it uses the time at which a picture comes, as with a camera
      out.write(new VideoFrame(canvas, { timestamp: (864e6 + performance.now()) * 1000 })).catch(() => {});
    };
    see();
    const cam = { track, canvas, films: true };
    window.cams.push(cam);
    const timer = setInterval(() => {
      if (track.readyState === 'ended') clearInterval(timer);
      else if (cam.films) see();
    }, 1000 / 30);
    return new MediaStream([track]);
  };
  media.enumerateDevices = async () => [{ kind: 'videoinput' }, { kind: 'videoinput' }];
  // Now and then a browser says an impossible time for a picture
  const ask = HTMLVideoElement.prototype.requestVideoFrameCallback;
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (use) {
    return ask.call(this, (time, about) => use(window.oddTimes ? -50000 : time, about));
  };
  // Another app comes to the front: the page is hidden, and the camera gives nothing more
  let hidden = false;
  Object.defineProperty(document, 'hidden', { get: () => hidden });
  Object.defineProperty(document, 'visibilityState', { get: () => (hidden ? 'hidden' : 'visible') });
  window.hide = (on) => {
    hidden = on;
    const cam = window.cams.at(-1);
    if (cam) cam.films = !on;
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  };
}
// Keeps the connections, so that a test can cut one
function peersKept() {
  window.peers = [];
  window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(...all) {
      super(...all);
      window.peers.push(this);
    }
  };
}

/* ---------- The two devices ---------- */
// Without the first flag, Chromium hides the pages' addresses from each other, and no computer here would tell them
const args = ['--disable-features=WebRtcHideLocalIpsWithMdns', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];
const browser = await chromium.launch({ args });
const errors = [];
const listeners = new Set(); // { socket, id, topic }
async function device(name, options, ...scripts) {
  const context = await browser.newContext({ acceptDownloads: true, ...options });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/iframe_api') return route.fulfill({ contentType: 'text/javascript', body: YOUTUBE });
    if (url.pathname === '/oembed') return route.fulfill({ json: { title: 'A Long Song', author_name: 'A Singer' } });
    if (url.hostname === 'lrclib.net') return route.fulfill({ json: url.pathname.includes('search') ? [LYRICS] : LYRICS });
    return route.abort();
  });
  // A relay passes every note on to those who asked for its topic
  await context.routeWebSocket(/^wss:/, (socket) => {
    socket.onMessage((message) => {
      const [kind, id, filter] = JSON.parse(message);
      if (kind === 'REQ') listeners.add({ socket, id, topic: filter['#x'][0] });
      if (kind !== 'EVENT') return;
      for (const one of listeners) if (one.topic === id.tags[0][1]) one.socket.send(JSON.stringify(['EVENT', one.id, id]));
    });
    socket.onClose(() => listeners.forEach((one) => one.socket === socket && listeners.delete(one)));
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(name + ': ' + e.message));
  for (const [script, arg] of [[wallClock], [peersKept], ...scripts]) await page.addInitScript(script, arg);
  return page;
}
const newComputer = (options = {}, ...more) => device('computer', { viewport: { width: 1280, height: 800 } }, [computer, options], ...more);
const newPhone = (...more) =>
  device('phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, ...(more.length ? more : [[phoneCamera]]));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
// waitForFunction doesn't wait for a test that is async: it takes the promise for a yes
const comes = async (page, test, arg, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(50)) {
    if (await page.evaluate(test, arg).catch(() => false)) return true;
  }
  return false;
};
const status = (page) => page.textContent('#controls [data-status]');
const says = (page, text, timeout) =>
  comes(page, (t) => document.querySelector('#controls [data-status]').textContent.includes(t), text, timeout);
// What the browser keeps: the recordings' details, oldest first, and the names, kinds and sizes of the files
const stored = (page) =>
  page.evaluate(async () => {
    const db = await new Promise((ok) => (indexedDB.open('singalong').onsuccess = (e) => ok(e.target.result)));
    if (!db.objectStoreNames.length) return { takes: [], files: [] };
    const stores = db.transaction(['files', 'takes']); // one look at everything, while the app may be tidying up
    const all = (store, what) => new Promise((ok) => (stores.objectStore(store)[what]().onsuccess = (e) => ok(e.target.result)));
    const found = await Promise.all([all('files', 'getAllKeys'), all('files', 'getAll'), all('takes', 'getAll')]);
    db.close();
    const [names, values, takes] = found;
    const whole = names.map((key, i) => [key, values[i]]).filter(([key]) => !Array.isArray(key)); // not the parts of a running recording
    return {
      takes: takes.filter((t) => !t.deleted).sort((a, b) => a.made - b.made),
      files: whole.map(([key, { type, size }]) => ({ key, type, size })),
    };
  });

/* ---------- Picture against voice ---------- */
const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
// Reads a downloaded file as a player would: { duration, wide, high, late, ... }. late: how many milliseconds the voice comes
// after the picture of its moment (minus: before). Eight pictures are looked at, spread: between the most and the least
async function measure(page, bytes) {
  const path = '/file' + files.size;
  files.set(path, bytes);
  const ruler = await device('ruler', {});
  await ruler.goto(HOME + '/empty');
  const seen = await ruler.evaluate(async (path) => {
    const blob = await (await fetch(path)).blob();
    const video = Object.assign(document.createElement('video'), { muted: true, src: URL.createObjectURL(blob) });
    await new Promise((ok, no) => {
      video.onloadeddata = ok;
      video.onerror = () => no(Error('the file does not play: ' + video.error.message));
    });
    if (video.duration === Infinity) {
      video.currentTime = 1e9;
      await new Promise((ok) => (video.onseeked = ok));
    }
    const { duration, videoWidth: wide, videoHeight: high } = video;
    const pictures = []; // the clock minus the place in the file
    const readings = []; // [the place asked for, the place shown, the clock in the picture]
    for (let i = 0; i < 8; i++) {
      video.currentTime = duration * (0.06 + i * 0.12);
      const mediaTime = await new Promise((ok) => {
        video.requestVideoFrameCallback((_, about) => ok(about.mediaTime));
        setTimeout(ok, 3000); // now and then Chromium shows a picture without telling
      });
      const at = mediaTime >= 0 && readWall(video, wide, high);
      readings.push([video.currentTime, mediaTime, at]);
      if (at) pictures.push(at - mediaTime * 1000);
    }
    const sound = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await blob.arrayBuffer()).catch(() => null);
    const pcm = sound?.getChannelData(0) || [];
    const loudest = pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const clicks = [];
    for (let i = 0; i < pcm.length; i++)
      if (Math.abs(pcm[i]) > loudest * 0.25) {
        clicks.push((i / 48000) * 1000);
        i += 48000 * 0.3;
      }
    return { duration, wide, high, readings, pictures, clicks, loudest, length: sound?.duration };
  }, path);
  await ruler.context().close();
  const { pictures, clicks, ...about } = seen;
  const shown = middle(pictures);
  // Which clicks they are: the distances between them tell. If two places fit equally well, the nearer one counts
  const { heard, sound } = await page.evaluate(() => ({ heard: window.heardAt, sound: window.soundClock }));
  const during = sound.filter(([at]) => at > shown - 500 && at < shown + about.duration * 1000).map(([, ahead]) => ahead);
  const stumbles = Math.max(...during) - Math.min(...during);
  const all = clicks.flatMap((click) => heard.map((at) => shown + click - at)).sort((a, b) => Math.abs(a) - Math.abs(b));
  let lates = [];
  for (const one of all) {
    const fits = all.filter((late) => Math.abs(late - one) < 30 + stumbles);
    if (fits.length > lates.length) lates = fits;
  }
  return {
    ...about,
    pictures: pictures.length,
    clicks: clicks.length,
    lates: lates.map(Math.round),
    late: middle(lates),
    stumbles,
    spread: Math.max(...pictures) - Math.min(...pictures),
  };
}

/* ---------- Together ---------- */
async function openComputer(options, ...more) {
  const pc = await newComputer(options, ...more);
  await pc.goto(APP + '#song=longSongAAA');
  await comes(pc, () => document.body.dataset.view === 'sing' && !document.getElementById('rec').disabled);
  return pc;
}
const codeOf = (pc) => pc.evaluate(() => sessionStorage.getItem('camera'));
async function openPhone(secret, ...more) {
  const phone = await newPhone(...more);
  await phone.goto(APP + '#camera=' + secret);
  await comes(phone, () => document.body.dataset.view === 'camera');
  return phone;
}
const lensOpen = (page) => comes(page, () => document.getElementById('lens').videoWidth > 0);
const liveShows = (page) => comes(page, () => !camView.hidden && camView.videoWidth > 0 && camView.currentTime > 0);
const goOn = (pc) => pc.evaluate(() => camDlg.open && camGo.click());
// A computer without a camera, and a phone that films for it
async function pair(pcScripts = [], phoneScripts = []) {
  const pc = await openComputer({}, ...pcScripts);
  await pc.selectOption('#cam', 'phone');
  await comes(pc, () => document.querySelector('#cameraCode svg'));
  const phone = await openPhone(await codeOf(pc), ...phoneScripts);
  await phone.tap('#lensOn');
  if (!((await lensOpen(phone)) && (await liveShows(pc)))) check('they find each other', false, [await status(pc), await tells(phone)]);
  await goOn(pc);
  return [pc, phone];
}
const tells = (phone) => phone.textContent('#v-camera [data-status]');
const phoneSays = (page, text, timeout) =>
  comes(page, (t) => document.querySelector('#v-camera [data-status]').textContent.includes(t), text, timeout);
async function record(pc, phone, seconds) {
  await pc.click('#rec');
  const both = (await says(pc, 'Recording, 0:0')) && (await phoneSays(phone, 'Filming'));
  if (!both) check('the phone films', false, [await status(pc), await tells(phone)]);
  await says(pc, 'Recording, 0:0' + seconds);
}
// The newest recording and its video, once that has come
async function filmed(pc, enough = () => true, timeout = 15000) {
  const until = Date.now() + timeout;
  for (;;) {
    const open = await pc.evaluate(async () => {
      const { state } = await import('./base.js?v=' + document.querySelector('[name=singalong-version]').content);
      return document.getElementById('film').readyState > 1 && state.take?.id;
    });
    const { takes, files } = await stored(pc);
    const take = takes.at(-1);
    const file = files.find((f) => f.key === 'video:' + take?.id);
    const has = !!take && open === take.id && file?.size === take.video?.size && enough(take);
    if (has || Date.now() > until) return { has, take, takes, files, file };
    await sleep(100);
  }
}
async function download(pc) {
  const [file] = await Promise.all([pc.waitForEvent('download'), pc.click('#dl')]);
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}
const close = (...pages) => Promise.all(pages.map((page) => page.context().close()));

/* ---------- What is tried ---------- */
const LIMIT = 50; // milliseconds: more than a picture and a half
const ms = (n) => Math.round(n) + ' ms';
async function inStep(name, pc) {
  const { bytes } = await download(pc);
  const seen = await measure(pc, bytes);
  const late = `the voice comes ${ms(seen.late)} after its picture`;
  check(`${name}: the file has pictures and voice`, seen.pictures > 5 && seen.lates.length > 1, seen);
  // Many tests at once can make the sound of the whole machine stumble. Then the test's own clicks come late, and nothing can be measured
  if (seen.stumbles > 25) console.log(`     ${name}: not measured, this machine's sound stumbled by ${ms(seen.stumbles)} (${late})`);
  else {
    const good = Math.abs(seen.late) <= LIMIT + seen.stumbles && seen.spread < LIMIT;
    check(`${name}: ${late}`, good, seen);
    if (!good) await keepEvidence(pc, bytes);
  }
  return seen;
}
// A file that fails is kept, with the phone's own film, and read a second time: is it the file, or the reading?
async function keepEvidence(pc, bytes) {
  const film = await pc.evaluate(async () => {
    const blob = await (await fetch(document.getElementById('film').src)).blob();
    return new Promise((ok) => Object.assign(new FileReader(), { onload: (e) => ok(e.target.result) }).readAsDataURL(blob));
  });
  const folder = await mkdtemp(join(tmpdir(), 'phone-as-camera-'));
  await writeFile(join(folder, 'download.mp4'), bytes);
  await writeFile(join(folder, 'film.mp4'), Buffer.from(film.split(',')[1], 'base64'));
  const parts = await pc.evaluate(
    async () => (await import('./base.js?v=' + document.querySelector('[name=singalong-version]').content)).state.take.video.parts,
  );
  console.log(`     its parts: ${JSON.stringify(parts)}, the machine runs for ${Math.round(uptime())} s`);
  console.log(`     both files are in ${folder}. Read again: ${JSON.stringify(await measure(pc, bytes))}`);
}

// From the switch to two finished songs
async function twoSongs() {
  const pc = await openComputer({});
  await pc.selectOption('#cam', 'own');
  check(
    'without a camera, "Webcam" shows the code at once',
    await comes(pc, () => camDlg.open && document.querySelector('#cameraCode svg')),
  );
  check('and no error', !(await pc.locator('.warn:visible').count()) && (await pc.isHidden('#toast')), await status(pc));
  const phone = await openPhone(await codeOf(pc));
  check('the phone asks for its camera only', (await phone.locator('button:visible').allTextContents()).includes('Allow the camera'));
  await phone.tap('#lensOn');
  check('after one tap it shows what it sees', await lensOpen(phone), await tells(phone));
  check('so does the computer, large in the same window', (await liveShows(pc)) && (await pc.isVisible('#camLive')), await status(pc));
  const ago = await pc.evaluate(async () => {
    const all = [];
    while (all.length < 9) {
      await new Promise((ok) => setTimeout(ok, 100));
      all.push(wall() - readWall(camLive, camLive.videoWidth, camLive.videoHeight));
    }
    return all.sort((a, b) => a - b)[4];
  });
  check(`that picture is live (${ms(ago)} old)`, ago < 500, ago);
  await phone.tap('#lensTurn');
  check('turned on the phone, it turns here too', await comes(pc, () => !camLive.classList.contains('mirror')));
  await phone.tap('#lensTurn');
  check('and back', await comes(pc, () => camLive.classList.contains('mirror') && camLive.videoWidth > 0));
  await pc.click('#camGo');
  check('and it stays on Sing', await pc.isVisible('#camView'));

  await record(pc, phone, 5);
  await pc.click('#rec');
  const one = await filmed(pc);
  check('after Stop, Edit has the video of the phone', one.has && one.take.video.alone && one.files.length === 1, [await status(pc), one]);
  check('and no line about waiting is left', !(await status(pc)).includes('video'), await status(pc));
  const { name, bytes } = await download(pc);
  check(
    `"Download video" gives a file for every phone (${name})`,
    name === 'A Long Song (video).mp4' && bytes.length > one.file.size,
    name,
  );
  const seen = await inStep('in that file', pc);
  check(
    'it is as long as the recording, and upright',
    Math.abs(seen.length - one.take.length) < 0.5 && Math.abs(seen.duration - one.take.length) < 0.8 && seen.high > seen.wide,
    [seen, one.take.length],
  );
  await pc.click('#listen');
  const early = await pc.evaluate(async () => {
    const { content } = document.querySelector('[name=singalong-version]');
    const [{ clock }, { state }] = await Promise.all(['player', 'base'].map((name) => import(`./${name}.js?v=${content}`)));
    const { pictureAt } = await import('./video.js?v=' + content);
    const film = document.getElementById('film');
    const all = [];
    let on = true;
    setTimeout(() => (on = false), 4000); // a slow machine shows fewer pictures, and after the film's end there are no more
    while (on && all.length < 60) {
      const [time, picture] = await new Promise((ok) => {
        film.requestVideoFrameCallback((...two) => ok(two));
        setTimeout(ok, 1000, []);
      });
      if (!picture) continue;
      const { expectedDisplayTime, mediaTime } = picture;
      const due = clock.at(expectedDisplayTime / 1000) - state.take.start;
      if (clock.running && time) all.push((mediaTime - pictureAt(state.take.video.parts, due).at) * 1000);
    }
    return all.slice(all.length >> 1);
  });
  check(`on Edit it plays in step with the song (${ms(middle(early))} early)`, Math.abs(middle(early)) <= 80, early);

  await pc.click('#again');
  await phone.evaluate(() => (window.oddTimes = true));
  const turns = await phone.isVisible('#lensTurn');
  await phone.tap('#lensWords');
  check(
    'the phone can show only the lyrics, without its picture or a text',
    (await phone.isVisible('#lines button')) &&
      (await phone.isHidden('#v-camera [data-status]')) &&
      (await phone.locator('#lens').boundingBox()).width < 2,
  );
  check('and without the button for the other camera', turns && (await phone.isHidden('#lensTurn')));
  await record(pc, phone, 5);
  const line = (page) => page.evaluate(() => document.querySelector('#lines .cur')?.textContent);
  let both = [];
  for (let i = 0; i < 5 && !(both[0] && both[0] === both[1]); i++) {
    if (i) await sleep(200); // they go to the next line up to 0.02 s apart
    both = await Promise.all([line(pc), line(phone)]);
  }
  check('while it films, it stands at the same line as the computer', both[0] && both[0] === both[1], both);
  await pc.click('#rec');
  const two = await filmed(pc);
  check('a second song needs no new scan and gets its own video', two.has && two.files.length === 2 && two.take.id !== one.take.id, two);
  await inStep('the second song', pc);
  check('the phone was never asked for a microphone', !(await phone.evaluate(() => window.asked)).includes('microphone'));
  const left = await stored(phone);
  check('and keeps nothing', !left.takes.length && !left.files.length, left);
  await phone.tap('#lensWords');
  check('and back to the camera', (await phone.locator('#lens').boundingBox()).width > 100 && (await phone.isHidden('#v-sing')));
  check('there it can be turned again', await phone.isVisible('#lensTurn'));
  await close(pc, phone);
}

// The connection breaks in the middle of a song, and in the next one the phone's page is hidden
async function trouble() {
  const [pc, phone] = await pair();
  await record(pc, phone, 3);
  await pc.evaluate(() => window.peers.at(-1).close());
  check('the connection breaks: the phone says that it still films', await phoneSays(phone, 'still films'), await tells(phone));
  check('then it is back', await phoneSays(phone, 'Filming.', 30000), await tells(phone));
  await comes(pc, () => /Recording, 0:(0[7-9]|[1-5])/.test(document.querySelector('#controls [data-status]').textContent)); // enough clicks
  await pc.click('#rec');
  const { has, take } = await filmed(pc);
  check('the video arrives', has, take);
  const seen = await inStep('after the break', pc);
  check('nothing is missing in it', seen.duration > take.length - 0.3, [seen.duration, take.length]);

  await pc.click('#again');
  await record(pc, phone, 3);
  await phone.evaluate(() => window.hide(true));
  check(
    'another app on the phone: the computer says it, and the voice goes on',
    (await comes(pc, () => toast.textContent.includes("phone's camera stopped"))) && (await status(pc)).startsWith('Recording'),
    await status(pc),
  );
  await phone.evaluate(() => window.hide(false));
  check('the phone is back: its camera opens by itself', (await lensOpen(phone)) && (await liveShows(pc)), await tells(phone));
  await says(pc, 'Recording, 0:06');
  await pc.click('#rec');
  const short = await filmed(pc);
  check('what it filmed until then is kept', short.has && short.take.length > 4.5, short);
  await inStep('the short video', pc);
  await close(pc, phone);
}

// A computer that has a camera films as always, and can let a phone do it
async function ownCamera() {
  const pc = await openComputer({ camera: true });
  await pc.selectOption('#cam', 'own');
  check('a computer with a camera shows its own picture', await comes(pc, () => camView.videoWidth > 0 && !camView.hidden));
  check('and no code', !(await pc.evaluate(() => camDlg.open)));
  await pc.click('#rec');
  await says(pc, 'Recording, 0:03');
  await pc.click('#rec');
  const { has, take } = await filmed(pc);
  check('it films as before, with sound', has && !take.video.alone, take);
  await pc.click('#again');
  await comes(pc, () => camView.videoWidth > 0);
  await pc.evaluate(() => (window.own = camView.srcObject.getTracks()[0]));
  await pc.selectOption('#cam', 'phone');
  check('the other choice shows the code', await comes(pc, () => camDlg.open && document.querySelector('#cameraCode svg')));
  const phone = await openPhone(await codeOf(pc));
  await phone.tap('#lensOn');
  check(
    'then the phone films, and the own camera is closed',
    (await liveShows(pc)) && (await pc.evaluate(() => window.own.readyState === 'ended')),
    await status(pc),
  );
  await goOn(pc);
  await record(pc, phone, 10); // the first pictures arrive after 7 s: a piece is about 3 s long, and one always waits on the phone
  await close(phone);
  await pc.click('#rec');
  await pc.click('#tab-sing');
  await pc.selectOption('#cam', '');
  await pc.click('#tab-edit');
  const rest = await filmed(pc, undefined, 40000);
  check('the phone goes while its video comes, and "No video" is chosen: what came is kept', rest.has && rest.take.video.alone, rest);
  await close(pc);
}

// The phone's microphone is chosen on a computer that has a webcam and a microphone itself. The phone hears half as loud: so the voices can be told apart
async function phoneVoice() {
  const pc = await openComputer({ camera: true });
  await pc.selectOption('#cam', 'phone');
  const phone = await openPhone(await codeOf(pc), [computer, { loud: 0.5 }], [phoneCamera]);
  check('"Phone" is no microphone yet', !(await pc.locator('#mic option[value=phone]').count()));
  await phone.tap('#lensOn');
  await liveShows(pc);
  await goOn(pc);
  await pc.click('#micBtn');
  check('now it is', await comes(pc, () => document.querySelector('#mic option[value=phone]')));
  check('the phone was not asked for its microphone', !(await phone.evaluate(() => window.asked)).includes('microphone'));
  await pc.selectOption('#mic', 'phone');
  check('chosen, the window says how it works', (await pc.textContent('#micMsg')).startsWith('The phone records your voice.'));
  await pc.click('#micDlg form button');
  check('the phone opens it', await comes(phone, () => window.asked.includes('microphone') && lensMic.hidden), await tells(phone));
  await comes(pc, () => !document.querySelector('.warn[role=status]'));

  await record(pc, phone, 6);
  await pc.click('#rec');
  const one = await filmed(pc, (take) => take.length > 5);
  check('one song is one recording with one video', one.has && one.takes.length === 1 && one.files.length === 1, one);
  const settled = () =>
    comes(pc, async () => !(await import('./camera.js?v=' + document.querySelector('[name=singalong-version]').content)).fetching());
  check('the voice of the phone comes too', await settled(), await status(pc));
  await sleep(500);
  const heard = await inStep("with the phone's voice", pc);
  check('it is the voice of the phone', heard.loudest > 0.3 && heard.loudest < 0.6, heard.loudest);
  check('and nothing says that it is missing', !(await pc.textContent('#toast')).includes('microphone'), await pc.textContent('#toast'));
  check('it is as long as the recording', Math.abs(heard.length - one.take.length) < 1, [heard.length, one.take.length]);

  await pc.click('#again');
  await phone.evaluate(() => (window.ear.gain.value = 0));
  await record(pc, phone, 4);
  await pc.click('#rec');
  check('a phone that hears nothing: the page says it', await comes(pc, () => toast.textContent.startsWith('The phone heard nothing')));
  await filmed(pc);
  const own = await inStep("then with the computer's voice", pc);
  check('and the voice of the computer stays', own.loudest > 0.75, own.loudest);
  check(
    'the browser asked for the microphone once',
    (await phone.evaluate(() => window.asked)).filter((x) => x === 'microphone').length === 1,
  );
  await pc.click('#tab-sing');
  await pc.selectOption('#cam', '');
  check(
    'without the phone, the own microphone is chosen again',
    await comes(pc, () => mic.value === '' && !document.querySelector('#mic option[value=phone]')),
  );
  await close(pc, phone);
}

// A computer without a microphone: the voice of the phone is the only one
async function onlyThePhoneHears() {
  const pc = await openComputer({ deaf: true });
  await pc.selectOption('#cam', 'phone');
  const phone = await openPhone(await codeOf(pc), [computer, { loud: 0.5 }], [phoneCamera]);
  await phone.tap('#lensOn');
  await liveShows(pc);
  await goOn(pc);
  await pc.click('#rec');
  check('its own microphone is chosen: the page says that there is none', await says(pc, 'No microphone found'), await status(pc));
  await pc.click('#micBtn');
  await pc.selectOption('#mic', 'phone');
  await pc.click('#micDlg form button');
  await comes(phone, () => window.asked.includes('microphone') && lensMic.hidden);
  await says(pc, 'Phone connected');
  await record(pc, phone, 6);
  check('without a microphone, Record starts', await pc.evaluate(() => document.body.classList.contains('recording')), await status(pc));
  await pc.click('#rec');
  await filmed(pc, (take) => take.length > 5);
  await comes(pc, async () => !(await import('./camera.js?v=' + document.querySelector('[name=singalong-version]').content)).fetching());
  await sleep(500);
  // The check looks up when each click was heard. Here only the phone knows
  await pc.evaluate((clicks) => (window.heardAt = clicks), await phone.evaluate(() => window.heardAt));
  const heard = await inStep('only the phone hears', pc);
  check('the voice is there', heard.loudest > 0.3, heard.loudest);
  check('and nothing complains', !/silent|heard/.test((await pc.textContent('#toast')) + (await status(pc))), await status(pc));
  check('after a song, the phone says nothing more', (await tells(phone)) === '', await tells(phone));

  await pc.click('#again');
  await phone.evaluate(() => (window.ear.gain.value = 0));
  await record(pc, phone, 2);
  await phone.evaluate(() => (lensMic.hidden = false)); // as if it was lost during the song
  check('while it films, the phone does not ask for the microphone', await phone.isHidden('#lensMic'));
  await pc.click('#rec');
  check('nobody heard anything: the page says it', await comes(pc, () => toast.textContent.includes('This recording is silent')));
  await close(pc, phone);
}

// One after the other: the more runs at once, the less steady is the sound that is measured
for (const part of [twoSongs, trouble, ownCamera, phoneVoice, onlyThePhoneHears])
  // A page that never answers must not hold up everything: it is a failure, and this file says where
  await Promise.race([part(), sleep(180000).then(() => Promise.reject(Error('it hangs')))]).catch((e) =>
    check(`${part.name} runs to its end`, false, e.message.slice(0, 500)),
  );
check('no errors in the pages', !errors.length, errors);
await browser.close();
server.close();
console.log(failed ? `${failed} failed` : `All ${checks} passed`);
process.exit(failed ? 1 : 0);
