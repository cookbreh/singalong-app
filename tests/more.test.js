// Run with: node --test
// The real code with a stand-in for the page, YouTube's player, and the four websites it asks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Any part of the page: whatever is read, called or set works and does nothing
const nothing = new Proxy(function () {}, {
  get: (_, name) => (name === Symbol.toPrimitive ? () => '' : name === Symbol.iterator ? [][Symbol.iterator] : nothing),
  set: () => true,
  apply: () => nothing,
  construct: () => nothing,
});
const stored = {};
Object.assign(globalThis, {
  window: globalThis,
  document: nothing,
  addEventListener() {},
  ResizeObserver: nothing,
  matchMedia: () => nothing,
  location: new URL('https://example.org/app/'),
  localStorage: { getItem: (name) => stored[name] ?? null, setItem: (name, value) => (stored[name] = value) },
  DOMParser: class {
    parseFromString = (html) => ({ body: { textContent: html.replaceAll('&amp;', '&') } });
  },
});

let lists, titles, wordless, found; // what the websites know. A list that isn't there is refused, one without videos stays silent
let asked, players; // what they were asked, and how many small players were open at once
window.YT = {
  Player: class {
    constructor(box, { playerVars, events }) {
      this.list = playerVars.list;
      asked.lists.push(this.list);
      players.most = Math.max(players.most, ++players.open);
      if (!(this.list in lists)) setTimeout(events.onError, 5);
    }
    getPlaylist = () => lists[this.list];
    destroy = () => players.open--;
  },
};
const answer = (data, status = 200) => new Response(JSON.stringify(data), { status });
globalThis.fetch = async (address) => {
  const { hostname, searchParams } = new URL(address);
  if (hostname === 'www.youtube.com') {
    const id = new URL(searchParams.get('url')).searchParams.get('v');
    asked.titles.push(id);
    return titles[id] ? answer({ title: titles[id], author_name: 'Some Channel' }) : answer({}, 401);
  }
  if (hostname === 'lrclib.net') {
    const track = searchParams.get('track_name');
    asked.lyrics.push(track);
    return answer(wordless.has(track) ? [] : [{ trackName: track, artistName: searchParams.get('artist_name'), plainLyrics: 'La la' }]);
  }
  assert.equal(hostname, 'www.googleapis.com');
  asked.google.push(searchParams.get('q'));
  if (!found) return answer({ error: { errors: [{ reason: 'quotaExceeded' }] } }, 403);
  const item = ([videoId, title]) => ({
    id: { videoId },
    snippet: { title, channelTitle: 'Some Channel', thumbnails: { default: { url: '' } } },
  });
  return answer({ items: found.map(item) });
};

// The same address as in the files, or each of them would be loaded twice
const [version] = readFileSync(new URL('../app/main.js', import.meta.url), 'utf8').match(/\?v=\d+/);
const { state } = await import(`../app/base.js${version}`);
const { loadApi } = await import(`../app/player.js${version}`);
const { setTimeout } = globalThis;
globalThis.setTimeout = (...args) => setTimeout(...args).unref(); // or the test would wait 20 seconds for its end
loadApi();
globalThis.setTimeout = setTimeout;
window.onYouTubeIframeAPIReady();
const { moreSongs } = await import(`../app/more.js${version}`);

// Every test has its own singer and videos, because the app remembers what it asked.
// mix: titles of the videos after the open song. A title without " - " is a blocked video
let turn = 0;
function begin(singer, mix, { key = false } = {}) {
  const id = (n) => `t${turn}n${n}`;
  turn++;
  asked = { lists: [], titles: [], lyrics: [], google: [] };
  players = { open: 0, most: 0 };
  wordless = new Set();
  found = [];
  stored['sing.ytKey'] = key ? '"a-key-for-tests"' : null;
  titles = Object.fromEntries((mix || []).flatMap((title, i) => (title.includes(' - ') ? [[id(i + 1), title]] : [])));
  const song = { kind: 'yt', key: id(0), title: singer ? singer + ' - Open Song' : 'Open Song', author: '' };
  lists = { ['RD' + song.key]: mix && [song.key, ...mix.map((_, i) => id(i + 1))] };
  state.song = song;
  return song;
}
const place = nothing;
const names = (songs) => songs.map((s) => s.title.split(' - ')[1]).join();

test('pressed: the singer first, in each group songs with lyrics first', async () => {
  const song = begin('Ann', ['Bob - One', 'Ann - Two', 'Bob - Three', 'Ann - Four', 'Ann - Five']);
  wordless = new Set(['Two', 'One']);
  assert.equal(names(await moreSongs(song, [], 8, place, true)), 'Four,Five,Two,Three,One');
  assert.equal(asked.lyrics.length, 5);
});

test('after a song: lyrics count more than the singer', async () => {
  const song = begin('Ann', ['Bob - One', 'Ann - Two', 'Ann - Four', 'Ann - Five']);
  wordless = new Set(['Two']);
  assert.equal(names(await moreSongs(song, [], 3, place)), 'Four,Five,One');
});

test('pressed: no song of the singer gives way to somebody else, and few lyrics are looked up', async () => {
  const others = Array.from({ length: 6 }, (_, i) => 'Bob - B' + i);
  const own = Array.from({ length: 9 }, (_, i) => 'Ann - A' + i);
  const song = begin('Ann', [...others, ...own]);
  wordless = new Set(own.slice(1).map((title) => title.slice(6)));
  const first = await moreSongs(song, [], 8, place, true);
  assert.equal(names(first), 'A0,A1,A2,A3,A4,A5,A6,A7');
  assert.equal(asked.lyrics.length, 6);
  assert.match(names(await moreSongs(song, first, 8, place, true)), /^A8,B/);
});

test('the open song, unwanted songs, other uploads and blocked videos never come', async () => {
  const song = begin('Ann', ['Ann - Open Song (live)', 'blocked', 'Ann - Two', 'Ann - Two (Official Video)', 'Ann - Three', 'Ann - Four']);
  const besides = [{ kind: 'yt', key: 'other', title: 'Ann - Three', author: '' }];
  assert.equal(names(await moreSongs(song, besides, 8, place, true)), 'Two,Four');
});

test('load more goes on, and a mix, a title and lyrics are asked only once', async () => {
  const song = begin(
    'Ann',
    Array.from({ length: 40 }, (_, i) => (i % 5 ? 'Bob - B' + i : 'blocked')),
  );
  const shown = [];
  for (let i = 0; i < 6; i++) shown.push(...(await moreSongs(song, shown, 8, place, true)));
  assert.equal(shown.length, 32);
  assert.equal(new Set(shown.map((s) => s.key)).size, 32);
  assert.deepEqual(asked.lists, ['RD' + song.key]);
  for (const all of [asked.titles, asked.lyrics]) assert.equal(new Set(all).size, all.length);
});

test('pressed: a used up mix goes on with the mix of another song of the singer, one for each press', async () => {
  const song = begin('Ann', ['Bob - One', 'Ann - Two', 'Ann - Three']);
  const shown = await moreSongs(song, [], 8, place, true);
  const two = shown.find((s) => names([s]) === 'Two');
  lists['RD' + two.key] = [two.key, 'fromTwo'];
  titles.fromTwo = 'Ann - Six';
  assert.deepEqual(await moreSongs(song, shown, 3, place), []);
  assert.deepEqual(asked.lists, ['RD' + song.key]); // not after a song
  assert.equal(names(await moreSongs(song, shown, 8, place, true)), 'Six');
  assert.deepEqual(asked.lists, ['RD' + song.key, 'RD' + two.key]);
});

test('a refused mix is not asked again', async () => {
  const song = begin('Ann');
  delete lists['RD' + song.key];
  assert.deepEqual(await moreSongs(song, [], 8, place, true), []);
  const { length } = asked.lists;
  assert.deepEqual(await moreSongs(song, [], 8, place, true), []);
  assert.equal(asked.lists.length, length);
});

test('without an answer a later press asks again', async () => {
  const song = begin('Ann');
  assert.deepEqual(await moreSongs(song, [], 8, place, true), []);
  lists['RD' + song.key] = [song.key, 'late'];
  titles.late = 'Ann - Two';
  assert.equal(names(await moreSongs(song, [], 8, place, true)), 'Two');
});

test('the list of the link comes before the mix, beginning after the song', async () => {
  const song = begin('Ann', ['Ann - Two', 'Ann - Three']);
  song.list = 'PL' + song.key;
  lists[song.list] = ['before', song.key, 'after'];
  Object.assign(titles, { before: 'Ann - Before', after: 'Ann - After' });
  assert.equal(names(await moreSongs(song, [], 2, place, true)), 'After,Before');
  assert.deepEqual(asked.lists, [song.list]);
  assert.equal(names(await moreSongs(song, [], 8, place, true)), 'After,Before,Two,Three');
});

test('two calls at once: one small player, and one question', async () => {
  const song = begin('Ann', ['Ann - Two', 'Bob - Three']);
  const [panel, offer] = await Promise.all([moreSongs(song, [], 8, place, true), moreSongs(song, [], 3, place)]);
  assert.equal(names(panel), 'Two,Three');
  assert.equal(names(offer), 'Two,Three');
  assert.equal(players.most, 1);
  assert.deepEqual(asked.lists, ['RD' + song.key]);
});

test('no singer: the mix comes, and nobody is searched', async () => {
  const song = begin('', ['Bob - One', 'Ann - Two'], { key: true });
  assert.equal(names(await moreSongs(song, [], 8, place, true)), 'One,Two');
  assert.deepEqual(asked.google, []);
});

test('with a key the singer is searched, once, and only his other songs come', async () => {
  const song = begin('Cleo', ['Bob - One', 'Cleo - Two'], { key: true });
  found = [
    [song.key, 'Cleo - Open Song'],
    ['upload', 'Cleo - Two (Official Video)'],
    ['cover', 'Somebody - Else'],
    ['three', 'Cleo - You &amp; Me'],
    ['four', 'Cleo - Four'],
  ];
  const songs = await moreSongs(song, [], 3, place, true);
  assert.equal(names(songs), 'Two,You & Me,Four');
  assert.ok(songs.every((s) => !('image' in s)));
  assert.equal(names(await moreSongs(song, songs, 8, place, true)), 'One');
  assert.deepEqual(asked.google, ['cleo']);
});

test('no search after a song, without a key, or with three songs of the singer', async () => {
  let song = begin('Dora', ['Bob - One'], { key: true });
  await moreSongs(song, [], 3, place);
  assert.deepEqual(asked.google, []);
  song = begin('Dora', ['Bob - One']);
  await moreSongs(song, [], 8, place, true);
  assert.deepEqual(asked.google, []);
  song = begin('Dora', ['Dora - One', 'Dora - Two', 'Dora - Three'], { key: true });
  await moreSongs(song, [], 8, place, true);
  assert.deepEqual(asked.google, []);
});

test('searches used up: the songs of the mix still come. No mix: the search is enough', async () => {
  let song = begin('Ema', ['Bob - One'], { key: true });
  found = null;
  assert.equal(names(await moreSongs(song, [], 8, place, true)), 'One');
  assert.equal(asked.google.length, 1);
  song = begin('Fay', undefined, { key: true });
  found = [['fay', 'Fay - Two']];
  assert.equal(names(await moreSongs(song, [], 8, place, true)), 'Two');
});
