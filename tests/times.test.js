// Lyrics without line times. Run with: node --test
import assert from 'node:assert/strict';
import test from 'node:test';
import { spreadTimes, tapsNeeded } from '../app/titles.js';

// Verses of equally long lines, one line sung in 4 seconds
const verses = (...sizes) => sizes.flatMap((n) => Array.from({ length: n }, (_, i) => ({ text: 'twelve signs', verse: !i })));
const rounded = (times) => times.map((t) => Math.round(t * 10) / 10);
const rises = (times) => times.every((t, i) => !i || t >= times[i - 1]);

test('without a tap, the lines are spread steadily from 8% to 94%', () => {
  assert.deepEqual(rounded(spreadTimes(verses(3, 2), {}, 100)), [8, 29.5, 51, 72.5, 94]);
});
test('longer lines get more time', () => {
  const [first, second, third] = spreadTimes([{ text: 'x'.repeat(48) }, { text: '' }, { text: '' }], {}, 100);
  assert.ok(second - first > 4 * (third - second));
});
test('a tap decides the time of its line, and the lines around it follow', () => {
  const times = spreadTimes(verses(4, 4), { 0: 20, 4: 36 }, 100);
  assert.deepEqual(rounded(times).slice(0, 5), [20, 24, 28, 32, 36]);
  assert.ok(rises(times));
});
test('extra time goes into the break before the next verse, not into the lines', () => {
  const times = rounded(spreadTimes(verses(4, 4, 4, 4), { 0: 10, 4: 26, 8: 42, 12: 88 }, 200));
  assert.deepEqual(times.slice(8, 13), [42, 46, 50, 54, 88]);
  assert.deepEqual(times.slice(12), [88, 92, 96, 100]); // the last verse isn't stretched to the end of the song
});
test('a missed verse shares the extra time with the one after it', () => {
  const times = rounded(spreadTimes(verses(4, 4, 4, 4, 4), { 0: 10, 4: 26, 8: 42, 16: 94 }, 200));
  assert.deepEqual(times.slice(8, 17), [42, 46, 50, 54, 68, 72, 76, 80, 94]);
});
test('marks close to the ends and texts of one line work', () => {
  assert.deepEqual(rounded(spreadTimes([{ text: 'a', verse: true }], { 0: 5 }, 100)), [5]);
  assert.equal(spreadTimes([{ text: 'a', verse: true }], {}, 100).length, 1);
  assert.ok(rises(spreadTimes(verses(4, 4), { 0: 1, 7: 99 }, 100)));
});

test('every verse waits for a tap, on its first line or another one', () => {
  const lines = verses(4, 4, 4);
  assert.deepEqual(tapsNeeded({ lines, marks: {} }), { parts: 3, waiting: [0, 4, 8], done: false });
  assert.deepEqual(tapsNeeded({ lines, marks: { 0: 10, 5: 30 } }), { parts: 3, waiting: [8], done: false });
  assert.ok(tapsNeeded({ lines, marks: { 0: 10, 5: 30, 8: 50 } }).done);
  assert.ok(tapsNeeded({ lines, marks: { 2: 10 }, found: true }).done);
});
test('long verses and a text in one piece need a tap on every 8th line', () => {
  assert.deepEqual(tapsNeeded({ lines: verses(4, 12, 4), marks: { 0: 10 } }), { parts: 4, waiting: [4, 12, 16], done: false });
  const lines = verses(20);
  assert.deepEqual(tapsNeeded({ lines, marks: {} }), { parts: 3, waiting: [0, 8, 16], done: false });
  assert.ok(tapsNeeded({ lines, marks: { 5: 20, 8: 30, 19: 70 } }).done);
});
