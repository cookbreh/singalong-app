// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkedVideo,
  ending,
  endVideo,
  keepVideo,
  pictureAt,
  placeVideo,
  startVideo,
  TYPES,
  videoType,
  whyNot,
  WORDS,
} from '../app/video.js';

const MP4 = 'video/mp4;codecs="avc1.42E01E,mp4a.40.2"';
const only =
  (...types) =>
  (type) =>
    types.includes(type);

test('MP4 with H.264 and AAC is taken first, because phones play it', () => {
  assert.equal(TYPES[0], MP4);
  assert.equal(
    videoType(() => true),
    MP4,
  );
});

test('without it, the best WebM that the browser can make', () => {
  const webm = TYPES.filter((t) => t.startsWith('video/webm'));
  assert.equal(webm.length, TYPES.length - 1); // no other MP4: phones may not play it
  assert.equal(
    videoType((t) => t !== MP4),
    'video/webm;codecs="vp9,opus"',
  );
  assert.equal(videoType(only('video/webm;codecs="vp8,opus"', 'video/webm')), 'video/webm;codecs="vp8,opus"'); // Firefox
  assert.equal(videoType(only('video/webm')), 'video/webm');
});

test('no type, if the browser can make none or cannot record at all', () => {
  assert.equal(
    videoType(() => false),
    '',
  );
  assert.equal(videoType(only('video/mp4;codecs="vp9,opus"', 'video/x-matroska')), '');
  assert.equal(
    videoType(() => {
      throw Error('broken');
    }),
    '',
  );
  assert.equal(typeof MediaRecorder, 'undefined'); // here, as in an old browser
  assert.equal(videoType(), '');
});

test('the file ending follows the type', () => {
  assert.deepEqual(TYPES.map(ending), ['mp4', 'webm', 'webm', 'webm']);
  assert.equal(ending('video/mp4'), 'mp4');
  assert.equal(ending(''), 'webm');
});

test('every camera failure has its sentence', () => {
  const failure = (name, message = 'details') => Object.assign(Error(message), { name });
  assert.equal(whyNot(failure('NotAllowedError')), WORDS.blocked);
  assert.equal(whyNot(failure('NotFoundError')), WORDS.none);
  assert.equal(whyNot(failure('NotReadableError')), WORDS.busy);
  assert.equal(whyNot(failure('NotFoundError'), true), WORDS.nonePhone); // on a phone nothing can be plugged in
  assert.equal(whyNot(failure('NotAllowedError'), true), WORDS.blocked);
  assert.equal(whyNot(failure('AbortError', 'it broke')), WORDS.other + 'it broke');
  assert.equal(whyNot('text'), WORDS.other + 'text');
  assert.equal(whyNot(undefined), WORDS.other + 'undefined');
});

test('no sentence is empty or has a long dash', () => {
  for (const text of Object.values(WORDS)) assert.match(text, /^[^—–]+$/);
});

test('without a camera nothing is filmed, and nothing is thrown', async () => {
  assert.equal(startVideo({ stream: null, delay: 0 }), undefined);
  assert.equal(endVideo(), null);
  const take = { id: 'a' };
  await keepVideo(take, [], null);
  assert.deepEqual(take, { id: 'a' });
});

// Sung from 0 to 10, then an ad of 6 seconds, from 10 to 15, a jump to 30, to 40, and back: 5 to 8 once more. The film began at 100
const parts = placeVideo(
  [
    { from: 0, to: 10, heard: 101 },
    { from: 10, to: 15, heard: 117 },
    { from: 30, to: 40, heard: 122 },
    { from: 5, to: 8, heard: 132 },
  ],
  100,
  0,
);
const near = ({ at, moves }, second, still) => {
  assert.ok(Math.abs(at - second) < 1e-9, `${at} is not ${second}`);
  assert.equal(moves, !still);
};

test('the picture fits before and after an ad and a jump', () => {
  near(pictureAt(parts, 2), 3);
  near(pictureAt(parts, 9), 10);
  near(pictureAt(parts, 12), 19);
  near(pictureAt(parts, 31), 23);
});

test('a recording that is moved takes its picture along', () => {
  const [part] = placeVideo([{ from: 7, to: 9, heard: 101 }], 100, 7);
  assert.deepEqual(part, { from: 0, to: 2, ahead: -1 });
});

test('of what was sung twice, the later one shows', () => near(pictureAt(parts, 6), 33));

test('where nothing was sung, the nearest picture stands still', () => {
  near(pictureAt(parts, -3), 1, true);
  near(pictureAt(parts, 20), 22, true);
  near(pictureAt(parts, 99), 32, true);
});

test("of a phone's video only what a video's details can be is taken", () => {
  const parts = [{ from: 0, to: 4.5, ahead: -0.31 }];
  const type = 'video/webm;codecs="vp9,opus"';
  assert.deepEqual(checkedVideo({ type, size: 5, parts, more: 1 }), { type, parts });
  assert.deepEqual(checkedVideo({ type: 'video/mp4', parts: [{ ...parts[0], more: 1 }] }), { type: 'video/mp4', parts });
  for (const known of TYPES) assert.ok(checkedVideo({ type: known, parts }), known);
  const bad = [
    undefined,
    null,
    'video',
    {},
    { type },
    { type, parts: [] },
    { type, parts: 'many' },
    { type, parts: [null] },
    { type, parts: [{ from: 0, to: 1 }] },
    { type, parts: [{ from: 0, to: '1', ahead: 0 }] },
    { type, parts: [{ from: 0, to: Infinity, ahead: 0 }] },
    { type, parts: [...parts, { from: NaN, to: 1, ahead: 0 }] },
    { type, parts: Array(501).fill(parts[0]) },
    { type: 'text/html', parts },
    { type: 'video/webm<script>', parts },
    { type: 'video/ogg', parts },
    { type: 5, parts },
  ];
  for (const video of bad) assert.equal(checkedVideo(video), null, JSON.stringify(video));
});
