// A video of the singers: the camera films the room while the voice is recorded, and Edit shows it in step with the song.
// Nothing of YouTube is in it. The file knows the page only inside `setup`, so the rest can be tested alone (tests/video.test.js).
import { $, clamp, el, median, niceTitle, now, say, state, toast } from './base.js?v=13';
import { loadFile, saveDetails, saveFile } from './storage.js?v=13';

/* ---------- Words ---------- */
export const WORDS = {
  blocked: 'The camera is blocked. Press the icon next to the web address, allow the camera, and try again.',
  none: 'No camera found. Plug one in and try again.',
  busy: 'Another program is using the camera. Close it and try again.',
  cannot: "This browser can't record video, so only your voice is recorded.",
  other: 'The camera did not start: ',
  stopped: 'The camera stopped, so only your voice is recorded now.',
  full: "The video didn't fit on this computer. Download it before you close the page.",
  unsaved: "The video couldn't be saved on this computer. Download it before you close the page.",
  broke: 'The video failed, but your voice was recorded.',
  missing: 'The video of this recording is missing on this computer.',
};

/* ---------- Format and size ---------- */
// The first of these that the browser can make. MP4 with H.264 and AAC plays on every phone and in WhatsApp: Chrome and Edge
// on Windows and Mac make it, and Safari. WebM is what Firefox makes, and Chrome where it has no AAC (Linux).
export const TYPES = [
  'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
  'video/webm;codecs="vp9,opus"',
  'video/webm;codecs="vp8,opus"',
  'video/webm',
];
export function videoType(supported = (type) => MediaRecorder.isTypeSupported(type)) {
  try {
    return TYPES.find((type) => supported(type)) || '';
  } catch {
    return ''; // a browser without MediaRecorder
  }
}
export const ending = (type) => (/^video\/mp4/.test(type) ? 'mp4' : 'webm');
// Small enough to keep and to send: a song of four minutes is at most 24 MB
const PICTURE = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 30 } };
const QUALITY = { videoBitsPerSecond: 700_000, audioBitsPerSecond: 96_000 };

/* ---------- The camera ---------- */
// Open only while the switch is on and the Sing step shows
const CAM_ERRORS = { NotAllowedError: WORDS.blocked, NotFoundError: WORDS.none, NotReadableError: WORDS.busy };
export const whyNot = (e) => CAM_ERRORS[e?.name] || WORDS.other + (e?.message || e);
let cam = null; // the camera's stream
let opening = false;

function closeCam() {
  cam?.getTracks().forEach((t) => t.stop());
  cam = null;
  $('camView').srcObject = null;
  $('camView').hidden = true;
}
function switchOff(why) {
  $('cam').checked = false;
  closeCam();
  // While recording, the status line counts the seconds
  if (state.recording) toast(why);
  else say(why, true);
}
async function openCam() {
  if (cam || opening) return;
  if (!videoType() || !navigator.mediaDevices) return switchOff(WORDS.cannot);
  opening = true;
  try {
    cam = await navigator.mediaDevices.getUserMedia({ video: PICTURE, audio: false });
    cam.getVideoTracks()[0].onended = () => {
      if (film?.recorder.state === 'recording') film.recorder.stop(); // unplugged: what was filmed so far is kept
      switchOff(WORDS.stopped);
    };
    Object.assign($('camView'), { autoplay: true, srcObject: cam, hidden: false });
    if (voice) startVideo(voice); // Record was pressed while the browser asked for the camera
  } catch (e) {
    switchOff(whyNot(e));
  }
  opening = false;
  followSwitch(); // it may have changed meanwhile
}
function followSwitch() {
  $('cam').disabled = state.recording; // the video begins and ends with the voice
  if ($('cam').checked && document.body.dataset.view === 'sing') openCam();
  else if (!opening) closeCam();
}
function watchSwitch() {
  if (!$('cam') || !$('camView')) return;
  $('cam').checked = false;
  $('cam').onchange = followSwitch;
  new MutationObserver(followSwitch).observe(document.body, { attributes: true, attributeFilter: ['data-view', 'class'] });
}

/* ---------- Recording ---------- */
// Starts with the voice if the switch is on. `mic` is what openMic gives: its `stream` holds the microphone.
// A failure here must never reach the voice recording, so nothing is thrown.
let voice = null; // the microphone of the running recording
let film = null; // the running video: { recorder, done }
export function startVideo(mic) {
  voice = mic;
  try {
    const type = videoType();
    if (!cam || !type) return;
    const recorder = new MediaRecorder(new MediaStream([...cam.getVideoTracks(), ...mic.stream.getAudioTracks()]), {
      mimeType: type,
      ...QUALITY,
    });
    const parts = [];
    recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
    recorder.start(1000); // a piece every second, so little is lost if the camera breaks
    // The real time at which the file's first sound was sung. The file begins now: the "start" event comes 0.05 to 0.09 s later
    const began = now() - mic.delay;
    const done = new Promise((ok) => (recorder.onstop = () => ok(parts.length ? { blob: new Blob(parts, { type }), began } : null)));
    film = { recorder, done };
  } catch {
    film = null;
  }
}
// Ends the video. Gives a promise of { blob, guess } or null: guess is the second of the song at which the video roughly begins.
export function endVideo() {
  const { recorder, done } = film || {};
  voice = film = null;
  if (!recorder) return Promise.resolve(null);
  // Song time minus real time, read now: main.js has just paused the song, and the clock has not noticed yet
  const ahead = median(clock?.offsets || []);
  try {
    if (recorder.state !== 'inactive') recorder.stop();
  } catch {
    /* it stopped by itself */
  }
  setTimeout(() => recorder.onstop(), 3000); // never wait for ever
  return done.then((made) => made && { blob: made.blob, guess: ahead + made.began });
}

/* ---------- Keeping ---------- */
// After the voice is saved: finds where the video begins in the song, saves it next to the recording and notes it in the details
// as take.video = { type, start, size }. If anything fails here, the voice stays as it is.
// alive: says whether the recording is still in the list. A deleted one gets no details written.
const held = new Map(); // videos that couldn't be saved stay here while the page is open
export const loadVideo = async (take) => held.get(take.id) ?? loadFile('video:' + take.id);
export async function keepVideo(take, pcm, film, alive = () => true) {
  try {
    const { blob, guess } = (await film) || {};
    if (!blob) return;
    take.video = { type: blob.type, start: guess, size: blob.size };
    held.set(take.id, blob);
    await saveFile('video:' + take.id, blob)
      .then(() => held.delete(take.id))
      .catch((e) => toast(e?.name === 'QuotaExceededError' ? WORDS.full : WORDS.unsaved));
    if (alive()) await saveDetails(take).catch(() => {});
    take.video.start = await exactStart(take, pcm, blob); // see "In step with the song"
    if (alive()) await saveDetails(take).catch(() => {});
  } catch {
    toast(WORDS.broke);
  }
}

/* ---------- In step with the song ---------- */
// Where the video begins in the song, to the hundredth of a second: the file's own sound is laid on the voice recording.
// Both come from the same microphone, so they fit exactly. If they can't be compared, the guess from the clock stays.
async function exactStart(take, pcm, blob) {
  const guess = take.video.start;
  try {
    // One channel with 16000 values a second is enough, and small: 15 MB for a song of four minutes
    const sound = (await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await blob.arrayBuffer())).getChannelData(0);
    const voice = { start: take.start, sr: take.sr, pcm };
    const own = { start: guess, sr: 16000, pcm: sound };
    const late = (await lateness(voice, own)) || roughlyLate(voice, own);
    return Number.isFinite(late) ? guess - late : guess;
  } catch {
    return guess;
  }
}
// `lateness` is only sure from about 12 seconds of sound. For less, the loudness of both, a thousand values a second, is compared
// at every shift up to 0.4 seconds. Returns how many seconds b is later than a, to a millisecond, or 0 if they don't fit.
export function roughlyLate(a, b) {
  const from = Math.max(a.start, b.start);
  const [x, y] = [a, b].map(({ start, sr, pcm }) => {
    const part = pcm.subarray(Math.round((from - start) * sr)).subarray(0, 20 * sr);
    const loud = new Float32Array(Math.floor((part.length / sr) * 1000));
    part.forEach((v, i) => (loud[Math.floor((i / sr) * 1000)] += Math.abs(v)));
    const usual = loud.reduce((sum, v) => sum + v, 0) / (loud.length || 1);
    return loud.map((v) => v - usual);
  });
  const size = (list) => list.reduce((sum, v) => sum + v * v, 0);
  let best = 0;
  let top = Math.sqrt(size(x) * size(y)) / 2; // less than half alike: not the same sound
  for (let late = -400; late <= 400; late++) {
    let sum = 0;
    for (let i = Math.max(0, late); i < y.length; i++) sum += y[i] * (x[i - late] || 0);
    if (sum > top) [top, best] = [sum, late];
  }
  return best / 1000;
}

// On Edit the picture follows the song's clock, as the voice does (syncVoice in edit.js). It is silent: the voice comes from there.
// In a duet with a phone only the computer's voice has a video, and it stays while the phone's voice is open.
const filmed = () => (state.view === 'edit' && [state.take, ...state.voices].find((t) => t?.video)) || null;
let shown = null; // the recording whose video is in #film
let filmUrl = '';
let lead = 0.05; // how long it takes to go to another place and play there: learned from how the last jump landed
let landing = 0; // rounds until that is looked at
async function openFilm(take) {
  const film = $('film');
  shown = take;
  film.removeAttribute('src');
  film.load(); // lets go of the video before
  URL.revokeObjectURL(filmUrl);
  filmUrl = '';
  film.hidden = $('dlVideo').hidden = !take;
  if (!take) return;
  const blob = await loadVideo(take).catch(() => null);
  if (shown !== take) return;
  film.hidden = $('dlVideo').hidden = !blob;
  if (!blob) return toast(WORDS.missing);
  film.muted = true;
  film.src = filmUrl = URL.createObjectURL(blob);
}
function followSong() {
  const film = $('film');
  const take = filmed();
  if (take !== shown) openFilm(take);
  if (!take || !film.readyState || film.seeking) return;
  // A file from the recorder doesn't know its length until the browser has looked for its end once
  if (film.duration === Infinity) return void (film.currentTime = 1e9);
  const due = clock.time() - take.video.start - (take.fx?.shift || 0) / 1000;
  const end = film.duration - 0.1;
  if (!clock.running || due < -0.05 || due > end) {
    // Standing still, the picture of that moment shows. Before the video begins it is its first picture, and after its end
    // the last one: so the room on the page never goes dark, and nothing moves
    const at = clamp(due, 0, end);
    if (!film.paused) film.pause();
    if (Math.abs(film.currentTime - at) > 0.02) film.currentTime = at;
    return;
  }
  const ahead = film.currentTime - due;
  if (landing) {
    if (--landing) return;
    lead = clamp(lead - ahead, 0, 1);
  }
  if (film.paused || Math.abs(ahead) > 0.3) {
    // The song starts or jumps: the picture goes a little ahead of it, as far as the song gets meanwhile
    landing = 5;
    film.playbackRate = 1;
    film.currentTime = Math.min(due + lead, end);
    return void film.play().catch(() => {});
  }
  // Early or late by more than a hundredth: slightly slower or faster for a moment, which nobody sees.
  // Less is left alone, because the browser drops a picture when the speed leaves normal
  const speed = Math.abs(ahead) < 0.015 ? 1 : 1 - clamp(2 * ahead, -0.2, 0.2);
  if (Math.abs(speed - film.playbackRate) > 0.004) film.playbackRate = speed;
}

/* ---------- Download ---------- */
// The file as the camera made it: picture and voice as sung
async function download() {
  const take = filmed();
  const blob = take && (await loadVideo(take).catch(() => null));
  if (!blob) return toast(WORDS.missing);
  const href = URL.createObjectURL(blob);
  const name = niceTitle(take.song.title)
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .trim()
    .slice(0, 80);
  el('a', { href, download: `${name} (video).${ending(blob.type)}` }).click();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}

/* ---------- The page ---------- */
let clock, lateness; // from player.js and duet.js, handed over by main.js
export function setup(parts) {
  ({ clock, lateness } = parts);
  watchSwitch();
  if (!$('film') || !$('dlVideo')) return;
  $('dlVideo').onclick = download;
  setInterval(followSong, 40);
}
