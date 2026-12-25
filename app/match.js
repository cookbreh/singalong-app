// Matches known lyrics to what the speech model heard: when does each line begin?
// The model gives, for every 80 ms, how likely each of its word pieces is. A path through the recording visits the lines
// in order. Lines may be left out, and between them anything may be heard. The best path tells the times.
import { median, plainLetters } from './base.js?v=41';

const WORST = 10; // a piece that doesn't fit at all costs no more than this, so one wrong word doesn't spoil a line
const LEFT_OUT = 2; // cost of leaving out a line, for each letter
const SLOW = 3; // cost of a second of silence inside a line
const OUTSIDE = 1; // highest cost of 80 ms between the lines
const FAR = 0.3; // cost of a second away from the guessed time
const RARE = 0.5; // how much rare pieces count more than frequent ones
const SURE = 5; // how much better than any other place a line must fit
const CLEAR = 8; // the same, for a line that fits really well

// tokens.txt has one piece in each row. The same letters occur several times (capitals, accents, other languages):
// they count together, because the model often writes one language with the letters of another. Column 0 is for silence and punctuation.
export function readPieces(text) {
  const tokens = text
    .trimEnd()
    .split('\n')
    .map((row) => row.replace(/ \d+$/, ''));
  const columns = new Map();
  const columnOf = tokens.map((token, i) => {
    if (i === tokens.length - 1 || ['.', ',', '?', '-', '<unk>'].includes(token)) return 0;
    const letters = plainLetters(token.replace('▁', ' '));
    if (!letters) return 0;
    if (!columns.has(letters)) columns.set(letters, columns.size + 1);
    return columns.get(letters);
  });
  return { columns, columnOf, longest: Math.max(...[...columns.keys()].map((letters) => letters.length)) };
}

// Every way to cut a line into pieces: [from letter, to letter, column]. Labels such as [Refren], (x2) or 2x are not sung.
export function cutLine(line, { columns, longest }) {
  const words = plainLetters(line)
    .replaceAll('’', "'")
    .replace(/\[[^\]]*\]|\(?(?<![\p{L}\p{N}])(x\s?\d+|\d+\s?x)(?![\p{L}\p{N}])\)?/gu, ' ')
    .split(/[^\p{L}\p{N}']+/u)
    .map((word) => [...word].filter((letter) => columns.has(letter)).join(''));
  const text = words.map((word) => word && ' ' + word).join('');
  const cuts = [];
  for (let from = 0; from < text.length; from++)
    for (let to = from + 1; to <= Math.min(text.length, from + longest); to++) {
      const column = columns.get(text.slice(from, to));
      if (column) cuts.push([from, to, column]);
    }
  return { text, length: text.length, cuts };
}

// Goes through the recording once, from the start or (back) from the end, where lines and letters are turned around too.
// before[line * rows + t]: best path up to t in which this line and all after it are still to come.
// done[line * rows + t]: best path in which this line ends exactly at t (or begins there, if back).
function sweep({ fit, outside, rows, width, lines, distance, pause }, back) {
  const n = lines.length;
  const real = (line) => (back ? n - 1 - line : line);
  const first = []; // where each line's letters begin and end in one long row of letters
  const last = [];
  const from = [];
  const to = [];
  const column = [];
  const lineOf = [];
  let letters = 0;
  for (let line = 0; line < n; line++) {
    const { length, cuts } = lines[real(line)];
    first.push(letters);
    last.push(letters + length);
    for (const [a, b, c] of cuts) {
      from.push(letters + (back ? length - b : a));
      to.push(letters + (back ? length - a : b));
      column.push(c);
      lineOf.push(line);
    }
    letters += length + 1;
  }
  const inPiece = new Float64Array(from.length).fill(-1e9);
  const resting = new Float64Array(letters).fill(-1e9); // silence before this letter
  const reached = new Float64Array(letters).fill(-1e9);
  const skip = lines.map((_, line) => LEFT_OUT * (last[line] - first[line]));
  const gap = new Float64Array(n + 1);
  for (let line = 0; line < n; line++) gap[line + 1] = gap[line] - skip[line];
  const before = new Float32Array((n + 1) * rows);
  const done = new Float32Array(n * rows);
  for (let step = 0; step < rows; step++) {
    const t = back ? rows - 1 - step : step;
    const row = t * width;
    for (let k = 0; k < from.length; k++) {
      const line = lineOf[k];
      const start = from[k] === first[line] ? gap[line] - (back ? 0 : distance(line, t)) : reached[from[k]];
      inPiece[k] = Math.max(inPiece[k], start) + fit[row + column[k]];
    }
    for (let i = 0; i < letters; i++) {
      resting[i] = reached[i] + fit[row] - pause;
      reached[i] = -1e9;
    }
    for (let k = 0; k < from.length; k++) if (inPiece[k] > reached[to[k]]) reached[to[k]] = inPiece[k];
    for (let line = 0; line <= n; line++) gap[line] += outside[t];
    for (let line = 0; line < n; line++) {
      const end = reached[last[line]] - (back ? distance(real(line), t) : 0);
      done[real(line) * rows + t] = end;
      gap[line + 1] = Math.max(gap[line + 1], gap[line] - skip[line], end);
    }
    for (let i = 0; i < letters; i++) if (resting[i] > reached[i]) reached[i] = resting[i];
    for (let line = 0; line <= n; line++) before[(back ? n - line : line) * rows + t] = gap[line];
  }
  return { before, done };
}

// How well each piece of the text fits each row: 0 is what the model hears best there, below it the cost. `outside` is the cost of
// a row between the lines. heard: log-probabilities, `rows` times one number for each token.
export function fitOf(heard, rows, { columns, columnOf }, rare = RARE) {
  const width = columns.size + 1;
  const tokens = columnOf.length;
  const fit = new Float32Array(rows * width);
  const usual = new Float64Array(width);
  for (let t = 0; t < rows; t++) for (let i = 0; i < tokens; i++) fit[t * width + columnOf[i]] += Math.exp(heard[t * tokens + i]);
  fit.forEach((chance, i) => (usual[i % width] += chance / rows));
  const bonus = usual.map((chance) => rare * Math.max(Math.log(chance + 1e-20), -9));
  const outside = new Float32Array(rows);
  for (let t = 0; t < rows; t++) {
    const row = fit.subarray(t * width, (t + 1) * width);
    row.forEach((chance, c) => (row[c] = Math.log(chance + 1e-20) - bonus[c]));
    const best = row.reduce((a, b) => Math.max(a, b));
    outside[t] = Math.max(row[0] - best, -OUTSIDE);
    row.forEach((v, c) => (row[c] = Math.max(v - best, -WORST)));
  }
  return { fit, outside, width };
}

// heard and rows: as in fitOf. guess: rough time of each line.
// The first row is at second `start`, and each row lasts `step` seconds. least: so many lines must fit really well. Returns { line: time } for the lines it is sure about.
export function matchLines(heard, rows, pieces, texts, guess, start, step, least = 4) {
  const { fit, outside, width } = fitOf(heard, rows, pieces);
  const lines = texts.map((text, i) => ({ i, ...cutLine(text, pieces) })).filter((line) => line.length);
  const distance = (line, t) => FAR * Math.abs(start + step * t - guess[lines[line].i]);
  const all = { fit, outside, rows, width, lines, distance, pause: SLOW * step };
  const there = sweep(all, false);
  const back = sweep(all, true);
  const times = {};
  let skipped = 0;
  let clear = 0; // lines that fit really well
  lines.forEach(({ i, length }, line) => {
    const at = line * rows;
    const skip = LEFT_OUT * length;
    const total = new Float64Array(rows); // the best path in which this line begins at t
    let best = 0;
    let other = -Infinity; // the best path without this line, or with this line more than a second away
    for (let t = 0; t < rows; t++) {
      total[t] = back.done[at + t] + (t ? there.before[at + t - 1] : -skipped);
      if (total[t] > total[best]) best = t;
      if (t) other = Math.max(other, there.before[at + t - 1] + back.before[at + rows + t] - skip);
    }
    for (let t = 0; t < rows; t++) if (Math.abs(t - best) * step > 1) other = Math.max(other, total[t]);
    const sure = total[best] - other;
    if (sure > SURE) times[i] = start + step * best;
    if (sure > CLEAR) clear++;
    skipped += skip;
  });
  // Another song's lyrics seem to fit here and there, but hardly any of their lines fits really well
  const expected = lines.filter(({ i }) => guess[i] >= start && guess[i] <= start + rows * step).length;
  return clear < Math.max(least, expected / 5) ? {} : times;
}

// While a song is heard for the first time, its lines are only found after they were sung. So the next lines after the last
// found one are expected at the pace of the lines found so far. texts: all lines, found: { line: time }. Returns { line: time }.
export function comingLines(texts, found, count = 3) {
  const known = Object.entries(found).map(([line, time]) => [+line, time]);
  if (known.length < 3) return {};
  const amount = (from, to) => texts.slice(from, to).reduce((sum, text) => sum + text.length + 12, 0);
  const paces = []; // seconds for each letter, between the last found lines
  for (let k = Math.max(1, known.length - 8); k < known.length; k++)
    paces.push((known[k][1] - known[k - 1][1]) / amount(known[k - 1][0], known[k][0]));
  const [last, time] = known.at(-1);
  const coming = {};
  for (let line = last + 1; line <= last + count && line < texts.length; line++) coming[line] = time + amount(last, line) * median(paces);
  return coming;
}
