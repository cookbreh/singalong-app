// Lays two voices exactly on top of each other that were recorded in the same room by two microphones.
// Both microphones hear the same sounds: each singer, and the song if it comes from loudspeakers.
// So the two recordings are compared at many small shifts, and the shift at which most sounds coincide is the right one.
// It includes everything the clocks can't know, above all how late each device's microphone is.
import { fourier } from './mel.js?v=33';
import { median } from './base.js?v=33';

const RATE = 16000;
const SIZE = 32768; // 2 seconds
const LOW = (200 * SIZE) / RATE; // Hz. Below is mostly hum
const HIGH = (5000 * SIZE) / RATE;
const FAR = 0.4 * RATE; // no device is later than 0.4 seconds
const NEAR = 0.06 * RATE; // the way through the room, with echo
const WIDE = 24; // 1.5 ms to each side
const AROUND = 640; // 40 ms to each side
const PART = 8; // pieces of 2 seconds that vote together
const DRIFTS = Array.from({ length: 13 }, (_, i) => (i - 6) * 20e-6); // the two devices' clocks aren't equally fast
const SURE = 14; // less than this: both microphones heard too little in common

const energy = (sound) => sound.reduce((sum, v) => sum + v * v, 0) / sound.length;
// The average of each value and its neighbours
function blur(list, wide) {
  const sums = new Float64Array(list.length + 1);
  list.forEach((v, n) => (sums[n + 1] = sums[n] + v));
  return list.map((_, n) => {
    const from = Math.max(0, n - wide);
    const to = Math.min(list.length, n + wide + 1);
    return (sums[to] - sums[from]) / (to - from);
  });
}
// How far each value is above the usual one, compared with how much they usually differ
function standOut(list) {
  const usual = median(list);
  const spread = median(list.map((v) => Math.abs(v - usual)));
  return list.map((v) => (v - usual) / (spread || 1));
}
// The same sound in both microphones coincides at one narrow place, in every part of the song. Two people who sing the same
// words coincide a little too, but at a slightly different place in each phrase. So each part of the song gets a
// vote, and a very high peak in one part counts little more than a high one.
function vote(coincided) {
  const around = blur(coincided, AROUND);
  const heights = blur(blur(coincided, WIDE), WIDE).map((v, n) => v / (around[n] || 1));
  return standOut(heights).map((v) => Math.log1p(Math.max(0, v)));
}
// The place with the most votes, if b's clock runs so much slower than a's
function elect(votes, drift) {
  const sum = new Float64Array(2 * FAR + 1);
  votes.forEach((part, p) => {
    const moved = Math.round(drift * (p - (votes.length - 1) / 2) * PART * (SIZE / 2));
    for (let n = Math.max(0, -moved); n < sum.length - Math.max(0, moved); n++) sum[n] += part[n + moved];
  });
  const result = standOut(sum);
  const best = result.reduce((m, v, n) => (v > result[m] ? n : m), 0);
  return { best, sure: result[best] };
}

// a and b: { sound, start }, one channel with 16000 values a second, starting at second `start` of the song.
// Returns { late, sure }: in the middle of the song, b is `late` seconds later than a
export function compare(a, b) {
  const { flipped, transform } = fourier(SIZE);
  const list = () => new Float64Array(2 * FAR + 1);
  // What is louder in a is mostly a's singer, whose voice reaches b later. b's singer reaches a later. So each singer gets an own
  // result, and in the middle of the two the way through the room cancels out.
  const singers = [
    { coincided: list(), votes: [] },
    { coincided: list(), votes: [] },
  ];
  const balance = energy(b.sound) / energy(a.sound);
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  const from = Math.max(a.start, b.start);
  const to = Math.min(a.start + a.sound.length / RATE, b.start + b.sound.length / RATE);
  const pieces = Math.floor(((to - from) * RATE) / SIZE - 1) * 2 + 1; // each overlaps half of the next one
  for (let piece = 0; piece < pieces; piece++) {
    const time = from + (piece * SIZE) / RATE / 2;
    const i = Math.round((time - a.start) * RATE);
    const k = Math.round((time - b.start) * RATE);
    for (let n = 0; n < SIZE; n++) {
      const soft = Math.sin((Math.PI * n) / SIZE) ** 2;
      re[flipped[n]] = soft * a.sound[i + n];
      im[flipped[n]] = soft * b.sound[k + n];
    }
    transform(re, im);
    // Both sounds went through together as one complex number, and are taken apart again for each pitch. Only the phase of
    // b against a is kept: so every pitch counts the same, and the singer close to the microphone doesn't drown the rest.
    const parts = singers.map(() => [new Float64Array(SIZE), new Float64Array(SIZE)]);
    for (let f = LOW | 0; f < HIGH; f++) {
      const g = SIZE - f;
      const [ar, ai, br, bi] = [re[f] + re[g], im[f] - im[g], im[f] + im[g], re[g] - re[f]];
      const [r, q] = [ar * br + ai * bi, ar * bi - ai * br];
      const size = Math.hypot(r, q);
      if (!size) continue;
      const [x, y] = parts[(ar * ar + ai * ai) * balance > br * br + bi * bi ? 0 : 1];
      x[flipped[f]] = r / size;
      y[flipped[f]] = q / size;
    }
    singers.forEach((singer, who) => {
      const [x, y] = parts[who];
      transform(x, y); // forwards instead of backwards: that only turns the result around
      for (let s = -FAR; s <= FAR; s++) singer.coincided[s + FAR] += x[(SIZE - s) % SIZE] ** 2 + y[(SIZE - s) % SIZE] ** 2;
      if (piece % PART < PART - 1 && piece < pieces - 1) return;
      singer.votes.push(vote(singer.coincided));
      singer.coincided = list();
    });
  }
  const results = DRIFTS.map((drift) => ({
    drift,
    found: singers.map(({ votes }) => elect(votes, drift)).sort((p, q) => q.sure - p.sure),
  }));
  const total = ({ found: [p, q] }) => p.sure + q.sure;
  const {
    found: [first, second],
  } = results.reduce((m, r) => (total(r) > total(m) ? r : m));
  const both = second.sure > SURE && Math.abs(first.best - second.best) < NEAR;
  return { late: ((both ? (first.best + second.best) / 2 : first.best) - FAR) / RATE, sure: first.sure };
}

// Runs as a worker, because it takes a second or two
onmessage = ({ data: [a, b] }) => {
  const { late, sure } = compare(a, b);
  postMessage(sure > SURE ? late : 0);
};
