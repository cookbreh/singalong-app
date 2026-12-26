// Tries the video of the singers in a real browser: the camera and the microphone are the browser's own fake ones, and
// youtube-stand-in.js stands in for YouTube's player. It needs no internet. Run it from the repository's folder:
// node tests/video-browser.mjs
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
    if (url.href.startsWith('https://www.youtube.com/oembed'))
      return json(route, 200, { title: 'A Long Song (Official Video)', author_name: 'A Singer' });
    if (url.hostname === 'lrclib.net') return json(route, 404); // no lyrics
    if (url.hostname === 'i.ytimg.com')
      // the small pictures of the songs
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) return route.fulfill({ contentType: 'text/css', body: '' });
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
  console.log(
    `${ok ? 'ok  ' : 'FAIL'} ${name}${details && !ok ? ': ' + (typeof details === 'string' ? details : JSON.stringify(details)) : ''}`,
  );
}
// True when `test` (run in the page) becomes true in time
const comes = (page, test, arg, timeout = 8000) =>
  page.waitForFunction(test, arg, { timeout, polling: 50 }).then(
    () => true,
    () => false,
  );
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const status = (page) => page.locator('#controls [data-status]').textContent();
const view = (page, name) => comes(page, (v) => document.body.dataset.view === v, name);

/* ---------- Helpers, run in the page ---------- */
// What the browser keeps: the recordings' details and the names and sizes of the files
const stored = (page) =>
  page.evaluate(async () => {
    const db = await new Promise((ok) => (indexedDB.open('singalong').onsuccess = (e) => ok(e.target.result)));
    const stores = db.transaction(['files', 'takes']); // one look at everything, while the app may be tidying up
    const all = (store, what) => new Promise((ok) => (stores.objectStore(store)[what]().onsuccess = (e) => ok(e.target.result)));
    const found = await Promise.all([all('files', 'getAllKeys'), all('files', 'getAll'), all('takes', 'getAll')]);
    db.close();
    const [names, values, takes] = found;
    const whole = names.map((key, i) => [key, values[i]]).filter(([key]) => !Array.isArray(key)); // not the parts of a running recording
    return { takes: takes.filter((t) => !t.deleted), files: whole.map(([key, { type, size }]) => ({ key, type, size })) };
  });
// #film now: where it is and where the song's clock wants it (seconds of the video)
const film = (page) =>
  page.evaluate(async () => {
    const { clock } = await import('./player.js?v=47');
    const { state } = await import('./base.js?v=47');
    const f = document.getElementById('film');
    const take = state.take;
    const { pictureAt } = await import('./video.js?v=47');
    const due = take?.video ? pictureAt(take.video.parts, clock.time() - take.start - (take.fx?.shift || 0) / 1000).at : null;
    const shown = getComputedStyle(f).display !== 'none';
    return {
      hidden: f.hidden,
      shown,
      empty: !f.getAttribute('src') && f.readyState === 0,
      paused: f.paused,
      muted: f.muted,
      controls: f.controls,
      at: f.currentTime,
      due,
      length: f.duration,
      width: f.videoWidth,
    };
  });
// True when #film is hidden and holds no video any more
const gone = (page) =>
  comes(page, () => {
    const f = document.getElementById('film');
    return f.hidden && !f.getAttribute('src') && f.readyState === 0;
  });
// Watches every picture #film shows for some seconds: how far it is from the place the song's clock wants (seconds, + is early)
const watch = (page, seconds) =>
  page.evaluate(async (seconds) => {
    const { clock } = await import('./player.js?v=47');
    const { state } = await import('./base.js?v=47');
    const { pictureAt } = await import('./video.js?v=47');
    const f = document.getElementById('film');
    const off = [];
    let on = true;
    const step = (_, picture) => {
      const due = clock.at(picture.expectedDisplayTime / 1000) - state.take.start - (state.take.fx?.shift || 0) / 1000;
      if (clock.running) off.push(picture.mediaTime - pictureAt(state.take.video.parts, due).at);
      if (on) f.requestVideoFrameCallback(step);
    };
    f.requestVideoFrameCallback(step);
    await new Promise((ok) => setTimeout(ok, seconds * 1000));
    on = false;
    return off;
  }, seconds);
// How many seconds the video's own sound lies beside the voice recording, with the place the details give. The browser leaves
// out how much later the sound begins in the file than the picture (up to 0.04 seconds), so it is never quite 0
const soundBeside = (page) =>
  page.evaluate(async () => {
    const { loadVideo } = await import('./video.js?v=47');
    const { loadSound } = await import('./storage.js?v=47');
    const { state } = await import('./base.js?v=47');
    const take = state.take;
    const voice = await loadSound(take.id);
    const sr = take.sr;
    const sound = (await new OfflineAudioContext(1, 1, sr).decodeAudioData(await (await loadVideo(take)).arrayBuffer())).getChannelData(0);
    const between = Math.round(take.video.parts[0].ahead * sr); // sound[i] belongs to voice[i + between]
    let best = 0;
    let top = 0;
    for (let late = -0.2 * sr; late <= 0.2 * sr; late += 8) {
      let sum = 0;
      for (let i = sr; i < 3 * sr; i += 5) sum += sound[i] * (voice[i + between - late] || 0);
      if (sum > top) [top, best] = [sum, late];
    }
    return best / sr;
  });
async function record(page, seconds) {
  await page.click('#rec');
  const began = await comes(page, () => document.querySelector('#controls [data-status]').textContent.startsWith('Recording, 0:0'));
  if (!began) check('the recording starts', false, await status(page));
  await sleep(seconds * 1000);
  await page.click('#rec');
  await view(page, 'edit');
}

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, acceptDownloads: true });
  await standIns(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(APP + '#song=longSongAAA');
  check('a song opens', await comes(page, () => document.body.dataset.view === 'sing' && !document.getElementById('rec').disabled));
  // The app's clock and what is open, for the checks below
  await page.evaluate(async () => {
    const { pictureAt } = await import('./video.js?v=47');
    window.app = { pictureAt, clock: (await import('./player.js?v=47')).clock, state: (await import('./base.js?v=47')).state };
  });

  /* ---------- Recording with the camera ---------- */
  check('the switch is off at first', !(await page.inputValue('#cam')) && (await page.locator('#camView').isHidden()));
  await page.selectOption('#cam', 'own');
  check('switched on, it shows what the camera sees', await comes(page, () => document.getElementById('camView').videoWidth > 0));
  await record(page, 6);
  check('after Stop, Edit opens', (await view(page, 'edit')) === true);
  const kept = await comes(page, () => window.app.state.take?.video?.size > 0);
  check('the recording has a video', kept);
  await sleep(500); // it is saved meanwhile
  let { takes, files } = await stored(page);
  const [take] = takes;
  const file = files.find((f) => f.key === 'video:' + take?.id);
  check('the video is kept next to the recording', takes.length === 1 && !!file, { takes, files });
  check(
    'the details know its kind and size',
    /^video\/(mp4|webm)/.test(take.video.type) && take.video.size === file.size && file.size > 0,
    take.video,
  );
  check('and where it begins in the song', take.video.parts.length === 1 && Math.abs(take.video.parts[0].ahead) < 1.5, [
    take.video.parts,
    take.start,
  ]);
  const beside = await soundBeside(page);
  check(`the video's own sound lies on the voice recording (${Math.round(beside * 1000)} ms beside it)`, Math.abs(beside) <= 0.06);

  /* ---------- Edit shows it, in step with the song ---------- */
  check(
    'Edit shows the video',
    await comes(page, () => document.getElementById('film').videoWidth > 0 && document.getElementById('film').duration < Infinity),
  );
  let now = await film(page);
  check('it is seen, silent and has no buttons of its own', now.shown && !now.hidden && now.muted && !now.controls, now);
  check('it is about as long as the recording', Math.abs(now.length - take.length) < 1.5, [now.length, take.length]);
  check('"Download video" is offered', (await page.locator('#dl').textContent()) === 'Download video');
  check('while the song stands still, the picture stands still', now.paused);
  await page.click('#listen');
  check(
    'Listen makes the picture move',
    await comes(page, () => !document.getElementById('film').paused && document.getElementById('film').currentTime > 0.5),
  );
  await sleep(700); // the start is over
  // On a busy machine the browser itself shows pictures late, so it may be measured three times. A real delay is there every time
  let off, worst;
  for (let turn = 0; turn < 3 && !(worst <= 0.08 && off.length >= 50); turn++) {
    if (turn) {
      console.log(`     measured again: ${off.length} pictures, at worst ${Math.round(worst * 1000)} ms`);
      await page.locator('#wavePos').fill('0'); // the recording is short
      await sleep(700);
    }
    off = await watch(page, 3);
    worst = Math.max(...off.map(Math.abs));
  }
  const mean = off.reduce((a, b) => a + b, 0) / off.length;
  const ms = (v) => Math.round(v * 1000) + ' ms';
  console.log(`     ${off.length} pictures in 3 seconds: on average ${ms(mean)} from the song's clock, at worst ${ms(worst)}`);
  check('the picture moves smoothly', off.length >= 50, off.length + ' pictures'); // the fake camera makes 20 a second
  check('and stays within 0.08 seconds of the song', worst <= 0.08, ms(worst));
  await page.click('#listen');
  check('Pause stops the picture', await comes(page, () => document.getElementById('film').paused));
  await page.locator('#wavePos').fill('0.5');
  const there = await comes(page, () => {
    const { clock, state, pictureAt } = window.app;
    const f = document.getElementById('film');
    const due = pictureAt(state.take.video.parts, clock.time() - state.take.start - (state.take.fx?.shift || 0) / 1000).at;
    const middle = state.take.length / 2 - state.take.video.parts[0].ahead;
    return Math.abs(due - middle) < 0.05 && !f.seeking && Math.abs(f.currentTime - due) <= 0.04;
  });
  check('pulling the position shows the picture of that moment', there, await film(page));

  const before = await film(page);
  await page.locator('#fx-shift').fill('200');
  const moved = await comes(page, (was) => Math.abs(document.getElementById('film').currentTime - (was - 0.2)) <= 0.04, before.at);
  check('Timing moves the picture with the voice', moved, [before, await film(page)]);
  await page.locator('#fx-shift').fill('0');

  /* ---------- Download ---------- */
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#dl')]);
  const name = download.suggestedFilename();
  const bytes = await readFile(await download.path());
  const isWebm = bytes.subarray(0, 4).toString('hex') === '1a45dfa3';
  const isMp4 = bytes.subarray(4, 8).toString() === 'ftyp';
  check(`"Download video" gives a file named after the song (${name})`, /^A Long Song \(video\)\.(webm|mp4)$/.test(name), name);
  check('of the kind its name says', name.endsWith('.webm') ? isWebm : isMp4, bytes.subarray(0, 12).toString('hex'));
  check('and as large as the video that is kept', bytes.length > 0 && bytes.length === take.video.size, [bytes.length, take.video.size]);

  /* ---------- Leaving Edit, and a recording without a video ---------- */
  await page.click('#tab-sing');
  check('outside Edit the video is let go', await gone(page), await film(page));
  await page.selectOption('#cam', '');
  await record(page, 2);
  await sleep(500);
  check('a recording made without the camera shows no video', await gone(page), await film(page));
  check('and offers no "Download video"', (await page.locator('#dl').textContent()) === 'Download voice');
  await page.click('#del'); // this one goes, and the one with the video opens again
  check('the recording with the video shows it again', await comes(page, () => document.getElementById('film').videoWidth > 0));

  /* ---------- The song stands still, as for an ad, and jumps: the film goes on meanwhile ---------- */
  await page.click('#tab-sing');
  await page.selectOption('#cam', 'own');
  await comes(page, () => document.getElementById('camView').videoWidth > 0);
  await page.evaluate(() => window.standIn.seekTo(0));
  await page.click('#rec');
  await comes(page, () => window.app.clock.time() > 3);
  await page.evaluate(() => window.standIn.pauseVideo());
  await sleep(2000);
  await page.evaluate(() => window.standIn.playVideo());
  await comes(page, () => window.app.clock.time() > 6);
  await page.evaluate(() => window.standIn.seekTo(20));
  await comes(page, () => window.app.clock.time() > 23);
  await page.click('#rec');
  await comes(page, () => document.getElementById('film').duration < Infinity);
  const parts = await page.evaluate(() => window.app.state.take.video.parts);
  const [first, second, third] = parts;
  check('the video has a part for each stretch that was sung', parts.length === 3, parts);
  check('the ad is only in the film', Math.abs(first.ahead - second.ahead - 2) < 0.3, parts);
  check('the jump is only in the song', third.ahead - second.ahead > 13 && Math.abs(third.from - second.to - 14) < 0.5, parts);
  await page.click('#del');

  /* ---------- A new start clears unused song files away, not videos ---------- */
  await sleep(8500); // "Undo" for the first one is over
  await page.reload();
  await comes(page, () => !document.getElementById('library').hidden);
  await sleep(1500);
  ({ files } = await stored(page));
  check(
    'after a new start the video is still kept',
    files.some((f) => f.key === 'video:' + take.id),
    files,
  );
  await page.evaluate(() => document.querySelector('#takes .open').click());
  check('and Edit shows it again', await comes(page, () => document.getElementById('film').videoWidth > 0));
  check('one click plays it too', await comes(page, () => document.getElementById('listen').textContent === 'Pause'));
  await page.click('#listen');

  /* ---------- The list of recordings ---------- */
  const waves = () => page.locator('#takes .wave path').count();
  check('the list shows the wave of the voice', (await waves()) === 1, await waves());
  // As recordings from before: without a small wave
  await page.evaluate(async () => {
    const { loadTakes, saveDetails } = await import('./storage.js?v=47');
    for (const { wave, ...old } of await loadTakes()) await saveDetails(old);
  });
  await page.reload();
  check('an older recording gets its wave after the start', await comes(page, () => document.querySelector('#takes .wave path')));
  check('and keeps it', (await stored(page)).takes[0].wave?.length === 32, (await stored(page)).takes);
  await page.click('#tab-song');
  check('Delete is not open by itself', !(await page.isVisible('#takes .bin')));
  await page.click('#takes summary');
  check('it is behind the three dots', await page.isVisible('#takes .bin'));
  await page.click('#link');
  check('and closes again', !(await page.isVisible('#takes .bin')));
  await page.click('#takes .open');
  await comes(page, () => document.getElementById('listen').textContent === 'Pause');

  /* ---------- Delete ---------- */
  await page.click('#del');
  check('Delete takes the video from the page', await gone(page), await film(page));
  ({ files } = await stored(page));
  check(
    'while "Undo" shows, the video is still kept',
    files.some((f) => f.key === 'video:' + take.id),
    files,
  );
  await sleep(8500);
  ({ takes, files } = await stored(page));
  check('then it is gone, with its recording', !takes.length && !files.length, { takes, files });

  /* ---------- The play button of the song's own video, on Edit ---------- */
  // Someone may never press "Listen": then the voice has to be heard all the same
  const ears = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await standIns(ears);
  await ears.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, ...rest) {
      if (to instanceof AudioDestinationNode) connect.call(this, (window.ear ||= new AnalyserNode(to.context, { fftSize: 32768 })));
      return connect.call(this, to, ...rest);
    };
  });
  const singer = await ears.newPage();
  singer.on('pageerror', (e) => errors.push(e.message));
  // How loud it gets here within 1.5 seconds. The microphone's stand-in beeps every second
  const loud = () =>
    singer.evaluate(async () => {
      let most = 0;
      for (let i = 0; i < 15; i++) {
        await new Promise((ok) => setTimeout(ok, 100));
        if (!window.ear) continue;
        const sound = new Float32Array(4096);
        ear.getFloatTimeDomainData(sound);
        most = Math.max(most, ...sound.map(Math.abs));
      }
      return most;
    });
  const song = () =>
    singer.evaluate(async () => {
      const { state } = await import('./base.js?v=47');
      const { take } = state;
      return { at: standIn.getCurrentTime(), from: take.start, to: take.start + take.length, plays: standIn.getPlayerState() === 1 };
    });
  const pressPlay = () => singer.evaluate(() => standIn.playVideo());
  await singer.goto(APP + '#song=longSongAAA');
  await comes(singer, () => document.body.dataset.view === 'sing' && !document.getElementById('rec').disabled);
  await singer.selectOption('#cam', 'own');
  await comes(singer, () => document.getElementById('camView').videoWidth > 0);
  await record(singer, 4);
  await comes(singer, () => document.getElementById('film').videoWidth > 0 && standIn.getPlayerState() === 2);
  await sleep(300);
  await pressPlay();
  let volume = await loud();
  let place = await song();
  check('play on the video itself lets you hear your voice', volume > 0.02, volume);
  check('and starts where you sang, not where you stopped', place.plays && place.at > place.from - 1 && place.at < place.to, place);
  check('"With the song" is ticked then', await singer.isChecked('#withSong'));
  check('and your own video moves', await singer.evaluate(() => !film.paused && film.currentTime > 0));
  await singer.click('#film');
  check('a click on your own video stops it', await comes(singer, () => film.paused && standIn.getPlayerState() === 2));
  const stood = await song();
  await singer.click('#film');
  check('the next click goes on from there', await comes(singer, () => !film.paused && standIn.getPlayerState() === 1));
  place = await song();
  check('without a jump', place.at >= stood.at - 0.05 && place.at < stood.at + 1.5, [stood, place]);
  await singer.uncheck('#withSong');
  await sleep(300);
  check('without the song, the video stands still again', !(await song()).plays && !(await singer.isChecked('#withSong')));
  await singer.goto(APP);
  await singer.reload();
  await comes(singer, () => document.querySelector('#takes .open'));
  await singer.evaluate(() => document.querySelector('#takes .open').click());
  await view(singer, 'edit');
  await comes(singer, () => document.getElementById('film').videoWidth > 0);
  await pressPlay();
  volume = await loud();
  check('it is the same with a recording from the list', volume > 0.02 && (await song()).plays, volume);
  await ears.close();

  /* ---------- While Singalong listens to the song itself, nobody is filmed ---------- */
  // The question of the browser stays open, so the listening lasts as long as this test needs. The model is an empty file
  const other = await context.newPage();
  other.on('pageerror', (e) => errors.push(e.message));
  const lyrics = {
    trackName: 'A Long Song',
    artistName: 'A Singer',
    duration: 200,
    plainLyrics: 'one line\ntwo lines\nthree lines\nfour lines',
  };
  await other.route(/lrclib\.net/, (route) => json(route, 200, route.request().url().includes('/search') ? [lyrics] : lyrics));
  await other.route(/huggingface\.co/, (route) => route.fulfill({ status: 404 })); // no line finder: this is about the camera
  await other.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = () =>
      new Promise((_, no) => (window.refuse = () => no(new DOMException('', 'NotAllowedError'))));
  });
  await other.goto(APP);
  await other.evaluate(async () => {
    const { MODEL } = await import('./model.js?v=47');
    const dir = await (await navigator.storageBuckets.open('listener')).getDirectory();
    await dir.getFileHandle(MODEL.name, { create: true });
  });
  await other.goto(APP + '#song=longSongAAA');
  await other.reload();
  const camOn = () => document.getElementById('camView').srcObject?.active === true;
  const camOff = () => !document.getElementById('camView').srcObject && document.getElementById('camView').hidden;
  const hears = async () => (await import('./listener.js?v=47')).isListening();
  await comes(other, () => /listen to the song$/.test(document.getElementById('finderBtn').textContent));
  await other.selectOption('#cam', 'own');
  check('before the listening the camera is on', await comes(other, camOn));
  await other.click('#finderBtn');
  check('while Singalong listens to the song, the camera is off', (await other.evaluate(hears)) && (await comes(other, camOff)));
  check('and the switch waits', await other.isDisabled('#cam'));
  await other.evaluate(() => window.refuse());
  check(
    'afterwards the camera is on again',
    (await comes(other, camOn)) && !(await other.evaluate(hears)) && (await other.isEnabled('#cam')),
  );
  await other.click('#finderBtn');
  await comes(other, camOff);
  await record(other, 3);
  const filmed = await comes(other, () => document.getElementById('film').videoWidth > 0);
  check('Record during the listening films all the same', filmed, await film(other));
  await other.evaluate(() => window.refuse());

  check('no errors in the page', !errors.length, errors.join(' | '));
  check('nothing asked from the internet', !outside.length, outside.join(' '));
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} of ${checks} failed` : `All ${checks} passed`);
process.exit(failed ? 1 : 0);
