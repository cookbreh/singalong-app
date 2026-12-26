// Background worker: downloads the speech model, or lets it hear a song and finds when each line is sung.
// In: nothing (only download), or { sound (16 kHz, one channel), start, lines, guess }. Out: { part } from 0 to 1,
// then { done, times }, or { error }. With { words: true } and lines with their times, it counts the sung words of each line instead.
// While you sing, it listens along. In: { lines }, then again and again { sound, start, guess }. Out: { times } each time.
// It listens to the song itself in the same way. Then { more } says that more sound waits already, so the lines are looked for
// later, and { last, guess } without sound asks for the times that are good enough to keep. Out: { done, times }.
import * as ort from './ort.js?v=47';
import { BANDS, logMel } from './mel.js?v=47';
import { loadModel } from './model.js?v=47';
import { matchLines, readPieces } from './match.js?v=47';
import { sungWords } from './points.js?v=47';

const FRAMES = 8; // steps of 10 ms that the model turns into one row
const PIECE = 300; // rows that it hears at once: 24 seconds
const EDGE = 25; // rows at both ends of a piece that it hears worse: they are heard twice and thrown away once
const ROW = 0.08; // seconds
const EARLY = 0.16; // it reports each sound this many seconds too early

// The bands of steps `from` to `to`, band after band, each with average 0 and spread 1
function input(mel, from, to) {
  const n = to - from;
  const x = new Float32Array(BANDS * n);
  for (let b = 0; b < BANDS; b++) {
    const band = x.subarray(b * n, (b + 1) * n);
    for (let i = 0; i < n; i++) band[i] = mel[(from + i) * BANDS + b];
    const mean = band.reduce((sum, v) => sum + v, 0) / n;
    const spread = Math.sqrt(band.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (n - 1)) + 1e-5;
    band.forEach((v, i) => (band[i] = (v - mean) / spread));
  }
  return { audio_signal: new ort.Tensor('float32', x, [1, BANDS, n]), length: new ort.Tensor('int64', [BigInt(n)], [1]) };
}

async function openModel() {
  const { model, tokens } = await loadModel(() => {});
  ort.env.wasm.numThreads = 1; // more would need special headers from the server
  ort.env.wasm.wasmPaths = { wasm: new URL('ort.wasm', import.meta.url).href };
  return { session: await ort.InferenceSession.create(model), pieces: readPieces(tokens) };
}
// What the model hears in these rows: { data, dims: [1, rows, tokens] }
async function hear(session, mel, from = 0, to = Infinity) {
  const steps = mel.length / BANDS;
  return (await session.run(input(mel, from * FRAMES, Math.min(steps, to * FRAMES)))).logprobs;
}

async function listen({ sound, start, lines, guess, words }) {
  const { session, pieces } = await openModel();
  const mel = logMel(sound);
  const rows = Math.ceil(mel.length / BANDS / FRAMES);
  let heard;
  for (let from = 0, to = 0; to < rows; from = to) {
    const first = Math.max(0, from - EDGE);
    to = Math.min(rows, from + PIECE - 2 * EDGE);
    const { data, dims } = await hear(session, mel, first, to + EDGE);
    const tokens = dims[2];
    heard ||= new Float32Array(rows * tokens);
    heard.set(data.subarray((from - first) * tokens, (to - first) * tokens), from * tokens);
    postMessage({ part: to / rows });
  }
  if (words) return sungWords(heard, rows, pieces, lines, start + EARLY, ROW);
  return matchLines(heard, rows, pieces, lines, guess, start + EARLY, ROW);
}

let along; // while you sing: the model, the lines, and what was heard in each row of the song so far
async function listenAlong({ sound, start, guess, more, last }) {
  const { session, pieces, lines, song } = along;
  if (sound) {
    const { data, dims } = await hear(session, logMel(sound));
    const [, rows] = dims;
    const tokens = (along.tokens = dims[2]);
    const first = Math.max(0, Math.round(start / ROW));
    // The model hears the ends of a piece worse, but the newest rows help to keep up. The next piece replaces them.
    for (let r = 0; r < rows; r++) if (r >= EDGE || !song[first + r]) song[first + r] = data.slice(r * tokens, (r + 1) * tokens);
  }
  const { tokens } = along;
  if (more || !tokens) return {};
  const from = song.findIndex(Boolean);
  const heard = new Float32Array((song.length - from) * tokens).fill(-20);
  for (let r = from; r < song.length; r++) {
    if (song[r]) heard.set(song[r], (r - from) * tokens);
    else heard[(r - from + 1) * tokens - 1] = 0; // nothing was recorded here: silence
  }
  return matchLines(heard, song.length - from, pieces, lines, guess, from * ROW + EARLY, ROW, last ? undefined : 2);
}

onmessage = async ({ data: work }) => {
  try {
    if (!work) {
      await loadModel((part) => postMessage({ part }));
      postMessage({ done: true });
    } else if (along) postMessage({ times: await listenAlong(work), done: work.last });
    else if (work.sound) postMessage({ done: true, times: await listen(work) });
    else {
      along = { ...(await openModel()), lines: work.lines, song: [] };
      postMessage({ times: {} });
    }
  } catch (e) {
    postMessage({ error: String(e.message || e) });
  }
};
