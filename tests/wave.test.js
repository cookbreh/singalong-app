// The picture of a voice. Run it with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { loudness } from '../app/wave.js';

test('every length gives a bar for every place', () => {
  // 900 / 28 can't be written exactly: 28 times the rounded size is more than 900
  for (const [length, count] of [
    [900, 28],
    [4087461, 49],
    [1000, 40],
    [10, 40],
  ]) {
    const bars = loudness(new Float32Array(length).fill(0.5), count);
    assert.equal(bars.length, count);
    assert.ok(
      bars.every((bar) => bar >= 0 && bar <= 1),
      `${length} values in ${count} bars`,
    );
  }
});
test('the loudest part is the highest, and silence stays low', () => {
  const bars = loudness(
    Float32Array.from({ length: 4000 }, (_, i) => (i < 1000 ? 0 : i < 2000 ? 0.1 : 0.4)),
    4,
  );
  assert.deepEqual(
    bars.map((bar) => bar.toFixed(1)),
    ['0.0', '0.5', '1.0', '1.0'],
  );
});
