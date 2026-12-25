// The Edit step: plays your voice, alone or on top of the song, and saves it as a file.
import { $, clamp, el, niceTitle, now, say, settings, state, toast } from './base.js?v=32';
import { clock, sources } from './player.js?v=32';
import { loadSound, saveDetails } from './storage.js?v=32';
import { FX_DELAY, audioContext, toBuffer, voiceChain } from './sound.js?v=32';

// What can be changed in a voice: how loud it is (percent) and how much later you hear it (ms). Recordings from before
// may hold more, from the voices that are gone: that is left out, so they play as sung
const NO_FX = { vol: 100, shift: 0 };
const own = (kept) => ({ vol: kept?.vol ?? NO_FX.vol, shift: kept?.shift ?? NO_FX.shift });
let fx = own(settings.get('fx'));
const MUSIC = 70; // how loud the song is where no slider changes it
let music = settings.get('music', MUSIC);
let withSong = settings.get('withSong', false); // Listen plays the song too
export const songPlaysAlong = () => withSong;
export const newRecordingFx = () => own(settings.get('fx'));
export const sameRoom = () => state.voices.some((t) => t.sameRoom); // sung in one room, with a phone
const fxOf = (take) => (take === state.take ? fx : own(take.fx));
const startOf = (take) => take.start + fxOf(take).shift / 1000; // where you hear it in the song
const heard = (take) => ({ vol: fxOf(take).vol, plain: $('bypass').checked }); // "Hear original": without the little room

/* ---------- Which recording ---------- */
let sounds = []; // for each recording you hear: { take, pcm, buffer, playing }
let fromStart = true; // the next Listen starts at the beginning of the recording
export function selectTake(take, pcm = null) {
  stopVoice();
  Object.assign(state, { take, pcm });
  if (!state.voices.includes(take)) {
    fromStart = true;
    seen = null;
  }
  if (!take) return void (sounds = []); // frees the memory
  fx = own(take.fx);
  $('dlMix').hidden = take.song.kind !== 'file';
  $('dl').classList.toggle('solid', take.song.kind !== 'file');
  drawFx();
}
// The phone's microphone was chosen for this recording, and its voice came later
export function replaceSound(take, pcm) {
  const sound = sounds.find((s) => s.take === take);
  if (sound) {
    stop(sound);
    Object.assign(sound, { pcm, buffer: toBuffer(pcm, take.sr) });
  }
  if (state.take === take) state.pcm = pcm;
  drawn = bars.of = '';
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
  for (const s of sounds) s.buffer ||= toBuffer(s.pcm, s.take.sr);
  if (sounds.length < opened.length) say('The sound of this recording is missing on this computer.', true);
}

/* ---------- Your voice, exactly on top of the song ---------- */
let ctx = null;
const chains = []; // what the first and the second voice go through
export async function wakeSound() {
  ctx = await audioContext(); // also wakes it up again if the browser paused it
  if (chains.length) return;
  chains.push(voiceChain(ctx, { vol: fx.vol }));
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
  watchSong();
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
  chains[i] ||= voiceChain(ctx, heard(take), chains[0].output);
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
const listen = () => (state.source.playing() ? state.source.pause() : start());
async function start() {
  asked = withSong && player().rests();
  await wakeSound();
  if (state.view !== 'edit') return; // left meanwhile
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
// The song's video has its own play button, and it does what "Listen" does with the song: or you would hear the song without your voice
let rested = false; // the song stood still
let asked = false; // this page lets it play
function watchSong() {
  if (state.view !== 'edit' || !state.song || state.source === sources.pc) rested = asked = false;
  else if (player().rests()) rested = true;
  else if (rested && player().playing()) {
    rested = false;
    if (asked) return void (asked = false);
    $('withSong').checked = withSong = true;
    drawFx();
    start();
  }
}

/* ---------- Sliders ---------- */
// name, label, lowest, highest, step, how to show the value
const SLIDERS = [
  ['vol', 'Voice', 0, 200, 5, (v) => v + '%'],
  ['shift', 'Timing', -1500, 1500, 10, (v) => (v ? `${Math.abs(v)} ms ${v < 0 ? 'earlier' : 'later'}` : 'as sung')],
  ['music', 'Music', 0, 100, 5, (v) => v + '%'], // the song, not the voice. Last, because it is only there when it does something
];

function setFx(name, value) {
  if (name === 'music') {
    music = value;
    settings.set('music', value);
    player().volume(value);
  } else fx = { ...fx, [name]: value };
  if (name === 'shift' && !withSong) toast('To check the timing, turn on "With the song".');
  drawFx();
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
  for (const [name, , min, max, , text] of SLIDERS) {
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
  // The song is heard with the box ticked, and an own file is also in "Download song"
  $('fx-music').parentElement.classList.toggle('off', !withSong && state.take?.song.kind !== 'file');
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
    const parts = sounds.map((s) => ({ ...s, heard: heard(s.take), start: startOf(s.take) }));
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
    for (const { heard, buffer, start } of parts) {
      const source = new AudioBufferSourceNode(mix, { buffer });
      const chain = voiceChain(mix, heard, output);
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

$('main-fx').append(...SLIDERS.map(slider));
$('bypass').onchange = drawFx;
$('wavePos').oninput = () => {
  fromStart = false;
  state.source.seek(Math.max(0, startOf(state.take) + $('wavePos').value * state.take.length));
};
$('withSong').checked = withSong;
$('withSong').onchange = () => {
  settings.set('withSong', (withSong = $('withSong').checked));
  drawFx();
  const { source } = state;
  const time = source.time();
  const playing = source.playing();
  source.pause(); // also a video that is still loading
  // Nothing plays: the next Listen takes the other player. If the video was on its way, the voice goes on alone
  if (!playing) return void (asked && start());
  chooseSource();
  asked = withSong && player().rests();
  state.source.seek(time);
  state.source.play();
};
$('listen').onclick = $('film').onclick = listen;
$('dl').onclick = () => download(false);
$('dlMix').onclick = () => download(true);
drawFx();
