// Tries Party mode in a real browser: names, whose turn it is, the few words before a song, points for lines in time, the winner.
// A tone stands in for the singer: it sounds exactly while a line is sung, or not at all. It needs no internet.
// Run it from the repository's folder: node tests/party-browser.mjs
// Its name keeps it out of "node --test", which has to work without a browser.
import { APP, SHOTS, check, comes, finish, says, sleep, start, status, text, view } from './browser-help.mjs';

const LINES = [0.6, 1.8, 3, 4.2, 5.4, 6.6]; // when they begin
const lrc = LINES.map((t, i) => `[00:${t.toFixed(2).padStart(5, '0')}] ${i} is a line of this song`).join('\n');

// The microphone is a tone that the test switches: window.sings = 'lines' (in time), 'late' (half a second after them), 'now' or ''
async function withSinger(page) {
  await page.route('https://lrclib.net/**', (route) => {
    const name = new URL(route.request().url()).searchParams.get('track_name') || '';
    const lyrics = /Second/.test(name) ? { plainLyrics: 'No times here\nNor here\nNor here' } : { syncedLyrics: lrc };
    return route.fulfill({ json: [{ trackName: name, artistName: 'A Singer', ...lyrics }] });
  });
  const prepare = (lines) => {
    window.sings = '';
    navigator.mediaDevices.getUserMedia = async (wish) => {
      window.wish = wish;
      const ctx = new AudioContext();
      const tone = new OscillatorNode(ctx, { frequency: 220 });
      const gain = new GainNode(ctx, { gain: 0 });
      const out = new MediaStreamAudioDestinationNode(ctx);
      tone.connect(gain).connect(out);
      tone.start();
      setInterval(() => {
        const t = window.standIn.getCurrentTime() - (window.sings === 'late' ? 0.5 : 0);
        const on =
          window.sings === 'now' || (window.sings && window.standIn.state === 1 && lines.some((from) => t >= from && t < from + 0.85));
        gain.gain.value = on ? 0.3 : 0.0005;
      }, 10);
      return out.stream;
    };
  };
  await page.addInitScript(prepare, LINES);
  await page.reload();
}
const openParty = async (page) => {
  if (await page.isVisible('#moreBtn')) await page.click('#moreBtn'); // on a phone
  await page.click('#partyBtn');
};
async function choose(page, id) {
  await page.fill('#link', 'https://youtu.be/' + id);
  await page.keyboard.press('Enter');
  return comes(page, () => document.body.dataset.view === 'sing' && !document.getElementById('rec').disabled);
}
const plays = (page, timeout) => comes(page, () => window.standIn.state === 1, null, timeout);
// Presses "Sing", sings a few words, and then as told
async function sing(page, how) {
  await page.click('#rec');
  await page.evaluate(() => (window.sings = 'now'));
  await sleep(1300);
  await page.evaluate((h) => (window.sings = h), how);
  return plays(page);
}
const judged = (page) => comes(page, () => document.querySelectorAll('#standing li').length > 0, null, 9000);
const points = async (page) => +(await text(page, 'score'));
const party = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('sing.party')));
const shot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/party-${name}.png` });
const inWindow = (page, ids) =>
  page.evaluate(
    (all) =>
      all.filter((id) => {
        const { left, top, right, bottom, width } = document.getElementById(id).getBoundingClientRect();
        return !width || left < -1 || top < -1 || right > innerWidth + 1 || bottom > innerHeight + 1;
      }),
    ids,
  );

/* ---------- A party of two, from the names to the first points ---------- */
async function names() {
  const page = await start({ id: null, realTime: true });
  await withSinger(page);
  await openParty(page);
  check('without a name it cannot start', await page.locator('#partyGo').isDisabled());
  await page.fill('#playerName', 'Ana, max ,Max');
  await page.click('#playerForm button');
  check(
    'names can be typed with commas, and the same name counts once',
    (await page.locator('#players b').allTextContents()).join() === 'Ana,max',
  );
  check('the words are not counted before the download', !(await page.locator('#countWords').isChecked()));
  await page.click('#partyGo');
  check(
    'the first one is asked for a song',
    (await text(page, 'askSong')) === 'Ana, what do you want to sing?',
    await text(page, 'askSong'),
  );
  check('it says which round it is', (await text(page, 'round')) === 'Round 1 of 3');

  await choose(page, 'songTwoAAAA');
  check('a song without line times says that it gives no points', await says(page, 'no line times', 5000), await status(page));
  await page.click('#rec');
  await sleep(300);
  check('and it is not sung', !(await page.evaluate(() => document.body.classList.contains('recording'))));
  await page.click('#controls [data-status] button');
  check('another song can be chosen', (await view(page)) === 'song');

  await choose(page, 'longSongAAA');
  check('the button is called "Sing"', (await page.locator('#rec span').textContent()) === 'Sing');
  check('it says who sings', await says(page, 'Ana, press Sing'), await status(page));
  await page.click('#rec');
  check('first it wants to hear a few words', await says(page, 'Ana, sing a few words'), await status(page));
  await sleep(1500);
  check('the song waits for them', await page.evaluate(() => window.standIn.state !== 1));
  check('the music from the loudspeakers is taken out', await page.evaluate(() => window.wish.audio.echoCancellation === true));
  await page.click('#rec'); // Stop
  check('Stop works before the song too', await says(page, 'Ana, press Sing', 3000), await status(page));
  check('that gives no points', !(await page.locator('#scoreDlg').isVisible()) && !(await party(page)).players[0].points.length);

  check('after a few words the song plays', await sing(page, 'lines'));
  check('from its beginning', (await page.evaluate(() => window.standIn.getCurrentTime())) < 1.5);
  check('it counts the lines in time', await says(page, '3 of 3 lines in time', 9000), await status(page));
  check('and the lines in a row', (await page.locator('#streak').isVisible()) && +(await text(page, 'row')) >= 3, await text(page, 'row'));
  await shot(page, 'singing');
  await page.click('#next summary');
  await page.fill('#nextLink', 'https://youtu.be/longPlainAA');
  await page.keyboard.press('Enter');
  check(
    'meanwhile somebody can add the next song',
    await comes(page, () => /^Added/.test(document.getElementById('nextMsg').textContent), null, 5000),
  );
  check('and the singer goes on', await page.evaluate(() => document.body.classList.contains('recording') && window.standIn.state === 1));
  await comes(page, () => window.standIn.getCurrentTime() > 7.8);
  await page.click('#rec');
  check('after the song the points come', await judged(page));
  check('for the one who sang', (await text(page, 'scoreName')) === 'Ana');
  const good = await points(page);
  check('all lines in time give many points', good > 850 && good <= 1000, good);
  check('it says why', /^6 of 6 lines in time, 6 in a row$/.test(await text(page, 'scoreWhy')), await text(page, 'scoreWhy'));
  check('and who is next', (await text(page, 'scoreNext')) === 'Next: max');
  await shot(page, 'points');

  await page.click('#scoreAgain');
  check('the song can be sung again', (await view(page)) === 'sing' && (await says(page, 'Ana, press Sing', 2000)));
  check('then the points before do not count', !(await party(page)).players[0].points.length);
  await sing(page, '');
  await comes(page, () => window.standIn.getCurrentTime() > 4);
  await page.click('#rec');
  await judged(page);
  check('who sings nothing gets nothing', (await points(page)) === 0, await points(page));
  await page.keyboard.press('Escape');
  check('Esc goes on too', (await text(page, 'askSong')).startsWith('max,'), await text(page, 'askSong'));
  check('the added song opens for the next one', await says(page, 'max, press Sing', 5000), await status(page));
  check('and waits for the singer', (await page.evaluate(() => `${window.standIn.id} ${window.standIn.state}`)) === 'longPlainAA 5');

  await page.goto(APP);
  await page.reload();
  check('after a reload the party goes on', (await text(page, 'askSong')).startsWith('max,'), await text(page, 'askSong'));
  const kept = await page.evaluate(async () => {
    const db = await new Promise((ok) => (indexedDB.open('singalong').onsuccess = (e) => ok(e.target.result)));
    const counts = await Promise.all(
      [...db.objectStoreNames].map(
        (name) => new Promise((ok) => (db.transaction(name).objectStore(name).count().onsuccess = (e) => ok(e.target.result))),
      ),
    );
    return counts.reduce((a, b) => a + b, 0);
  });
  check('no sound was kept', kept === 0 && !(await page.locator('#library').isVisible()), kept);
  await openParty(page);
  await page.click('#partyEnd');
  check(
    'the party can end early',
    (await text(page, 'askSong')) === 'What do you want to sing?' &&
      !(await page.evaluate(() => document.body.classList.contains('party'))),
  );
  await choose(page, 'longSongAAA');
  check('then the app records again', (await page.locator('#rec span').textContent()) === 'Record');
}

/* ---------- The last song, the winner, and the big screen ---------- */
const almostOver = [
  { name: 'Ana', points: [500, 400, 300] },
  { name: 'Maximilian', points: [900, 800] },
];
async function winner() {
  const page = await start({ id: null, realTime: true });
  await withSinger(page);
  await page.evaluate((players) => localStorage.setItem('sing.party', JSON.stringify({ on: true, at: Date.now(), players })), almostOver);
  await page.reload();
  check(
    'who has the fewest songs is next',
    (await text(page, 'round')) === 'Round 3 of 3' && (await text(page, 'askSong')).startsWith('Maximilian'),
  );
  await choose(page, 'songOneAAAA'); // three seconds
  await page.click('#bigBtn');
  const place = (id) => page.locator(id).boundingBox();
  await sleep(700);
  const [rec, extras] = [await place('#rec'), await place('#extras')];
  check(
    '"Sing" is on the big screen too',
    rec && rec.y + rec.height <= 768 && rec.x + rec.width <= extras.x,
    JSON.stringify({ rec, extras }),
  );
  check('and it says who sings', await page.locator('#controls [data-status]').isVisible());
  check('the song plays there', await sing(page, 'lines'));
  await shot(page, 'big');
  check('at the end of the song the points come by themselves', await judged(page));
  check('after the last song it asks for the winner', (await text(page, 'scoreNext')) === 'Who won?', await text(page, 'scoreNext'));
  await sleep(1800);
  await page.click('#scoreNext');
  check('the winner is the one with the most points', (await page.locator('#scoreName').getAttribute('aria-label')) === 'Maximilian wins!');
  check('and stands first', (await page.locator('#standing b').allTextContents()).join() === 'Maximilian,Ana');
  await sleep(1800);
  const { players } = await party(page);
  check('the points are the sum of three songs', (await points(page)) === players[1].points.reduce((a, b) => a + b, 0), await points(page));
  await shot(page, 'winner');
  await page.click('#scoreNext');
  check(
    'another party begins with the same names',
    (await text(page, 'askSong')).startsWith('Ana,') && (await text(page, 'round')) === 'Round 1 of 3',
  );
}

/* ---------- Eight players fit on every screen ---------- */
async function sizes() {
  const everybody = ['Ana', 'Max', 'Mia', 'Maximilian der Große', 'Đorđe', 'Tom', 'Lea', 'Jo'].map((name, i) => ({
    name,
    points: [900 - i, 500, 300],
  }));
  await Promise.all(
    [
      [1366, 768],
      [1920, 1080],
      [390, 844],
      [844, 390],
    ].map(async ([width, height]) => {
      const page = await start({ id: null, realTime: true, viewport: { width, height } });
      await page.evaluate(
        (players) => localStorage.setItem('sing.party', JSON.stringify({ on: true, at: Date.now(), players })),
        everybody,
      );
      await page.reload();
      await openParty(page);
      await page.click('#partyGo'); // everybody has sung: it goes to the winner
      await sleep(1900);
      const outside = await inWindow(page, ['scoreName', 'score', 'standing', 'scoreNext', 'scoreAgain']);
      check(`${width}x${height}: the winner's page fits`, !outside.length, outside.join());
      const over = await page.evaluate(() => {
        const box = (id) => document.getElementById(id).getBoundingClientRect();
        return [
          box('scoreName').bottom - box('score').top,
          box('score').bottom - box('standing').top,
          box('standing').bottom - box('scoreNext').top,
        ].map(Math.round);
      });
      check(
        `${width}x${height}: nothing covers another part`,
        over.every((v) => v <= 2),
        over.join(),
      );
      await shot(page, `${width}x${height}`);
    }),
  );
}

await Promise.all([names(), winner(), sizes()]).catch((e) => check('the test runs to its end', false, e.message));
await finish();
