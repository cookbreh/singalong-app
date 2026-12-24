// Tries "More songs" on the Sing page in a real browser: what it shows, its plus buttons, and that the player stays in sight.
// Run it from the repository's folder: node tests/more-browser.mjs
// Its name keeps it out of "node --test", which has to work without a browser.
import { check, comes, finish, later, LISTS, listed, moves, opened, play, READY, saysOnly, says } from './browser-help.mjs';
import { setList, song, start, status, text, titleIs, toTheEnd, toTheWait, WAITING } from './browser-help.mjs';

const LONG = 'longDugmeAA'; // 5 minutes, by Bijelo Dugme
const NOTHING = 'No more songs from YouTube right now. You can add one above.';
const begin = (options) => start({ id: LONG, lists: LISTS, ...options });
const press = (page) => page.click('#more > summary');
const rows = (page) => page.locator('#moreSongs b').allTextContents();
const headings = (page) => page.locator('#moreSongs h2').allTextContents();
const isOpen = (page) => page.evaluate(() => document.getElementById('more').open);
const asks = (page) => page.evaluate(() => (window.listsAsked || []).join());
const comesRows = (page, count) => comes(page, (n) => document.querySelectorAll('#moreSongs li').length === n, count);
const message = (page, said) => comes(page, (t) => document.getElementById('moreMsg').textContent === t, said);
const focus = (page) => page.evaluate(() => document.activeElement.ariaLabel || document.activeElement.textContent);
const plus = (page, title) => page.locator(`.plus[aria-label="Add ${title} to the next songs"]`);
const minus = (page, title) => page.locator(`.plus[aria-label="Remove ${title} from the next songs"]`);
async function openMore(page, count = 8) {
  await press(page);
  return comesRows(page, count);
}
// Jumps ahead until YouTube's silence was long enough
async function untilSaid(page, said) {
  for (let i = 0; i < 10; i++) {
    if (await comes(page, (t) => document.getElementById('moreMsg').textContent === t, said, 1000)) return true;
    await later(page, 2);
  }
}
// The app's own `state`, and what else a file has
const app = (page, file, fn) =>
  page.evaluate(
    async ([name, code]) => {
      const version = document.querySelector('[name=singalong-version]').content;
      return new Function('all', 'return (' + code + ')(all)')(await import(new URL(`${name}?v=${version}`, location.href)));
    },
    [file, fn.toString()],
  );

const cases = {
  async 'the list'() {
    const page = await begin();
    check('the button is there, and closed', (await page.locator('#more > summary').isVisible()) && !(await isOpen(page)));
    check('nothing was asked before', (await asks(page)) === '');
    await play(page);
    await moves(page);
    check('it opens with eight songs', await openMore(page), (await rows(page)).join());
    const [first, second] = await headings(page);
    check('first the singer, then others', first === 'More from Bijelo Dugme' && second === 'More like this', first + second);
    const all = await rows(page);
    check(
      'the songs of the singer come first, the blocked video and the same song again are left out',
      all.slice(0, 4).every((t) => t.startsWith('Bijelo Dugme - ')) &&
        all[4] === 'Plavi Orkestar - Suada' &&
        !all.some((t) => /blocked|Đurđevdan/.test(t)),
      all.join(),
    );
    check('"Next" does not name them', (await text(page, 'nextLine')) === 'Add the next song');
    check('"Sing now" stays away', await page.locator('#nextNow').isHidden());

    const selma = 'Bijelo Dugme - Selma';
    const size = await plus(page, selma).boundingBox();
    check('the plus is at least 44 x 44', size.width >= 44 && size.height >= 44, JSON.stringify(size));
    await plus(page, selma).click();
    check('a plus puts the song on the list', (await listed(page)) === 'mixSelmaAAA' && (await message(page, `Added: ${selma}.`)));
    check('and is a tick now', (await minus(page, selma).getAttribute('class')) === 'plus on' && (await focus(page)).startsWith('Remove'));
    check('the line names the song', (await text(page, 'nextLine')) === 'Next: ' + selma);
    await minus(page, selma).click();
    check('a second press takes it off', (await listed(page)) === '' && (await message(page, `Removed: ${selma}.`)));
    check('and the plus is back', (await plus(page, selma).count()) === 1 && (await text(page, 'nextLine')) === 'Add the next song');

    // The list changes elsewhere
    await plus(page, selma).focus();
    await setList(page, [song('mixSelmaAAA')]);
    check('another tab adds the song: the tick shows it', (await minus(page, selma).count()) === 1);
    check('and the keyboard stays where it was', (await focus(page)).startsWith('Remove ' + selma));
    await page.click('#next summary');
    await page.click('#nextSongs button');
    check('Remove on the list brings the plus back', (await plus(page, selma).count()) === 1);
    await setList(
      page,
      Array.from({ length: 200 }, (_, i) => song('fullList' + (100 + i))),
    );
    await plus(page, selma).click();
    check('a full list says so', (await message(page, 'The list is full.')) && (await plus(page, selma).count()) === 1);
    await setList(page, []);

    await page.click('#moreLoad');
    check('"Load more" adds eight', await comesRows(page, 16));
    const more = await rows(page);
    check('below the others, and none twice', new Set(more).size === 16 && more.slice(0, 8).join() === all.join(), more.join());
    await page.click('#moreLoad');
    await comesRows(page, 17);
    await page.click('#moreLoad');
    check('when nothing more comes, it says so', await untilSaid(page, NOTHING));
    check('and "Load more" is gone', await page.locator('#moreLoad').isHidden());
    await press(page);
    const before = await asks(page);
    await press(page);
    check('closed and opened again: the songs are still there', (await comesRows(page, 17)) && (await asks(page)) === before);
    check(
      'the song played on all the time',
      (await page.evaluate(() => window.standIn.state)) === 1 && (await opened(page)) === LONG && (await status(page)) === READY,
    );
    await page.locator('#moreSongs li:nth-child(2) button').first().click();
    check('a press on a song opens it', await titleIs(page, 'Bijelo Dugme - Lipe cvatu'), await text(page, 'songTitle'));
    check('and the list closes', await comes(page, () => !document.getElementById('more').hidden && !document.getElementById('more').open));
    return page;
  },

  async 'keyboard only'() {
    const page = await begin();
    await page.locator('#more > summary').focus();
    await page.keyboard.press('Enter');
    await comesRows(page, 8);
    await page.keyboard.press('Tab');
    check('Tab reaches a song', (await focus(page)).startsWith('Bijelo Dugme - Selma'), await focus(page));
    await page.keyboard.press('Tab');
    check('and its plus', (await focus(page)) === 'Add Bijelo Dugme - Selma to the next songs', await focus(page));
    await page.keyboard.press('Enter');
    check('Enter adds it, and stays there', (await focus(page)) === 'Remove Bijelo Dugme - Selma from the next songs', await focus(page));
    const covered = [];
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab');
      const free = await comes(page, () => {
        const e = document.activeElement;
        const { left, top, width, height } = e.getBoundingClientRect();
        return e.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      });
      if (!free) covered.push(await focus(page));
    }
    check('no song that Tab reaches is behind the player', !covered.length, covered.join());
    await page.keyboard.press('Tab');
    check('then comes "Load more"', (await focus(page)) === 'Load more', await focus(page));
    const [next] = await page.evaluate(() => [document.querySelectorAll('#moreSongs li').length]);
    await page.keyboard.press('Enter');
    await comesRows(page, 16);
    const onNew = await comes(page, (n) => document.querySelectorAll('#moreSongs li')[n].firstChild === document.activeElement, next);
    check('the keyboard goes on with the first new song', onNew, await focus(page));
    const title = await page.evaluate(() => document.activeElement.querySelector('b').textContent);
    await page.keyboard.press('Enter');
    check('Enter sings it', await titleIs(page, title));
    return page;
  },

  async 'no answer'() {
    const page = await begin({ lists: { ...LISTS, RDlongDugmeAA: undefined } });
    await press(page);
    check('while it looks, it says so', await message(page, 'Looking for more songs…'));
    check('no answer from YouTube: one calm sentence', await untilSaid(page, NOTHING), await text(page, 'moreMsg'));
    check('and no "Load more"', await page.locator('#moreLoad').isHidden());
    await page.evaluate((list) => (window.lists = { RDlongDugmeAA: list }), LISTS.RDlongDugmeAA);
    await press(page);
    check('closed and opened again, it asks again', await openMore(page), await text(page, 'moreMsg'));
    return page;
  },

  async 'no answer, on a low screen'() {
    const page = await begin({ lists: {}, viewport: { width: 844, height: 390 } });
    await press(page);
    await untilSaid(page, NOTHING);
    await comes(page, () => document.getElementById('more').getBoundingClientRect().top < 20);
    check(
      'no answer, on a low screen: the player stays in sight',
      await page.evaluate(() => document.getElementById('screen').getBoundingClientRect().top > -1),
    );
    return page;
  },

  async 'no singer, an audio file, the big screen'() {
    const page = await begin({ id: 'longNobodyA', songs: [song('mixSelmaAAA')] });
    check('no singer known: songs all the same', await openMore(page, 5), (await rows(page)).join());
    check('under one heading', (await headings(page)).join() === 'More like this');
    check('a song on the list is not offered again', !(await rows(page)).includes('Bijelo Dugme - Selma'));
    await page.click('#bigBtn');
    check('not on the big screen', await page.locator('#more').isHidden());
    await page.click('#bigBtn');
    check('after it, the list is still open', await page.locator('#moreSongs').isVisible());
    await page.evaluate(() => document.body.classList.add('phone'));
    check('not on the phone of a duet', await page.locator('#more').isHidden());
    await page.evaluate(() => document.body.classList.remove('phone'));
    const wav = Buffer.alloc(44 + 16000);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(36 + 16000, 4);
    wav.write('WAVEfmt ', 8);
    [16, 1, 1, 8000, 16000, 2, 16].forEach((n, i) =>
      (i && i !== 3 && i !== 4 ? wav.writeUInt16LE : wav.writeUInt32LE).call(wav, n, [16, 20, 22, 24, 28, 32, 34][i]),
    );
    wav.write('data', 36);
    wav.writeUInt32LE(16000, 40);
    await page.setInputFiles('#songFile', { name: 'mine.wav', mimeType: 'audio/wav', buffer: wav });
    await titleIs(page, 'mine');
    await saysOnly(page, READY, 20000);
    check('not for an audio file', (await page.locator('#next').isVisible()) && (await page.locator('#more').isHidden()));
    return page;
  },

  async 'while someone records'() {
    const page = await begin();
    await press(page);
    await page.waitForSelector('.lister');
    await page.click('#rec');
    check('Record while it looks for songs', await comes(page, () => document.body.classList.contains('recording')));
    check('"More songs" is not there', await page.locator('#more').isHidden());
    await comesRows(page, 8);
    await moves(page);
    check(
      'the songs came, and the recording goes on',
      (await page.evaluate(() => document.body.classList.contains('recording') && window.standIn.state === 1)) &&
        (await opened(page)) === LONG,
    );
    await comes(page, () => /Recording, 0:0[2-9]/.test(document.querySelector('#controls [data-status]').textContent));
    await page.click('#rec');
    const edit = await comes(page, () => document.body.dataset.view === 'edit');
    check('not in Edit', edit && (await page.locator('#more').isHidden()), await status(page));
    return page;
  },
  async 'a song is pressed while the microphone is asked for'() {
    const page = await begin();
    await openMore(page);
    await page.evaluate(() => {
      const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (wish) => {
        await new Promise((ok) => (window.allow = ok));
        return (window.stream = await ask(wish));
      };
    });
    await page.click('#rec');
    await comes(page, () => window.allow);
    await page.click('#moreSongs li button');
    await titleIs(page, 'Bijelo Dugme - Selma');
    await page.evaluate(() => window.allow());
    const closed = await comes(page, () => window.stream?.getTracks().every((t) => t.readyState === 'ended'));
    check('then the song opens, and the microphone is closed again', closed);
    check('and nothing is recorded', await page.evaluate(() => !document.body.classList.contains('recording')));
    return page;
  },

  async 'after a song'() {
    const page = await begin({ id: 'songOneAAAA' });
    await toTheWait(page);
    check('the three songs come by themselves', (await isOpen(page)) && (await rows(page)).length === 3, (await rows(page)).join());
    check('the first one is next', (await text(page, 'nextLine')) === 'Next: Bijelo Dugme - Selma');
    await later(page, 10);
    await plus(page, 'Bijelo Dugme - Lipe cvatu').click();
    check('after a plus the added song is next', (await text(page, 'nextLine')) === 'Next: Bijelo Dugme - Lipe cvatu');
    await later(page, 10);
    check('there are 15 new seconds to choose', (await opened(page)) === 'songOneAAAA' && (await status(page)) === WAITING + ' Stop');
    await later(page, 7);
    check('then the added song starts', (await titleIs(page, 'Bijelo Dugme - Lipe cvatu')) && (await moves(page)));
    check('and is off the list', (await listed(page)) === '');
    return page;
  },
  async 'after a song: Load more'() {
    const page = await begin();
    await toTheEnd(page);
    await says(page, WAITING);
    await comesRows(page, 3);
    await page.click('#moreLoad');
    check('"Load more" works after a song too', await comesRows(page, 11), String((await rows(page)).length));
    check('and who browses is not interrupted', await saysOnly(page, READY, 20000), await status(page));
    await later(page);
    check('nothing starts', (await opened(page)) === LONG);
    await play(page);
    check('the song is sung again: what opened by itself closes', await comes(page, () => !document.getElementById('more').open));
    check('with the player in sight', await comes(page, () => document.getElementById('screen').getBoundingClientRect().top >= 0));
    await press(page);
    check('opened by hand it has its songs, and stays', (await comesRows(page, 11)) && (await moves(page)) && (await isOpen(page)));
    await toTheEnd(page);
    await says(page, WAITING);
    check('at the next end nobody is asked again', (await asks(page)) === 'RDlongDugmeAA' && (await rows(page)).length === 11);
    await later(page);
    check('and the first song starts', await titleIs(page, 'Bijelo Dugme - Selma'));
    return page;
  },
  async 'the phone of a duet records'() {
    const page = await begin();
    await toTheEnd(page);
    await says(page, WAITING);
    await page.click('#rec');
    await comes(page, () => document.body.classList.contains('recording'));
    await moves(page);
    // `round` is what tells the phone to record, see duet.js
    const phoneRecords = () => app(page, './base.js', ({ state }) => state.recording && !!state.round);
    check('Record starts the phone too', await phoneRecords());
    await later(page, 30);
    // Even if a song were over just now
    const comesNext = await app(page, './upnext.js', (all) => all.nextComes());
    await later(page, 30);
    check('no offered song starts meanwhile', !comesNext && (await opened(page)) === LONG && (await phoneRecords()), await opened(page));
    await page.click('#rec');
    await comes(page, () => !document.body.classList.contains('recording'));
    await later(page, 40);
    await later(page, 1);
    check('nor after Stop', (await opened(page)) === LONG, await opened(page));
    return page;
  },

  async 'kept for the Song page'() {
    const page = await begin();
    await openMore(page);
    await page.goto('about:blank');
    await page.goBack();
    await page.reload();
    await comes(page, () => !document.getElementById('rec').disabled);
    await page.click('#tab-song');
    const titles = await page.locator('#sung .open').allTextContents();
    check(
      'the Song page shows songs of the singer later',
      titles.length === 4 && titles[0].startsWith('Bijelo Dugme - Selma'),
      titles.join(),
    );
    return page;
  },
};
for (const [name, act] of [
  ['Play', play],
  ['Record', (page) => page.click('#rec')],
  ['the Song page', (page) => page.click('#tab-song')],
])
  cases[`${name} stops the wait`] = async () => {
    const page = await begin();
    await toTheEnd(page);
    await says(page, WAITING);
    await act(page);
    await comes(page, () => !document.querySelector('#controls [data-status] button'));
    await later(page, 20);
    await later(page, 1);
    check(`${name} keeps the offered song from starting`, (await opened(page)) === LONG, await opened(page));
    return page;
  };

// Playwright's own click may scroll further than needed, as a person can, and take the player with it
const tap = (button) =>
  button.evaluate((e) => {
    e.scrollIntoView({ block: 'nearest' });
    e.click();
  });
// The player that plays is in sight in every single picture: when the list opens, with the small player, and when it scrolls
for (const [width, height] of [
  [1366, 768],
  [1366, 620],
  [1920, 1080],
  [1000, 640],
  [820, 1180],
  [390, 844],
  [360, 640],
  [844, 390],
])
  cases[`${width}x${height}`] = async () => {
    const page = await begin({ viewport: { width, height } });
    await play(page);
    await moves(page);
    await page.evaluate(() => {
      window.first = document.getElementById('standIn');
      window.wrong = [];
      window.small = { frames: 0, free: 0 };
      const free = (box, e) => {
        const { left, top, width, height } = box.getBoundingClientRect();
        const near = [0.02, 0.5, 0.98];
        const at = near.flatMap((x) => near.map((y) => document.elementFromPoint(left + width * x, top + height * y)));
        return width >= 200 && height >= 200 && top > -1 && left > -1 && top + height < innerHeight + 1 && at.every((hit) => hit === e);
      };
      const look = () => {
        if (document.getElementById('more').open && !free(window.first, window.first))
          window.wrong.push(JSON.stringify(window.first.getBoundingClientRect()));
        const small = document.querySelector('.listStandIn');
        if (small) window.small.frames++;
        if (small && free(small, small)) window.small.free++;
        requestAnimationFrame(look);
      };
      look();
    });
    const wrong = () => page.evaluate(() => window.wrong.length + ' pictures, ' + window.wrong.join(' '));
    const inSight = () => page.evaluate(() => !window.wrong.length && window.first === window.standIn.box && window.first.isConnected);
    const name = `${width}x${height}`;
    await openMore(page);
    const { frames, free } = await page.evaluate(() => window.small);
    check(`${name}: the small player is seen whole and uncovered`, free > 0 && free >= frames - 2, `${free} of ${frames}`);
    const below = await comes(page, () => {
      const { left, top, width, height } = document.querySelector('#moreSongs li b').getBoundingClientRect();
      return document.elementFromPoint(left + width / 4, top + height / 2)?.closest('#moreSongs');
    });
    check(`${name}: then the first songs are in sight`, below);
    await tap(page.locator('#moreLoad'));
    await comesRows(page, 16);
    await tap(page.locator('#moreSongs li').last().locator('.plus'));
    await tap(page.locator('#moreSongs li').first().locator('.plus'));
    if (height < 400) {
      await tap(page.locator('#moreLoad'));
      await comesRows(page, 17);
      await tap(page.locator('#moreLoad'));
      check(`${name}: nothing more comes`, await untilSaid(page, NOTHING));
      await comes(page, () => document.getElementById('screen').getBoundingClientRect().top > -1);
      await page.evaluate(() => new Promise((ok) => setTimeout(ok, 500)));
    }
    check(`${name}: the player stayed in sight, uncovered, and is the same one`, await inSight(), await wrong());
    check(`${name}: the song plays on`, (await page.evaluate(() => window.standIn.state)) === 1 && (await opened(page)) === LONG);
    check(`${name}: the page is not wider than the screen`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator('#more > summary').click();
    check(
      `${name}: closed again, the player is still there`,
      await comes(page, () => {
        const { top, bottom } = document.getElementById('screen').getBoundingClientRect();
        return !document.getElementById('more').open && top > -1 && bottom < innerHeight + 1;
      }),
    );
    return page;
  };

const waiting = Object.entries(cases);
async function work() {
  for (let next; (next = waiting.shift());) {
    const [name, run] = next;
    try {
      await (await run()).context().close();
    } catch (e) {
      check(name, false, e.stack);
    }
  }
}
await Promise.all([work(), work(), work(), work()]);
await finish();
