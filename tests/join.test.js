// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { box, boxes, stretches, takeApart } from '../app/join.js';

const u32 = (...numbers) => Uint8Array.from(numbers.flatMap((n) => [n >>> 24, n >>> 16, n >>> 8, n]));
const text = (letters) => new TextEncoder().encode(letters);
const glue = (...parts) => Uint8Array.from(parts.flatMap((part) => [...part]));
const names = (list) => list.map((b) => b.name);

test('boxes are found, with a size of 32 or 64 bits or up to the end', () => {
  const long = glue(u32(1), text('mdat'), u32(0, 19), [7, 8, 9]);
  const list = boxes(glue(box('ftyp', text('isom')), long, u32(0), text('free'), [1, 2]));
  assert.deepEqual(names(list), ['ftyp', 'mdat', 'free']);
  assert.deepEqual([...list[1].body], [7, 8, 9]);
  assert.deepEqual([list[1].start, list[1].end], [12, 31]);
  assert.deepEqual([...list[2].body], [1, 2]);
});

test('a box that is cut off is left out', () => {
  const file = glue(box('ftyp'), box('mdat', u32(1, 2)));
  assert.deepEqual(names(boxes(file.subarray(0, file.length - 1))), ['ftyp']);
  assert.deepEqual(boxes(Uint8Array.of(0, 0, 0)), []);
  assert.deepEqual(boxes(u32(3, 0)), []); // a size that can't be
});

// A film of track 3 with 1000 steps in a second. A piece has two pictures, 40 steps each because `trex` says so, or as `trun` says
const trak = box(
  'trak',
  box('tkhd', u32(0, 0, 0, 3)),
  box(
    'mdia',
    box('mdhd', u32(0, 0, 0, 1000)),
    box('hdlr', u32(0, 0), text('vide')),
    box('minf', box('stbl', box('stsd', u32(0, 1), box('avc3', u32(0))))),
  ),
);
const start = [box('ftyp', text('isom')), box('moov', trak, box('mvex', box('trex', u32(0, 3, 1, 40, 0, 0))))];
const trun = (...times) => (times.length ? box('trun', u32(0x100, times.length, ...times)) : box('trun', u32(0, 2)));
const moof = (time, ...times) => box('moof', box('mfhd', u32(0, 1)), box('traf', box('tfhd', u32(0, 3)), time, trun(...times)));
const mdat = box('mdat', u32(5));

test('a film is taken apart into its pieces, and each knows when it is over', () => {
  const at = box('tfdt', u32(0, 500));
  const wideAt = box('tfdt', u32(0x1000000, 0, 2000));
  const extra = box('sidx', u32(0));
  const film = takeApart(
    glue(...start, moof(at), mdat, extra, moof(wideAt, 30, 50), box('free'), mdat, moof(new Uint8Array()), mdat, extra),
  );
  assert.equal(film.id, 3);
  assert.deepEqual(
    film.pieces.map((p) => p.end),
    [0.58, 2.08, 2.16],
  );
  assert.deepEqual(
    film.pieces.map((p) => names(boxes(p.bytes))),
    [
      ['moof', 'mdat'],
      ['moof', 'free', 'mdat'],
      ['moof', 'mdat'],
    ],
  );
  assert.ok(new TextDecoder().decode(film.moov).includes('avc1'));
});

test('of a film that broke off, the whole pieces are kept, and one without any is refused', () => {
  const file = glue(...start, moof(new Uint8Array()), mdat, moof(new Uint8Array()), mdat);
  assert.equal(takeApart(file.slice(0, -1)).pieces.length, 1);
  assert.throws(() => takeApart(glue(...start)), /empty/);
  assert.throws(() => takeApart(text('something else')), /damaged/);
});

test('every stretch of the voice goes to its place in the film', () => {
  // Sung from 0 to 10 at second 1 of the film, an ad, from 10 to 15 at 17, and 5 to 8 once more at 32
  const parts = [
    { from: 0, to: 10, ahead: -1 },
    { from: 10, to: 15, ahead: -7 },
    { from: 5, to: 8, ahead: -27 },
  ];
  assert.deepEqual(stretches(parts), [
    { from: 0, to: 5, at: 1 },
    { from: 8, to: 10, at: 9 }, // between them the film stays silent
    { from: 10, to: 15, at: 17 },
    { from: 5, to: 8, at: 32 },
  ]);
});

test('what was sung before the film began is left out', () => {
  assert.deepEqual(stretches([{ from: 0, to: 4, ahead: 1.5 }]), [{ from: 1.5, to: 4, at: 0 }]);
  assert.deepEqual(stretches([{ from: 0, to: 1, ahead: 1.5 }]), []);
});
