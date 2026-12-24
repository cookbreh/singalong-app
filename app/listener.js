// Lyrics without line times: the strip that asks for a few taps. And if you turn it on in Settings, a small speech model
// listens to the song you sang, on this computer, and finds the times.
import { $, now, setText, state, toast, until } from './base.js?v=10';
import { newestSound, recordedSeconds } from './recorder.js?v=10';
import { loadSound } from './storage.js?v=10';
import { at16k, toBuffer } from './sound.js?v=10';
import { MODEL, deleteModel, hasModel } from './model.js?v=10';
import { tapsNeeded } from './titles.js?v=10';

let wanted = null; // the lyrics on the screen, if they came without times (see lyrics.js)
let guess; // gives the guessed time of each of their lines
let use; // takes the times that were found
let ready = false; // the model is on this computer
let tucked = false; // you closed the strip: only its tab at the side is left
let progress = ''; // what the model does now. The strip shows it instead of asking for taps
let job = null; // what runs in the background: { loading, stop, send }
let turn = 0; // goes up when the lyrics change or listening starts anew: what is still running is outdated then

// Lets the worker download the model, or listen to `work`. The worker's memory comes back when it ends.
function start(work, onStep) {
  job?.stop();
  return new Promise((ok, no) => {
    const worker = new Worker('listener-worker.js?v=10', { type: 'module' });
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

/* ---------- What you see: a strip that slides in below the lyrics, its tab at the side, and a part of Settings ---------- */
const needsTimes = () => !!wanted && !tapsNeeded(wanted).done;
const isFile = () => state.song?.kind === 'file';
const canHear = () => isFile() || !!state.take; // YouTube doesn't let Singalong hear the video, only your recording
const SIZE = Math.round(MODEL.size / 1e7) * 10;
export function drawStrip() {
  const { verses, waiting } = wanted ? tapsNeeded(wanted) : {};
  const count = verses && !progress ? `${verses - waiting.length} of ${verses}` : '';
  const text = `Tap ${verses ? 'the first line of each verse' : 'a line now and then'} when it is sung.`;
  setText($('finderText'), progress || text + (ready && !canHear() ? ' Or just press Record and sing.' : ''));
  setText($('finderCount'), count);
  setText($('finderTab'), `Lyrics timing ${count || progress.match(/\d+%/) || ''}`.trim());
  setText($('finderBtn'), progress ? 'Stop' : 'Or let Singalong find the times' + (ready ? '' : ` (${SIZE} MB download)`));
  $('finderBtn').hidden = progress ? !job : !isFile() && !(ready && state.take);
  $('finder').hidden = !needsTimes() || tucked;
  $('finderTab').hidden = !needsTimes() || !tucked;
}
function show(text) {
  progress = text;
  drawStrip();
}
const percent = ({ part }) => Math.floor(part * 100) + '%';
function complain(problem) {
  setText($('finderMsg'), problem);
  toast(problem);
}
async function refresh() {
  ready = await hasModel();
  setText($('finderSet'), job?.loading ? 'Stop the download' : ready ? 'Turn off and delete the download' : 'Turn on');
  if (job?.loading) return;
  setText($('finderMsg'), '');
  show('');
  if (ready && needsTimes() && canHear()) listen();
}

async function turnOn() {
  const loading = (step) => {
    show(`Downloading, ${percent(step)}. You can keep singing.`);
    setText($('finderMsg'), `Downloading, ${percent(step)}.`);
  };
  const download = start(null, loading);
  loading({ part: 0 });
  refresh();
  const problem = await download.then(
    () => toast('Done. Singalong can find the line times now.'),
    (e) => e?.message,
  );
  await refresh();
  if (problem) complain(problem);
}

/* ---------- Listening ---------- */
// The song as it was sung: from your file, or else from your recording. As the model wants it: one channel, 16000 values a second.
async function heardSound() {
  const { take, pcm } = state;
  let sound;
  if (isFile()) {
    const file = await (await fetch($('audio').src)).arrayBuffer();
    sound = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(file).catch(() => {
      throw Error("Singalong can't listen to this file. Tap the lines instead.");
    });
  } else sound = toBuffer(pcm || (await loadSound(take.id)), take.sr);
  return { sound: await at16k(sound), start: isFile() ? 0 : take.start };
}
async function listen() {
  const { lines } = wanted;
  const mine = ++turn;
  show('Finding the line times…');
  try {
    const heard = await heardSound();
    await until(() => state.source?.duration(), 5000); // the guess needs it
    if (mine !== turn) return;
    const listening = (step) => show(`Finding the line times, ${percent(step)}.`);
    const search = start({ ...heard, lines: lines.map((l) => l.text), guess: guess() }, listening);
    listening({ part: 0 });
    const times = await search;
    if (!Object.keys(times).length) throw Error("The line times couldn't be found. Tap the lines instead.");
    use(times);
    toast('The line times were found. The lyrics follow the song now.');
  } catch (e) {
    if (mine !== turn) return;
    if (e) complain(e.message);
  }
  show('');
}

// main.js calls this when a recording begins: every few seconds it hears what you just sang, and moves the lyrics there.
// These times are rough. The good ones come from the whole recording afterwards.
export async function listenAlong() {
  if (!needsTimes() || job || isFile() || !(await hasModel())) return;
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
  refresh();
}
export const newRecording = () => !isFile() && refresh();

$('finderHide').onclick = async () => {
  const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 250;
  await $('finder').animate({ transform: 'translateX(100vw)' }, { duration, easing: 'ease-in' }).finished;
  tucked = true;
  drawStrip();
  $('finderTab').focus();
};
$('finderTab').onclick = () => {
  tucked = false;
  drawStrip();
};
$('finderBtn').onclick = () => (progress ? job?.stop() : ready ? listen() : turnOn());
$('finderSet').onclick = async () => {
  if (job?.loading) return job.stop();
  if (!ready) return turnOn();
  turn++; // ends listening, also while it is still getting ready
  job?.stop();
  await deleteModel();
  refresh();
};
refresh();
