// The Edit step: plays your voice, alone or on top of the song, changes it and saves it as a file.
import { $, clamp, el, niceTitle, now, say, settings, state, toast } from './base.js?v=14';
import { clock, sources } from './player.js?v=14';
import { loadSound, saveDetails } from './storage.js?v=14';
import {
  FX_DELAY,
  NO_FX,
  PRESETS,
  applyPreset,
  audioContext,
  changedVoice,
  effectChain,
  needsCalculating,
  toBuffer,
} from './sound.js?v=14';

let fx = { ...NO_FX, ...settings.get('fx', {}) };
const MUSIC = 70; // how loud the song is where no slider changes it
let music = settings.get('music', MUSIC);
let withSong = settings.get('withSong', false); // Listen plays the song too
export const songPlaysAlong = () => withSong;
export const newRecordingFx = () => applyPreset('Natural', { ...NO_FX, ...settings.get('fx', {}) });
// Sung in one room, both recordings hold both voices. An effect on only one of them would double that voice, so they share all effects.
export const sameRoom = () => state.voices.some((t) => t.sameRoom);
function fxOf(take) {
  if (take === state.take) return fx;
  const own = { ...NO_FX, ...take.fx };
  return sameRoom() ? { ...fx, vol: own.vol, shift: own.shift } : own;
}
const startOf = (take) => take.start + fxOf(take).shift / 1000; // where you hear it in the song
function heard(take) {
  const own = fxOf(take);
  return $('bypass').checked ? { ...NO_FX, steady: 0, reverb: 0, vol: own.vol, shift: own.shift } : own;
}

/* ---------- Which recording ---------- */
let sounds = []; // for each recording you hear: { take, pcm, playing } and the buffer to play, made after a recipe of pitch and tuning
let fromStart = true; // the next Listen starts at the beginning of the recording
export function selectTake(take, pcm = null) {
  stopVoice();
  Object.assign(state, { take, pcm });
  lastRun++;
  announced = false;
  if (!state.voices.includes(take)) {
    fromStart = true;
    seen = null;
  }
  if (!take) return void (sounds = []); // frees the memory
  fx = { ...NO_FX, ...take.fx };
  $('dlMix').hidden = take.song.kind !== 'file';
  $('dl').classList.toggle('solid', take.song.kind !== 'file');
  drawFx();
}
export async function openEdit() {
  const { take, voices } = state;
  const isDuet = voices.length > 1;
  $('voices').hidden = !isDuet;
  $('addVoice').hidden = isDuet;
  voices.forEach((t, i) => {
    const button = $('voices').children[i];
    button.textContent = !sameRoom() ? 'Voice ' + (i + 1) : t.sameRoom ? 'Phone' : 'Computer';
    button.setAttribute('aria-pressed', t === take);
  });
  $('dl').textContent = isDuet ? 'Download voices' : 'Download voice';
  $('del').textContent = isDuet ? 'Delete voice' : 'Delete';

  const opened = voices.map((t) => sounds.find((s) => s.take === t) || { take: t, pcm: t === take && state.pcm });
  sounds = opened;
  for (const s of opened) s.pcm ||= await loadSound(s.take.id);
  if (sounds !== opened) return;
  sounds = opened.filter((s) => s.pcm);
  state.pcm = sounds.find((s) => s.take === take)?.pcm;
  if (sounds.length < opened.length) say('The sound of this recording is missing on this computer.', true);
  recalculate();
}

/* ---------- Your voice, exactly on top of the song ---------- */
let lastRun = 0;
let announced = false; // "Changing your voice…" is on the screen
async function recalculate() {
  const run = ++lastRun;
  try {
    for (const s of sounds) {
      const settingsNow = heard(s.take);
      const recipe = CALCULATED.map((name) => settingsNow[name]).join();
      if (s.recipe === recipe) continue;
      if (needsCalculating(settingsNow)) {
        say('Changing your voice…');
        announced = true;
      }
      const changed = await changedVoice(s.take, s.pcm, settingsNow);
      if (run !== lastRun) return;
      stop(s);
      Object.assign(s, { recipe, buffer: toBuffer(changed, s.take.sr) });
    }
    if (announced) say('');
    announced = false;
  } catch (e) {
    if (run !== lastRun) return;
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
const chains = []; // the effects of the first and the second voice
export async function wakeSound() {
  ctx = await audioContext(); // also wakes it up again if the browser paused it
  if (chains.length) return;
  chains.push(effectChain(ctx, fx));
  chains[0].output.connect(ctx.destination);
}
function stop(sound) {
  if (!sound.playing) return;
  sound.playing.fade.gain.setTargetAtTime(0, ctx.currentTime, 0.006);
  sound.playing.source.stop(ctx.currentTime + 0.05);
  sound.playing = null;
}
export const stopVoice = () => sounds.forEach(stop);
let zero = 0; // when the song's first moment is or was due. Both voices follow it, so they stay together exactly
let drift = 0;
export function syncVoice() {
  if (!chains.length || !clock.running) return stopVoice();
  // Where the song should be, for sound that leaves the computer now
  const due = clock.time() + (ctx.outputLatency || ctx.baseLatency) + FX_DELAY;
  const error = Math.abs(ctx.currentTime - zero - due);
  drift = error > 0.045 ? drift + 1 : 0;
  if (drift > 3 || error > 0.25 || !sounds.some((s) => s.playing)) {
    stopVoice();
    zero = ctx.currentTime - due;
    drift = 0;
  }
  sounds.forEach(follow);
}
function follow(sound, i) {
  const { take, buffer } = sound;
  const start = zero + startOf(take);
  const at = ctx.currentTime + 0.02;
  const position = at - start;
  if (!buffer || position < -1 || position > buffer.duration || !state.voices.includes(take)) return stop(sound);
  if (sound.playing?.start === start) return;
  stop(sound);
  chains[i] ||= effectChain(ctx, heard(take), chains[0].output);
  chains[i].set(heard(take), 0);
  const source = new AudioBufferSourceNode(ctx, { buffer });
  const fade = new GainNode(ctx, { gain: 0 });
  source.connect(fade).connect(chains[i].input);
  fade.gain.setValueAtTime(0, at);
  fade.gain.linearRampToValueAtTime(1, at + 0.008);
  if (position >= 0) source.start(at, position);
  else source.start(start);
  sound.playing = { source, fade, start };
}
// Listen without the song: a stopwatch stands in for the song's player, so the voice follows it and YouTube stands still
const player = () => sources[state.song.kind];
const voicesEnd = () => Math.max(...state.voices.map((t) => startOf(t) + t.length));
const stopwatch = {
  stands: 0, // seconds of song time
  began: null, // the real time when it began to run
  play() {
    this.pause();
    this.began = now();
  },
  pause() {
    if (player().playing()) player().pause(); // someone pressed play on the video itself
    this.stands = this.time();
    this.began = null;
  },
  seek(t) {
    this.began = this.playing() ? now() : null;
    this.stands = t;
  },
  // It stops by itself 2 seconds after the last voice, or before that where the song ends
  end: () => Math.max(voicesEnd(), Math.min(player().duration() || Infinity, voicesEnd() + 2)),
  time() {
    return Math.min(this.stands + (this.began === null ? 0 : now() - this.began), this.end());
  },
  duration: () => player().duration(),
  playing() {
    return this.began !== null && this.time() < this.end();
  },
};
let seen; // the song's time when the stopwatch last began there
// Which player the page follows, and how loud the song is. It never moves the song: YouTube would start a video that has not played yet
export function chooseSource() {
  if (state.source === sources.pc) return; // a phone follows the computer
  const source = state.view === 'edit' && !withSong ? stopwatch : player();
  // The stopwatch goes on where the song stands. If the song has not moved since, it stays where you stopped listening
  if (source === stopwatch && state.source !== stopwatch && seen !== (seen = player().time())) stopwatch.seek(seen);
  state.source = source;
  player().volume(state.view === 'edit' ? music : MUSIC);
}
async function listen() {
  if (state.source.playing()) return state.source.pause();
  await wakeSound();
  const time = state.source.time();
  const before = state.source;
  chooseSource(); // "With the song" may have changed while nothing played
  const { source, voices } = state;
  const start = Math.min(...voices.map(startOf));
  const far = fromStart || time < start - 1.2 || time >= voicesEnd();
  if (far || source !== before) source.seek(far ? Math.max(0, start - 1) : time);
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
  ['vol', 'Voice', 0, 200, 5, always],
  ['shift', 'Timing', -1500, 1500, 10, (v) => (v ? `${Math.abs(v)} ms ${v < 0 ? 'earlier' : 'later'}` : 'as sung')],
]; // always on the screen
const MORE = [
  ['music', 'Music', 0, 100, 5, always],
  ['reverb', 'Reverb', 0, 100, 5, percent],
  ['pitch', 'Pitch', -12, 12, 1, (v) => signed(v, Math.abs(v) === 1 ? 'step' : 'steps')],
  ['size', 'Voice size', -8, 8, 1, (v) => (v ? `${v > 0 ? 'smaller' : 'bigger'} ${Math.abs(v)}` : 'normal')],
  ['bass', 'Bass', -12, 12, 1, decibel],
  ['treble', 'Treble', -12, 12, 1, decibel],
  ['echo', 'Echo', 0, 100, 5, percent],
  ['echoTime', 'Echo gap', 80, 800, 20, (v) => v + ' ms'],
  ['steady', 'Even volume', 0, 100, 5, percent],
  ['double', 'Double voice', 0, 100, 5, percent],
  ['radio', 'Radio', 0, 100, 5, percent],
  ['robot', 'Robot', 0, 100, 5, percent],
  ['tune', 'Auto-tune', 0, 100, 5, percent], // last, next to the choice of the key
];
const CALCULATED = ['pitch', 'size', 'tune', 'robot', 'key', 'scale'];

function setFx(name, value) {
  if (name === 'music') {
    music = value;
    settings.set('music', value);
    player().volume(value);
  } else fx = { ...fx, [name]: value };
  if (name === 'shift' && !withSong) toast('To check the timing, turn on "With the song".');
  drawFx();
  if (CALCULATED.includes(name)) recalculateSoon();
}
function saveFx() {
  if (!state.take.sameRoom) settings.set('fx', fx); // the phone's volume and timing aren't meant for the next recording here
  for (const take of state.voices) {
    take.fx = fxOf(take);
    saveDetails(take).catch(() => toast("This change couldn't be saved on this computer."));
  }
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
      ondblclick: () => setAndSave(name, name === 'music' ? MUSIC : NO_FX[name]),
    }),
  );
function drawFx() {
  for (const [name, , min, max, , text] of [...MAIN, ...MORE]) {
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
  sounds.forEach(({ take }, i) => chains[i]?.set(heard(take)));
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
  const played = clamp((songTime - startOf(take)) / take.length, 0, 1);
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
  const { take, pcm, voices } = state;
  if (!pcm) return;
  $('dl').disabled = $('dlMix').disabled = true;
  toast('Making your file…');
  try {
    const rate = 44100;
    const parts = [];
    for (const s of sounds) {
      const settingsNow = heard(s.take);
      const buffer = toBuffer(await changedVoice(s.take, s.pcm, settingsNow), s.take.sr);
      parts.push({ settingsNow, buffer, start: startOf(s.take) });
    }
    let songBuffer = null;
    let zero = Math.min(...parts.map((p) => p.start)); // the moment in the song when the file begins
    if (withMusic) {
      const file = await (await fetch($('audio').src)).arrayBuffer(); // the open song, also if it couldn't be saved
      songBuffer = await new OfflineAudioContext(2, 1, rate).decodeAudioData(file);
      zero = FX_DELAY;
    }
    const length = Math.max(songBuffer?.duration || 0, ...parts.map((p) => p.start - zero + p.buffer.duration + 3));
    const mix = new OfflineAudioContext(2, Math.ceil(length * rate), rate);
    let output;
    for (const { settingsNow, buffer, start } of parts) {
      const source = new AudioBufferSourceNode(mix, { buffer });
      const chain = effectChain(mix, settingsNow, output);
      output = chain.output;
      source.connect(chain.input);
      source.start(Math.max(0, start - zero), Math.max(0, zero - start));
    }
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
    const what = withMusic ? 'mix' : voices.length > 1 ? 'voices' : 'voice';
    el('a', { href, download: `${name} (${voices.length > 1 ? 'our' : 'my'} ${what}).wav` }).click();
    setTimeout(() => URL.revokeObjectURL(href), 60000);
    toast('Downloaded.');
  } catch (e) {
    toast("The file couldn't be made: " + e.message);
  } finally {
    $('dl').disabled = $('dlMix').disabled = false;
  }
}

$('main-fx').append(...MAIN.map(slider));
$('more-fx').prepend(...MORE.map(slider));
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
  state.source.seek(Math.max(0, startOf(state.take) + $('wavePos').value * state.take.length));
};
$('withSong').checked = withSong;
$('withSong').onchange = () => {
  settings.set('withSong', (withSong = $('withSong').checked));
  const { source } = state;
  const time = source.time();
  const playing = source.playing();
  source.pause(); // also a video that is still loading
  if (!playing) return; // the next Listen takes the other player
  chooseSource();
  state.source.seek(time);
  state.source.play();
};
$('listen').onclick = listen;
$('dl').onclick = () => download(false);
$('dlMix').onclick = () => download(true);
drawFx();
