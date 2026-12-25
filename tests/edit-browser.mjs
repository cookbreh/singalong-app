// Tries the Edit page in a real browser: where the picture, the lyrics and the wave stand, and what "Download" and "Share" give.
// YouTube is a stand-in (youtube-stand-in.js), and the camera is the browser's own test picture. It needs no internet.
// Run it from the repository's folder: node tests/edit-browser.mjs   With SHOTS=folder it also saves pictures.
// Its name keeps it out of "node --test", which has to work without a browser.
import { readFile } from 'node:fs/promises';
import { SHOTS, check, comes, finish, setList, sleep, song, start, status, toast } from './browser-help.mjs';

// One line every 2 seconds, from the first second on
const WORDS = Array.from(
  { length: 30 },
  (_, i) => `[00:${String(i * 2 + 1).padStart(2, '0')}.00] Line ${i + 1} of a song made up for tests`,
);
const SIZES = [
  [1920, 1080],
  [1366, 768],
  [1280, 660],
  [1100, 800],
  [1090, 900],
  [1010, 640],
  [900, 700],
  [760, 600],
  [844, 390],
  [700, 900],
  [390, 844],
];
// Where everything stands: [left, top, right, bottom], or null for what isn't seen
const places = (page) =>
  page.evaluate(() => {
    const box = (id) => {
      const e = document.getElementById(id);
      const { left, top, right, bottom } = e.getBoundingClientRect();
      return e.checkVisibility() && right > left ? [left, top, right, bottom].map(Math.round) : null;
    };
    const ids = [
      'film',
      'screen',
      'lines',
      'wave',
      'tools',
      'editBar',
      'rest',
      'dl',
      'send',
      'next',
      'dlSound',
      'lyrBar',
      'finder',
      'withSong',
    ];
    // The sliders and the two boxes: what lies between them belongs to nobody
    const checks = [...document.querySelectorAll('#tools .check')].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect());
    const fx = document.querySelector('.fx').getBoundingClientRect();
    const strip = document.querySelector('#v-edit .band').getBoundingClientRect(); // stays at the bottom, the rest may scroll
    const all = { ...Object.fromEntries(ids.map((id) => [id, box(id)])), wide: document.documentElement.scrollWidth };
    all.fx = [fx.left, fx.top, fx.right, fx.bottom].map(Math.round);
    all.checks = ['left', 'top', 'right', 'bottom'].map((side, i) =>
      Math.round(Math[i < 2 ? 'min' : 'max'](...checks.map((c) => c[side]))),
    );
    all.strip = [strip.left, strip.top, strip.right, strip.bottom].map(Math.round);
    for (const e of [document.documentElement, document.querySelector('main')]) e.scrollTo({ top: 9999, behavior: 'instant' });
    all.end = Math.max(...['rest', 'tools', 'lines', 'next'].map((id) => box(id)?.[3] || 0)); // where the page ends when it is scrolled
    for (const e of [document.documentElement, document.querySelector('main')]) e.scrollTo({ top: 0, behavior: 'instant' });
    return all;
  });
const width = ([left, , right]) => right - left;
const height = ([, top, , bottom]) => bottom - top;
const apart = (a, b) => a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];
async function look(page, name) {
  for (const [w, h] of SIZES) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(200);
    const at = `${name}, ${w} x ${h}`;
    const p = await places(page);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name.replaceAll(' ', '-')}-${w}x${h}.png`, fullPage: true });
    const picture = p.film || p.screen || p.lines; // an audio file has nothing to see
    const all = [p.film, p.screen, p.lines, p.fx, p.checks, p.editBar, p.rest, p.next].filter(Boolean);
    check(
      `${at}: nothing lies over something else`,
      all.every((a, i) => all.slice(i + 1).every((b) => apart(a, b))),
      JSON.stringify(p),
    );
    const aside = w > 700 ? p.editBar[0] : 0; // the sidebar
    check(
      `${at}: the wave is in a flat strip at the bottom, from the sidebar to the edge`,
      p.strip[0] <= aside &&
        p.strip[2] === w &&
        p.strip[3] <= h &&
        height(p.strip) <= 115 &&
        height(p.wave) <= 80 &&
        !apart(p.wave, p.strip),
      JSON.stringify(p),
    );
    check(`${at}: it takes half of the strip or more`, width(p.wave) >= width(p.strip) * 0.5, JSON.stringify(p));
    check(`${at}: "With the song" is seen at once`, p.withSong[3] <= p.strip[1] || w > h || name.includes('upright') || (p.film && p.screen), JSON.stringify(p)); // prettier-ignore
    check(`${at}: nothing stays behind the strip`, p.end <= p.strip[1], JSON.stringify(p));
    check(
      `${at}: the lyrics have room for some lines`,
      p.lines && height(p.lines) >= (p.film && p.screen && w >= 1100 ? 64 : 120) && width(p.lines) >= 200,
      JSON.stringify(p),
    );
    check(`${at}: nothing sticks out at the side`, p.wide <= w, p.wide);
    if (p.screen)
      check(
        `${at}: YouTube's player is as large as it must be`,
        width(p.screen) >= 200 && height(p.screen) >= 200,
        JSON.stringify(p.screen),
      );
    if (w >= 1000 && !(p.film && p.screen))
      check(`${at}: all of it is seen at once`, Math.max(...all.map((box) => box[3])) <= p.strip[1], JSON.stringify(p));
    if (w >= 1366 && !(p.film && p.screen) && !p.next && !name.includes('upright')) check(`${at}: the picture is more than half as wide as the page`, width(picture) > width(p.editBar) * 0.5, `${width(picture)} of ${width(p.editBar)}`); // prettier-ignore
  }
  await page.setViewportSize({ width: 1366, height: 768 });
}
async function record(page, seconds) {
  await page.click('#rec');
  await comes(page, () => document.querySelector('#controls [data-status]').textContent.startsWith('Recording, 0:0'));
  await sleep(seconds * 1000);
  const drawn = await page.evaluate(() => {
    const { width, height } = live;
    return width && live.getContext('2d').getImageData(0, 0, width, height).data.some(Boolean);
  });
  check('the voice is seen while you sing', drawn && (await page.isVisible('#live')));
  await page.click('#rec');
  check('after Stop, Edit opens', await comes(page, () => document.body.dataset.view === 'edit'), await status(page));
  await sleep(500);
}
async function fileOf(page, button) {
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click(button)]);
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}
const label = (page) => page.locator('#dl').textContent();
// Notes what a phone's own share window would get. error: how it ends
const phoneShares = (page, error) =>
  page.evaluate((error) => {
    window.given = [];
    navigator.canShare = ({ files }) => files.length === 1;
    navigator.share = async ({ files: [file] }) => {
      window.given.push({ name: file.name, type: file.type, size: file.size });
      if (error) throw new DOMException('', error);
    };
  }, error);

/* ---------- Only the voice ---------- */
const page = await start({ id: 'longSongAAA', realTime: true });
check('the button at the top has a short name', (await page.locator('#ytbBtn').textContent()).startsWith('One-click YouTube'));
await page.evaluate(
  (text) =>
    localStorage.setItem('sing.lyrics', JSON.stringify({ longSongAAA: { text, name: 'x', artist: 'y', chosen: true, off: 0, marks: {} } })),
  WORDS.join('\n'),
);
await page.reload();
await comes(page, () => document.body.dataset.view === 'sing' && !document.getElementById('rec').disabled);
await record(page, 4);
check('a voice alone: one button, "Download voice"', (await label(page)) === 'Download voice' && !(await page.isVisible('#dlSound')));
await look(page, 'voice');
const line = (n) => page.locator('#lines button').nth(n);
await line(2).click(); // sung at 0:05
check('a click on a line goes there', await comes(page, () => document.querySelector('#lines .cur')?.textContent.startsWith('Line '))); // what it is, below
check('and says so', (await line(0).getAttribute('title')) === 'Go to this line');
await line(1).click(); // 0:03
check(
  'the wave goes with it',
  await comes(page, () => +document.getElementById('wavePos').value > 0.3 && +document.getElementById('wavePos').value < 0.95),
);
check('and that line is lit', await comes(page, () => document.querySelector('#lines .cur').textContent.startsWith('Line 2 ')));
check('YouTube stands still', await page.evaluate(() => window.standIn.state !== 1));
await page.click('#listen');
check(
  'Listen goes on from there, and the lyrics follow',
  await comes(page, () => document.querySelector('#lines .cur').textContent.startsWith('Line 3 ')),
);
if ((await page.locator('#listen').textContent()) === 'Pause') await page.click('#listen');
let file = await fileOf(page, '#dl');
check(
  `the file is a sound file (${file.name})`,
  file.name === 'A Long Song (my voice).wav' && file.bytes.subarray(0, 4).toString() === 'RIFF',
);
await page.click('#send');
check('Share on a computer opens a window', await comes(page, () => document.getElementById('sendDlg').open));
check('for a voice it offers WhatsApp only', (await page.locator('#sendDlg a:visible').allTextContents()).join() === 'WhatsApp');
await page.click('#sendDlg form button');
await setList(page, [song('songTwoAAAA')]);
check('"Next" is seen when there is a next song', await page.isVisible('#nextNow'));
await look(page, 'voice and next');
await setList(page, []);
check('and gone when there is none', await page.isHidden('#next'));

/* ---------- With a video ---------- */
await page.click('#tab-sing');
await page.selectOption('#cam', 'own');
await comes(page, () => document.getElementById('camView').videoWidth > 0);
await record(page, 4);
await comes(page, () => document.getElementById('film').videoWidth > 0);
check('a video: one button, "Download video"', (await label(page)) === 'Download video' && !(await page.isVisible('#dlSound')));
check("YouTube's player is away while the song isn't heard", await page.isHidden('#screen'));
await look(page, 'video');
const before = await places(page);
await page.check('#withSong');
const after = await places(page);
check('"With the song" brings it', !!after.screen);
check(
  'and below the picture nothing jumps',
  JSON.stringify([before.wave, before.tools]) === JSON.stringify([after.wave, after.tools]),
  JSON.stringify([before, after]),
);
await look(page, 'video with the song');
const shape = (ratio) => page.evaluate((r) => document.querySelector('main').style.setProperty('--filmed', r), ratio); // as video.js says it
await shape(0.5625);
await look(page, 'upright video with the song');
await page.uncheck('#withSong');
await look(page, 'upright video');
await page.check('#withSong');
await shape(4 / 3);
file = await fileOf(page, '#dl');
check(`the file has the video (${file.name})`, /^A Long Song \(video\)\.(mp4|webm)$/.test(file.name) && file.bytes.length > 10000);
check('it is said that the music is not in it', (await toast(page)).includes("YouTube's music is not in the file"), await toast(page));
await page.uncheck('#withSong');

await page.click('#send');
await comes(page, () => document.getElementById('sendDlg').open);
if (SHOTS) await page.screenshot({ path: `${SHOTS}/share.png` });
const links = await page
  .locator('#sendDlg a:visible')
  .evaluateAll((all) => all.map((a) => [a.textContent, new URL(a.href).host, a.rel].join(' ')));
check('for a video it offers three', links.join() === 'WhatsApp web.whatsapp.com noopener noreferrer,Instagram www.instagram.com noopener noreferrer,TikTok www.tiktok.com noopener noreferrer', links); // prettier-ignore
await page.evaluate(() => document.querySelectorAll('#sendDlg a').forEach((a) => a.addEventListener('click', (e) => e.preventDefault()))); // no website here
const saved = await fileOf(page, '#sendDlg a >> nth=0');
check('a click there saves the same file', saved.name === file.name && saved.bytes.equals(file.bytes), saved.name);
let again = 0;
page.on('download', () => again++);
await page.click('#sendDlg a >> nth=1');
await sleep(500);
check('but only once', !again);
await page.click('#sendDlg form button');

/* ---------- An own song file ---------- */
const tune = Buffer.alloc(44 + 160000); // 10 silent seconds
tune.write('RIFF', 0);
tune.writeUInt32LE(160036, 4);
tune.write('WAVEfmt ', 8);
for (const [at, v] of [[16, 16], [20, 0x10001], [24, 8000], [28, 16000], [32, 0x100002], [40, 160000]]) tune.writeUInt32LE(v, at); // prettier-ignore
tune.write('data', 36);
await page.click('#tab-song');
await page.setInputFiles('#songFile', { name: 'My tune.wav', mimeType: 'audio/wav', buffer: tune });
await comes(page, () => document.body.dataset.view === 'sing' && !document.getElementById('rec').disabled);
await page.selectOption('#cam', '');
await record(page, 2);
check('a song file has nothing to see', !(await page.isVisible('#screen')) && !(await page.isVisible('#film')));
await look(page, 'own file');

/* ---------- On a phone, its own window ---------- */
const phone = await start({ id: 'longSongAAA', realTime: true, viewport: { width: 390, height: 844 } });
await phone.emulateMedia({});
await phone.evaluate(() => {
  const real = window.matchMedia;
  window.matchMedia = (query) => (query === '(hover:none)' ? { matches: true } : real(query));
});
await record(phone, 2);
await phoneShares(phone);
await phone.click('#send');
await comes(phone, () => window.given.length);
const [given] = await phone.evaluate(() => window.given);
check(
  'a phone gets the file for its own window',
  given?.name === 'A Long Song (my voice).wav' && given.type === 'audio/wav' && given.size > 44,
  JSON.stringify(given),
);
check('and no other window opens', !(await phone.evaluate(() => document.getElementById('sendDlg').open)));
await phoneShares(phone, 'AbortError');
await phone.click('#send');
await comes(phone, () => window.given.length);
await sleep(200);
check('nor when you close it', !(await phone.evaluate(() => document.getElementById('sendDlg').open)));
await phoneShares(phone, 'NotAllowedError');
await phone.click('#send');
check(
  'if the phone wants another tap, there is a button for it',
  (await comes(phone, () => document.getElementById('sendDlg').open)) && (await phone.isVisible('#sendApp')),
);
await phoneShares(phone);
await phone.click('#sendApp');
check('and that one gives the file', await comes(phone, () => window.given.length === 1 && !document.getElementById('sendDlg').open));

await finish();
