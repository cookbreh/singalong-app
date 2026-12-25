// Lyrics without line times: the strip that asks for a few taps. And if you turn it on in Settings, a small speech model
// listens to the song you sang, or to the song itself while it plays, on this computer, and finds the times.
import { $, animate, now, setText, state, toast, until } from './base.js?v=42';
import { newestSound, recordedSeconds } from './recorder.js?v=42';
import { loadSound } from './storage.js?v=42';
import { at16k, toBuffer } from './sound.js?v=42';
import { MODEL, deleteModel, hasModel } from './model.js?v=42';
import { tapsNeeded } from './titles.js?v=42';
import { clock } from './player.js?v=42';
import { canHear as canHearTab, hearSong } from './hear.js?v=42';
import { comingLines } from './match.js?v=42';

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
    const worker = new Worker('listener-worker.js?v=42', { type: 'module' });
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
const canHear = () => isFile() || !!state.take; // your file or your recording. For the song itself, see songListening
const SIZE = Math.round(MODEL.size / 1e7) * 10;
export function drawStrip() {
  const { parts, waiting, done } = wanted ? tapsNeeded(wanted) : { done: true };
  const count = done || progress ? '' : `${parts - waiting.length} of ${parts}`;
  const text = 'Tap each line with a dot when it begins.';
  setText($('finderCount'), count);
  setText($('finderTab'), `Lyrics timing ${count || progress.match(/\d+%/) || ''}`.trim());
  const song = songListening() !== 'no'; // it can listen to the song itself
  setText($('finderText'), progress || text + (ready && !song && !canHear() ? ' Or just press Record and sing.' : ''));
  const offer = song ? 'Or let Singalong listen to the song' : 'Or let Singalong find the times';
  setText($('finderBtn'), progress ? 'Stop' : offer + (ready ? '' : ` (${SIZE} MB download)`));
  $('finderBtn').hidden = progress ? !job && !endHearing : !song && !isFile() && !(ready && state.take);
  $('finder').hidden = done || tucked;
  $('finderTab').hidden = done || !tucked;
}
function show(text) {
  progress = text;
  drawStrip();
}
const percent = ({ part }) => Math.floor(part * 100) + '%';
// In Settings and in the window of Party mode
const tell = (text) => ['finderMsg', 'partyMsg'].forEach((id) => setText($(id), text));
function complain(problem) {
  tell(problem);
  toast(problem);
}
async function refresh() {
  ready = await hasModel();
  setText($('finderSet'), job?.loading ? 'Stop the download' : ready ? 'Turn off and delete the download' : 'Turn on');
  if (job?.loading) return;
  tell('');
  show('');
  if (ready && needsTimes() && canHear()) listen();
}

async function turnOn() {
  const loading = (step) => {
    show(`Downloading, ${percent(step)}. You can keep singing.`);
    tell(`Downloading, ${percent(step)}.`);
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

/* ---------- Listening to the song itself, where the browser can pass on the sound of this tab ---------- */
const EVERY = 12; // seconds of new sound in each piece. Shorter pieces don't follow better, and fewer lines get a sure time (measured)
const BEHIND = 5; // so many pieces may wait for a slow computer
let endHearing = null; // ends the listening to the song with a reason, while it runs
// Can a click start it? 'no': not in this browser, not for this song or not now. 'download': the model is missing. Or 'ready'.
// Never while a recording plays along: its voice would be heard too.
const songListening = () =>
  !canHearTab || !needsTimes() || state.song?.kind !== 'yt' || state.recording || state.voices.length ? 'no' : ready ? 'ready' : 'download';
const stopListening = () => endHearing?.('stopped');
export const isListening = () => !!endHearing; // the next song waits until the times are kept (see upnext.js)

// Call this right after a click: the browser asks whether this tab may be shared, then the song plays from its start, the model
// hears it piece by piece and the lyrics begin to follow. Each piece of sound goes to the worker and is gone once the model heard it.
// It ends when the song ends, and before that with stopListening(), on another page or song, when a recording begins,
// when the browser ends the sharing, or when the computer is much too slow. What was heard until then gives the times that are kept.
// tell({ state, found, lines }) is called at every change: 'waiting' (the song doesn't run), 'listening', 'silent' (no sound
// arrives), 'finishing'. Returns { why, found, lines, whole, error }: so many lines got a time for sure, and `whole` says
// that the song was heard to its end or to its last line, so the lyrics count as found. Otherwise the times count like lines
// you clicked. why: ended, stopped, left, record, browser, slow, other (nothing is kept: other lyrics are shown now), error.
async function listenToSong(tell) {
  if (songListening() !== 'ready' || endHearing) return { why: 'error', error: "Singalong can't listen to the song now." };
  const lyrics = wanted;
  const lines = lyrics.lines.length;
  const mine = ++turn;
  const waiting = []; // pieces of sound that the model has not heard yet
  let busy = true; // the worker is getting ready, or hears a piece
  let why = '';
  let error = '';
  let times, hearing, worker;
  const heard = new Set(); // the seconds of the song that were heard
  let found = 0; // lines with a time so far
  const feed = () => {
    if (busy || !waiting.length) return;
    busy = true;
    worker.send({ ...waiting.shift(), guess: times, more: waiting.length > 0 });
  };
  const onSound = ({ start, sound, lead }) => {
    const end = start + sound.length / 16000;
    if (hearing.level() > 0.001) for (let t = Math.ceil(start + lead); t < end; t++) heard.add(t);
    waiting.push({ start, sound });
    feed();
  };
  endHearing = (reason) => (why ||= reason);
  document.body.classList.add('hearing'); // the camera stays off meanwhile (see video.js)
  const over = (result) => {
    hearing?.stop();
    waiting.length = 0;
    endHearing = null;
    document.body.classList.remove('hearing');
    if (job && job === worker) job.stop();
    return { why, found: 0, lines, whole: false, error, ...result };
  };
  const asked = hearSong(onSound, () => endHearing?.('browser'), { every: EVERY });
  try {
    await Promise.race([asked, until(() => why || mine !== turn, Infinity)]); // you can stop before the browser has an answer
    if (why || mine !== turn) {
      asked.then((late) => late.stop()).catch(() => {});
      return over({ why: why || 'other' });
    }
    hearing = await asked;
  } catch (e) {
    return over({ why: 'error', error: e.message });
  }
  if (mine !== turn || songListening() !== 'ready') return over({ why: mine !== turn ? 'other' : 'left' });
  try {
    times = guess();
    const texts = lyrics.lines.map((l) => l.text);
    const search = start({ lines: texts }, ({ times: rough }) => {
      if (mine === turn && Object.keys(rough).length) {
        times = use({ ...rough, ...comingLines(texts, rough) }, true); // the song is further already than the last line that was found
        found = Object.keys(rough).length;
      }
      busy = false;
      feed();
    }).catch((e) => void (error = e?.message || 'The line finder was stopped.'));
    worker = job;
    const { source } = state;
    source.seek(0);
    source.play();

    let begun = false; // the song has run
    let loud = now(); // the last moment with sound, or without the song running
    let told = '';
    const follow = () => {
      begun ||= clock.running;
      if (!clock.running || hearing.level() > 0.001) loud = now();
      const reasons = {
        other: mine !== turn,
        error,
        left: state.view !== 'sing' || state.voices.length || document.body.classList.contains('big'), // the big screen shows no Stop
        record: state.recording,
        slow: waiting.length > BEHIND,
        ended: begun && !clock.running && source.time() > source.duration() - 1,
      };
      why ||= Object.keys(reasons).find((reason) => reasons[reason]) || '';
      const news = { state: why ? 'finishing' : !clock.running ? 'waiting' : now() > loud + 5 ? 'silent' : 'listening', found, lines };
      const text = JSON.stringify(news);
      if (text !== told && why !== 'other') tell(news);
      told = text;
      return why;
    };
    await until(follow, Infinity);
    if (why === 'ended') await until(() => mine !== turn, 300); // the last piece is on its way
    // Nothing more is heard. What waits is still listened to, then all of it is matched once, as strictly as a whole recording.
    hearing.stop();
    await until(() => error || mine !== turn || (!busy && !waiting.length), Infinity);
    if (mine !== turn) return over({ why: 'other' });
    if (!error) worker.send({ last: true, guess: guess() });
    const sure = await search;
    if (mine !== turn) return over({ why: 'other' });
    if (error) return over({ why: 'error' });
    found = Object.keys(sure).length;
    const whole = found > 0 && heard.size > 0.9 * (sure[lines - 1] ?? source.duration());
    if (found) use(sure, false, !whole);
    const result = over({ found, whole });
    if (state.recording) listenAlong(); // the rest of the lyrics follows your voice
    return result;
  } catch (e) {
    return over({ why: 'error', error: e.message });
  }
}

// The click on the strip: says what happens while the song is heard, and what came of it
const HEARING = {
  waiting: () => 'Waiting for the song to play…',
  listening: ({ found, lines }) => `Listening, ${found} of ${lines} lines found. The lyrics are rough until the end.`,
  silent: () => 'Singalong hears nothing. Turn up the music in the video.',
  finishing: () => 'Finding the line times…',
};
async function listenToSongNow() {
  const listening = listenToSong((news) => show(HEARING[news.state](news)));
  show('Your browser asks now. Press "Allow", and the song plays from the start.');
  const { why, found, lines, whole, error } = await listening;
  if (why === 'other') return;
  show('');
  if (why === 'error') toast(error);
  else if (whole && found < (lines * 2) / 3)
    toast(
      `${found} of ${lines} lines were found. The others are estimated. When the song plays again, tap a line that comes at the wrong time.`,
    );
  else if (whole) toast('The line times were found. The lyrics follow the song now.');
  else if (found) toast(`${found} of ${lines} lines have their time now.`);
  else if (why === 'ended' || why === 'slow') toast("The line times couldn't be found. Tap the lines instead.");
}

// For Party mode (party.js): how many words of each line were sung? null without the model, or while it does something else
export async function countWords({ pcm, sr, start: from }, lines, onStep) {
  if (job || !(await hasModel())) return null;
  return start({ sound: await at16k(toBuffer(pcm, sr)), start: from, lines, words: true }, onStep);
}
export const stopCounting = () => job?.stop();
export const downloadModel = () => job?.loading || turnOn();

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
  await animate($('finder'), { transform: 'translateX(100vw)' }, 250, 'ease-in').finished;
  tucked = true;
  drawStrip();
  $('finderTab').focus();
};
$('finderTab').onclick = () => {
  tucked = false;
  drawStrip();
};
$('finderBtn').onclick = () => {
  if (progress) return endHearing ? stopListening() : job?.stop();
  if (!ready) return turnOn();
  return songListening() === 'ready' ? listenToSongNow() : listen();
};
$('finderSet').onclick = async () => {
  if (job?.loading) return job.stop();
  if (!ready) return turnOn();
  turn++; // ends listening, also while it is still getting ready
  job?.stop();
  await deleteModel();
  refresh();
};
refresh();
