// Turns sound into what the small model listens to: the loudness of 80 bands, 100 times a second (NeMo's log-mel).
export const BANDS = 80;
const HOP = 160;
const SIZE = 512;
const LONG = 400;

const toMel = (f) => (f < 1000 ? (f * 3) / 200 : 15 + (Math.log(f / 1000) * 27) / Math.log(6.4));
const toHz = (m) => (m < 15 ? (m * 200) / 3 : 1000 * 6.4 ** ((m - 15) / 27));
const edges = Array.from({ length: BANDS + 2 }, (_, i) => toHz((i * toMel(8000)) / (BANDS + 1)));
// Each band: its first frequency bin and the weights from there on
const bands = edges.slice(2).map((high, b) => {
  const [low, mid] = edges.slice(b);
  const first = Math.ceil((low * SIZE) / 16000);
  const weights = [];
  for (let k = first, f; (f = (k * 16000) / SIZE) < high; k++)
    weights.push((Math.min((f - low) / (mid - low), (high - f) / (high - mid)) * 2) / (high - low));
  return { first, weights };
});
const hann = Float64Array.from({ length: LONG }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (LONG - 1)));
const { flipped, transform } = fourier(SIZE);

// Fourier transform in place, for `size` values (a power of 2). The input has to be put in `flipped` order.
export function fourier(size) {
  const turns = Array.from({ length: size / 2 }, (_, i) => (-2 * Math.PI * i) / size);
  const cos = Float64Array.from(turns, Math.cos);
  const sin = Float64Array.from(turns, Math.sin);
  const digits = Math.log2(size);
  const flipped = Uint32Array.from({ length: size }, (_, i) =>
    parseInt(i.toString(2).padStart(digits, '0').split('').reverse().join(''), 2),
  );
  const transform = (re, im) => {
    for (let half = 1; half < size; half *= 2)
      for (let from = 0; from < size; from += 2 * half)
        for (let k = 0, a = from, t = 0; k < half; k++, a++, t += size / 2 / half) {
          const b = a + half;
          const x = re[b] * cos[t] - im[b] * sin[t];
          const y = re[b] * sin[t] + im[b] * cos[t];
          re[b] = re[a] - x;
          im[b] = im[a] - y;
          re[a] += x;
          im[a] += y;
        }
  };
  return { flipped, transform };
}

// One row of 80 values per 10 ms
export function logMel(sound) {
  const rows = Math.floor(sound.length / HOP) + 1;
  const out = new Float32Array(rows * BANDS);
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  for (let r = 0; r < rows; r++) {
    re.fill(0);
    im.fill(0);
    for (let i = 0, at = r * HOP - LONG / 2; i < LONG && at < sound.length; i++, at++)
      re[flipped[i + (SIZE - LONG) / 2]] = hann[i] * ((sound[at] || 0) - 0.97 * (sound[at - 1] || 0));
    transform(re, im);
    bands.forEach(({ first, weights }, b) => {
      let sum = 0;
      weights.forEach((w, i) => (sum += w * (re[first + i] ** 2 + im[first + i] ** 2)));
      out[r * BANDS + b] = Math.log(sum + 2 ** -24);
    });
  }
  return out;
}
