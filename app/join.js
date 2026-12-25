// Puts the voice into a film that a phone made without sound (video.js). The pictures stay as they are: the file is only taken
// apart into its boxes (each has a length, a name of four letters and what is in it) and gets a second track.

/* ---------- Boxes ---------- */
const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const whole = (parts) => {
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
};
const text = (letters) => Uint8Array.from(letters, (c) => c.charCodeAt(0));
const u16 = (...numbers) => Uint8Array.from(numbers.flatMap((n) => [n >> 8, n]));
const u32 = (...numbers) => Uint8Array.from(numbers.flatMap((n) => [n >>> 24, n >>> 16, n >>> 8, n]));
const u64 = (n) => u32(Math.floor(n / 2 ** 32), n >>> 0);
export const box = (name, ...parts) => whole([u32(8 + parts.reduce((sum, part) => sum + part.length, 0)), text(name), ...parts]);

// The boxes in these bytes: { name, start, end, all, body }, where the bytes of `all` and `body` are the file's own, not a copy.
// The last one may be cut off, when the phone went away while it sent: that one is left out
export function boxes(bytes) {
  const list = [];
  const data = view(bytes);
  for (let start = 0; start + 8 <= bytes.length;) {
    let size = data.getUint32(start);
    let head = 8;
    if (size === 1 && start + 16 <= bytes.length) [size, head] = [Number(data.getBigUint64(start + 8)), 16];
    if (size === 0) size = bytes.length - start; // it goes on to the end
    const end = start + size;
    if (size < head || end > bytes.length) break;
    const name = String.fromCharCode(...bytes.subarray(start + 4, start + 8));
    list.push({ name, start, end, all: bytes.subarray(start, end), body: bytes.subarray(start + head, end) });
    start = end;
  }
  return list;
}
// The first box at the end of a path, as in inside(moov, 'trak', 'mdia')
const inside = (bytes, ...path) => path.reduce((within, name) => within && boxes(within).find((b) => b.name === name)?.body, bytes);
const wide = (body) => body[0] === 1; // the box holds its times in 64 bits

/* ---------- The film ---------- */
// Takes the film apart: { ftyp, moov, id, pieces }, where a piece is { bytes, start, end }: some pictures with what describes
// them, where they stood in the file, and the second at which they are over
export function takeApart(film) {
  const list = boxes(film);
  const find = (name) => list.find((b) => b.name === name);
  const moov = find('moov')?.body;
  const trak =
    moov && boxes(moov).find((b) => b.name === 'trak' && String.fromCharCode(...inside(b.body, 'mdia', 'hdlr').subarray(8, 12)) === 'vide');
  if (!trak || !find('ftyp')) throw Error('the film is damaged.');
  const tkhd = inside(trak.body, 'tkhd');
  const id = view(tkhd).getUint32(wide(tkhd) ? 20 : 12);
  const mdhd = inside(trak.body, 'mdia', 'mdhd');
  const scale = view(mdhd).getUint32(wide(mdhd) ? 20 : 12);
  const usual = boxes(inside(moov, 'mvex') || new Uint8Array()).find((b) => b.name === 'trex' && view(b.body).getUint32(4) === id);

  const pieces = [];
  let time = 0;
  list.forEach((moof, i) => {
    if (moof.name !== 'moof') return;
    const next = list.findIndex((b, k) => k > i && b.name !== 'mdat' && b.name !== 'free');
    const last = list.slice(i, next < 0 ? undefined : next).findLast((b) => b.name === 'mdat');
    if (!last) return; // the pictures did not arrive
    for (const { name, body } of boxes(moof.body)) {
      if (name !== 'traf' || view(inside(body, 'tfhd')).getUint32(4) !== id) continue;
      const tfdt = inside(body, 'tfdt');
      if (tfdt) time = wide(tfdt) ? Number(view(tfdt).getBigUint64(4)) : view(tfdt).getUint32(4);
      time += lasts(boxes(body), usual ? view(usual.body).getUint32(12) : 0);
    }
    pieces.push({ bytes: film.subarray(moof.start, last.end), start: moof.start, end: time / scale });
  });
  if (!pieces.length) throw Error('the film is empty.');
  // The same pictures under their usual name: not every player knows the other one
  const pictures = boxes(inside(trak.body, 'mdia', 'minf', 'stbl', 'stsd').subarray(8))[0];
  if (pictures.name === 'avc3') pictures.all.set(text('avc1'), 4);
  return { ftyp: find('ftyp').all, moov, id, pieces };
}
// How long the pictures of a traf last. `usual`: for one picture, if the traf doesn't say
function lasts(traf, usual) {
  let sum = 0;
  for (const { name, body } of traf) {
    const data = view(body);
    const flags = data.getUint32(0) & 0xffffff;
    if (name === 'tfhd' && flags & 0x8) usual = data.getUint32(8 + (flags & 0x1 ? 8 : 0) + (flags & 0x2 ? 4 : 0));
    if (name !== 'trun') continue;
    const count = data.getUint32(4);
    const step = 4 * [0x100, 0x200, 0x400, 0x800].filter((flag) => flags & flag).length;
    const first = 8 + (flags & 0x1 ? 4 : 0) + (flags & 0x4 ? 4 : 0);
    for (let k = 0; k < count; k++) sum += flags & 0x100 ? data.getUint32(first + k * step) : usual;
  }
  return sum;
}
// The piece at its new place in the file: its number, and the place of its pictures if that is counted from the file's start
function moved({ bytes, start }, to, number) {
  for (const { name, body } of boxes(boxes(bytes)[0].body)) {
    if (name === 'mfhd') view(body).setUint32(4, number);
    if (name !== 'traf') continue;
    const tfhd = view(inside(body, 'tfhd'));
    if (tfhd.getUint32(0) & 0x1) tfhd.setBigUint64(8, tfhd.getBigUint64(8) + BigInt(to - start));
  }
  return bytes;
}

/* ---------- The voice ---------- */
// Which stretches of the recording go where in the film: [{ from, to, at }] in seconds. `parts` as in take.video (video.js).
// What was sung twice is in the recording as sung the second time, so the first time stays silent. What was sung before
// the film began is left out.
export const stretches = (parts) =>
  parts.flatMap(({ from, to, ahead }, i) => {
    let left = [{ from: Math.max(from, ahead), to }];
    for (const later of parts.slice(i + 1))
      left = left.flatMap((s) => [
        { from: s.from, to: Math.min(s.to, later.from) },
        { from: Math.max(s.from, later.to), to: s.to },
      ]);
    return left.filter((s) => s.to > s.from).map((s) => ({ ...s, at: s.from - ahead }));
  });

// The voice along the film, `early` seconds before its time
function lay(parts, { pcm, sr }, rate, early) {
  const places = stretches(parts);
  const end = Math.max(0, ...places.map((s) => s.at + s.to - s.from));
  const mix = new OfflineAudioContext(1, Math.ceil((end + 0.1) * rate), rate); // a little longer, or the encoder keeps the end
  const buffer = new AudioBuffer({ length: pcm.length, sampleRate: sr });
  buffer.copyToChannel(pcm, 0);
  for (const { from, to, at } of places) {
    const source = new AudioBufferSourceNode(mix, { buffer });
    source.connect(mix.destination);
    const cut = Math.max(0, early - at);
    if (to - from > cut) source.start(at + cut - early, from + cut, to - from - cut);
  }
  return mix.startRendering().then((sound) => sound.getChannelData(0));
}
async function encode(config, pcm) {
  const packets = [];
  let description, broke;
  const encoder = new AudioEncoder({
    output(packet, about) {
      const bytes = new Uint8Array(packet.byteLength);
      packet.copyTo(bytes);
      packets.push(bytes);
      description ||= about?.decoderConfig?.description;
    },
    error: (e) => (broke = e),
  });
  encoder.configure(config);
  const { sampleRate } = config;
  for (let at = 0; at < pcm.length; at += sampleRate) {
    const data = pcm.slice(at, at + sampleRate);
    const timestamp = Math.round((at / sampleRate) * 1e6);
    encoder.encode(new AudioData({ format: 'f32-planar', sampleRate, numberOfChannels: 1, numberOfFrames: data.length, timestamp, data }));
  }
  await encoder.flush().catch((e) => (broke ||= e));
  if (broke) throw broke;
  encoder.close();
  return { packets, description };
}
// An encoder puts a little silence before the sound, 0.007 to 0.05 seconds, and doesn't say how much. Players don't agree on
// what to do about it. So a click is sent through it, and then the voice goes in so much earlier: every player has it on time
async function delayOf(config, frame) {
  const click = new Float32Array(config.sampleRate / 2);
  const at = click.length >> 1;
  click[at] = 1;
  const { packets, description } = await encode(config, click);
  let heard = 0;
  let loudest = 0;
  let n = 0;
  const decoder = new AudioDecoder({
    output(data) {
      const pcm = new Float32Array(data.numberOfFrames);
      data.copyTo(pcm, { planeIndex: 0, format: 'f32-planar' });
      data.close();
      for (const v of pcm) {
        if (Math.abs(v) > loudest) [loudest, heard] = [Math.abs(v), n];
        n++;
      }
    },
    error() {},
  });
  // Opus needs no description, and with it the decoder would leave the silence out
  const { codec, sampleRate, numberOfChannels } = config;
  decoder.configure({ codec, sampleRate, numberOfChannels, ...(codec !== 'opus' && { description }) });
  packets.forEach((data, i) => decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: ((i * frame) / sampleRate) * 1e6, data })));
  await decoder.flush().catch(() => {});
  decoder.close();
  return heard && (heard - at) / sampleRate;
}

/* ---------- The sound's track ---------- */
const flat = (...numbers) => u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000, ...numbers); // a picture that isn't turned
const full = (name, flags, ...parts) => box(name, u32(flags), ...parts); // a box with a version (0) and flags
const nested = (tag, ...parts) => {
  const body = whole(parts);
  return whole([Uint8Array.of(tag, body.length), body]);
};
function entry({ codec, sampleRate, bitrate }, description) {
  const sound = whole([u32(0), u16(0, 1), u32(0, 0), u16(1, 16), u32(0), u16(sampleRate, 0)]); // one channel, 16 bit
  if (codec === 'opus') return box('Opus', sound, box('dOps', Uint8Array.of(0, 1), u16(0), u32(sampleRate), Uint8Array.of(0, 0, 0)));
  let about = ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
    : new Uint8Array(description);
  // Apple's own encoder may give the whole descriptor (tag 3) and not only what stands inside
  if (about[0] !== 3) {
    const decoder = nested(4, Uint8Array.of(0x40, 0x15, 0, 0, 0), u32(bitrate, bitrate), nested(5, about));
    about = nested(3, Uint8Array.of(0, 0, 0), decoder, nested(6, Uint8Array.of(2)));
  }
  return box('mp4a', sound, full('esds', 0, about));
}
function soundTrack(id, config, description, duration) {
  const none = (name) => full(name, 0, u32(0));
  const table = box(
    'stbl',
    full('stsd', 0, u32(1), entry(config, description)),
    none('stts'),
    none('stsc'),
    full('stsz', 0, u32(0, 0)),
    none('stco'),
  );
  return box(
    'trak',
    full('tkhd', 3, u32(0, 0, id, 0, duration, 0, 0), u16(0, 1, 0x100, 0), flat(0, 0)),
    box(
      'mdia',
      full('mdhd', 0, u32(0, 0, config.sampleRate, 0), u16(0x55c4, 0)), // no language
      full('hdlr', 0, u32(0), text('soun'), u32(0, 0, 0), text('Voice\0')),
      box('minf', full('smhd', 0, u32(0)), box('dinf', full('dref', 0, u32(1), full('url ', 1))), table),
    ),
  );
}
// Some sound with its description, as the film has its pictures. at: its place among the packets
function soundPiece(id, number, at, frame, packets) {
  const moof = (offset) =>
    box(
      'moof',
      full('mfhd', 0, u32(number)),
      box(
        'traf',
        full('tfhd', 0, u32(id)),
        box('tfdt', u32(0x1000000), u64(at * frame)),
        full('trun', 0x201, u32(packets.length, offset, ...packets.map((p) => p.length))),
      ),
    );
  return whole([moof(moof(0).length + 8), box('mdat', ...packets)]);
}

/* ---------- The file ---------- */
// film: the phone's MP4. parts: from take.video. Gives an MP4 with both. Its time is the film's; if the voice lasts longer, it goes on
export async function join(film, parts, { pcm, sr }) {
  const { ftyp, moov, id: filmId, pieces: all } = takeApart(new Uint8Array(await film.arrayBuffer()));
  const { config, frame } = await soundKind(sr);
  const { packets, description } = await encode(config, await lay(parts, { pcm, sr }, config.sampleRate, await delayOf(config, frame)));
  // A phone that could not hear "Stop" filmed on: pictures from after the last sung line are left out
  const over = Math.max(...parts.map(({ to, ahead }) => to - ahead));
  const pieces = all.filter((_, i) => !i || all[i - 1].end < over);
  const seconds = Math.max(pieces.at(-1).end, (packets.length * frame) / config.sampleRate);

  const list = boxes(moov);
  const mvhd = list.find((b) => b.name === 'mvhd');
  const head = view(mvhd.body);
  const duration = Math.round(seconds * head.getUint32(wide(mvhd.body) ? 20 : 12));
  if (wide(mvhd.body)) head.setBigUint64(24, BigInt(duration));
  else head.setUint32(16, duration);
  const id = Math.max(filmId + 1, head.getUint32(head.byteLength - 4)); // the next free number of a track
  head.setUint32(head.byteLength - 4, id + 1);
  const rest = boxes(inside(moov, 'mvex')).filter((b) => b.name !== 'mehd');
  const mvex = box('mvex', full('mehd', 0, u32(duration)), ...rest.map((b) => b.all), full('trex', 0, u32(id, 1, frame, 0, 0x2000000)));
  const others = list.filter((b) => b !== mvhd && b.name !== 'mvex').map((b) => b.all);
  const file = [ftyp, box('moov', mvhd.all, ...others, soundTrack(id, config, description, duration), mvex)];

  // Pictures and sound take turns, so a player never has to look far ahead
  let size = file[0].length + file[1].length;
  let number = 0;
  let sent = 0;
  const add = (make) => {
    const bytes = make(++number);
    file.push(bytes);
    size += bytes.length;
  };
  const addSound = (until) => {
    const next = packets.slice(sent, Math.ceil((until * config.sampleRate) / frame));
    if (next.length) add((n) => soundPiece(id, n, sent, frame, next));
    sent += next.length;
  };
  for (const piece of pieces) {
    add((n) => moved(piece, size, n));
    addSound(piece.end);
  }
  while (sent < packets.length) addSound((sent * frame) / config.sampleRate + 2);
  return new Blob(file, { type: 'video/mp4' });
}
// AAC plays everywhere. Where the browser can't make it (Chrome on Linux), Opus
async function soundKind(sr) {
  const kinds = [
    { frame: 1024, config: { codec: 'mp4a.40.2', sampleRate: sr === 44100 ? sr : 48000 } },
    { frame: 960, config: { codec: 'opus', sampleRate: 48000 } }, // 0.02 seconds
  ];
  if (window.AudioEncoder)
    for (const { frame, config } of kinds) {
      Object.assign(config, { numberOfChannels: 1, bitrate: 96_000 });
      if ((await AudioEncoder.isConfigSupported(config).catch(() => null))?.supported) return { frame, config };
    }
  throw Error('this browser is too old for it. Update it, or use Chrome or Edge.');
}
