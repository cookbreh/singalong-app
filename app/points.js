// Points for Party mode: how well was a song sung? Knows nothing about the page, so it can be tested alone (tests/points.test.js).
// Flow needs no download: it compares how loud the microphone is with the times of the lines. It can't tell singing from humming.
// Words need the speech model. It can't tell who sings, so they only count in lines where flow heard the singer.
import { clamp, median } from './base.js?v=41';
import { cutLine, fitOf } from './match.js?v=41';

const SLOT = 0.05; // the loudness is kept for every 50 ms of the song, in dB: 0 is as loud as it can be
const FAINT = -50; // what is never louder than this is no voice
const CLEAR = 18; // so many dB louder than the silence around it is a voice. Has to be more than SOFT, or a fan would sing
const SOFT = 12; // so many dB below the singer's own level still counts as singing. Music from loudspeakers has to be softer
const MUSIC = 20; // if the music before the first line is not so many dB softer than the singer, somebody silent may get points
const LETTER = 0.07; // seconds that a letter is sung in most songs
const ENOUGH = 0.3; // so much of a line has to be voice
const REST = 6; // slots without a voice, before one can be seen to begin
const NEAR = 0.4; // so many seconds beside its time a line may begin
const DELAY = 0.4; // a microphone, or the line times, may be so much late in the whole song. That costs no points
const RARE = 0.15; // how much rare pieces count more than frequent ones. As much as in match.js would find words in noise
const WORD = 4; // leaving out a word costs so much, and
const WORD_LETTER = 1.5; // so much for each of its letters. A word that fits worse than that was not sung
const MOST = 0.6; // with fewer letters of a line, its words were found by chance
const ALL = 0.7; // the model misses many words even of the best singers: this part of them counts as all
const LATE = 0.7; // what a line is worth that didn't begin in time
const ROW = 0.1; // so much of the points is for the longest row,
const LONG = 10; // and a row of so many lines gets all of it

// What was heard in these slots, the softest first. A microphone that is just starting gives no sound at all: that isn't heard
const heardIn = (slots) => slots.filter((level) => level > -100).sort((a, b) => a - b);
const loudest = (heard) => heard.at(-1 - Math.floor(heard.length / 10)); // the top tenth doesn't count: a bump, a cough

// Until when a line is sung: at most so many seconds, or until the next line
const endOf = (lines, i, seconds) => Math.min(lines[i].t + seconds, lines.find(({ t }) => t > lines[i].t)?.t ?? Infinity);

// Adds to each line whether it began in time. late: seconds after its time, or null where nobody can tell.
// What all lines have in common is the delay of the microphone, and no fault of the singer.
function withTime(lines) {
  const seen = lines.map((line) => line?.late ?? null).filter((late) => late !== null);
  const delay = seen.length < 3 ? 0 : clamp(median(seen), -DELAY, DELAY);
  return lines.map((line) => line && { ...line, inTime: line.late === null ? null : Math.abs(line.late - delay) <= NEAR });
}
function longestRow(good) {
  let row = 0;
  return Math.max(0, ...good.map((yes) => (row = yes ? row + 1 : 0)));
}

/* ---------- Flow ---------- */
// Puts sound into `slots`: how loud it was at each moment of the song. For the newest sound while you sing, or for a whole recording.
// pcm begins at the song time `start`
export function hearLoudness(slots, { start, pcm, sr }) {
  const place = (slot) => Math.round((slot * SLOT - start) * sr);
  for (let slot = Math.max(0, Math.ceil(start / SLOT - 1e-6)); place(slot + 1) <= pcm.length; slot++) {
    const part = pcm.subarray(place(slot), place(slot + 1));
    slots[slot] = 10 * Math.log10(part.reduce((sum, v) => sum + v * v, 0) / part.length + 1e-12);
  }
  return slots;
}
// The singer's own level, from slots without music: somebody sings a few words before the song. null: no voice was heard
export function ownLevel(slots) {
  const heard = heardIn(slots);
  const level = loudest(heard);
  return level > Math.max(FAINT, heard[0] + CLEAR) ? level : null;
}
// lines: { t, text }. own: see ownLevel. until: the song time now, while you sing: only the lines that are over are judged.
// Returns { lines: { sung, late, inTime } or null for a line without words, row: the longest row of good lines,
// music: true if the loudspeakers are so loud that a silent singer may get points }
export function flow(slots, lines, own, until = Infinity) {
  const part = (from, to) => slots.slice(Math.max(0, Math.round(from / SLOT)), Math.max(0, Math.round(to / SLOT)));
  const over = lines
    .map(({ t, text }, i) => ({ t, end: endOf(lines, i, 0.3 + LETTER * text.length), words: /\p{L}/u.test(text) }))
    .filter(({ end }) => end <= until);
  const sound = over.map(({ t, end, words }) => (words ? part(t, end) : []));
  const level = Math.max(own, loudest(heardIn(sound.flat())) ?? own) - SOFT; // singing is often louder than the few words before the song
  const isVoice = (slot) => slots[slot] > level;
  const begins = (slot) => isVoice(slot) && !Array.from({ length: REST }, (_, k) => slot - 1 - k).some(isVoice);
  const judged = over.map(({ t, end, words }, i) => {
    if (!words) return null;
    const sung = sound[i].filter((loud) => loud > level).length >= (ENOUGH * (end - t)) / SLOT;
    const first = Math.round(t / SLOT);
    const near = Array.from({ length: 41 }, (_, k) => (k % 2 ? k + 1 : -k) / 2); // up to a second beside its time, the nearest first
    const away = sung ? near.find((k) => begins(first + k)) : undefined;
    return { sung, late: away === undefined ? null : away * SLOT };
  });
  const timed = withTime(judged);
  const before = heardIn(part(0, lines[0]?.t - 0.5)); // the song without its singer
  return {
    lines: timed,
    row: longestRow(timed.filter(Boolean).map(({ sung, inTime }) => sung && inTime !== false)),
    music: before.length * SLOT > 1 && median(before) > own - MUSIC,
  };
}

/* ---------- Words ---------- */
// When was each word of a line sung? Goes through the rows once and keeps the best path up to each letter. A path may leave out words.
// Gives the row of each word, or undefined
function findWords({ text, cuts }, { fit, width }, from, to, pause) {
  const words = [...text.matchAll(/ [^ ]+/g)].map(({ index, 0: word }) => [index, index + word.length]);
  const none = { score: -Infinity };
  const better = (a, b) => (b.score > a.score ? b : a);
  const add = ({ sung }, score) => ({ score, sung });
  let paths = Array(text.length + 1).fill(none);
  let inPiece = cuts.map(() => none);
  paths[0] = { score: 0 };
  const leaveOut = () => {
    for (const [a, b] of words) paths[b] = better(paths[b], add(paths[a], paths[a].score - WORD - WORD_LETTER * (b - a - 1)));
  };
  for (let row = from; row < to; row++) {
    leaveOut();
    // Before the first word and after the last one, anything may be heard
    const next = paths.map((path, i) => (i && i < text.length ? add(path, path.score + fit[row * width] - pause) : path));
    inPiece = cuts.map(([a, , column], k) => {
      const start = text[a] === ' ' ? { score: paths[a].score, sung: { word: a, row, before: paths[a].sung } } : paths[a];
      const path = better(start, inPiece[k]);
      return add(path, path.score + fit[row * width + column]);
    });
    cuts.forEach(([, b], k) => (next[b] = better(next[b], inPiece[k])));
    paths = next;
  }
  leaveOut();
  const rowOf = {};
  for (let sung = paths[text.length].sung; sung; sung = sung.before) rowOf[sung.word] = sung.row;
  return words.map(([a, b]) => ({ letters: b - a - 1, row: rowOf[a] }));
}
// How many words of each line were sung. heard, rows and pieces: as in match.js, the first row is at second `start`, each lasts `step`.
// Returns { sung, of, late, inTime } for each line
export function sungWords(heard, rows, pieces, lines, start, step) {
  const fits = fitOf(heard, rows, pieces, RARE);
  const row = (time) => clamp(Math.round((time - start) / step), 0, rows);
  return withTime(
    lines.map(({ t, text }, i) => {
      const words = findWords(cutLine(text, pieces), fits, row(t - 1), row(endOf(lines, i, 3 + 2 * LETTER * text.length) + 1), 3 * step);
      const sung = words.filter((word) => word.row !== undefined);
      const letters = (list) => list.reduce((sum, word) => sum + word.letters, 0);
      if (!sung.length || letters(sung) < MOST * letters(words)) return { sung: 0, of: words.length, late: null };
      const [first] = words;
      return { sung: sung.length, of: words.length, late: first.row === undefined ? null : start + first.row * step - t };
    }),
  );
}

/* ---------- Points ---------- */
// 0 to 1000 for a whole song, however long it is. words: from sungWords, if the model is on this computer
export function points({ lines, row }, words) {
  const byWords = !!words?.some(({ of }) => of); // not for lyrics in letters that the model doesn't know
  const worth = lines.map((line, i) => {
    if (!line) return null;
    const { sung, of, inTime } = words?.[i] ?? {};
    return line.sung * (of ? sung / of : 1) * ((inTime ?? line.inTime) === false ? LATE : 1);
  });
  const counted = worth.filter((v) => v !== null);
  if (!counted.length) return 0;
  const share = counted.reduce((sum, v) => sum + v, 0) / counted.length;
  const best = byWords ? longestRow(counted.map((v) => v > MOST)) : row;
  return Math.round(
    1000 * ((1 - ROW) * Math.min(1, share / (byWords ? ALL : 1)) + ROW * Math.min(1, best / Math.min(LONG, counted.length))),
  );
}

/* ---------- The party ---------- */
// players: [{ name, points: [one number for each song] }]
export const ROUNDS = 3;
// Whose turn is it? The first one with the fewest songs, so somebody may come later or leave. null: everybody sang in all rounds
export function turnOf(players) {
  const fewest = Math.min(...players.map(({ points }) => points.length));
  return fewest < ROUNDS ? { player: players.find(({ points }) => points.length === fewest), round: fewest + 1 } : null;
}
// Everybody with all points and the place, the best first. Who has the same points has the same place
export function standing(players) {
  const all = players.map((player) => ({ player, total: player.points.reduce((sum, v) => sum + v, 0) }));
  return all.sort((a, b) => b.total - a.total).map((one) => ({ ...one, place: 1 + all.filter(({ total }) => total > one.total).length }));
}
