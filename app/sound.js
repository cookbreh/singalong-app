// The sound engine: what a voice goes through, used both live and for downloads,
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

// What a voice goes through: its volume evened out a little, and a little room around it. heard: { vol, plain },
// vol in percent, plain for the voice without the two. The voices of a duet share the output, so two loud ones never crackle
export function voiceChain(
  ctx,
  heard,
  output = new DynamicsCompressorNode(ctx, { threshold: -3, ratio: 20, attack: 0.002, release: 0.1 }),
) {
  const input = new GainNode(ctx);
  const steady = new DynamicsCompressorNode(ctx, { ratio: 4, attack: 0.005, release: 0.2 });
  const space = new GainNode(ctx);
  const master = new GainNode(ctx);
  input
    .connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 70 }))
    .connect(steady)
    .connect(master)
    .connect(output);
  steady
    .connect(new ConvolverNode(ctx, { buffer: reverbRoom(ctx) }))
    .connect(space)
    .connect(master);

  const set = ({ vol, plain }, glide = 0.03) => {
    const to = (param, value) => (glide ? param.setTargetAtTime(value, ctx.currentTime, glide) : (param.value = value));
    to(master.gain, vol / 100);
    to(steady.threshold, plain ? 0 : -10);
    to(space.gain, plain ? 0 : 0.132);
  };
  set(heard, 0);
  return { input, output, set };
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
