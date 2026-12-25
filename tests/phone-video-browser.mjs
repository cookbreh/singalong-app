// Tries the phone as the camera in a real browser: in a duet, the phone films its singer and sends the video after the voice.
// Stand-ins take the place of YouTube (youtube-stand-in.js) and of the public relays; cameras and microphones are the browser's
// fake ones. It needs no internet. Run it from the repository's folder: node tests/phone-video-browser.mjs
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
const { WORDS } = await import('../app/video.js');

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
const listeners = new Set(); // { socket, id, topic }
// before: runs in the page before the app
async function device(name, options, before = () => {}) {
  const context = await browser.newContext({ acceptDownloads: true, ...options });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/iframe_api') return route.fulfill({ contentType: 'text/javascript', body: YOUTUBE });
    if (url.pathname === '/oembed') return route.fulfill({ json: { title: 'A Long Song', author_name: 'A Singer' } });
    if (url.hostname === 'lrclib.net') return route.fulfill({ status: 404, json: {} });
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
  await page.addInitScript(before);
  return page;
}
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
// The phone's recording on the computer, once it has a saved video
const phoneTake = async (page) => {
  await comes(page, async () => {
    const { loadTakes } = await import('./storage.js?v=41');
    return (await loadTakes()).some((t) => t.sameRoom && !t.deleted && t.video);
  });
  const { takes, files } = await stored(page);
  const take = takes.findLast((t) => t.sameRoom);
  return { take, file: files.find((f) => f.key === 'video:' + take?.id), takes, files };
};
// How many seconds the video's own sound lies beside the voice of its recording, with the place the details give.
// The fake microphone beeps once a second, so only less than half a second can be told
const soundBeside = (page, id) =>
  page.evaluate(async (id) => {
    const { loadVideo } = await import('./video.js?v=41');
    const { loadSound, loadTakes } = await import('./storage.js?v=41');
    const take = (await loadTakes()).find((t) => t.id === id);
    const voice = await loadSound(id);
    const sr = take.sr;
    const sound = (await new OfflineAudioContext(1, 1, sr).decodeAudioData(await (await loadVideo(take)).arrayBuffer())).getChannelData(0);
    const between = Math.round(take.video.parts[0].ahead * sr); // sound[i] belongs to voice[i + between]
    let best = 0;
    let top = 0;
    for (let late = -0.3 * sr; late <= 0.3 * sr; late += 8) {
      let sum = 0;
      for (let i = sr; i < 3 * sr; i += 5) sum += sound[i] * (voice[i + between - late] || 0);
      if (sum > top) [top, best] = [sum, late];
    }
    return best / sr;
  }, id);
// Watches every picture #film shows for some seconds: how far it is from the place the song's clock wants (seconds, + is early)
const watch = (page, seconds) =>
  page.evaluate(async (seconds) => {
    const { clock } = await import('./player.js?v=41');
    const { state } = await import('./base.js?v=41');
    const { pictureAt } = await import('./video.js?v=41');
    const take = state.voices.find((t) => t.sameRoom);
    const f = document.getElementById('film');
    const off = [];
    let on = true;
    const step = (_, picture) => {
      const due = clock.at(picture.expectedDisplayTime / 1000) - take.start - (take.fx?.shift || 0) / 1000;
      if (clock.running) off.push(picture.mediaTime - pictureAt(take.video.parts, due).at);
      if (on) f.requestVideoFrameCallback(step);
    };
    f.requestVideoFrameCallback(step);
    await new Promise((ok) => setTimeout(ok, seconds * 1000));
    on = false;
    return off;
  }, seconds);
const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

// A computer with a song open and a phone that has joined its duet
async function pair({ pcBefore, phoneBefore } = {}) {
  const pc = await device('computer', { viewport: { width: 1280, height: 800 } }, pcBefore);
  const phone = await device('phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, phoneBefore);
  await pc.goto(APP + '#song=longSongAAA');
  await comes(pc, () => document.body.dataset.view === 'sing' && !document.getElementById('rec').disabled);
  await pc.click('#moreBtn');
  await pc.click('#duetBtn');
  await comes(pc, () => document.querySelector('#duetCode svg'));
  const secret = await pc.evaluate(() => sessionStorage.getItem('duet'));
  await phone.goto(APP + '#duet=' + secret);
  await says(phone, 'press Join');
  await phone.tap('#join');
  if (!((await says(phone, 'Ready.')) && (await pc.isVisible('#duetDlg .on')))) check('they find each other', false, await status(phone));
  await pc.click('#duetGo');
  return [pc, phone];
}
async function record(pc, phone, seconds) {
  await pc.click('#rec');
  const began = (await says(pc, 'Recording both voices')) && (await says(phone, 'Recording, 0:0'));
  if (!began) check('both record', false, [await status(pc), await status(phone)]);
  await sleep(seconds * 1000);
  await pc.click('#rec');
}
const close = (...pages) => Promise.all(pages.map((page) => page.context().close()));
const camera = '#cam';

try {
  /* ---------- The phone films, and the computer gets voice and video ---------- */
  {
    const [pc, phone] = await pair();
    check('the phone has the switch, and it is off', (await phone.isVisible(camera)) && !(await phone.inputValue('#cam')));
    await phone.selectOption(camera, 'own');
    check(
      'switched on, the phone shows what its camera sees',
      (await comes(phone, () => document.getElementById('camView').videoWidth > 0)) && (await phone.isVisible('#camView')),
    );
    check('and reminds of the headphones', await says(phone, WORDS.on), await status(phone));
    await phone.selectOption(camera, '');
    check(
      'switched off, its usual line is back and the camera is closed',
      (await says(phone, 'Ready.')) && (await phone.isHidden('#camView')),
    );
    // Only one films, and both devices say which one
    const chosen = (page, value) => comes(page, (value) => cam.value === value && camView.hidden === !value, value);
    await pc.selectOption(camera, 'own');
    await comes(pc, () => camView.videoWidth > 0);
    await phone.selectOption(camera, 'own');
    check('the phone films: the webcam goes off', await chosen(pc, 'duet'), await pc.inputValue(camera));
    check('and the computer says it', (await pc.textContent('#toast')).includes('the webcam is off'), await pc.textContent('#toast'));
    await pc.selectOption(camera, 'own');
    check('the webcam films: the camera of the phone goes off', await chosen(phone, ''), await phone.inputValue(camera));
    check('and the phone says it', await says(phone, 'The computer switched this camera off.'), await status(phone));
    check('the webcam stays on', (await comes(pc, () => camView.videoWidth > 0)) && (await pc.inputValue(camera)) === 'own');
    await pc.selectOption(camera, 'duet');
    check('chosen on the computer, the phone films', (await chosen(phone, 'own')) && (await chosen(pc, 'duet')));
    await comes(phone, () => document.getElementById('camView').videoWidth > 0);
    check('the computer shows it live', (await comes(pc, () => camView.videoWidth > 0)) && (await pc.isVisible('#camView')));
    await record(pc, phone, 6);
    check('the voice arrives', await says(pc, 'Both voices play'), await status(pc));
    const { take, file, takes, files } = await phoneTake(pc);
    check('the video arrives and belongs to the recording of the phone', !!take?.video && !!file, { takes, files });
    check(
      'the computer knows its kind, its size and its place',
      /^video\/(mp4|webm)/.test(file?.type) && file.type === take.video.type,
      file,
    );
    check(
      'with its size and its place in the recording',
      take.video.size === file.size && take.video.parts.length === 1 && Math.abs(take.video.parts[0].ahead) < 1.5,
      take.video,
    );
    check("the computer's own recording has no video", takes.length === 2 && !takes[0].video && files.length === 1, files);
    const beside = await soundBeside(pc, take.id);
    check(`the phone's picture lies on the phone's voice (${Math.round(beside * 1000)} ms beside it)`, Math.abs(beside) <= 0.08, beside);
    check('the phone says so', await says(phone, 'Your voice and your video are on the computer'), await status(phone));
    await sleep(300);
    const left = await stored(phone);
    check('and keeps nothing', !left.takes.length && !left.files.length, left);

    check('Edit shows the video by itself', (await pc.isVisible('#film')) && (await pc.locator('#dl').textContent()) === 'Download video');
    check('and no line about waiting is left', !(await status(pc)).includes('video'), await status(pc));
    await comes(pc, () => document.getElementById('film').duration < 1e6);
    await pc.click('#listen');
    await sleep(1500);
    const off = await watch(pc, 2.5);
    const usual = middle(off);
    check(`it plays in step with the song (${Math.round(usual * 1000)} ms early, ${off.length} pictures)`, Math.abs(usual) <= 0.08, off);
    await pc.click('#listen');
    const [download] = await Promise.all([pc.waitForEvent('download'), pc.click('#dl')]);
    const bytes = await readFile(await download.path());
    const name = download.suggestedFilename();
    check(
      `"Download video" gives the phone's file (${name})`,
      /^A Long Song \(video\)\.(webm|mp4)$/.test(name) && bytes.length === file.size,
    );
    await close(pc, phone);
  }

  /* ---------- The connection breaks in the middle of the video ---------- */
  {
    // The phone reads its file slowly, so there is a middle. The computer's connections are kept, to cut one
    const [pc, phone] = await pair({
      pcBefore: () => {
        window.peers = [];
        window.RTCPeerConnection = class extends RTCPeerConnection {
          constructor(...all) {
            super(...all);
            window.peers.push(this);
          }
        };
      },
      phoneBefore: () => {
        const read = Blob.prototype.arrayBuffer;
        Blob.prototype.arrayBuffer = async function () {
          if (this.size === 16384) await new Promise((ok) => setTimeout(ok, 250));
          return read.call(this);
        };
      },
    });
    await phone.selectOption(camera, 'own');
    await comes(phone, () => document.getElementById('camView').videoWidth > 0);
    await record(pc, phone, 4);
    const halfway = await comes(phone, () =>
      /Sending the video… [2-7]0%/.test(document.querySelector('#controls [data-status]').textContent),
    );
    check('the phone says how far the video is', halfway, await status(phone));
    check('and the computer that it comes', (await status(pc)) === 'The phone is sending its video…', await status(pc));
    const cut = await status(phone);
    await pc.evaluate(() => window.peers.at(-1).close());
    check(`cut at "${cut}": the phone notices`, await says(phone, 'The connection broke'), await status(phone));
    check('then it sends the rest', await says(phone, 'Your voice and your video are on the computer', 40000), await status(phone));
    const { take, file } = await phoneTake(pc);
    check('and the video arrives whole', !!file && file.size === take.video.size && file.size > 50000, file);
    check('the line about waiting is gone', (await status(pc)).startsWith('Both voices play'), await status(pc));
    const beside = await soundBeside(pc, take.id); // it also shows that the file can be read
    check(`and it lies on the voice (${Math.round(beside * 1000)} ms beside it)`, Math.abs(beside) <= 0.08, beside);
    await sleep(300);
    check('the phone keeps nothing', !(await stored(phone)).takes.length);
    await close(pc, phone);
  }

  /* ---------- The phone's camera is refused, and the computer films ---------- */
  {
    const [pc, phone] = await pair({
      phoneBefore: () => {
        const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = (wanted) =>
          wanted.video ? Promise.reject(new DOMException('refused', 'NotAllowedError')) : real(wanted);
      },
    });
    await phone.selectOption(camera, 'own');
    check('a refused camera: the phone says why', await says(phone, WORDS.blocked), await status(phone));
    check('and the switch is off again', !(await phone.inputValue('#cam')));
    await phone.tap('#tab-song');
    await phone.tap('#tab-sing');
    check('the reason stays when the page changes', (await status(phone)) === WORDS.blocked, await status(phone));
    await pc.selectOption('#cam', 'own');
    await comes(pc, () => document.getElementById('camView').videoWidth > 0);
    await record(pc, phone, 3);
    check('the voice arrives as always', await says(pc, 'Both voices play'), await status(pc));
    check('the phone says that its voice is there', await says(phone, 'Your voice is on the computer. Listen to it there.'));
    await comes(pc, async () => (await (await import('./storage.js?v=41')).loadTakes()).some((t) => t.video));
    const { takes, files } = await stored(pc);
    check(
      "only the computer's recording has a video",
      takes.length === 2 && !!takes[0].video && !takes[1].video && files.length === 1,
      files,
    );
    check('and Edit shows that one', await pc.isVisible('#film'));
    await close(pc, phone);
  }
  check('no errors in the pages', !errors.length, errors);
} catch (e) {
  check('the test runs to its end', false, e.message);
}
await browser.close();
server.close();
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
