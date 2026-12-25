// A phone as the camera of a computer. The computer plays the song and records the voice, and the phone only films.
// The phone opens this app with a QR code. It gets the song's round and the computer's clock, and sends its video while it films.
import { $, clamp, now, say, settings, setText, state, toast } from './base.js?v=34';
import { clock, hearPc, pcAhead, songNow, sources } from './player.js?v=34';
import { beginRecording, endRecording, heardHere, offerPhone, onPhone, openMic, stayAwake } from './recorder.js?v=34';
import { focusLyrics, lyricsNow, showLyricsOfPc } from './lyrics.js?v=34';
import { cameraSays, checkVersion, hasPhone, noConnection, showCode, version } from './duet.js?v=34';
import { canFilmAlone, checkedVideo, filmAlone, keepPart, picture, placeVideo, saveVideo, showLive, whyNot, WORDS } from './video.js?v=34';
import { newSecret, openLink } from './link.js?v=34';
import { tidy } from './storage.js?v=34';

let link = null;
let linked = false;
// While a video is on its way, closing the page would lose it. main.js asks this on both devices
export const fetching = () =>
  rounds.size > 0 || voices.size > 0 || arriving > 0 || [...films.values()].some((film) => film.take && !film.kept);

/* ---------- On the computer ---------- */
// A phone is this computer's camera, also while the connection is broken
const inUse = () => $('cam').value === 'phone';
const SCAN = $('camMsg').textContent;
const COMING = 'The video is still coming from the phone…';
const CAMERA_OFF = "The phone's camera is off. Look at the phone.";
const CAMERA_STOPPED = "The phone's camera stopped. Your voice is still recorded.";
const VOICE_COMING = 'Your voice is still coming from the phone…';
const COMES_LATER = 'The phone is gone. Your voice comes when it is back.';
const voices = new Map(); // the recordings whose voice the phone still sends, by round
const silent = new Map(); // the recordings in which this computer heard nothing, by round: only the phone may have their voice
let arriving = 0; // voices that are here, but not in their recording yet
let useVoice; // main.js puts it into the recording
export const onVoice = (fn) => (useVoice = fn);
const films = new Map(); // by round: { parts, type, began, last } from the phone, { take, pieces } from the recording
let secret;
let shut = false; // something else was chosen: then a phone that comes back leaves its camera closed
let gone = false; // the phone didn't come back in time
let camera = null; // the phone's, once it told: { on, front, mic }
let sees = null; // its live picture
let goneSoon, told, sentSong;

const newCode = (code) => showCode('camera', (secret = code));
// "Phone" was chosen, or there is no other. The window shows the code, and then what the phone sees
function usePhone() {
  if (state.song) state.source.pause(); // the window lies over the song's video
  shut = false;
  if (!secret) connect(newSecret());
  else if (!linked) newCode(secret);
  $('cam').value = 'phone';
  draw();
  if (!$('camDlg').open) $('camDlg').showModal();
}
// Shows what the phone sees, in the window and on Sing
function draw() {
  const on = linked && inUse() && !!camera?.on;
  const was = $('camDlg').classList.contains('sees');
  $('camDlg').classList.toggle('sees', on);
  const off = linked && camera && !camera.on;
  setText($('camMsg'), gone ? 'The phone is gone. Wake it up, or scan the code again.' : off ? CAMERA_OFF : SCAN);
  if (on || was) showLive(on ? sees : null, camera?.front); // or it would close the picture of a duet's phone
  offerPhone(inUse() && camera?.mic !== undefined, !!camera?.mic && !gone); // a phone with an older version can't record
  showLine();
}
$('camDlg').onclose = () => {
  if (linked || gone || fetching()) return;
  forget();
  cameraSays('');
};
$('camGo').onclick = () => $('camDlg').close();
$('camView').onclick = () => inUse() && !state.recording && usePhone();
function forget() {
  clearTimeout(goneSoon);
  shut = gone = linked = false;
  camera = null;
  if (inUse()) $('cam').value = '';
  draw();
}
$('camEnd').onclick = () => {
  if (fetching()) return toast("The phone's video is still coming. Try again in a moment.");
  end();
  $('camDlg').close();
};
function end() {
  link.say({ over: true });
  sessionStorage.removeItem('camera');
  forget();
  cameraSays('');
}
$('cam').addEventListener('change', () => {
  // after video.js
  if (inUse()) return usePhone();
  shut = true;
  draw();
});
// Also when Sing opens (main.js)
export function showLine(onlyTrouble) {
  if (state.recording || state.view !== 'sing' || !state.song || !inUse()) return;
  const button = (textContent) => ({ textContent, className: 'text film', onclick: usePhone });
  if (gone) say('The phone is gone.', true, button('Show the code'));
  else if (!linked) return;
  else if (camera && !camera.on) say(CAMERA_OFF, true);
  else if (onPhone() && !camera?.mic) say('Look at the phone: allow the microphone there.', true);
  else if (!onlyTrouble) say('Phone connected. Put on headphones.', false, button('Show the picture'));
}

const changes = () => [clock.epoch, clock.running, state.id, inUse(), onPhone()].join();
function tell(asked) {
  told = changes();
  const film = inUse();
  if (film && state.id && !films.has(state.id)) {
    for (const [round, { take }] of films) if (!take) films.delete(round); // nothing was recorded there
    films.set(state.id, { parts: [], asked: now() });
  }
  // A phone that was opened again doesn't film the same song a second time
  link?.say({ ...songNow(asked), round: film && !films.get(state.id)?.last ? state.id : null, film, mic: onPhone() });
  const song = JSON.stringify({ song: state.song, lyrics: state.song && lyricsNow() }); // the phone can show the lyrics too
  if (song !== sentSong) link?.say(JSON.parse(song));
  sentSong = song;
}
// A phone that comes while a song is recorded takes over afterwards
function arrive() {
  if (!shut && !hasPhone() && !(state.recording && !inUse())) $('cam').value = 'phone';
  draw();
}
setInterval(() => {
  if (linked && !inUse() && !shut) arrive();
  if (changes() !== told && link) tell();
  if (!linked || !hasPhone() || state.recording || fetching()) return;
  end();
  toast('In a duet, the phone that sings films. For that, choose "Phone" again.');
}, 50);

async function connect(first) {
  newCode(first);
  link = await openLink(first, 'pc', {
    onSecret: newCode,
    onState(isLinked) {
      const was = linked; // not after "Disconnect the phone"
      sentSong = null;
      linked = isLinked;
      clearTimeout(goneSoon);
      if (linked) {
        gone = false;
        return arrive();
      }
      draw();
      if (was) goneSoon = setTimeout(phoneGone, 5000); // often it is back at once
    },
    onMessage(news) {
      if (news.asked) tell(news.asked);
      checkVersion(news.version);
      if ('camera' in news) {
        camera = { on: news.camera === true, front: news.front === true, mic: news.mic };
        if (!camera.on && inUse() && state.recording) toast(CAMERA_STOPPED);
        draw();
      }
      if (Array.isArray(news.sending)) {
        for (const round of new Set([...voices.keys(), ...silent.keys()]))
          if (!news.sending.includes(round)) noVoice(round, 'The phone recorded no voice');
        // What it neither films nor sends any more won't come
        for (const [round, film] of films) {
          if (film.last || news.sending.includes(round) || !(film.take || film.parts.length)) continue;
          Object.assign(film, { last: true, why: 'The phone stopped filming' });
          if (film.take) keep(film);
          else toast(CAMERA_STOPPED);
        }
      }
    },
    onShow(stream) {
      sees = stream;
      draw();
    },
    // The pieces come in their order. After a break, one may come twice
    async onFile(file, about) {
      const { round, type, began, last, n, voice, loudest, deaf } = about || {};
      if (voice) {
        const take = voices.get(round) || silent.get(round);
        if (!take || ![voice.start, voice.sr].every(Number.isFinite)) return;
        if (!(loudest >= 0.01)) return noVoice(round, 'The phone heard nothing');
        voices.delete(round);
        arriving++;
        try {
          const pcm = new Float32Array(new Int16Array(await file.arrayBuffer())).map((v) => v / 32767);
          // It stops when another app comes to the front, for example
          const some = deaf || pcm.length / voice.sr < take.length - 1;
          if (some && !silent.has(round)) return noVoice(round, 'The phone recorded only a part');
          await useVoice(take, { ...voice, pcm });
          silent.delete(round);
          if (some) toast('The phone recorded only a part of your voice.');
          voiceOver(round);
        } catch {
          noVoice(round, "The phone's voice couldn't be saved");
        } finally {
          arriving--;
        }
        return;
      }
      const film = films.get(round);
      if (!film || film.last || n !== film.parts.length || !checkedVideo({ type, parts: [{ from: 0, to: 0, ahead: began }] })) return;
      if (!n)
        Object.assign(film, { type, began, at: clamp(began, film.asked, now()) }); // it can't have begun before
      else if (began !== film.began) return; // the phone was opened again, and films a second time
      const saved = keepPart(round, film.parts, file, { type, began, at: film.at });
      film.last = last === true;
      film.kept = false;
      if (film.take && film.last) keep(film);
      return saved; // only then the phone may forget it
    },
  });
}
function voiceOver(round) {
  voices.delete(round);
  if ($('controls').querySelector('[data-status]').textContent === VOICE_COMING) say('');
}
function noVoice(round, why) {
  voiceOver(round);
  toast(
    why +
      (silent.has(round)
        ? ', and this computer heard nothing either. This recording is silent.'
        : ", so you hear this computer's microphone."),
  );
  silent.delete(round);
}
function phoneGone() {
  for (const round of voices.keys())
    if (silent.has(round)) toast(COMES_LATER);
    else noVoice(round, 'The phone is gone');
  for (const film of films.values()) if (film.take && !film.kept) keep(film, 'The phone is gone');
  if (!inUse()) return;
  gone = true;
  if (state.recording) toast(heardHere() ? 'The phone is gone. Your voice is still recorded.' : COMES_LATER);
  draw();
}
// Saves what is here. why: nothing more comes, or not soon. If the phone does come back with the rest, that is saved too
function keep(film, why = film.why) {
  const { take, pieces, parts, type, at } = film;
  film.kept = true;
  if (film.last) films.delete(take.id);
  const whole = new Blob(parts);
  const some = whole.size > 4000; // less is only the beginning of a file, without a picture
  let saved;
  if (some) {
    const places = placeVideo(
      pieces.map((piece) => ({ ...piece, heard: piece.when })),
      at,
      take.start,
    );
    saved = saveVideo(take, { type, parts: places, alone: true }, whole);
  }
  if (film.last) Promise.resolve(saved).then(() => tidy(take.id));
  const said = $('controls').querySelector('[data-status]').textContent;
  const text = some ? why && why + '. The video ends early.' : (why || 'The phone did not film') + ', so this recording has no video.';
  if (text && (state.view !== 'edit' || state.take !== take)) toast(text);
  else if (text) say(text, true);
  else if (said === COMING || said === film.said) say(voices.has(take.id) ? VOICE_COMING : '');
  film.said = text;
}
export const filmComes = (id) => films.has(id);
// The browser closed while this was filmed. What was here is saved, and a phone that still has the rest can send it
export function bringFilmBack(take, pieces, parts, pcm) {
  if (!pcm?.some((v) => Math.abs(v) >= 0.01)) silent.set(take.id, take);
  const { type, began, at } = parts[0];
  const film = { type, began, at, take, pieces, parts: parts.map(({ file }) => file) };
  films.set(take.id, film);
  keep(film, 'The page closed');
}
// The recording is over, and the video of its round belongs to it
// heard: this computer heard something. Answers true if the voice of the phone will come
export function keepFilm(take, pieces, heard) {
  const film = films.get(take.id);
  if (!film) return;
  Object.assign(film, { take, pieces });
  const mute = onPhone() && !heard;
  if (mute) silent.set(take.id, take);
  if (onPhone() && !gone && (camera?.mic || mute)) voices.set(take.id, take);
  else if (mute) toast(COMES_LATER);
  else if (onPhone()) noVoice(take.id, "The phone's microphone was off");
  if (film.last) keep(film);
  else if (gone) keep(film, 'The phone is gone');
  else say(COMING);
  return mute || voices.has(take.id);
}
// The page was opened again. main.js calls this when it knows which film the phone may go on with
export function connectAgain() {
  try {
    const earlier = sessionStorage.getItem('camera');
    if (earlier && !link && !secret) connect(earlier);
  } catch {
    /* see above */
  }
}

/* ---------- On the phone ---------- */
const rounds = new Set(); // what it films or still sends
let lens = null; // the camera's stream
let facing = 'user';
let upright; // how the phone was held when the camera opened
let opens = 0;
let film = null; // the video of this round: { round, stop }
let wanted = true; // it is chosen on the computer
let why = ''; // there is no camera
let problem = ''; // there is no connection
let brokeAt; // when the connection ended
let sent = false;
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
  say(
    'Did you just scan this in your room? Then allow the camera. That computer gets the video. This phone records your voice only if you choose that on the computer.',
    false,
    {
      textContent: 'Privacy notes',
      onclick: () => $('privDlg').showModal(),
    },
  );
  $('lensOn').onclick = async () => {
    stayAwake();
    $('lensOn').disabled = true;
    say('Allow the camera if your browser asks.');
    await openLens(); // before the connection, as in a duet
    $('lensOn').disabled = false;
    if (why || link) return;
    say('Connecting to the computer…');
    link = await openLink(code, 'phone', { onState, onSecret, onMessage: follow });
    if (lens) link.show(lens.getVideoTracks()[0]);
    setInterval(() => {
      link.say({ asked: now() });
      if (film?.voice && !hears()) film.deaf = true; // a hole in the voice: then the computer's is better
      if (hears() !== heard) tellMic(); // a phone call can take it away
      const { playing, time, duration } = sources.pc;
      const over = playing() ? time() >= (duration() || Infinity) : now() - brokeAt > 600;
      if (filming() && !linked && over) stopFilm(); // the connection broke, and nobody can say Stop
    }, 250);
  };
  $('lensMic').onclick = openEar;
  $('lensTurn').onclick = () => {
    facing = facing === 'user' ? 'environment' : 'user';
    openLens();
  };
  $('lensWords').onclick = () => {
    words = !words;
    settings.set('words', words);
    showWords();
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
  if (linked) link.say({ version, ...((lens || why) && myCam()), sending: [...rounds] });
  showHere();
}
function follow(news) {
  if (news.over) return location.replace(location.pathname);
  if ('song' in news) {
    if (news.song?.key !== state.song?.key) clock.reset();
    state.song = news.song;
    showLyricsOfPc(news.lyrics);
    return showWords();
  }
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
  if ((news.mic === true) !== micWanted) {
    micWanted = !micWanted;
    if (micWanted) openEar();
    else mic?.close();
    mic = null;
    tellMic();
  }
  if (round && lens && !film && Number.isFinite(pcAhead())) startFilm(round);
  if (!round && known) link.say({ sending: [...rounds] }); // also if it filmed nothing
  known = round;
}
let known = null; // the round that the computer told last
const myCam = () => ({ camera: !why, front: $('lens').classList.contains('mirror'), mic: heard });

// The phone's microphone, only while it is chosen on the computer. The browser asks once
let mic = null;
let micWanted = false;
let heard = false; // what the computer knows
const hears = () => !!mic && !mic.off();
async function openEar() {
  try {
    const opened = await openMic(); // some browsers wait here for a tap on the button
    mic?.close();
    mic = opened;
    if (!micWanted) mic = mic.close() || null;
  } catch {
    /* the button stays */
  }
  tellMic();
}
function tellMic() {
  heard = hears();
  $('lensMic').hidden = !micWanted || heard;
  link.say(myCam());
  showHere();
}

// Only the lyrics, instead of what the camera sees
let words = settings.get('words', false);
function showWords() {
  const on = words && !!lens && !!state.song;
  $('lensWords').hidden = !lens || !state.song; // a computer with an older version tells no song
  setText($('lensWords'), words ? 'Show the camera' : 'Show only the lyrics');
  if (document.body.classList.toggle('words', on)) focusLyrics();
}

function closeLens() {
  opens++;
  if (filming()) stopFilm();
  lens?.getTracks().forEach((track) => track.stop());
  lens = $('lens').srcObject = null;
  link?.show(null);
  $('lens').hidden = $('lensTurn').hidden = true;
  showWords();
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
    showWords();
    link?.say(myCam());
    link?.show(track);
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
  link?.say(myCam());
  showHere();
}
// The phone was turned: the camera opens again in the new shape. A running video keeps its shape
const fit = () => lens && !filming() && upright !== isUpright() && openLens();

function startFilm(round) {
  const ahead = pcAhead(); // read once: while pieces are sent, messages take longer and the clocks look less sure
  let n = 0;
  film = { round, voice: hears() };
  let left = film.voice ? 2 : 1; // files
  film.over = () => {
    if (--left) return;
    rounds.delete(round);
    link.say({ sending: [...rounds] });
    sent = true;
    showHere();
  };
  const { over } = film;
  const onPiece = async (piece, { type, began, last }) => {
    await link.sendFile(piece, { round, type, began: began + ahead, last, n: n++ });
    if (last) over();
  };
  try {
    rounds.add(round);
    film.stop = filmAlone(lens, onPiece).stop;
    if (film.voice) beginRecording(mic);
    document.body.classList.remove('recording'); // that is how Sing looks then
    document.body.classList.add('filming');
    showHere();
  } catch {
    film.voice = false;
    rounds.delete(round);
    noLens(WORDS.cannot);
  }
}
function stopFilm() {
  document.body.classList.remove('filming');
  film.stop?.();
  if (film.voice) sendVoice(film);
  showHere();
}
async function sendVoice(film) {
  film.voice = false;
  const { pcm, start, sr, loudest } = endRecording(true) || {};
  const sound = pcm && new Blob([new Int16Array(pcm.map((v) => clamp(v, -1, 1) * 32767))]);
  if (sound) await link.sendFile(sound, { round: film.round, voice: { start, sr }, loudest, deaf: film.deaf });
  film.over();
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
  else if (micWanted && !heard) say('The computer wants this phone to record your voice too. Allow the microphone.', true);
  else if (!wanted) say('The camera is closed. To open it, choose "Phone" on the computer.');
  else say(sent ? '' : PLACE);
}
const LEAVE = { textContent: 'Leave', onclick: () => location.replace(location.pathname) };
