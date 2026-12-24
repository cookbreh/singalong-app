// Background worker: downloads the speech model, or lets it hear a song and finds when each line is sung.
// In: nothing (only download), or { sound (16 kHz, one channel), start, lines, guess }. Out: { part } from 0 to 1,
// then { done, times }, or { error }.
import * as ort from './ort.js?v=7';
import { BANDS, logMel } from './mel.js?v=7';
import { loadModel } from './model.js?v=7';
import { matchLines, readPieces } from './match.js?v=7';

const FRAMES = 8; // steps of 10 ms that the model turns into one row
const PIECE = 300; // rows that it hears at once: 24 seconds
const EDGE = 25; // rows at both ends of a piece that it hears worse: they are heard twice and thrown away once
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

async function hear(model, sound, onPart) {
  ort.env.wasm.numThreads = 1; // more would need special headers from the server
  ort.env.wasm.wasmPaths = { wasm: new URL('ort.wasm', import.meta.url).href };
  const session = await ort.InferenceSession.create(model);
  const mel = logMel(sound);
  const steps = mel.length / BANDS;
  const rows = Math.ceil(steps / FRAMES);
  let heard;
  for (let from = 0, to = 0; to < rows; from = to) {
    const start = Math.max(0, from - EDGE);
    to = Math.min(rows, from + PIECE - 2 * EDGE);
    const { logprobs } = await session.run(input(mel, start * FRAMES, Math.min(steps, (to + EDGE) * FRAMES)));
    const tokens = logprobs.dims[2];
    heard ||= new Float32Array(rows * tokens);
    heard.set(logprobs.data.subarray((from - start) * tokens, (to - start) * tokens), from * tokens);
    onPart(to / rows);
  }
  return { heard, rows };
}

onmessage = async ({ data: work }) => {
  try {
    const { model, tokens } = await loadModel((part) => work || postMessage({ part }));
    if (!work) return postMessage({ done: true });
    const { sound, start, lines, guess } = work;
    const { heard, rows } = await hear(model, sound, (part) => postMessage({ part }));
    postMessage({ done: true, times: matchLines(heard, rows, readPieces(tokens), lines, guess, start + EARLY, 0.08) });
  } catch (e) {
    postMessage({ error: String(e.message || e) });
  }
};
