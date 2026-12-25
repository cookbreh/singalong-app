// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { sungSongs } from '../app/sung.js';

const fakeStore = (start) => {
  const map = new Map(start === undefined ? [] : [['sung', start]]);
  return {
    map,
    get: (name, fallback) => map.get(name) ?? fallback,
    set: (name, value) => map.set(name, JSON.parse(JSON.stringify(value))),
  };
};
const NAMES = ['Selma', 'Lipe cvatu', 'Ružica', 'Tako ti je mala moja', 'Hajdemo u planine'];
const song = (singer, n, more = {}) => ({
  kind: 'yt',
  key: (singer.replace(/\W/g, '') + n).padStart(11, '_').slice(-11),
  title: `${singer} - ${NAMES[n]}`,
  author: 'A Label',
  ...more,
});
const some = (singer, count = NAMES.length) => NAMES.slice(0, count).map((_, n) => song(singer, n));
const shown = (songs) => songs.map((s) => s.title);

test('nothing for a first visitor', () => {
  const sung = sungSongs(fakeStore());
  assert.deepEqual(sung.few(), []);
  sung.keep('Queen', []);
  sung.keep('', some('Queen'));
  assert.deepEqual(sung.all(), []);
});

test('few songs of few singers, the newest singer first', () => {
  const sung = sungSongs(fakeStore());
  for (const singer of ['Oldest', 'Azra', 'Queen', 'Ceca']) sung.keep(singer, some(singer));
  assert.deepEqual(
    sung.all().map((s) => s.by),
    ['Ceca', 'Queen', 'Azra'].flatMap((by) => Array(4).fill(by)),
  );
  sung.keep('Azra', some('Azra', 1));
  assert.equal(sung.all()[0].by, 'Azra');
  assert.equal(sung.all().length, 12);
});

test('only what a song needs is kept, and only songs by this singer', () => {
  const sung = sungSongs(fakeStore());
  const topic = song('Azra', 1, { title: 'Balkan', author: 'Azra - Topic' });
  sung.keep('Azra', [song('Azra', 0, { image: 'x', lyrics: true }), song('Queen', 0), null, topic]);
  assert.deepEqual(shown(sung.all()), ['Azra - Selma', 'Balkan']);
  assert.deepEqual(Object.keys(sung.all()[0]), ['kind', 'key', 'title', 'author', 'by', 'added']);
});

test('new songs of a singer come before the older ones, also if the name is written another way', () => {
  const sung = sungSongs(fakeStore());
  sung.keep('Đorđe Balašević', some('Đorđe Balašević', 3));
  sung.keep('Djordje Balasevic', [song('Đorđe Balašević', 4), song('Đorđe Balašević', 1)]);
  assert.deepEqual(
    shown(sung.few()),
    [4, 1, 0, 2].map((n) => 'Đorđe Balašević - ' + NAMES[n]),
  );
});

test('shows at most four, mixed over the singers', () => {
  const sung = sungSongs(fakeStore());
  sung.keep('Azra', some('Azra'));
  assert.equal(sung.few().length, 4);
  sung.keep('Queen', some('Queen'));
  sung.keep('Ceca', some('Ceca', 1));
  assert.deepEqual(shown(sung.few()), ['Ceca - Selma', 'Queen - Selma', 'Azra - Selma', 'Queen - Lipe cvatu']);
});

test('leaves out songs that were sung already, also as another upload', () => {
  const sung = sungSongs(fakeStore());
  sung.keep('Azra', some('Azra', 3));
  const besides = [song('Azra', 0), { kind: 'yt', key: 'otherUpload', title: 'AZRA Lipe cvatu (uživo)' }];
  assert.deepEqual(shown(sung.few(besides)), ['Azra - Ružica']);
});

test('songs are deleted after 30 days', () => {
  const day = 24 * 60 * 60 * 1000;
  const store = fakeStore([29, 31].map((days, n) => song('Azra', n, { by: 'Azra', added: Date.now() - days * day })));
  const sung = sungSongs(store);
  assert.deepEqual(shown(sung.few()), ['Azra - Selma']);
  assert.equal(store.map.get('sung').length, 1);
});

test('broken storage never breaks the app', () => {
  for (const broken of ['text', 7, {}, [null, 3, [], { kind: 'yt' }, song('Azra', 0)]])
    assert.deepEqual(sungSongs(fakeStore(broken)).few(), []);
  const full = sungSongs({ get: (_, fallback) => fallback, set: () => false });
  full.keep('Azra', some('Azra'));
  assert.deepEqual(full.few(), []);
});
