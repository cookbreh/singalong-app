// Finds the line times of songs that have none: a small speech model listens to the song you sang, on this computer.
import { $, now, setText, state, toast, until } from './base.js?v=9';
import { newestSound, recordedSeconds } from './recorder.js?v=9';
import { loadSound } from './storage.js?v=9';
import { toBuffer } from './sound.js?v=9';
import { MODEL, deleteModel, hasModel } from './model.js?v=9';

let wanted = null; // the lyrics on the screen, if they came without times (see lyrics.js)
let guess; // gives the guessed time of each of their lines
let use; // takes the times that were found
let ready = false; // the model is on this computer
let tucked = false; // you closed the message: only its tab at the side is left
let job = null; // what runs in the background: { loading, stop, send }
let turn = 0; // goes up when the lyrics change or listening starts anew: what is still running is outdated then
const megabytes = Math.round(MODEL.size / 1e7) * 10;

// Lets the worker download the model, or listen to `work`. The worker's memory comes back when it ends.
function start(work, onStep) {
  job?.stop();
  return new Promise((ok, no) => {
    const worker = new Worker('listener-worker.js?v=9', { type: 'module' });
    const end = (tell, result) => {
      worker.terminate();
      job = null;
      tell(result);
    };
    const send = (more) => worker.postMessage(more, more?.sound ? [more.sound.buffer] : []);
    job = { loading: !work, stop: () => end(no), send };
    worker.onmessage = ({ data }) => {
      if (data.error) end(no, Error(data.error));
      else if (data.done) end(ok, data.times);
      else onStep(data);
    };
    worker.onerror = () => end(no, Error("The line finder couldn't start in this browser."));
    send(work);
  });
}

/* ---------- What you see: a message that slides in below the lyrics, its tab at the side, and a part of Settings ---------- */
function show(text, label = '', act) {
  setText($('finderText'), text);
  setText($('finderBtn'), label);
  $('finderBtn').hidden = !label;
  $('finderBtn').onclick = act;
  setText($('finderTab'), ['Lyrics timing', ...(text.match(/\d+%/) || [])].join(' '));
  tuck(tucked);
}
function tuck(away) {
  tucked = away;
  const needed = wanted && !wanted.found && $('finderText').textContent;
  $('finder').hidden = !needed || tucked;
  $('finderTab').hidden = !needed || !tucked;
}
const percent = ({ part }) => Math.floor(part * 100) + '%';
const progress = (text) => show(text, 'Stop', () => job?.stop());
async function offer(problem = '') {
  ready = await hasModel();
  setText($('finderSet'), job?.loading ? 'Stop the download' : ready ? 'Turn off and delete the download' : 'Turn on');
  if (job) return;
  setText($('finderMsg'), problem);
  if (problem) {
    show(problem, 'Try again', ready ? listen : turnOn);
    return tuck(false);
  }
  if (!wanted || wanted.found) return show('');
  if (ready) return listen();
  const how =
    state.song.kind === 'file'
      ? 'Singalong can listen to the song and find out'
      : "YouTube doesn't let Singalong hear the video, but it can listen to you: press Record and sing, and after a few lines they begin to follow you";
  show(
    `For now they scroll steadily. ${how}. That downloads ${megabytes}\u00a0MB once. Or click each line when it is sung.`,
    'Turn on',
    turnOn,
  );
}

async function turnOn() {
  const loading = (step) => {
    progress(`Downloading, ${percent(step)}. You can keep singing.`);
    setText($('finderMsg'), `Downloading, ${percent(step)}.`);
  };
  const download = start(null, loading);
  loading({ part: 0 });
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
  return { sound: await at16k(sound), start: song.kind === 'file' ? 0 : take.start };
}
async function at16k(sound) {
  const ctx = new OfflineAudioContext(1, Math.ceil(sound.duration * 16000), 16000);
  const source = new AudioBufferSourceNode(ctx, { buffer: sound });
  source.connect(ctx.destination);
  source.start();
  return (await ctx.startRendering()).getChannelData(0);
}
async function listen() {
  const lyrics = wanted;
  const mine = ++turn;
  const listening = (step) => progress(`Finding the line times, ${percent(step)}.`);
  show('Finding the line times…');
  try {
    const heard = await heardSound();
    await until(() => state.source?.duration(), 5000); // the guess needs it
    if (mine !== turn) return;
    if (!heard)
      return show(
        'Just press Record and sing. After a few lines the lyrics begin to follow you, and after the recording they get their exact times.',
      );
    const search = start({ ...heard, lines: lyrics.lines.map((l) => l.text), guess: guess() }, listening);
    listening({ part: 0 });
    const times = await search;
    if (Object.keys(times).length) {
      use(times);
      toast('The line times were found. The lyrics follow the song now.');
      return show('');
    }
    show("The line times couldn't be found. Record the song again, or click each line when it is sung.");
    tuck(false);
  } catch (e) {
    if (mine !== turn) return;
    if (e) offer(e.message);
    else show('Stopped.', 'Start again', listen);
  }
}

// main.js calls this when a recording begins: every few seconds it hears what you just sang, and moves the lyrics there.
// These times are rough. The good ones come from the whole recording afterwards.
export async function listenAlong() {
  if (!wanted || wanted.found || job || state.song.kind === 'file' || !(await hasModel())) return;
  const mine = ++turn;
  let times = guess();
  let heard = 0; // so much of the recording was already listened to, in seconds
  let sent = now();
  const next = async ({ times: found }) => {
    if (mine !== turn) return;
    if (Object.keys(found).length) times = use(found, true);
    const rest = 2 * (now() - sent); // a slow computer gets time to breathe
    await until(() => !state.recording || (recordedSeconds() > heard + 5 && now() > sent + rest), Infinity);
    if (mine !== turn) return;
    if (!state.recording) return job?.stop();
    heard = recordedSeconds();
    sent = now();
    const { pcm, sr, start } = newestSound(24);
    if (pcm.length < 5 * sr) return next({ times: {} }); // you just jumped to another place in the song
    job?.send({ sound: await at16k(toBuffer(pcm, sr)), start, guess: times });
  };
  start({ lines: wanted.lines.map((l) => l.text) }, next).catch(() => {});
}

// lyrics.js calls this when other lyrics appear, main.js when there is a new recording
export function wantTimes(lyrics, guessTimes, useTimes) {
  turn++;
  if (!job?.loading) job?.stop();
  wanted = lyrics;
  tucked = false;
  guess = guessTimes;
  use = useTimes;
  offer();
}
export async function newRecording() {
  if (!wanted || state.song.kind === 'file') return;
  if (await hasModel()) listen();
  else offer();
}

$('finderHide').onclick = async () => {
  const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 250;
  await $('finder').animate({ transform: 'translateX(100vw)' }, { duration, easing: 'ease-in' }).finished;
  tuck(true);
  $('finderTab').focus();
};
$('finderTab').onclick = () => tuck(false);
$('finderSet').onclick = async () => {
  if (job?.loading) return job.stop();
  if (!ready) return turnOn();
  turn++; // ends listening, also while it is still getting ready
  job?.stop();
  await deleteModel();
  offer();
};
offer();
