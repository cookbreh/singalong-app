// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { ending, endVideo, keepVideo, startVideo, TYPES, videoType, whyNot, WORDS } from '../app/video.js';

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
  assert.equal(whyNot(failure('AbortError', 'it broke')), WORDS.other + 'it broke');
  assert.equal(whyNot('text'), WORDS.other + 'text');
  assert.equal(whyNot(undefined), WORDS.other + 'undefined');
});

test('no sentence is empty or has a long dash', () => {
  for (const text of Object.values(WORDS)) assert.match(text, /^[^—–]+$/);
});

test('without a camera nothing is filmed, and nothing is thrown', async () => {
  assert.equal(startVideo({ stream: null, delay: 0 }), undefined);
  assert.equal(startVideo(), undefined);
  assert.equal(await endVideo(), null);
  const take = { id: 'a' };
  await keepVideo(take, new Float32Array(1), Promise.resolve(null));
  await keepVideo(take, new Float32Array(1), null);
  assert.deepEqual(take, { id: 'a' });
});
