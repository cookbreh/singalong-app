// The microphone, and recording a voice in step with the song.
import { $, clamp, el, median, now, settings, state } from './base.js?v=47';
import { clock } from './player.js?v=47';
import { audioContext } from './sound.js?v=47';
import { claim, savePart } from './storage.js?v=47';
import { barsIn, drawBars } from './wave.js?v=47';

const MIC_ERRORS = {
  NotAllowedError: 'The microphone is blocked. Press the icon next to the web address, allow the microphone, and try again.',
  NotFoundError: 'No microphone found. Plug one in and try again.',
  NotReadableError: 'Another program is using the microphone. Close it and try again.',
};
// v: how loud, 0 to 1. The mouth in the name sings along, and while you record the strip shows a bar for every two pieces of sound
const mouth = document.querySelector('h1 svg');
let bars = [];
let count = 0;
const showLevel = (v) => {
  $('micLevel').style.transform = `scaleX(${v})`;
  mouth.style.setProperty('--open', v ? (0.42 + 0.85 * v).toFixed(2) : 1);
  if (!state.recording) return;
  const last = count++ % 2 ? bars.pop() : 0;
  bars.push(Math.max(last, v * v));
  drawBars($('live'), bars.slice(-barsIn($('live'))));
};

async function micStream() {
  if (!navigator.mediaDevices) throw Error('This page gets no microphone. Start the app with the start file, in Chrome or Edge.');
  const ask = (id) =>
    navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: $('noPhones').checked || !!state.singer, // in Party mode the room hears the song
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
        ...(id && { deviceId: { exact: id } }),
      },
    });
  try {
    return await ask(onPhone() ? settings.get('mic', '') : $('mic').value).catch((e) => {
      if (e.name !== 'OverconstrainedError') throw e;
      return ask(''); // the chosen microphone was unplugged
    });
  } catch (e) {
    // The phone hears: this device records silence, and the voice of the phone takes its place
    if (onPhone() && phoneHears) return (await audioContext()).createMediaStreamDestination().stream;
    if (onPhone()) throw Error('Look at the phone: allow the microphone there. This computer has none.');
    throw Error(MIC_ERRORS[e.name] || 'The microphone did not start: ' + e.message);
  }
}

let workletReady;
export async function openMic() {
  const ctx = await audioContext();
  const stream = await micStream();
  const stop = () => stream.getTracks().forEach((t) => t.stop());
  try {
    workletReady ||= ctx.audioWorklet.addModule('recorder-worklet.js?v=47').catch(() => {
      workletReady = null; // so that the next press asks for it again
      throw Error('a part of the app is missing. Check your internet connection and try again.');
    });
    await workletReady;
    const tap = new AudioWorkletNode(ctx, 'voice-tap', { channelCount: 1, channelCountMode: 'explicit' });
    const input = ctx.createMediaStreamSource(stream);
    const mute = new GainNode(ctx, { gain: 0 }); // keeps the recorder running without playing you back
    input.connect(tap).connect(mute).connect(ctx.destination);
    const mic = {
      ctx,
      stream, // the video records it too
      delay: stream.getAudioTracks()[0].getSettings().latency || 0,
      loudest: 0,
      onSound: null,
      off: () => stream.getAudioTracks().every((t) => t.muted || t.readyState === 'ended'),
      close() {
        tap.port.onmessage = null;
        for (const node of [input, tap, mute]) node.disconnect();
        stop();
        showLevel(0);
      },
    };
    tap.port.onmessage = ({ data }) => {
      const peak = data.pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      mic.loudest = Math.max(mic.loudest, peak);
      showLevel(clamp(1 + Math.log10(peak + 1e-5) / 2.5, 0, 1));
      mic.onSound?.(data);
    };
    listMics();
    return mic;
  } catch (e) {
    stop();
    throw Error('The microphone did not start: ' + e.message);
  }
}

/* ---------- The screen would switch itself off while you sing ---------- */
let awake = null;
function maySleep() {
  awake?.then((lock) => lock?.release());
  awake = null;
}
// iPhones allow this only right after a tap
export function stayAwake() {
  maySleep();
  awake = navigator.wakeLock?.request('screen').catch(() => {}) || Promise.resolve();
}
// main.js calls this all the time: it asks only when something has changed
export const keepAwake = (on) => on !== !!awake && (on ? stayAwake() : maySleep());
// Back from another app or the locked screen: the browser has let go of the screen and perhaps of the sound
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !awake) return;
  stayAwake();
  if (workletReady) audioContext(); // without a microphone there is no sound of ours to wake up
});

/* ---------- Recording: every piece is tied to its place in the song ---------- */
let mic, pieces, saver;
export const heardHere = () => mic.loudest >= 0.01;
export const micStopped = () => mic.off(); // unplugged, or taken by a phone call
export const recordedSeconds = () => pieces.reduce((sum, p) => sum + p.n, 0) / mic.ctx.sampleRate;

function setRecording(on) {
  state.recording = on;
  document.body.classList.toggle('recording', on);
}
// about: { song, sungWith }, for the case that the browser closes before the recording is saved under this id
// No id: nothing goes to the disk, because another device records the same (camera.js), or in Party mode nothing is kept
export function beginRecording(openedMic, id, about) {
  mic = openedMic;
  mic.id = id;
  ({ pieces, hear: mic.onSound } = songPieces(mic.ctx, mic.delay, 0.4));
  mic.loudest = count = 0;
  bars = [];
  setRecording(true);
  if (!id) return;
  claim(id);
  savePart(id, 'about', 0, { ...about, made: Date.now() }).catch(() => {}); // a full disk: the recording goes on in memory
  saver = setInterval(saveSound, 1000);
}
// Puts what was sung since the last time on the disk
let saving = Promise.resolve();
let saves = 0;
export function saveSound() {
  const { id } = mic;
  const all = pieces;
  const save = async () => {
    const until = all.map((piece) => piece.parts.length);
    const news = all
      .map(({ starts, whens, parts, saved = 0, ...piece }, i) => {
        const rest = (list) => list.slice(saved, until[i]);
        return { ...piece, i, starts: rest(starts), whens: rest(whens), parts: rest(parts) };
      })
      .filter(({ parts }) => parts.length);
    if (!news.length) return;
    await savePart(id, 'sound', saves++, news);
    all.forEach((piece, i) => (piece.saved = until[i])); // only now: what didn't fit is tried again
  };
  return (saving = saving.then(save).catch(() => {}));
}
// The pieces again, from the disk
export function savedPieces(parts) {
  const all = [];
  for (const { i, starts, whens, parts: sound, ...piece } of parts.flat()) {
    const into = Object.assign((all[i] ||= { starts: [], whens: [], parts: [] }), piece);
    into.starts.push(...starts);
    into.whens.push(...whens);
    into.parts.push(...sound);
  }
  return all.filter(Boolean);
}
// Sorts sound into pieces without a break in the song. hear.js uses it too, for the song's own sound.
// `delay`: so much later the sound gets here. `after`: so much sound still counts after the last time the player reported.
export function songPieces(ctx, delay, after) {
  const pieces = [];
  let waiting = [];
  const rate = ctx.sampleRate;
  const hear = ({ t, pcm }) => {
    if (!clock.running) {
      waiting.push({ t, pcm });
      if (waiting.length > (1.2 * rate) / pcm.length) waiting.shift();
      return;
    }
    const sungAt = (time) => clock.at(now() + time - ctx.currentTime) - delay;
    let piece = pieces.at(-1);
    const add = (time, part) => {
      piece.heard ??= time; // on the sound card's clock
      piece.starts.push(sungAt(time) - piece.n / rate);
      piece.whens.push(now() + time - ctx.currentTime - delay - piece.n / rate);
      piece.parts.push(part);
      piece.n += part.length;
      piece.end = clock.last + after;
    };
    // A new piece after every jump of the song, and after a gap in the sound: a phone call, or a phone that was locked
    if (piece?.epoch !== clock.epoch || Math.abs(sungAt(t) - piece.n / rate - piece.starts[0]) > 0.3) {
      piece = { epoch: clock.epoch, rate, parts: [], starts: [], whens: [], n: 0, end: 0 };
      pieces.push(piece);
      // It takes a moment to be sure the song is running: add what was sung meanwhile
      for (const w of waiting) if (sungAt(w.t) >= clock.from - 0.03) add(w.t, w.pcm);
    }
    waiting = [];
    add(t, pcm);
  };
  return { pieces, hear };
}

// Where a piece begins in the song, and how much of it counts: sound from after the song stood still (an ad, a pause) is cut off
export function placed({ starts, whens, parts, n, end, rate, heard }) {
  const start = median(starts);
  return { start, parts, heard, when: median(whens), n: Math.min(n, Math.round((end - start) * rate)) };
}
// The last seconds that were sung without a break, for listening along
export function newestSound(seconds) {
  const sr = mic.ctx.sampleRate;
  const { start, parts, n } = placed(pieces.at(-1));
  const from = Math.max(0, n - seconds * sr);
  const pcm = new Float32Array(n - from);
  let at = -from;
  for (const part of parts) {
    if (at + part.length > 0 && at < pcm.length) pcm.set(part.subarray(Math.max(0, -at), pcm.length - at), Math.max(0, at));
    at += part.length;
  }
  return { start: start + from / sr, sr, pcm };
}

// Returns { start, sr, pcm, loudest, pieces }, or null if the song never played. The pieces are for the video (video.js):
// `heard` is the moment of their first sound on the sound card's clock, `when` the same on now()
export function endRecording(keepMic) {
  mic.onSound = null;
  clearInterval(saver);
  if (!keepMic) mic.close();
  setRecording(false);
  const result = joinPieces(pieces);
  pieces = []; // frees the memory
  return result && { ...result, loudest: mic.loudest };
}
export function joinPieces(pieces) {
  const sr = pieces[0]?.rate;
  const sung = pieces.map(placed).filter((p) => p.n > sr * 0.1);
  if (!sung.length) return null;

  const start = Math.min(...sung.map((p) => p.start));
  const end = Math.max(...sung.map((p) => p.start + p.n / sr));
  const pcm = new Float32Array(Math.ceil((end - start) * sr) + 1);
  const fade = sr * 0.004;
  // If a part was sung twice, the later one wins
  for (const { start: from, parts, n } of sung) {
    let to = Math.round((from - start) * sr);
    let i = 0;
    for (const part of parts) {
      for (let k = 0; k < part.length && i < n; k++, i++, to++) {
        const g = Math.min(1, i / fade, (n - i) / fade);
        pcm[to] = pcm[to] * (1 - g) + part[k] * g;
      }
    }
  }
  const placedAt = sung.map((p) => ({ from: p.start, to: p.start + p.n / sr, heard: p.heard, when: p.when }));
  return { start, sr, pcm, pieces: placedAt };
}

/* ---------- Microphone window ---------- */
let test;
// While a phone is the camera, it can record the voice too (camera.js). This device's own microphone goes on, in case the phone hears nothing
let phoneMic = null;
let phoneHears = false; // its microphone is open
export const onPhone = () => $('mic').value === 'phone';
export function offerPhone(on, hears) {
  phoneHears = hears;
  if (on === !!phoneMic) return;
  phoneMic = on ? el('option', { value: 'phone', textContent: 'Phone' }) : null;
  listMics();
}
async function listMics() {
  const devices = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) || [];
  const mics = devices.filter((d) => d.kind === 'audioinput' && d.label && d.deviceId !== 'default');
  const chosen = onPhone() && phoneMic ? 'phone' : settings.get('mic', '');
  $('mic').replaceChildren(
    el('option', { value: '', textContent: 'Default microphone' }),
    ...mics.map((d) => el('option', { value: d.deviceId, textContent: d.label })),
    phoneMic || '',
  );
  if ([...$('mic').options].some((o) => o.value === chosen)) $('mic').value = chosen;
  if (!test) endTest();
}
function endTest() {
  test?.close();
  test = null;
  $('micTest').textContent = 'Test';
  $('micTest').hidden = onPhone();
  $('micMsg').textContent = onPhone()
    ? 'The phone records your voice. If this computer has a microphone, it listens too, in case the phone hears nothing.'
    : 'Press Test and sing. The line should move.';
}
async function startTest() {
  try {
    test = await openMic();
    $('micTest').textContent = 'Stop';
    $('micMsg').textContent = 'Sing something. If the line stays still, choose another microphone.';
  } catch (e) {
    $('micMsg').textContent = e.message;
  }
}
$('micTest').onclick = () => (test ? endTest() : startTest());
$('micBtn').onclick = () => $('micDlg').showModal();
$('micDlg').onclose = endTest;
$('mic').onchange = () => {
  const testing = !!test;
  endTest();
  if (onPhone()) return;
  settings.set('mic', $('mic').value);
  if (testing) startTest();
};
$('noPhones').checked = settings.get('noPhones', false);
$('noPhones').onchange = () => settings.set('noPhones', $('noPhones').checked);
listMics();
