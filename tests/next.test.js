// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { MOST, nextLine, nextSongs, playNext } from '../app/next.js';

const fakeStore = (start) => {
  const map = new Map(start === undefined ? [] : [['next', start]]);
  return {
    map,
    get: (name, fallback) => map.get(name) ?? fallback,
    set: (name, value) => map.set(name, JSON.parse(JSON.stringify(value))),
  };
};
const TODAY = Date.now();
const song = (n, more = {}) => ({
  kind: 'yt',
  key: 'video' + String(n).padStart(6, '0'),
  title: 'Song ' + n,
  author: 'Singer',
  by: '',
  added: TODAY,
  ...more,
});
const keys = (list) => list.all().map((s) => s.key);

test('songs come back in the order they were added', () => {
  const list = nextSongs(fakeStore());
  assert.deepEqual(list.all(), []);
  for (const n of [1, 2, 3]) assert.equal(list.add(song(n)), 1);
  assert.deepEqual(keys(list), [song(1).key, song(2).key, song(3).key]);
  assert.deepEqual(list.all()[0], song(1));
  list.remove(song(1).key);
  list.remove(song(2).key);
  assert.deepEqual(keys(list), [song(3).key]);
});

test('the same song is not added twice', () => {
  const list = nextSongs(fakeStore());
  assert.equal(list.add(song(1)), 1);
  assert.equal(list.add(song(1, { by: 'Ana' })), 0);
  assert.equal(list.all().length, 1);
  assert.equal(list.all()[0].by, '');
});

test('the list has a limit, and many songs are added with one write', () => {
  const store = fakeStore();
  const set = store.set;
  let writes = 0;
  const list = nextSongs(store);
  store.set = (...all) => (writes++, set(...all));
  const many = Array.from({ length: MOST + 5 }, (_, n) => song(n));
  assert.equal(list.add(...many, song(1)), MOST);
  assert.equal(writes, 1);
  assert.equal(list.add(song(MOST + 1)), 0);
  assert.equal(writes, 1);
  list.remove(song(0).key);
  assert.equal(list.add(song(0), song(MOST + 1), song(MOST + 2)), 1);
  assert.equal(list.all().length, MOST);
});

test('only six fields are kept, trimmed and not too long', () => {
  const list = nextSongs(fakeStore());
  list.add({ ...song(1), title: '  ' + 'a'.repeat(300), by: ' Ana ', image: 'https://example.com/a.jpg', extra: 1 });
  const [kept] = list.all();
  assert.deepEqual(Object.keys(kept).sort(), ['added', 'author', 'by', 'key', 'kind', 'title']);
  assert.equal(kept.title.length, 200);
  assert.equal(kept.by, 'Ana');
  list.add({ kind: 'yt', key: 'abcdefghijk', title: 'No singer', added: TODAY });
  assert.deepEqual(list.all()[1], { kind: 'yt', key: 'abcdefghijk', title: 'No singer', author: '', by: '', added: TODAY });
});

test('a song goes away after 30 days', () => {
  const day = 24 * 60 * 60 * 1000;
  const store = fakeStore([song(1, { added: TODAY - 31 * day }), song(2, { added: TODAY - 29 * day })]);
  assert.deepEqual(keys(nextSongs(store)), [song(2).key]);
  assert.equal(store.map.get('next').length, 1); // it is not only hidden
});

test('what is not a YouTube song is refused', () => {
  const list = nextSongs(fakeStore());
  const bad = [
    null,
    undefined,
    'text',
    {},
    song(1, { kind: 'file' }),
    song(1, { key: 'short' }),
    song(1, { key: 'twelve-chars' }),
    song(1, { key: 5 }),
    song(1, { title: 7 }),
    song(1, { title: '' }),
    song(1, { title: '  ' }),
  ];
  for (const b of bad) assert.equal(list.add(b), 0);
  assert.deepEqual(list.all(), []);
  assert.equal(list.add(song(1, { key: 'a-b_c1D2e3F' })), 1);
});

test('broken storage never breaks the list', () => {
  for (const junk of [null, 'text', 42, {}, { length: 3 }, [null, 5, 'x', [], {}, { kind: 'file', key: 'f', title: 't' }]]) {
    const list = nextSongs(fakeStore(junk));
    assert.deepEqual(list.all(), []);
    list.remove('nothing');
    assert.equal(list.add(song(1)), 1);
    assert.deepEqual(keys(list), [song(1).key]);
  }
  const list = nextSongs(
    fakeStore([null, song(1), { junk: true }, { ...song(2), image: 'x' }, song(3, { key: 'bad' }), song(4, { title: ' ' })]),
  );
  assert.deepEqual(list.all(), [song(1), song(2)]);
});

test('a song can be removed', () => {
  const list = nextSongs(fakeStore());
  for (const n of [1, 2, 3]) list.add(song(n));
  list.remove(song(2).key);
  list.remove('not-there00');
  assert.deepEqual(keys(list), [song(1).key, song(3).key]);
});

test('the list survives a reload, and two tabs share it', () => {
  const store = fakeStore();
  const before = nextSongs(store);
  before.add(song(1, { by: 'Ana' }));
  before.add(song(2));
  const after = nextSongs(store);
  assert.deepEqual(after.all(), [song(1, { by: 'Ana' }), song(2)]);
  after.remove(song(1).key);
  assert.deepEqual(keys(before), [song(2).key]);
});

test('nextLine names the singer first, if there is one', () => {
  assert.equal(nextLine(song(1, { title: 'Đurđevdan', by: 'Ana' })), 'Ana, Đurđevdan');
  assert.equal(nextLine(song(1, { title: 'Đurđevdan' })), 'Đurđevdan');
  assert.equal(nextLine(song(1, { title: 'Queen – Bohemian Rhapsody (Official Video)' })), 'Queen – Bohemian Rhapsody');
});

const filled = (n) => {
  const list = nextSongs(fakeStore());
  for (let i = 1; i <= n; i++) list.add(song(i));
  return list;
};

test('playNext opens the first song', async () => {
  const list = filled(3);
  const skipped = [];
  assert.deepEqual(
    await playNext(
      list,
      async () => true,
      (s) => skipped.push(s.key),
    ),
    song(1),
  );
  assert.deepEqual(skipped, []);
  assert.deepEqual(keys(list), [song(2).key, song(3).key]);
});

test('playNext skips songs that cannot play', async () => {
  const list = filled(4);
  const skipped = [];
  const played = await playNext(
    list,
    (s) => s.key === song(3).key,
    (s) => skipped.push(s.key),
  );
  assert.deepEqual(played, song(3));
  assert.deepEqual(skipped, [song(1).key, song(2).key]);
  assert.deepEqual(keys(list), [song(4).key]);
});

test('playNext ends when no song can play, with one try for each', async () => {
  const list = filled(5);
  let opened = 0;
  let skipped = 0;
  const played = await playNext(
    list,
    async () => !++opened,
    () => skipped++,
  );
  assert.equal(played, undefined);
  assert.equal(opened, 5);
  assert.equal(skipped, 5);
  assert.deepEqual(list.all(), []);
});

test('playNext stops and keeps the song when it could not be told whether it plays', async () => {
  const opens = [() => undefined, async () => undefined, () => Promise.reject(Error('later'))];
  opens.push(() => {
    throw Error('now');
  });
  for (const open of opens) {
    const list = filled(3);
    let opened = 0;
    let skipped = 0;
    const played = await playNext(
      list,
      (s) => (opened++, open(s)),
      () => skipped++,
    );
    assert.equal(played, undefined);
    assert.equal(opened, 1);
    assert.equal(skipped, 0);
    assert.equal(list.all().length, 3);
  }
});

test('playNext skips one song, then keeps the one it could not tell', async () => {
  const list = filled(3);
  const skipped = [];
  const played = await playNext(
    list,
    (s) => (s.key === song(1).key ? false : undefined),
    (s) => skipped.push(s.key),
  );
  assert.equal(played, undefined);
  assert.deepEqual(skipped, [song(1).key]);
  assert.deepEqual(keys(list), [song(2).key, song(3).key]);
});

test('playNext does nothing with an empty list', async () => {
  let calls = 0;
  assert.equal(
    await playNext(
      nextSongs(fakeStore()),
      () => calls++,
      () => calls++,
    ),
    undefined,
  );
  assert.equal(calls, 0);
});

test('playNext ends even if the list cannot be changed', async () => {
  const list = { all: () => [song(1), song(2)], remove() {} };
  let tries = 0;
  assert.equal(await playNext(list, () => !++tries), undefined);
  assert.equal(tries, 2);
});
