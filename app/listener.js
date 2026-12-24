// Finds the line times of songs that have none: a small speech model listens to the song you sang, on this computer.
import { $, setText, state, toast, until } from './base.js?v=6';
import { loadSound } from './storage.js?v=6';
import { toBuffer } from './sound.js?v=6';
import { MODEL, deleteModel, hasModel } from './model.js?v=6';

let wanted = null; // the lyrics on the screen, if they came without times (see lyrics.js)
let guess; // gives the guessed time of each of their lines
let use; // takes the times that were found
let ready = false; // the model is on this computer
let job = null; // what runs in the background: { loading, stop }
let turn = 0; // goes up when the lyrics change or listening starts anew: what is still running is outdated then
const megabytes = Math.round(MODEL.size / 1e7) * 10;

// Lets the worker download the model, or listen to `work`. The worker's memory comes back when it ends.
function start(work, onStep) {
  job?.stop();
  return new Promise((ok, no) => {
    const worker = new Worker('listener-worker.js?v=6', { type: 'module' });
    const end = (tell, result) => {
      worker.terminate();
      job = null;
      tell(result);
    };
    job = { loading: !work, stop: () => end(no) };
    worker.onmessage = ({ data }) => {
      if (data.error) end(no, Error(data.error));
      else if (data.done) end(ok, data.times);
      else onStep(Math.floor(data.part * 100) + '%');
    };
    worker.onerror = () => end(no, Error("The line finder couldn't start in this browser."));
    worker.postMessage(work, work ? [work.sound.buffer] : []);
  });
}

/* ---------- What you see: a line above the lyrics' buttons, and a part of Settings ---------- */
function show(text, label = '', act) {
  setText($('finderText'), text);
  setText($('finderBtn'), label);
  $('finderBtn').hidden = !label;
  $('finderBtn').onclick = act;
  $('finder').hidden = !text || !wanted;
}
const progress = (text) => show(text, 'Stop', () => job?.stop());
async function offer(problem = '') {
  ready = await hasModel();
  setText($('finderSet'), job?.loading ? 'Stop the download' : ready ? 'Turn off and delete the download' : 'Turn on');
  if (job) return;
  setText($('finderMsg'), problem);
  if (problem) return show(problem, 'Try again', ready ? listen : turnOn);
  if (!wanted || wanted.found) return show('');
  if (ready) return listen();
  const from = state.song.kind === 'file' ? 'the song' : 'your singing';
  show(
    `This song has no line times, so its lyrics scroll steadily. Click a line when it is sung, or let Singalong find the times from ${from}. That downloads ${megabytes} MB once.`,
    'Turn on',
    turnOn,
  );
}

async function turnOn() {
  const loading = (part) => {
    progress(`Downloading, ${part}. You can keep singing.`);
    setText($('finderMsg'), `Downloading, ${part}.`);
  };
  const download = start(null, loading);
  loading('0%');
  offer();
  offer(
    await download.then(
      () => toast('Done. Singalong can find the line times now.'),
      (e) => e?.message,
    ),
  );
}

/* ---------- Listening ---------- */
// The song as it was sung: from your file, or else from your recording. As the model wants it: one channel, 16000 values a second.
async function heardSound() {
  const { song, take, pcm } = state;
  let sound;
  if (song.kind === 'file') {
    const file = await (await fetch($('audio').src)).arrayBuffer();
    sound = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(file).catch(() => {
      throw Error("Singalong can't listen to this file. Click each line when it is sung.");
    });
  } else if (take) sound = toBuffer(pcm || (await loadSound(take.id)), take.sr);
  else return null;
  const ctx = new OfflineAudioContext(1, Math.ceil(sound.duration * 16000), 16000);
  const source = new AudioBufferSourceNode(ctx, { buffer: sound });
  source.connect(ctx.destination);
  source.start();
  return { sound: (await ctx.startRendering()).getChannelData(0), start: song.kind === 'file' ? 0 : take.start };
}
async function listen() {
  const lyrics = wanted;
  const mine = ++turn;
  const listening = (part) => progress(`Finding the line times, ${part}.`);
  show('Finding the line times…');
  try {
    const heard = await heardSound();
    await until(() => state.source?.duration(), 5000); // the guess needs it
    if (mine !== turn) return;
    if (!heard) return show('This song has no line times. After you record it once, Singalong finds them from your singing.');
    const search = start({ ...heard, lines: lyrics.lines.map((l) => l.text), guess: guess() }, listening);
    listening('0%');
    const times = await search;
    if (Object.keys(times).length) {
      use(times);
      toast('The line times were found. The lyrics follow the song now.');
    } else if (!lyrics.found) return show("The line times couldn't be found. Record the song again, or click each line when it is sung.");
    show('');
  } catch (e) {
    if (mine !== turn) return;
    if (e) offer(e.message);
    else show('Stopped.', 'Start again', listen);
  }
}

// lyrics.js calls this when other lyrics appear, main.js when there is a new recording
export function wantTimes(lyrics, guessTimes, useTimes) {
  turn++;
  if (!job?.loading) job?.stop();
  wanted = lyrics;
  guess = guessTimes;
  use = useTimes;
  offer();
}
export async function newRecording() {
  if (!wanted || state.song.kind === 'file') return;
  if (await hasModel()) listen();
  else offer();
}

$('finderSet').onclick = async () => {
  if (job?.loading) return job.stop();
  if (!ready) return turnOn();
  turn++; // ends listening, also while it is still getting ready
  job?.stop();
  await deleteModel();
  offer();
};
offer();
