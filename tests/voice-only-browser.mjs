// Tries Edit's "Listen" in a real browser: only the voice plays, and "With the song" turns the song on with it.
// YouTube is a stand-in (youtube-stand-in.js), recordings are put into the browser's storage. It needs no internet.
// Run it from the repository's folder: node tests/voice-only-browser.mjs
// Its name keeps it out of "node --test", which has to work without a browser.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('..', import.meta.url).pathname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };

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
    if (url.href.startsWith('https://www.youtube.com/oembed')) return json(route, 200, { title: 'A Song', author_name: 'A Singer' });
    if (url.hostname === 'lrclib.net') return json(route, 404); // no lyrics
    if (url.hostname === 'i.ytimg.com')
      // the small pictures of the songs
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) return route.fulfill({ contentType: 'text/css', body: '' });
    outside.push(url.href);
    route.abort();
  });
}
// Runs in the page before the app: notes every sound that starts to play (not the ones calculated for a download)
function noteSounds() {
  window.started = []; // { seconds, offset, ahead, song, over }
  window.sounding = () => window.started.filter((s) => !s.over).map((s) => Math.round(s.seconds));
  const { start, stop } = AudioBufferSourceNode.prototype;
  AudioBufferSourceNode.prototype.start = function (when = 0, offset = 0) {
    if (!(this.context instanceof OfflineAudioContext)) {
      const ahead = Math.max(0, when - this.context.currentTime);
      this.noted = { seconds: this.buffer.duration, offset, ahead, song: window.standIn?.getCurrentTime(), over: false };
      window.started.push(this.noted);
      this.addEventListener('ended', () => (this.noted.over = true));
    }
    return start.apply(this, arguments);
  };
  AudioBufferSourceNode.prototype.stop = function () {
    if (this.noted) this.noted.over = true;
    return stop.apply(this, arguments);
  };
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

/* ---------- Helpers ---------- */
const TIMING = 'To check the timing, turn on "With the song".';
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const near = (a, b, by = 0.3) => Math.abs(a - b) <= by;
const song = (key) => ({ kind: 'yt', key, title: 'A Song', author: 'A Singer' });
// What the page shows and plays now. at: the song's time that the page follows. video, videoAt: the stand-in's state and time
const look = (page) =>
  page.evaluate(() => {
    const [listen, wave, seek, audio] = ['listen', 'wavePos', 'seek', 'audio'].map((id) => document.getElementById(id));
    return {
      listen: listen.textContent,
      wave: +wave.value,
      at: +seek.value,
      video: window.standIn?.state,
      videoAt: window.standIn?.getCurrentTime(),
      volume: window.standIn?.volume,
      sounding: window.sounding().join(),
      last: window.started.at(-1),
      filePaused: audio.paused,
      fileAt: audio.currentTime,
      fileVolume: audio.volume,
      ticked: document.getElementById('withSong').checked,
      kept: localStorage.getItem('sing.withSong'),
      toast: document.getElementById('toast').hidden ? '' : document.getElementById('toast').firstChild.textContent,
      view: document.body.dataset.view,
    };
  });
const listens = (page, word = 'Pause', timeout) => comes(page, (w) => document.getElementById('listen').textContent === w, word, timeout);
const sounds = (page, which) => comes(page, (w) => window.sounding().join() === w, which);
const videoPlays = (page) => comes(page, () => window.standIn.state === 1);
const slide = (page, name, value) =>
  page.evaluate(
    ([id, v]) => {
      const input = document.getElementById(id);
      input.value = v;
      for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }));
    },
    ['fx-' + name, value],
  );
// What an earlier version kept for a recording made with its voices
const ROBOT = { pitch: -4, size: -3, tune: 90, robot: 100, bass: 4, treble: 4, steady: 50, echo: 12, echoTime: 380, reverb: 55, double: 25, radio: 20, key: 3, scale: 'major' }; // prettier-ignore
const sliders = (page) =>
  page.evaluate(() => ['vol', 'shift'].map((name) => document.getElementById('out-' + name).textContent).join(' | '));
// The details of all recordings, oldest first
const details = (page) =>
  page.evaluate(async () => {
    const db = await new Promise((ok) => (indexedDB.open('singalong').onsuccess = (e) => ok(e.target.result)));
    const takes = await new Promise((ok) => (db.transaction('takes').objectStore('takes').getAll().onsuccess = (e) => ok(e.target.result)));
    db.close();
    return takes.sort((a, b) => a.made - b.made || a.id.localeCompare(b.id));
  });
// Recordings of a 440 Hz tone, put where app/storage.js keeps them
const keep = (page, takes) =>
  page.evaluate(async (takes) => {
    const request = indexedDB.open('singalong', 2);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('sound');
      request.result.createObjectStore('takes', { keyPath: 'id' });
      request.result.createObjectStore('files');
    };
    const db = await new Promise((ok, no) =>
      Object.assign(request, { onsuccess: () => ok(request.result), onerror: () => no(request.error) }),
    );
    const t = db.transaction(['takes', 'sound'], 'readwrite');
    for (const take of takes) {
      const sr = 16000;
      t.objectStore('takes').put({ sr, fx: {}, ...take });
      t.objectStore('sound').put(
        Float32Array.from({ length: take.length * sr }, (_, i) => 0.3 * Math.sin((i * 2 * Math.PI * 440) / sr)),
        take.id,
      );
    }
    await new Promise((ok) => (t.oncomplete = ok));
    db.close();
  }, takes);
// A WAV file with a 220 Hz tone: one channel, 8000 values a second
function wav(seconds) {
  const count = seconds * 8000;
  const file = Buffer.alloc(44 + count * 2);
  file.write('RIFF', 0);
  file.writeUInt32LE(36 + count * 2, 4);
  file.write('WAVEfmt ', 8);
  for (const [at, v] of [[16, 16], [20, 0x10001], [24, 8000], [28, 16000], [32, 0x100002], [40, count * 2]]) file.writeUInt32LE(v, at); // prettier-ignore
  file.write('data', 36);
  for (let i = 0; i < count; i++) file.writeInt16LE(Math.round(9000 * Math.sin((i * 2 * Math.PI * 220) / 8000)), 44 + i * 2);
  return file;
}
async function download(page, button) {
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click(button)]);
  return readFile(await file.path());
}

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const errors = [];
const opens = (page) => comes(page, () => document.body.dataset.view === 'sing' && !document.getElementById('rec').disabled);
// A new page with these recordings, and the video `id` open (none: the Song page). kept: settings from an earlier visit
async function start({ id, takes = [], kept = {} } = {}) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await standIns(context);
  await context.addInitScript(noteSounds);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(APP);
  await keep(page, takes);
  await page.evaluate(
    (kept) => Object.entries(kept).forEach(([name, value]) => localStorage.setItem('sing.' + name, JSON.stringify(value))),
    kept,
  );
  if (id) await page.goto(APP + '#song=' + id);
  await page.reload(); // a new address after # alone doesn't load the page again
  if (id && !(await opens(page))) check('a song opens', false);
  return page;
}

try {
  /* ---------- One voice on a video ---------- */
  {
    // The recording lasts from 0:10 to 0:13. Listen starts a second before it
    const page = await start({ id: 'longSongAAA', takes: [{ id: 'one', start: 10, length: 3, made: 1, song: song('longSongAAA') }] });
    let seen = await look(page);
    check('at first "With the song" is not ticked', !seen.ticked && seen.kept === null, seen);
    check('and it is not seen on the Sing page', await page.locator('#withSong').isHidden());
    await page.click('#tab-edit');
    await page.click('#listen');
    const began = Date.now();
    check('Listen: the button says Pause', await listens(page));
    check('the voice starts', await sounds(page, '3'), (await look(page)).sounding);
    check('the wave position moves', await comes(page, () => +document.getElementById('wavePos').value > 0.1));
    seen = await look(page);
    check('the video does not play and its time stands', seen.video !== 1 && seen.videoAt === 0, seen);
    check('it stops by itself, and the button says Listen again', await listens(page, 'Listen', 9000));
    const took = (Date.now() - began) / 1000;
    seen = await look(page);
    check('about 2 seconds after the end of the recording', near(took, 6, 0.8) && near(seen.at, 15, 0.2), `${took} s, at ${seen.at}`);
    check('then no voice sounds and the video still stands', seen.sounding === '' && seen.video !== 1 && seen.videoAt === 0, seen);
    await page.click('#listen');
    await listens(page);
    seen = await look(page);
    check('Listen again starts from the beginning', near(seen.at, 9.2, 0.4) && seen.wave === 0, seen);
    check('and the voice plays again from its first moment', (await sounds(page, '3')) && (await look(page)).last.offset < 0.1);

    await page.click('#listen');
    await listens(page, 'Listen');
    const stood = (await look(page)).at;
    await page.check('#withSong');
    await sleep(400);
    seen = await look(page);
    check(
      'ticked while paused: nothing starts and the video is not moved',
      seen.listen === 'Listen' && seen.video !== 1 && !seen.videoAt,
      seen,
    );
    await page.click('#listen');
    check('With the song: Listen plays the video', await videoPlays(page));
    check('and the voice', await sounds(page, '3'));
    await comes(page, () => +document.getElementById('wavePos').value > 0.05);
    seen = await look(page);
    check('the video goes on where the voice alone stood', seen.videoAt < stood + 2.5 && seen.videoAt > stood, [stood, seen.videoAt]);
    check('the wave position is where the video is', near(seen.videoAt, 10 + seen.wave * 3), seen);
    // The voice's own place: where it started in the recording, for the song's time at which it was started
    const { offset, ahead, song: videoAt } = seen.last;
    check('the voice is in step with the video', near(offset, videoAt + ahead - 10, 0.2), seen.last);

    const off = await page.evaluate(async () => {
      const [t0, time] = [performance.now(), window.standIn.getCurrentTime()];
      document.getElementById('withSong').click();
      const video = window.standIn.state;
      await new Promise((ok) => setTimeout(ok, 500));
      const now = +document.getElementById('seek').value;
      return { video, moved: window.standIn.getCurrentTime() - time, apart: now - time - (performance.now() - t0) / 1000 };
    });
    seen = await look(page);
    check('unticked while it plays: the video pauses', off.video === 2 && off.moved < 0.05 && seen.video === 2, off);
    check('and the voice goes on alone at the same time', seen.listen === 'Pause' && seen.sounding === '3' && near(off.apart, 0), {
      off,
      seen,
    });
    const on = await page.evaluate(() => {
      const before = +document.getElementById('seek').value;
      document.getElementById('withSong').click();
      return { before, video: window.standIn.state, videoAt: window.standIn.getCurrentTime() };
    });
    await sleep(300);
    seen = await look(page);
    check('ticked while it plays: the video takes over at the same time', on.video === 1 && near(on.videoAt, on.before), on);
    check('and the voice goes on', seen.listen === 'Pause' && seen.sounding === '3' && seen.video === 1, seen);

    // A video that has to load first, as YouTube's do: state 3 until it plays
    await page.click('#listen');
    await listens(page, 'Listen');
    await page.evaluate(() => {
      const { standIn } = window;
      standIn.playVideo = () => standIn.set(3);
      standIn.pauseVideo = () => standIn.set(2);
    });
    await page.click('#listen');
    await comes(page, () => window.standIn.state === 3);
    await page.uncheck('#withSong');
    check('unticked while the video loads: the voice plays alone', (await listens(page)) && (await sounds(page, '3')), await look(page));
    check('and the video does not start', (await look(page)).video === 2, await look(page));
    await page.evaluate(() => {
      delete window.standIn.playVideo;
      delete window.standIn.pauseVideo;
    });
    await page.check('#withSong');
    check('ticked again: the video takes over', (await videoPlays(page)) && (await sounds(page, '3')), await look(page));

    /* The Music slider is the song's volume on Edit only */
    await slide(page, 'music', 0);
    check('Music at 0 on Edit: the video is silent', (await look(page)).volume === 0);
    await page.click('#tab-sing');
    seen = await look(page);
    check('the Sing page pauses the video and the voice', seen.video === 2 && seen.sounding === '', seen);
    await page.evaluate(() => window.standIn.playVideo());
    check('on Sing the video plays at volume 70', (await videoPlays(page)) && (await look(page)).volume === 70, await look(page));
    await page.evaluate(() => window.standIn.pauseVideo());
    await page.click('#tab-edit');
    check('back on Edit its volume is 0 again', (await look(page)).volume === 0);
    await page.reload();
    await opens(page);
    seen = await look(page);
    check('after a reload the box is still ticked', seen.ticked && seen.kept === 'true', seen);
    const music = await page.evaluate(() => localStorage.getItem('sing.music'));
    await page.evaluate(() => window.standIn.playVideo());
    await videoPlays(page);
    check('and with Music kept at 0 the song on Sing is still at 70', music === '0' && (await look(page)).volume === 70, music);
    await page.evaluate(() => window.standIn.pauseVideo());
    await page.click('#tab-edit');

    /* Timing */
    await slide(page, 'shift', 50);
    check('Timing moved with the song: no advice', (await look(page)).toast === '', (await look(page)).toast);
    await page.uncheck('#withSong');
    await slide(page, 'shift', 0);
    check('Timing moved without the song: the advice to turn it on', (await look(page)).toast === TIMING, (await look(page)).toast);
    await page.reload();
    await opens(page);
    seen = await look(page);
    check('after a reload the box is still not ticked', !seen.ticked && seen.kept === 'false', seen);
    await page.click('#tab-edit');

    /* Keyboard */
    const box = page.getByRole('checkbox', { name: 'With the song' });
    check('the box is named "With the song"', (await box.count()) === 1 && (await box.getAttribute('id')) === 'withSong');
    await page.focus('#listen');
    const reached = [];
    for (let i = 0; i < 6 && reached.at(-1) !== 'withSong'; i++) {
      await page.keyboard.press('Tab');
      reached.push(await page.evaluate(() => document.activeElement.id || document.activeElement.tagName));
    }
    check('Tab reaches it', reached.at(-1) === 'withSong', reached.join());
    await page.keyboard.press(' ');
    const ticked = await look(page);
    await page.keyboard.press(' ');
    seen = await look(page);
    check('Space ticks it and unticks it', ticked.ticked && ticked.kept === 'true' && !seen.ticked && seen.kept === 'false', [
      ticked,
      seen,
    ]);
    check('and starts nothing', seen.listen === 'Listen' && seen.video !== 1 && seen.sounding === '', seen);

    /* Someone presses play on the video itself. Nobody does it before the page has seen the video stand still: it looks every 20 ms */
    await page.evaluate(() => new Promise((ok) => setTimeout(ok, 100)));
    await page.evaluate(() => window.standIn.playVideo());
    const both = (await listens(page)) && (await comes(page, () => window.sounding().length === 1));
    seen = await look(page);
    check('the video played by hand: the voice plays with it', both && seen.video === 1 && seen.ticked, seen);
    check('and that is not kept for the next visit', seen.kept === 'false', seen);
    await page.click('#listen');
    await listens(page, 'Listen');
    seen = await look(page);
    check('Pause stops both', seen.video === 2 && seen.sounding === '', seen);
    await page.evaluate(() => window.standIn.playVideo());
    await page.click('#tab-sing');
    seen = await look(page);
    check('and leaving Edit pauses it', seen.view === 'sing' && seen.video === 2 && seen.sounding === '', seen);
    await page.context().close();
  }

  /* ---------- Two voices ---------- */
  {
    const first = { id: 'first', start: 10, length: 3, made: 1, song: song('longDuetAAA') };
    const page = await start({
      id: 'longDuetAAA',
      takes: [first, { ...first, id: 'second', start: 10.5, length: 2, made: 2, sungWith: 'first' }],
    });
    await page.click('#tab-edit');
    check(
      'a duet shows both voices',
      (await page.locator('#voices').isVisible()) &&
        (await comes(page, () => document.getElementById('dl').textContent === 'Download voices')),
    );
    await page.click('#listen');
    check('Listen plays both voices', (await listens(page)) && (await sounds(page, '3,2')), (await look(page)).sounding);
    let seen = await look(page);
    check('and the video stands still', seen.video !== 1 && seen.videoAt === 0, seen);
    await comes(page, () => +document.getElementById('wavePos').value > 0.1);
    await page.click('#listen');
    await listens(page, 'Listen');
    const { at } = await look(page);
    await page.check('#withSong');
    await sleep(200);
    check('ticked while paused: the time stays', (await look(page)).at === at, [at, await look(page)]);
    await page.uncheck('#withSong');
    await page.click('#tab-sing');
    await page.click('#tab-edit');
    await sleep(200);
    check('back from Sing the time is still there', (await look(page)).at === at, [at, await look(page)]);
    await page.click('#again');
    await sleep(300);
    seen = await look(page);
    check('"Record again" goes to the place in the song and does not start it', seen.video !== 1 && near(seen.videoAt, 10.5, 1), seen);
    await page.context().close();
  }

  /* ---------- An own audio file ---------- */
  {
    const file = wav(8);
    const tune = { kind: 'file', key: `file:tune.wav:${file.length}`, title: 'tune', author: '' };
    const page = await start({ takes: [{ id: 'file', start: 2, length: 2, made: 1, song: tune }] });
    await page.setInputFiles('#songFile', { name: 'tune.wav', mimeType: 'audio/wav', buffer: file });
    check('an own audio file opens', await opens(page));
    await page.click('#tab-edit');
    check('with an own file "Music" is always there', await page.locator('#fx-music').isVisible());
    await page.click('#listen');
    check('Listen plays the voice', (await listens(page)) && (await sounds(page, '2')));
    let seen = await look(page);
    check('and the file stays paused', seen.filePaused && seen.fileAt === 0, seen);
    await page.check('#withSong');
    check('With the song the file plays', await comes(page, () => !document.getElementById('audio').paused));
    seen = await look(page);
    check(
      'where the voice is, at the volume of Music',
      near(seen.fileAt, seen.at) && seen.fileVolume === 0.7 && seen.sounding === '2',
      seen,
    );
    await slide(page, 'music', 40);
    check('Music changes its volume', (await look(page)).fileVolume === 0.4);
    await page.click('#tab-sing');
    await page.click('#play');
    await comes(page, () => !document.getElementById('audio').paused);
    seen = await look(page);
    check('on Sing the file plays at 0.7', !seen.filePaused && seen.fileVolume === 0.7, seen);
    await page.click('#play');
    await page.click('#tab-edit');
    check('back on Edit it is at 0.4 again', (await look(page)).fileVolume === 0.4);

    const says = (label) => comes(page, (l) => document.getElementById('dl').textContent === l, label, 2000);
    check('with the song the file is the song', await says('Download song'));
    const mix = await download(page, '#dl');
    await slide(page, 'music', 80);
    check('Music changes the mix', mix.length > 44 && !(await download(page, '#dl')).equals(mix));
    await page.uncheck('#withSong');
    check('without the song it is the voice', await says('Download voice'));
    const voice = await download(page, '#dl');
    check('and that is another file', voice.length > 44 && !voice.equals(mix));
    await page.context().close();
  }

  /* ---------- Recordings from before, made with the voices that are gone ---------- */
  {
    // The same two voices twice: once as an earlier version kept them, with Robot and the rest, once plain
    const pair = (name, old) => [
      { id: name, start: 10, length: 3, made: 1, song: song('long' + name), fx: { ...old, vol: 60, shift: 120 } },
      {
        id: name + '2',
        start: 10.2,
        length: 2,
        made: 2,
        song: song('long' + name),
        sungWith: name,
        sameRoom: true,
        fx: { ...old, vol: 140, shift: -50 },
      },
    ];
    const page = await start({ id: 'longOldAAAA', takes: [...pair('OldAAAA', ROBOT), ...pair('NewAAAA', {})] });
    await page.click('#tab-edit');
    await sleep(300);
    const status = await page.locator('#controls [data-status]').textContent();
    check('a recording made with Robot opens without a complaint', status === '', status);
    check('the voices and "More" are gone', (await page.locator('#presets, #fine, #fx-robot, #fx-reverb, #key').count()) === 0);
    check("the phone's voice keeps its own volume and timing", (await sliders(page)) === '140% | 50 ms earlier', await sliders(page));
    await page.click('#voices button:nth-child(1)');
    check("and so does the computer's", (await sliders(page)) === '60% | 120 ms later', await sliders(page));
    await page.click('#listen');
    check(
      'Listen plays both, as long as they were sung',
      (await listens(page)) && (await sounds(page, '3,2')),
      (await look(page)).sounding,
    );
    await page.click('#listen');
    const old = await download(page, '#dl');
    await slide(page, 'vol', 60); // saves both again
    const kept = (await details(page)).filter((t) => t.id.startsWith('Old')).map((t) => JSON.stringify(t.fx));
    check('a change keeps only volume and timing', kept.join() === '{"vol":60,"shift":120},{"vol":140,"shift":-50}', kept);

    /* "Music" is there when the song is heard */
    const places = () =>
      page.evaluate(() =>
        ['fx-vol', 'fx-shift', 'editBar', 'wave'].map((id) => JSON.stringify(document.getElementById(id).getBoundingClientRect())).join(),
      );
    const before = await places();
    check('without the song there is no "Music"', !(await page.locator('#fx-music').isVisible()));
    await page.check('#withSong');
    check('"With the song" brings it', await page.locator('#fx-music').isVisible());
    check('and nothing else moves', (await places()) === before);
    await page.uncheck('#withSong');

    await page.goto(APP + '#song=longNewAAAA');
    await opens(page);
    await page.click('#tab-edit');
    const plain = await download(page, '#dl');
    check('the download is the same as that of voices sung plain', old.length > 44 && old.equals(plain), [old.length, plain.length]);
    await page.context().close();
  }

  /* ---------- A new recording ---------- */
  {
    const page = await start({ id: 'songOneAAAA', kept: { fx: { ...ROBOT, vol: 80, shift: -30 } } });
    await page.click('#rec');
    check('Record: at the end of the song Edit opens', await comes(page, () => document.body.dataset.view === 'edit', null, 12000));
    check('it keeps the volume and timing of the last one', (await sliders(page)) === '80% | 30 ms earlier', await sliders(page));
    const [made] = await details(page);
    check('and nothing of a voice that is gone', JSON.stringify(made.fx) === '{"vol":80,"shift":-30}', made.fx);
    const before = await look(page);
    await page.click('#listen');
    check('Listen plays the new recording', (await listens(page)) && (await comes(page, () => window.sounding().length === 1)));
    const seen = await look(page);
    check('from its beginning', seen.at < 1.5 && seen.last.offset < 0.3, seen);
    check('without the video', seen.video !== 1 && seen.videoAt === before.videoAt && !seen.ticked, seen);
    check('it stops at the end of the song', (await listens(page, 'Listen')) && (await look(page)).at < 3.5, await look(page));
    await page.click('#listen');
    check('and Listen starts it again', (await listens(page)) && (await comes(page, () => window.sounding().length === 1)));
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
