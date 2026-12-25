// A video of the singers: the camera films the room while the voice is recorded, and Edit shows it in step with the song.
// Nothing of YouTube is in it. The file knows the page only inside `setup`, so the rest can be tested alone (tests/video.test.js).
import { $, clamp, el, niceTitle, now, state, toast } from './base.js?v=34';
import { join } from './join.js?v=34';
import { loadFile, loadSound, loadTakes, moveToDisk, saveDetails, saveFile, unsaved } from './storage.js?v=34';

/* ---------- Words ---------- */
export const WORDS = {
  on: 'Put on headphones. The video has no music.',
  blocked: 'The camera is blocked. Press the icon next to the web address, allow the camera, and try again.',
  none: 'No camera found.',
  nonePhone: 'No camera found on this phone.',
  busy: 'Another program is using the camera. Close it and try again.',
  cannot: "This browser can't record video, so only your voice is recorded.",
  other: 'The camera did not start: ',
  stopped: 'The camera stopped, so only your voice is recorded now.',
  full: "The video didn't fit on this computer. Download it before you close the page.",
  unsaved: "The video couldn't be saved on this computer. Download it before you close the page.",
  broke: 'The video failed. Your voice is not affected.',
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
// A phone that is only the camera makes pictures alone, and only MP4: join.js can put the voice into that
// avc3 also bears a phone that is turned while it films
const ALONE = ['video/mp4;codecs="avc3.42E01E"', 'video/mp4;codecs="avc1.42E01E"', 'video/mp4'];
export function videoType(supported = (type) => MediaRecorder.isTypeSupported(type), types = TYPES) {
  try {
    return types.find((type) => supported(type)) || '';
  } catch {
    return ''; // a browser without MediaRecorder
  }
}
export const ending = (type) => (/^video\/mp4/.test(type) ? 'mp4' : 'webm');
// Small enough to keep and to send: a song of four minutes is at most 24 MB. A phone films with the camera that looks at the singer,
// and one that is held upright gets its picture upright and whole: only the long side is asked for
const UPRIGHT = { height: { ideal: 640 } };
const WIDE = { width: { ideal: 640 }, height: { ideal: 360 } };
export const picture = (facingMode = 'user') => ({
  ...(navigator.maxTouchPoints && innerHeight > innerWidth ? UPRIGHT : WIDE),
  frameRate: { ideal: 30 },
  facingMode,
});
const QUALITY = { videoBitsPerSecond: 700_000, audioBitsPerSecond: 96_000 };

/* ---------- The camera ---------- */
// Open only while the switch is on and the Sing step shows. On the big screen nothing is recorded, and while Singalong
// listens to the song itself (listener.js) nobody has to be filmed
const CAM_ERRORS = { NotAllowedError: WORDS.blocked, NotFoundError: WORDS.none, NotReadableError: WORDS.busy };
export const whyNot = (e, phone) =>
  (phone && e?.name === 'NotFoundError' ? WORDS.nonePhone : CAM_ERRORS[e?.name]) || WORDS.other + (e?.message || e);
const onPhone = () => document.body.classList.contains('phone'); // it joined a duet
// A computer can let a phone film instead: one that only films (camera.js), or the one that sings in a duet (duet.js).
// What has only a touchscreen has a camera
const canChoose = () => !onPhone() && !matchMedia('(hover:none)').matches;
let cam = null; // the camera's stream
let opening = false;
let phone; // the choice "Phone". Its value is 'phone', or 'duet' in a duet

// What the camera sees, small on Sing. A phone's picture stands in the same place and is also in the window camDlg (camera.js)
let live = null; // from a phone: { stream, front }
export function showLive(stream, front) {
  live = stream && { stream, front };
  showPicture();
}
function showPicture() {
  const stream = cam || live?.stream || null;
  for (const view of [$('camView'), $('camLive')]) {
    if (view.srcObject !== stream) view.srcObject = stream;
    view.classList.toggle('mirror', !!cam || !!live?.front);
  }
  $('camView').hidden = !stream;
}

function closeCam() {
  if (!cam) return;
  cam.getTracks().forEach((t) => t.stop());
  cam = null;
  showPicture();
  toPc(null);
}
// Also when the other device films: never two at the same time
export function chooseCamera(value) {
  $('cam').value = value;
  $('cam').dispatchEvent(new Event('change'));
}
function switchOff(why) {
  $('cam').value = '';
  if (cam) closeCam();
  else toPc(null);
  // While recording, the status line counts the seconds
  if (state.recording) toast(why);
  else tell(why, true);
}
async function openCam() {
  if (cam || opening) return;
  if (!videoType() || !navigator.mediaDevices) return switchOff(WORDS.cannot);
  opening = true;
  try {
    cam = await navigator.mediaDevices.getUserMedia({ video: picture(), audio: false });
    cam.getVideoTracks()[0].onended = () => {
      if (film?.recorder.state === 'recording') film.recorder.stop(); // unplugged: what was filmed so far is kept
      switchOff(WORDS.stopped);
    };
    if (!state.recording) tell(state.song ? WORDS.on : '');
    showPicture();
    toPc(cam.getVideoTracks()[0]);
    if (voice) startVideo(voice); // Record was pressed while the browser asked for the camera
  } catch (e) {
    const still = $('cam').value === 'own'; // or something else was chosen while the browser asked
    if (still && e?.name === 'NotFoundError' && canChoose()) chooseCamera(phone.value);
    else if (still) switchOff(whyNot(e, onPhone()));
  }
  opening = false;
  followSwitch(); // it may have changed meanwhile
}
function followSwitch() {
  const is = (name) => document.body.classList.contains(name);
  const hearing = is('hearing') && !state.recording; // Record ends the listening
  $('cam').disabled = state.recording || hearing; // the video begins and ends with the voice
  if (!canChoose()) phone.remove(); // not every browser can hide it
  const kind = is('duet') ? 'duet' : 'phone';
  if (phone.value !== kind && !state.recording) {
    if (phone.selected) $('cam').value = ''; // that was the other phone
    phone.value = kind;
  }
  if ($('cam').value === 'own' && document.body.dataset.view === 'sing' && !is('big') && !hearing) openCam();
  else if (!opening) closeCam();
}
function watchSwitch() {
  phone = $('cam').options[2];
  $('cam').value = '';
  if (matchMedia('(hover:none)').matches) $('cam').options[1].text = 'With video';
  $('cam').onchange = () => {
    if (!$('cam').value) tell(''); // the usual line again
    followSwitch();
  };
  new MutationObserver(followSwitch).observe(document.body, { attributes: true, attributeFilter: ['data-view', 'class'] });
}

/* ---------- Recording ---------- */
// Starts with the voice if the switch is on. `mic` is what openMic gives: its `stream` holds the microphone.
// A failure here must never reach the voice recording, so nothing is thrown.
let voice = null; // the microphone of the running recording
let film = null; // the running video: { recorder, done, saving }
export function startVideo(mic) {
  voice = mic;
  if (!cam) return;
  try {
    const type = videoType();
    const recorder = new MediaRecorder(new MediaStream([...cam.getVideoTracks(), ...mic.stream.getAudioTracks()]), {
      mimeType: type,
      ...QUALITY,
    });
    const parts = [];
    const { id } = mic;
    recorder.onerror = () => toast(WORDS.broke); // it stops by itself, and what was filmed so far is kept
    recorder.start(1000); // a piece every second, so little is lost if the camera breaks
    const began = mic.ctx.currentTime; // now, not at the "start" event: that comes 0.05 to 0.09 s later
    const done = new Promise((ok) => (recorder.onstop = () => ok({ blob: new Blob(parts, { type }), began })));
    const running = (film = { recorder, done, saving: null });
    recorder.ondataavailable = ({ data }) => {
      if (data.size) running.saving = keepPart(id, parts, data, { type, began });
    };
  } catch {
    toast(WORDS.broke);
  }
}
// On the disk, so that a video of any length needs no memory and is still there if the browser closes. If it doesn't fit, it stays in memory
export async function keepPart(id, parts, file, about) {
  const n = parts.push(file) - 1;
  await moveToDisk(id, n, { file, ...about }).then(
    (moved) => (parts[n] = moved),
    () => {},
  );
}
// What was filmed until this moment goes to the disk
export async function saveFilmed() {
  const running = film;
  if (running?.recorder.state !== 'recording') return;
  await new Promise((ok) => {
    running.recorder.addEventListener('dataavailable', ok, { once: true });
    running.recorder.requestData();
  });
  await running.saving;
}
// Ends the video. Gives a promise of { blob, began }, or null if nothing was filmed.
export function endVideo() {
  const { recorder, done } = film || {};
  voice = film = null;
  if (!recorder) return null;
  if (recorder.state !== 'inactive') recorder.stop();
  setTimeout(() => recorder.onstop(), 3000); // never wait for ever
  return done;
}

/* ---------- A phone that is only the camera ---------- */
export const canFilmAlone = () => !!videoType(undefined, ALONE);
// Films at once, without sound. onPiece(blob, { type, began, last }) gets every piece in order, the last one with `last`:
// that one is empty only if nothing was filmed. `began` is the moment of the film's second 0 on this device's now().
export function filmAlone(stream, onPiece) {
  const type = videoType(undefined, ALONE);
  // A whole picture every 2 seconds: only from there on can a piece be shown
  const recorder = new MediaRecorder(stream, { mimeType: type, videoKeyFrameIntervalDuration: 2000, ...QUALITY });
  let kept = new Blob(); // one piece waits here, because only the stop tells which is the last
  let began; // from the first picture, or else the start
  const give = (last) => (kept.size || last) && onPiece(kept, { type, began: (began ??= started), last });
  recorder.ondataavailable = ({ data }) => {
    if (!data.size) return;
    give(false);
    kept = data;
  };
  recorder.onstop = () => give(true);
  recorder.start(1000);
  const started = now();
  // Second 0 is the first picture after the start, up to 0.05 s later. A video that shows the stream tells when it was taken
  const shows =
    [...document.querySelectorAll('video')].find((v) => v.srcObject === stream) || el('video', { muted: true, srcObject: stream });
  const look = (time, { presentationTime, captureTime }) => {
    if (presentationTime < started * 1000)
      shows.requestVideoFrameCallback(look); // it came before the start
    // Now and then a browser gives an impossible time
    else began = [captureTime, time, presentationTime].find((t) => Math.abs(t / 1000 - now()) < 1) / 1000 || started;
  };
  shows.requestVideoFrameCallback?.(look);
  shows.play().catch(() => {});
  return { stop: () => recorder.state !== 'inactive' && recorder.stop() };
}

/* ---------- Keeping ---------- */
// Saves the video next to the recording, and notes it in the details as take.video = { type, size, parts }.
// The voice is cut into pieces where the song stopped or jumped (recorder.js), but the video goes on. So each part says:
// from this second of the recording to that one, the second of the video is `ahead` less. If anything fails, the voice stays as it is.
export const placeVideo = (pieces, began, start) =>
  pieces.map(({ from, to, heard }) => ({ from: from - start, to: to - start, ahead: from - start - (heard - began) }));
export const loadVideo = async ({ id }) => unsaved.get('video:' + id) ?? loadFile('video:' + id);
// Gives the video's file, if there is one: a phone sends it to the computer
export async function keepVideo(take, pieces, film) {
  const { blob, began } = (await film) || {};
  if (!blob) return;
  if (!blob.size) return void (take.length > 2 && toast(WORDS.broke));
  await saveVideo(take, { type: blob.type, parts: placeVideo(pieces, began, take.start) }, blob);
  return blob;
}
// A phone's video comes from outside: only what a video's details can be is taken from it
export function checkedVideo(video) {
  const { type, parts } = video || {};
  const fine = (part) => [part?.from, part?.to, part?.ahead].every(Number.isFinite);
  if (!/^video\/(mp4|webm)(;codecs="[\w.,]+")?$/.test(type) || !Array.isArray(parts) || !parts.length || parts.length > 500) return null;
  return parts.every(fine) ? { type, parts: parts.map(({ from, to, ahead }) => ({ from, to, ahead })) } : null;
}
// `alone`: the film has no sound, so the download puts the voice into it
export async function saveVideo(take, { type, parts, alone }, file) {
  const key = 'video:' + take.id;
  const blob = new Blob([file], { type }); // a file that came from a phone doesn't know what it is
  try {
    take.video = { type, size: blob.size, parts, ...(alone && { alone }) };
    unsaved.set(key, blob);
    await saveFile(key, blob);
    unsaved.delete(key);
    // Only if the voice was saved too, and nobody has deleted it meanwhile
    const saved = (await loadTakes()).find((t) => t.id === take.id);
    if (saved && !saved.deleted) await saveDetails(take);
  } catch (e) {
    // A phone in a duet sends it to the computer all the same, and there is nothing to download
    if (!onPhone()) toast(e?.name === 'QuotaExceededError' ? WORDS.full : WORDS.unsaved);
  }
}

/* ---------- In step with the song ---------- */
// Which second of the video belongs to this second of the recording. What was sung twice counts as in the voice: the later one wins.
// Where nothing was sung, before the start, after the end or in a jump, there is no part: then the nearest picture stands still.
export function pictureAt(parts, time) {
  const part = parts.findLast(({ from, to }) => time >= from && time <= to);
  if (part) return { at: time - part.ahead, moves: true };
  const [first, ...rest] = [...parts].sort((a, b) => a.from - b.from);
  const near = rest.reduce((best, p) => (p.to < time && p.to > best.to ? p : best), first);
  return { at: clamp(time, near.from, near.to) - near.ahead, moves: false };
}

// On Edit the picture follows the song's clock, as the voice does (syncVoice in edit.js). It is silent: the voice comes from there.
// In a duet the open voice's own video shows, or else the other voice's: so it stays while the voice without one is open.
const filmed = () => (state.view === 'edit' && [state.take, ...state.voices].find((t) => t?.video)) || null;
let shown = null; // the video in #film. Of a video that still comes from a phone, a longer one may follow
let filmUrl = '';
let lead = 0.05; // how long it takes to go to another place and play there: learned from how the last jump landed
let landing = 0; // rounds until that is looked at
async function openFilm(take) {
  const film = $('film');
  shown = take?.video;
  film.removeAttribute('src');
  film.load(); // lets go of the video before
  URL.revokeObjectURL(filmUrl);
  filmUrl = '';
  film.hidden = $('dlVideo').hidden = !take;
  if (!take) return;
  const blob = await loadVideo(take).catch(() => null);
  if (shown !== take.video) return;
  film.hidden = $('dlVideo').hidden = !blob;
  if (!blob) return toast(WORDS.missing);
  film.muted = true;
  film.src = filmUrl = URL.createObjectURL(blob);
}
function followSong() {
  const film = $('film');
  const take = filmed();
  if (take?.video !== shown) openFilm(take);
  if (!take || !film.readyState || film.seeking) return;
  // A file from the recorder doesn't know its length until the browser has looked for its end once
  if (film.duration === Infinity) return void (film.currentTime = 1e9);
  const { at: due, moves } = pictureAt(take.video.parts, clock.time() - take.start - (take.fx?.shift || 0) / 1000);
  const end = film.duration - 0.1;
  if (!clock.running || !moves || due < -0.05 || due > end) {
    // Standing still, the picture of that moment shows: so the room on the page never goes dark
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
// The file as the camera made it: picture and voice as sung. A film without sound gets the voice first
async function download() {
  const take = filmed();
  let blob = take && (await loadVideo(take).catch(() => null));
  if (!blob) return toast(WORDS.missing);
  if (take.video.alone) {
    $('dlVideo').disabled = true;
    toast('Making your file…');
    try {
      blob = await join(blob, take.video.parts, { pcm: await loadSound(take.id), sr: take.sr });
      toast('Downloaded.');
    } catch (e) {
      return toast("The file couldn't be made: " + e.message);
    } finally {
      $('dlVideo').disabled = false;
    }
  }
  const href = URL.createObjectURL(blob);
  const name = niceTitle(take.song.title)
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .trim()
    .slice(0, 80);
  el('a', { href, download: `${name} (video).${ending(blob.type)}` }).click();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}

/* ---------- The page ---------- */
let clock, tell, toPc; // from player.js and duet.js (cameraSays, cameraToPc), handed over by main.js
export function setup(...parts) {
  [clock, tell, toPc] = parts;
  watchSwitch();
  // An upright picture from a phone gets its room on Edit (style.css)
  $('film').onloadedmetadata = ({ target: film }) => {
    $('v-edit').style.setProperty('--ratio', film.videoWidth / film.videoHeight);
    film.classList.toggle('tall', film.videoHeight >= film.videoWidth);
  };
  $('dlVideo').onclick = download;
  setInterval(followSong, 40);
}
