// The Edit step: plays your voice on top of the song, changes it and saves it as a file.
import { $, clamp, el, niceTitle, say, settings, state, toast } from './base.js?v=8';
import { clock } from './player.js?v=8';
import { loadFile, loadSound, saveDetails } from './storage.js?v=8';
import { FX_DELAY, NO_FX, PRESETS, applyPreset, audioContext, changedVoice, effectChain, needsCalculating, toBuffer } from './sound.js?v=8';

let fx = { ...NO_FX, ...settings.get('fx', {}) };
let music = settings.get('music', 70);
export const musicVolume = () => music;
export const newRecordingFx = () => applyPreset('Natural', fx);
const heard = () => ($('bypass').checked ? { ...NO_FX, steady: 0, reverb: 0, vol: fx.vol, shift: fx.shift } : fx);

/* ---------- Which recording ---------- */
let fromStart = true; // the next Listen starts at the beginning of the recording
export function selectTake(take, pcm = null) {
  stopVoice();
  Object.assign(state, { take, pcm });
  voice = null;
  announced = false;
  fromStart = true;
  if (!take) return;
  fx = { ...NO_FX, ...take.fx };
  $('dlMix').hidden = take.song.kind !== 'file';
  $('dl').classList.toggle('solid', take.song.kind !== 'file');
  drawFx();
}
export async function openEdit() {
  const { take } = state;
  if (!state.pcm) {
    const pcm = await loadSound(take.id);
    if (state.take !== take) return;
    if (!pcm) return say('The sound of this recording is missing on this computer.', true);
    state.pcm = pcm;
  }
  if (!voice) recalculate();
}

/* ---------- Your voice, exactly on top of the song ---------- */
let voice = null; // the sound to play, after pitch and tuning
let chain = null;
let playing = null; // { source, fade, zero }: zero is when the voice's first moment is or was due
let drift = 0;
let lastRun = 0;
let announced = false; // "Changing your voice…" is on the screen
async function recalculate() {
  const run = ++lastRun;
  const { take, pcm } = state;
  const settingsNow = heard();
  if (!pcm) return;
  if (needsCalculating(settingsNow)) {
    say('Changing your voice…');
    announced = true;
  }
  try {
    const changed = await changedVoice(take, pcm, settingsNow);
    if (run !== lastRun || state.take !== take) return;
    voice = toBuffer(changed, take.sr);
    stopVoice();
    if (announced) say('');
    announced = false;
  } catch (e) {
    if (run !== lastRun || state.take !== take) return;
    say('That voice change failed: ' + e.message, true);
    announced = false;
  }
}
let recalcTimer;
function recalculateSoon() {
  clearTimeout(recalcTimer);
  recalcTimer = setTimeout(recalculate, 200);
}

let ctx = null;
export function stopVoice() {
  if (!playing) return;
  playing.fade.gain.setTargetAtTime(0, ctx.currentTime, 0.006);
  playing.source.stop(ctx.currentTime + 0.05);
  playing = null;
}
export function syncVoice() {
  if (!ctx || !voice || !clock.running || state.view !== 'edit') return stopVoice();
  // Where the voice should be, for sound that leaves the computer now
  const due = clock.time() + (ctx.outputLatency || ctx.baseLatency) + FX_DELAY - state.take.start - fx.shift / 1000;
  if (due >= voice.duration || due < -1) return stopVoice();
  if (playing) {
    const error = Math.abs(ctx.currentTime - playing.zero - due);
    drift = error > 0.045 ? drift + 1 : 0;
    if (drift < 4 && error < 0.25) return;
    stopVoice();
  }
  const at = ctx.currentTime + 0.02;
  const position = due + 0.02;
  const source = new AudioBufferSourceNode(ctx, { buffer: voice });
  const fade = new GainNode(ctx, { gain: 0 });
  source.connect(fade).connect(chain.input);
  fade.gain.setValueAtTime(0, at);
  fade.gain.linearRampToValueAtTime(1, at + 0.008);
  if (position >= 0) source.start(at, position);
  else source.start(at - position);
  playing = { source, fade, zero: at - position };
  drift = 0;
}
async function listen() {
  const { source, take } = state;
  if (source.playing()) return source.pause();
  if (!ctx) {
    ctx = await audioContext();
    chain = effectChain(ctx, heard());
    chain.output.connect(ctx.destination);
  }
  await audioContext(); // wakes the sound up again if the browser paused it
  const at = source.time() - take.start;
  if (fromStart || at < -1.2 || at > take.length) source.seek(Math.max(0, take.start - 1));
  fromStart = false;
  source.play();
}

/* ---------- Sliders ---------- */
const percent = (v) => (v ? v + '%' : 'off');
const always = (v) => v + '%';
const signed = (v, unit) => (v ? `${v > 0 ? '+' : '−'}${Math.abs(v)} ${unit}` : 'normal');
const decibel = (v) => signed(v, 'dB');
// name, label, lowest, highest, step, how to show the value
const MAIN = [
  ['vol', 'Your voice', 0, 200, 5, always],
  ['music', 'Music', 0, 100, 5, always],
  ['shift', 'Timing', -500, 500, 10, (v) => (v ? `${Math.abs(v)} ms ${v < 0 ? 'earlier' : 'later'}` : 'as sung')],
  ['tune', 'Auto-tune', 0, 100, 5, percent],
  ['pitch', 'Pitch', -12, 12, 1, (v) => signed(v, Math.abs(v) === 1 ? 'step' : 'steps')],
  ['reverb', 'Reverb', 0, 100, 5, percent],
];
const FINE = [
  ['bass', 'Bass', -12, 12, 1, decibel],
  ['treble', 'Treble', -12, 12, 1, decibel],
  ['echo', 'Echo', 0, 100, 5, percent],
  ['echoTime', 'Echo gap', 80, 800, 20, (v) => v + ' ms'],
  ['size', 'Voice size', -8, 8, 1, (v) => (v ? `${v > 0 ? 'smaller' : 'bigger'} ${Math.abs(v)}` : 'normal')],
  ['steady', 'Even volume', 0, 100, 5, percent],
  ['double', 'Double voice', 0, 100, 5, percent],
  ['radio', 'Radio', 0, 100, 5, percent],
  ['robot', 'Robot', 0, 100, 5, percent],
];
const CALCULATED = ['pitch', 'size', 'tune', 'robot', 'key', 'scale'];

function setFx(name, value) {
  if (name === 'music') {
    music = value;
    settings.set('music', value);
    state.source.volume(value);
  } else fx = { ...fx, [name]: value };
  drawFx();
  if (CALCULATED.includes(name)) recalculateSoon();
}
function saveFx() {
  settings.set('fx', fx);
  state.take.fx = fx;
  saveDetails(state.take).catch(() => toast("This change couldn't be saved on this computer."));
}
function setAndSave(name, value) {
  setFx(name, value);
  saveFx();
}
const slider = ([name, label, min, max, step]) =>
  el(
    'div',
    {},
    el('label', { htmlFor: 'fx-' + name }, label, el('output', { id: 'out-' + name })),
    el('input', {
      type: 'range',
      id: 'fx-' + name,
      min,
      max,
      step,
      title: 'Double-click to reset',
      oninput: (e) => setFx(name, +e.target.value),
      onchange: saveFx,
      ondblclick: () => setAndSave(name, name === 'music' ? 70 : NO_FX[name]),
    }),
  );
function drawFx() {
  for (const [name, , min, max, , text] of [...MAIN, ...FINE]) {
    const v = name === 'music' ? music : fx[name];
    const input = $('fx-' + name);
    const place = (x) => ((x - min) / (max - min)) * 100;
    const zero = place(Math.max(min, 0));
    input.value = v;
    input.setAttribute('aria-valuetext', text(v));
    input.style.setProperty('--a', Math.min(zero, place(v)) + '%');
    input.style.setProperty('--b', Math.max(zero, place(v)) + '%');
    $('out-' + name).textContent = text(v);
  }
  $('key').value = fx.key;
  $('scale').value = fx.scale;
  $('key').hidden = fx.scale === 'chromatic';
  for (const b of $('presets').children) {
    const preset = applyPreset(b.textContent, fx);
    b.setAttribute(
      'aria-pressed',
      Object.keys(NO_FX).every((k) => preset[k] === fx[k]),
    );
  }
  chain?.set(heard());
}

/* ---------- Waveform ---------- */
let drawn = '';
let bars = { of: '', heights: [] };
export function drawWave(songTime) {
  const { take, pcm } = state;
  const canvas = $('wave').firstElementChild;
  const { clientWidth: width, clientHeight: height } = canvas;
  const count = Math.floor(width / 4);
  if (!pcm || !count) return;
  const played = clamp((songTime - take.start) / take.length, 0, 1);
  const ink = getComputedStyle(canvas).color;
  const picture = [take.id, width, ink, Math.round(played * width)].join();
  if (picture === drawn) return;
  drawn = picture;

  if (bars.of !== take.id + count) {
    const size = pcm.length / count;
    const peaks = Array.from({ length: count }, (_, i) => {
      let peak = 0;
      for (let k = Math.floor(i * size); k < (i + 1) * size; k += 3) peak = Math.max(peak, Math.abs(pcm[k]));
      return peak;
    });
    const top = Math.max(0.02, ...peaks);
    bars = { of: take.id + count, heights: peaks.map((p) => Math.sqrt(p / top)) };
  }
  const scale = devicePixelRatio;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const g = canvas.getContext('2d');
  g.scale(scale, scale);
  g.fillStyle = ink;
  bars.heights.forEach((bar, i) => {
    const h = Math.max(2, bar * (height - 4));
    g.globalAlpha = i / count < played ? 1 : 0.3;
    g.fillRect(i * 4, (height - h) / 2, 2, h);
  });
  g.globalAlpha = 1;
  g.fillStyle = '#e5533a';
  g.fillRect(clamp(played * width, 0, width - 2), 0, 2, height);
  if (document.activeElement !== $('wavePos')) $('wavePos').value = played;
}

/* ---------- Files ---------- */
function wavFile(buffer) {
  const channels = [buffer.getChannelData(0), buffer.getChannelData(1)];
  const size = buffer.length * 4;
  const view = new DataView(new ArrayBuffer(44 + size));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  const number = (at, v) => view.setUint32(at, v, true);
  text(0, 'RIFF');
  number(4, 36 + size);
  text(8, 'WAVEfmt ');
  number(16, 16);
  number(20, 0x20001); // plain sound, 2 channels
  number(24, buffer.sampleRate);
  number(28, buffer.sampleRate * 4);
  number(32, 0x100004); // 16 bit
  text(36, 'data');
  number(40, size);
  for (let i = 0, at = 44; i < buffer.length; i++) {
    for (const c of channels) {
      view.setInt16(at, clamp(c[i], -1, 1) * 32767, true);
      at += 2;
    }
  }
  return new Blob([view], { type: 'audio/wav' });
}
async function download(withMusic) {
  const { take, pcm } = state;
  if (!pcm) return;
  toast('Making your file…');
  try {
    const rate = 44100;
    const settingsNow = heard();
    const buffer = toBuffer(await changedVoice(take, pcm, settingsNow), take.sr);
    let songBuffer = null;
    let start = 0;
    let length = buffer.duration + 3;
    if (withMusic) {
      const file = await loadFile(take.song.key);
      if (!file) throw Error("the song file isn't saved here any more. Load it again first.");
      songBuffer = await new OfflineAudioContext(2, 1, rate).decodeAudioData(await file.arrayBuffer());
      start = take.start + settingsNow.shift / 1000 - FX_DELAY;
      length = Math.max(songBuffer.duration, start + buffer.duration + 2);
    }
    const mix = new OfflineAudioContext(2, Math.ceil(length * rate), rate);
    const { input, output } = effectChain(mix, settingsNow);
    const source = new AudioBufferSourceNode(mix, { buffer });
    source.connect(input);
    source.start(Math.max(0, start), Math.max(0, -start));
    if (songBuffer) {
      const limiter = new DynamicsCompressorNode(mix, { threshold: -2, ratio: 20, attack: 0.002 });
      const song = new AudioBufferSourceNode(mix, { buffer: songBuffer });
      song.connect(new GainNode(mix, { gain: music / 100 })).connect(limiter);
      output.connect(limiter).connect(mix.destination);
      song.start();
    } else output.connect(mix.destination);
    const href = URL.createObjectURL(wavFile(await mix.startRendering()));
    const name = niceTitle(take.song.title)
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .trim()
      .slice(0, 80);
    el('a', { href, download: `${name} (${withMusic ? 'my mix' : 'my voice'}).wav` }).click();
    setTimeout(() => URL.revokeObjectURL(href), 60000);
    toast('Downloaded.');
  } catch (e) {
    toast("The file couldn't be made: " + e.message);
  }
}

$('main-fx').append(...MAIN.map(slider));
$('fine-fx').append(...FINE.map(slider));
$('presets').append(
  ...Object.keys(PRESETS).map((name) =>
    el('button', {
      type: 'button',
      textContent: name,
      onclick() {
        fx = applyPreset(name, fx);
        $('bypass').checked = false;
        drawFx();
        recalculate();
        saveFx();
      },
    }),
  ),
);
const KEYS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
$('key').append(...KEYS.map((textContent, value) => el('option', { value, textContent })));
$('key').onchange = () => setAndSave('key', +$('key').value);
$('scale').onchange = () => setAndSave('scale', $('scale').value);
$('bypass').onchange = () => {
  drawFx();
  recalculate();
};
$('wavePos').oninput = () => {
  fromStart = false;
  state.source.seek(state.take.start + $('wavePos').value * state.take.length);
};
$('listen').onclick = listen;
$('dl').onclick = () => download(false);
$('dlMix').onclick = () => download(true);
drawFx();
