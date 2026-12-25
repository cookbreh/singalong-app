// Points for Party mode. Run with: node --test
import assert from 'node:assert/strict';
import test from 'node:test';
import { flow, hearLoudness, ownLevel, points, standing, sungWords, turnOf } from '../app/points.js';
import { readPieces } from '../app/match.js';

/* ---------- Flow ---------- */
const sr = 1000;
const RATE = 20; // slots a second
const lines = Array.from({ length: 12 }, (_, i) => ({ t: 5 + 4 * i, text: 'about thirty letters are in here' })); // sung for about 2.5 seconds
const LENGTH = 55;
// The loudness of a microphone that hears a voice from each line's time, `late` seconds later, over quiet noise or music
const sung = ({ voice = -25, quiet = -65, late = () => 0, skip = () => false } = {}) => {
  const slots = Array(LENGTH * RATE).fill(quiet);
  lines.forEach(({ t }, i) => !skip(i) && slots.fill(voice, Math.round((t + late(i)) * RATE), Math.round((t + late(i) + 2.4) * RATE)));
  return slots;
};
const OWN = -25;

test('sound becomes one number for every 50 ms, at its place in the song', () => {
  const pcm = Float32Array.from({ length: 100 }, (_, i) => (i < 50 ? 0.1 : 0.01) * (i % 2 ? 1 : -1));
  const slots = hearLoudness([], { start: 0.5, pcm, sr });
  assert.deepEqual(
    slots.map((v) => Math.round(v)),
    [, , , , , , , , , , -20, -40],
  );
  hearLoudness(slots, { start: 0.55, pcm, sr }); // sung again from there: the new sound counts
  assert.deepEqual(slots.slice(10).map(Math.round), [-20, -20, -40]);
  assert.equal(hearLoudness([], { start: 0.52, pcm: pcm.subarray(0, 60), sr }).length, 0); // no whole slot
});
test('the own level needs a voice', () => {
  assert.equal(ownLevel([-65, -64, -30, -25, -25, -24, -26, -66, -65, -65]), -25);
  assert.equal(ownLevel(Array(60).fill(-45)), null); // a fan
  assert.equal(ownLevel([-90, -90, -60, -60, -60]), null);
  assert.equal(ownLevel([-120, -120, ...Array(60).fill(-45)]), null); // the same fan, and a microphone that was just starting
  assert.equal(ownLevel([]), null);
});
test('who sings every line in time gets everything', () => {
  const all = flow(sung(), lines, OWN);
  assert.ok(all.lines.every((line) => line.sung && line.inTime && line.late === 0));
  assert.equal(all.row, 12);
  assert.equal(all.music, false);
  assert.equal(points(all), 1000);
});
test('silence, a fan and soft music from loudspeakers give nothing', () => {
  for (const quiet of [-65, -45, -38]) assert.equal(points(flow(sung({ skip: () => true, quiet }), lines, OWN)), 0);
});
test('loud music from loudspeakers is noticed', () => {
  assert.equal(flow(sung({ quiet: -35 }), lines, OWN).music, true);
  assert.equal(flow(sung({ quiet: -50 }), lines, OWN).music, false);
});
test('half of the lines gives about half of the points, and no long row', () => {
  const half = flow(sung({ skip: (i) => i % 2 }), lines, OWN);
  assert.equal(half.row, 1);
  assert.ok(points(half) > 400 && points(half) < 500);
});
test('the same delay in the whole song costs nothing, lines beside the others do', () => {
  assert.equal(points(flow(sung({ late: () => 0.6 }), lines, OWN)), 1000);
  const late = flow(sung({ late: () => 1 }), lines, OWN);
  assert.ok(late.lines.every(({ sung, inTime, late }) => sung && !inTime && late === 1));
  const { lines: judged, row } = flow(sung({ late: (i) => (i === 5 ? -0.8 : 0.2) }), lines, OWN);
  assert.deepEqual(
    judged.flatMap(({ inTime }, i) => (inTime ? [] : [i])),
    [5],
  );
  assert.ok(judged[5].late < 0);
  assert.equal(row, 6);
});
test('nobody can tell when a line began if the voice never rests', () => {
  const { lines: judged } = flow(Array(LENGTH * RATE).fill(-25), lines, OWN);
  assert.ok(judged.every(({ sung, late, inTime }) => sung && late === null && inTime === null));
});
test('while you sing, only the lines that are over are judged', () => {
  const heard = sung().slice(0, 13 * RATE);
  assert.equal(flow(heard, lines, OWN, 7).lines.length, 0);
  assert.equal(flow(heard, lines, OWN, 13).lines.length, 2);
  assert.ok(flow(heard, lines, OWN, 13).lines.at(-1).sung);
});
test('lines that were never heard were not sung', () => {
  const heard = [];
  sung().forEach((level, slot) => slot < 21 * RATE && (heard[slot] = level));
  assert.equal(flow(heard, lines, OWN).row, 4);
  assert.equal(points(flow([], lines, OWN)), 0);
  assert.equal(flow([], lines, OWN).music, false);
});
test('empty lines and signs count neither for nor against you', () => {
  const some = lines.map((line, i) => (i % 3 ? line : { ...line, text: i ? '♪' : '' }));
  const all = flow(sung({ skip: (i) => i % 3 === 0 }), some, OWN);
  assert.equal(all.lines[0], null);
  assert.equal(all.row, 8);
  assert.equal(points(all), 1000);
  assert.equal(points(flow([], [], OWN)), 0);
});

/* ---------- Words ---------- */
const PIECES = ['▁la', '▁le', '▁so', 'na', 'ri', 'to', '▁mi', 'ku', 'pe', ...'laesonrit', 'silence'];
const pieces = readPieces(PIECES.map((piece, i) => `${piece} ${i}`).join('\n'));
const texts = ['la na so ri', 'le to la na ri', 'so na to le ri', 'la to so ri na'];
const song = texts.map((text, i) => ({ t: 2 + 4 * i, text: text.replace(/ (na|ri|to)/g, '$1') }));
// What the model would give for these lines: each piece for one row, silence between them
function hears(texts, late = 0) {
  const rows = 240;
  const heard = new Float32Array(rows * PIECES.length).fill(Math.log(0.0001));
  const place = (row, piece) => (heard[row * PIECES.length + PIECES.findIndex((p) => p.endsWith(piece))] = Math.log(0.99));
  const spoken = new Set();
  texts.forEach((text, i) =>
    text.split(' ').forEach((piece, k) => {
      const row = Math.round((2 + 4 * i + late) / 0.08) + 4 * k;
      spoken.add(row);
      place(row, piece);
    }),
  );
  for (let row = 0; row < rows; row++) if (!spoken.has(row)) place(row, 'silence');
  return [heard, rows, pieces, song, 0, 0.08];
}
const everyLine = { lines: song.map(() => ({ sung: true, late: null, inTime: null })), row: 4 };

test('all words of the right lyrics are found, with their time', () => {
  const words = sungWords(...hears(texts, 0.24));
  assert.deepEqual(
    words.map(({ sung, of }) => [sung, of]),
    [
      [2, 2],
      [2, 2],
      [2, 2],
      [2, 2],
    ],
  );
  assert.ok(words.every(({ late, inTime }) => inTime && Math.abs(late - 0.24) < 0.05));
  assert.equal(points(everyLine, words), 1000);
});
test('silence and other words give nothing', () => {
  for (const other of [[], ['mi ku pe', 'mi pe mi ku', 'ku pe ku', 'mi mi mi mi']])
    assert.equal(points(everyLine, sungWords(...hears(other))), 0);
});
test('lyrics in letters that the model has no pieces for are judged by flow alone', () => {
  const [heard, rows] = hears(texts);
  const words = sungWords(
    heard,
    rows,
    pieces,
    song.map(({ t }) => ({ t, text: 'さくら' })),
    0,
    0.08,
  );
  assert.ok(words.every(({ of }) => of === 0));
  assert.equal(points({ ...everyLine, lines: everyLine.lines.map((line, i) => ({ ...line, sung: i % 2 === 0 })), row: 0 }, words), 450);
});
test('words only count where the singer was heard', () => {
  const silent = { lines: song.map(() => ({ sung: false, late: null, inTime: null })), row: 0 };
  const words = sungWords(...hears(texts));
  assert.ok(points(silent, words) <= 100);
  const first = { ...silent, lines: silent.lines.map((line, i) => ({ ...line, sung: !i })) };
  assert.ok(points(first, words) < 500);
});

/* ---------- The party ---------- */
const named = (name, ...points) => ({ name, points });
test('everybody sings one song in each round, in the same order', () => {
  const players = [named('Ana'), named('Max'), named('Mia')];
  const turns = [];
  for (let turn; (turn = turnOf(players)); turn.player.points.push(1)) turns.push(turn.player.name + turn.round);
  assert.equal(turns.join(' '), 'Ana1 Max1 Mia1 Ana2 Max2 Mia2 Ana3 Max3 Mia3');
});
test('who comes later sings until they have as many songs as the others', () => {
  assert.equal(turnOf([named('Ana', 5, 5), named('Max', 5), named('Mia')]).player.name, 'Mia');
  assert.equal(turnOf([named('Ana', 5, 5, 5)]), null);
});
test('the best is first, and the same points give the same place', () => {
  const places = standing([named('Ana', 100, 200), named('Max', 900), named('Mia', 300), named('Tom')]);
  assert.deepEqual(
    places.map(({ player, total, place }) => [player.name, total, place]),
    [
      ['Max', 900, 1],
      ['Ana', 300, 2],
      ['Mia', 300, 2],
      ['Tom', 0, 4],
    ],
  );
});
