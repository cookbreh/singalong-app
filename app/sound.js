// The sound engine: effects for the voice, used both live and for downloads,
// so a file sounds exactly like what you heard.
let context;
export async function audioContext() {
  if (!context) {
    context = new AudioContext({ latencyHint: 'interactive' });
    // An iPhone may leave the sound off after a phone call
    context.onstatechange = () => context.state === 'suspended' && !document.hidden && context.resume();
  }
  if (context.state !== 'running') await context.resume();
  return context;
}

export const FX_DELAY = 0.012; // the two volume controls in the chain look 6 ms ahead each
export const NO_FX = {
  vol: 100,
  shift: 0,
  pitch: 0,
  size: 0,
  tune: 0,
  robot: 0,
  bass: 0,
  treble: 0,
  steady: 25,
  echo: 0,
  echoTime: 280,
  reverb: 12,
  double: 0,
  radio: 0,
  key: 0,
  scale: 'chromatic',
};
export const PRESETS = {
  Natural: {},
  Hall: { reverb: 55, echo: 12, echoTime: 380, treble: 2 },
  Pop: { tune: 90, reverb: 18, treble: 4, double: 25, steady: 50 },
  Deep: { pitch: -4, size: -3, bass: 4 },
  High: { pitch: 5, size: 3 },
  Robot: { robot: 100, radio: 20, reverb: 5 },
};
// A preset changes the sound, but keeps how loud, how early and in which key you sing
export const applyPreset = (name, { vol, shift, key, scale }) => ({ ...NO_FX, ...PRESETS[name], vol, shift, key, scale });

let room;
function reverbRoom(ctx) {
  if (room?.sampleRate === ctx.sampleRate) return room;
  const length = Math.round(ctx.sampleRate * 2.4);
  room = ctx.createBuffer(2, length, ctx.sampleRate);
  let seed = 7;
  for (const channel of [0, 1]) {
    const data = room.getChannelData(channel);
    let soft = 0;
    for (let i = Math.round(ctx.sampleRate * 0.012); i < length; i++) {
      seed = (seed * 16807) % 2147483647;
      const noise = (seed / 2147483647) * 2 - 1;
      const t = i / length;
      soft += (1 - t * 0.85) * (noise - soft);
      data[i] = soft * Math.exp(-6.5 * t);
    }
  }
  return room;
}

// The voices of a duet share the output, so two loud ones never crackle
export function effectChain(ctx, fx, output = new DynamicsCompressorNode(ctx, { threshold: -3, ratio: 20, attack: 0.002, release: 0.1 })) {
  const gain = (value) => new GainNode(ctx, { gain: value });
  const filter = (type, frequency) => new BiquadFilterNode(ctx, { type, frequency });
  const connect = (...nodes) => nodes.reduce((a, b) => a.connect(b));

  const input = gain(1),
    afterRadio = gain(1),
    dry = gain(1),
    master = gain(1);
  const steady = new DynamicsCompressorNode(ctx, { ratio: 4, attack: 0.005, release: 0.2 });
  const bass = filter('lowshelf', 220),
    treble = filter('highshelf', 3500);
  connect(input, filter('highpass', 70), steady, bass, treble);

  const clean = gain(1),
    radio = gain(0);
  const curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh((i / 128 - 1) * 5) * 0.55);
  connect(treble, clean, afterRadio);
  connect(treble, filter('highpass', 450), filter('lowpass', 2800), new WaveShaperNode(ctx, { curve }), radio, afterRadio);

  const voice = gain(1),
    ring = gain(0),
    robot = gain(0),
    buzz = new OscillatorNode(ctx, { frequency: 55 });
  buzz.connect(ring.gain);
  buzz.start();
  connect(afterRadio, dry, voice, master);
  connect(afterRadio, ring, robot, voice);

  const double = gain(0);
  double.connect(master);
  for (const [delayTime, frequency, pan] of [
    [0.019, 0.7, -0.8],
    [0.031, 0.9, 0.8],
  ]) {
    const delay = new DelayNode(ctx, { delayTime }),
      sway = new OscillatorNode(ctx, { frequency });
    connect(sway, gain(0.0035)).connect(delay.delayTime);
    sway.start();
    connect(voice, delay, new StereoPannerNode(ctx, { pan }), double);
  }

  const delay = new DelayNode(ctx, { maxDelayTime: 1 }),
    repeat = gain(0),
    echo = gain(0);
  connect(voice, delay, filter('lowpass', 4500), echo, master);
  connect(delay, repeat, delay);

  const reverb = gain(0),
    space = new ConvolverNode(ctx, { buffer: reverbRoom(ctx) });
  connect(voice, space, reverb, master);
  echo.connect(space);

  master.connect(output);

  const set = (f, glide = 0.03) => {
    const to = (param, value) => (glide ? param.setTargetAtTime(value, ctx.currentTime, glide) : (param.value = value));
    to(master.gain, f.vol / 100);
    to(steady.threshold, -f.steady * 0.4);
    to(bass.gain, f.bass);
    to(treble.gain, f.treble);
    to(clean.gain, 1 - f.radio / 100);
    to(radio.gain, f.radio / 100);
    to(dry.gain, 1 - f.robot / 250);
    to(robot.gain, f.robot / 160);
    to(double.gain, f.double / 110);
    to(echo.gain, f.echo / 130);
    to(repeat.gain, 0.15 + f.echo / 220);
    to(delay.delayTime, f.echoTime / 1000);
    to(reverb.gain, (f.reverb / 100) * 1.1);
  };
  set(fx, 0);
  return { input, output, set };
}

// Pitch, voice size, auto-tune and robot need calculating: that happens in voice-engine.js, in the background
export const needsCalculating = (fx) => !!(fx.pitch || fx.size || fx.tune || fx.robot);
let worker,
  workerTake,
  lastJob = 0;
const jobs = new Map();
export async function changedVoice(take, pcm, fx) {
  if (!needsCalculating(fx)) return pcm;
  if (!worker) {
    worker = new Worker('voice-engine.js?v=10');
    worker.onmessage = ({ data }) => {
      const { ok, no } = jobs.get(data.job);
      jobs.delete(data.job);
      if (data.error) no(Error(data.error));
      else ok(data.y);
    };
    worker.onerror = () => {
      for (const { no } of jobs.values()) no(Error('The voice engine stopped.'));
      jobs.clear();
      worker = workerTake = null;
    };
  }
  const job = ++lastJob;
  const o = { pitch: fx.pitch, size: fx.size, tune: fx.tune / 100, robot: fx.robot / 100, key: fx.key, scale: fx.scale };
  const isNew = workerTake !== take.id;
  workerTake = take.id;
  worker.postMessage({ job, take: take.id, o, ...(isNew && { x: pcm, sr: take.sr }) });
  return new Promise((ok, no) => jobs.set(job, { ok, no }));
}

export function toBuffer(pcm, sampleRate) {
  const buffer = new AudioBuffer({ length: Math.max(1, pcm.length), sampleRate });
  buffer.copyToChannel(pcm, 0);
  return buffer;
}
// One channel with 16000 values a second is enough for comparing and for the line finder
export async function at16k(sound) {
  const ctx = new OfflineAudioContext(1, Math.ceil(sound.duration * 16000), 16000);
  const source = new AudioBufferSourceNode(ctx, { buffer: sound });
  source.connect(ctx.destination);
  source.start();
  return (await ctx.startRendering()).getChannelData(0);
}
