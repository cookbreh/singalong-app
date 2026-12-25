// A phone as the camera of a computer that has none. The computer plays the song and records the voice, and the phone only films.
// The phone opens this app with a QR code. It gets the song's round and the computer's clock, and sends its video while it films.
import { $, clamp, el, now, say, setText, state, toast } from './base.js?v=22';
import { clock, hearPc, pcAhead, songNow, sources } from './player.js?v=22';
import { stayAwake } from './recorder.js?v=22';
import { cameraSays, checkVersion, hasPhone, noConnection, showCode, version } from './duet.js?v=22';
import { canFilmAlone, checkedVideo, filmAlone, picture, placeVideo, saveVideo, whyNot, WORDS } from './video.js?v=22';
import { newSecret, openLink } from './link.js?v=22';

let link = null;
let linked = false;
// While a video is on its way, closing the page would lose it. main.js asks this on both devices
export const fetching = () => rounds.size > 0 || [...films.values()].some((film) => film.take && !film.kept);

/* ---------- On the computer ---------- */
// The class "camera" says that a phone is this computer's camera, also while the connection is broken
const inUse = () => document.body.classList.contains('camera');
const ticked = () => $('cam').checked;
const SCAN = $('camMsg').textContent;
const COMING = 'The video is still coming from the phone…';
const CAMERA_STOPPED = "The phone's camera stopped. Your voice is still recorded.";
const films = new Map(); // by round: { parts, type, began, last } from the phone, { take, pieces } from the recording
let secret;
let shut = false; // "With video" was unticked: then a phone that comes back leaves its camera closed
let gone = false; // the phone didn't come back in time
let refused = false; // it is there, but its camera isn't
let leaving = false; // it was disconnected while it was away, and has to hear it when it is back
let goneSoon, told;

const newCode = (code) => showCode('camera', (secret = code));
// "With video" was ticked, and there is no camera here. Or someone wants the phone's
export function usePhone() {
  if (state.song) state.source.pause(); // the window lies over the song's video
  leaving = false;
  if (secret) newCode(secret);
  else connect(newSecret());
  if ($('camView').hidden) document.body.classList.add('camera'); // or else this computer's camera stays until the phone is there
  $('cam').checked = true;
  setText($('camMsg'), gone ? 'The phone is gone. Wake it up, or scan the code again.' : SCAN);
  if (!$('camDlg').open) $('camDlg').showModal();
}
$('camDlg').onclose = () => {
  if (linked) return;
  const own = !$('camView').hidden;
  forget();
  $('cam').checked = own;
  if (!own) cameraSays('');
};
function forget() {
  clearTimeout(goneSoon);
  shut = gone = refused = linked = false;
  document.body.classList.remove('camera');
  $('cam').checked = false;
  $('camStill').hidden = true;
}
function end() {
  if (fetching()) return toast("The phone's video is still coming. Try again in a moment.");
  leaving = !linked;
  link.say({ over: true });
  sessionStorage.removeItem('camera');
  forget();
  cameraSays('');
}
$('cam').addEventListener('change', () =>
  // after video.js
  setTimeout(() => {
    if (!inUse()) return;
    shut = !ticked();
    refused = false;
    if (shut) $('camStill').hidden = true;
    if (ticked() && !linked) usePhone();
    else showLine();
  }),
);
// Also when Sing opens (main.js)
export function showLine(onlyTrouble) {
  if (state.recording || state.view !== 'sing' || !state.song || !inUse()) return;
  const button = { textContent: 'Disconnect', className: 'text film', onclick: end };
  if (gone) ticked() && say('The phone is gone.', true, { textContent: 'Show the code', className: 'text film', onclick: usePhone });
  else if (!ticked()) say("The phone's camera is closed.", false, button);
  else if (refused) say("The phone's camera is off. Look at the phone.", true, button);
  else if (linked && !onlyTrouble) say('Phone connected. Put on headphones.', false, button);
}

const changes = () => [clock.epoch, clock.running, state.id, ticked()].join();
function tell(asked) {
  told = changes();
  const film = inUse() && ticked();
  if (film && state.id && !films.has(state.id)) {
    for (const [round, { take }] of films) if (!take) films.delete(round); // nothing was recorded there
    films.set(state.id, { parts: [], asked: now() });
  }
  // A phone that was opened again doesn't film the same song a second time
  link?.say({ ...songNow(asked), round: film && !films.get(state.id)?.last ? state.id : null, film });
}
$('camStill').onload = ({ target }) => target.classList.toggle('tall', target.naturalHeight > target.naturalWidth);
// A phone that comes while a song is recorded takes over afterwards
function arrive() {
  if (state.recording && !inUse()) return;
  document.body.classList.add('camera');
  $('cam').checked = !shut;
  showLine();
}
setInterval(() => {
  if (!inUse()) return linked && arrive();
  if (changes() !== told) tell();
  if (!hasPhone() || state.recording || fetching()) return;
  end();
  toast('In a duet, the phone that sings can film too: tick "With video" there.');
}, 50);

async function connect(first) {
  newCode(first);
  link = await openLink(first, 'pc', {
    onSecret: newCode,
    onState(isLinked) {
      linked = isLinked;
      clearTimeout(goneSoon);
      if (linked && leaving) {
        linked = leaving = false;
        return link.say({ over: true });
      }
      if (linked) {
        gone = refused = false;
        return arrive();
      }
      $('camStill').hidden = true;
      goneSoon = setTimeout(phoneGone, 5000); // often it is back at once
    },
    onMessage(news) {
      if (news.asked) tell(news.asked);
      checkVersion(news.version);
      if ('camera' in news) {
        refused = !news.camera;
        if (!refused && $('camDlg').open) $('camDlg').close();
        if (refused) $('camStill').hidden = true;
        if (refused && state.recording) toast(CAMERA_STOPPED);
        showLine();
      }
      if (Array.isArray(news.sending)) {
        // What it neither films nor sends any more won't come
        for (const [round, film] of films) {
          if (film.last || news.sending.includes(round) || !(film.take || film.parts.length)) continue;
          Object.assign(film, { last: true, why: 'The phone stopped filming' });
          if (film.take) keep(film);
          else toast(CAMERA_STOPPED);
        }
      }
      if (typeof news.still === 'string' && news.still.length < 60000 && /^data:image\/jpeg;base64,[\w+/=]+$/.test(news.still)) {
        $('camStill').src = news.still;
        $('camStill').classList.toggle('mirror', !!news.front);
        $('camStill').hidden = !inUse() || !ticked();
      }
    },
    // The pieces come in their order. After a break, one may come twice
    onFile(file, about) {
      const { round, type, began, last, n } = about || {};
      const film = films.get(round);
      if (!film || film.last || n !== film.parts.length || !checkedVideo({ type, parts: [{ from: 0, to: 0, ahead: began }] })) return;
      if (!n)
        Object.assign(film, { type, began, at: clamp(began, film.asked, now()) }); // it can't have begun before
      else if (began !== film.began) return; // the phone was opened again, and films a second time
      film.parts.push(file);
      film.last = last === true;
      film.kept = false;
      if (film.take && film.last) keep(film);
    },
  });
}
function phoneGone() {
  if (!inUse()) return;
  gone = true;
  for (const film of films.values()) if (film.take && !film.kept) keep(film, 'The phone is gone');
  if (state.recording) toast('The phone is gone. Your voice is still recorded.');
  showLine();
}
// Saves what is here. why: nothing more comes, or not soon. If the phone does come back with the rest, that is saved too
function keep(film, why = film.why) {
  const { take, pieces, parts, type, at } = film;
  film.kept = true;
  if (film.last) films.delete(take.id);
  const whole = new Blob(parts);
  const some = whole.size > 4000; // less is only the beginning of a file, without a picture
  if (some) {
    const places = placeVideo(
      pieces.map((piece) => ({ ...piece, heard: piece.when })),
      at,
      take.start,
    );
    saveVideo(take, { type, parts: places, alone: true }, whole);
  }
  const said = $('controls').querySelector('[data-status]').textContent;
  const text = some ? why && why + '. The video ends early.' : (why || 'The phone did not film') + ', so this recording has no video.';
  if (text && (state.view !== 'edit' || state.take !== take)) toast(text);
  else if (text) say(text, true);
  else if (said === COMING || said === film.said) say('');
  film.said = text;
}
// The recording is over, and the video of its round belongs to it
export function keepFilm(take, pieces) {
  const film = films.get(take.id);
  if (!film) return;
  Object.assign(film, { take, pieces });
  if (film.last) keep(film);
  else if (gone) keep(film, 'The phone is gone');
  else say(COMING);
}
try {
  const earlier = sessionStorage.getItem('camera');
  if (earlier) connect(earlier);
} catch {
  /* see above */
}

/* ---------- On the phone ---------- */
const rounds = new Set(); // what it films or still sends
const canvas = el('canvas');
let lens = null; // the camera's stream
let facing = 'user';
let upright; // how the phone was held when the camera opened
let opens = 0;
let film = null; // the video of this round: { round, stop }
let wanted = true; // "With video" is ticked on the computer
let why = ''; // there is no camera
let problem = ''; // there is no connection
let brokeAt; // when the connection ended
let sent = false;
let stills = 0;
const STOPPED = 'The camera stopped.';
const isUpright = () => innerHeight > innerWidth;
const filming = () => document.body.classList.contains('filming');

export function filmFor(code) {
  if (state.source) return location.reload(); // another code was scanned
  state.source = sources.pc;
  if (!canFilmAlone() || !navigator.mediaDevices) {
    $('lensOn').hidden = true;
    return say("This browser can't film for Singalong. Open this link in Safari or Chrome, not inside another app.", true);
  }
  say('Did you just scan this in your room? Then allow the camera. That computer gets the video. This phone records no sound.', false, {
    textContent: 'Privacy notes',
    onclick: () => $('privDlg').showModal(),
  });
  $('lensOn').onclick = async () => {
    stayAwake();
    $('lensOn').disabled = true;
    say('Allow the camera if your browser asks.');
    await openLens(); // before the connection, as in a duet
    $('lensOn').disabled = false;
    if (why || link) return;
    say('Connecting to the computer…');
    link = await openLink(code, 'phone', { onState, onSecret, onMessage: follow });
    setInterval(() => {
      link.say({ asked: now() });
      const { playing, time, duration } = sources.pc;
      const over = playing() ? time() >= (duration() || Infinity) : now() - brokeAt > 600;
      if (filming() && !linked && over) stopFilm(); // the connection broke, and nobody can say Stop
    }, 250);
  };
  $('lensTurn').onclick = () => {
    facing = facing === 'user' ? 'environment' : 'user';
    openLens();
  };
  addEventListener('resize', fit);
  // Another app or the lock takes the camera away: the video ends here, and the camera opens again when the phone is back
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) lens && noLens(STOPPED);
    else if (why === STOPPED) openLens();
  });
}
const onSecret = (code) => history.replaceState(null, '', '#camera=' + code); // for when this page is loaded again
function onState(isLinked, reached) {
  if (linked) brokeAt = now();
  linked = isLinked;
  problem = linked ? '' : noConnection(reached);
  if (linked) link.say({ version, ...((lens || why) && { camera: !why }), sending: [...rounds] });
  showHere();
}
function follow(news) {
  if (news.over) return location.replace(location.pathname);
  hearPc(news);
  const { round, film: on } = news;
  if (film && film.round !== round) {
    stopFilm();
    film = null;
    fit(); // it may have been turned meanwhile
  }
  if (on !== wanted) {
    wanted = on;
    if (on) openLens();
    else closeLens();
    showHere();
  }
  if (round && lens && !film && Number.isFinite(pcAhead())) startFilm(round);
  if (!round && known) link.say({ sending: [...rounds] }); // also if it filmed nothing
  known = round;
  if (news.asked && lens && $('lens').videoWidth && (!filming() || ++stills % 5 === 0)) sendStill(); // only after an answer, so they never pile up
}
let known = null; // the round that the computer told last
function sendStill() {
  const { videoWidth: w, videoHeight: h } = $('lens');
  const size = 160 / Math.max(w, h);
  Object.assign(canvas, { width: w * size, height: h * size });
  canvas.getContext('2d').drawImage($('lens'), 0, 0, canvas.width, canvas.height);
  link.say({ still: canvas.toDataURL('image/jpeg', 0.6), front: $('lens').classList.contains('mirror') });
}

function closeLens() {
  opens++;
  if (filming()) stopFilm();
  lens?.getTracks().forEach((track) => track.stop());
  lens = $('lens').srcObject = null;
  $('lens').hidden = $('lensTurn').hidden = true;
}
async function openLens() {
  closeLens(); // phones open only one camera at a time
  const turn = opens;
  why = '';
  upright = isUpright();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: picture(facing), audio: false });
    if (turn !== opens) return stream.getTracks().forEach((track) => track.stop());
    const [track] = stream.getVideoTracks();
    const stopped = () => lens === stream && noLens(STOPPED);
    track.onended = stopped;
    track.onmute = () => setTimeout(() => track.muted && stopped(), 3000); // a phone call, if it lasts
    lens = stream;
    $('lens').classList.toggle('mirror', (track.getSettings().facingMode || facing) === 'user');
    Object.assign($('lens'), { srcObject: stream, hidden: false });
    $('lensOn').hidden = true;
    link?.say({ camera: true });
    showHere();
    const cameras = (await navigator.mediaDevices.enumerateDevices()).filter(({ kind }) => kind === 'videoinput');
    setText($('lensTurn'), `Use the ${facing === 'user' ? 'back' : 'front'} camera`);
    $('lensTurn').hidden = !lens || cameras.length < 2;
  } catch (e) {
    if (turn !== opens) return;
    if (e?.name !== 'NotAllowedError') noLens(whyNot(e, true));
    else noLens('The camera is blocked. Allow it for this page, or open the link in Safari or Chrome, not inside another app.');
  }
}
function noLens(text) {
  closeLens();
  why = text;
  $('lensOn').hidden = false;
  link?.say({ camera: false });
  showHere();
}
// The phone was turned: the camera opens again in the new shape. A running video keeps its shape
const fit = () => lens && !filming() && upright !== isUpright() && openLens();

function startFilm(round) {
  const ahead = pcAhead(); // read once: while pieces are sent, messages take longer and the clocks look less sure
  let n = 0;
  const onPiece = async (piece, { type, began, last }) => {
    await link.sendFile(piece, { round, type, began: began + ahead, last, n: n++ });
    if (!last) return;
    rounds.delete(round);
    sent = true;
    showHere();
  };
  film = { round };
  try {
    rounds.add(round);
    film.stop = filmAlone(lens, onPiece).stop;
    document.body.classList.add('filming');
    showHere();
  } catch {
    rounds.delete(round);
    noLens(WORDS.cannot);
  }
}
function stopFilm() {
  document.body.classList.remove('filming');
  film.stop?.();
  showHere();
}
const PLACE =
  'Lean the phone on something at eye level, upright or sideways. Keep this page open. Then press Record on the computer.' +
  (navigator.wakeLock ? '' : " Turn off the phone's automatic lock, or it stops filming.");
function showHere() {
  if (why) say(why, true);
  else if (problem) say(problem + (filming() ? ' This phone still films.' : ''), true, LEAVE);
  else if (!linked)
    return; // before the first connection
  else if (filming()) say('Filming. Press Stop on the computer when you are done.');
  else if (rounds.size) say('Sending the video… Keep this page open.');
  else if (!wanted) say('The camera is closed. To open it, tick "With video" on the computer.');
  else say(sent ? 'Ready for the next song.' : PLACE);
}
const LEAVE = { textContent: 'Leave', onclick: () => location.replace(location.pathname) };
