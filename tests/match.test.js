// The next lines while a song is heard for the first time. Run with: node --test
import assert from 'node:assert/strict';
import test from 'node:test';
import { comingLines } from '../app/match.js';

const texts = Array.from({ length: 10 }, () => 'twelve signs'); // each line counts as 24 letters

test('with fewer than three found lines, nothing is expected', () => {
  assert.deepEqual(comingLines(texts, { 0: 10, 1: 14 }), {});
});
test('the next three lines come at the pace of the lines found so far', () => {
  assert.deepEqual(comingLines(texts, { 0: 10, 1: 14, 2: 18 }), { 3: 22, 4: 26, 5: 30 });
});
test('one long break between found lines does not change the pace', () => {
  assert.deepEqual(comingLines(texts, { 0: 10, 1: 14, 2: 18, 3: 60, 4: 64, 5: 68 }), { 6: 72, 7: 76, 8: 80 });
});
test('nothing is expected after the last line', () => {
  assert.deepEqual(comingLines(texts, { 6: 10, 7: 14, 8: 18 }), { 9: 22 });
});
