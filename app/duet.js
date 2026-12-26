// Two people in one room sing one song. The PC plays it, a phone shows the same lyrics and records the second voice.
// The phone opens this app with the QR code. From then on it follows the PC, which tells it the song, the lyrics, the time
// and when to record. Its recording goes straight to the PC. On its page "Songs" the phone asks the PC for songs.
import { $, clamp, el, niceTitle, now, say, setText, state, toast } from './base.js?v=47';
import { clock, hearPc, songNow, sources } from './player.js?v=47';
import { beginRecording, endRecording, openMic, stayAwake } from './recorder.js?v=47';
import { focusLyrics, lyricsNow, showLyricsOfPc } from './lyrics.js?v=47';
import { nextLine } from './next.js?v=47';
import { hasKey } from './search.js?v=47';
import { askFor, drawNext, nextList, newest, showAnswer, typed } from './upnext.js?v=47';
import { deleteTake, dropParts, saveTake, tidy } from './storage.js?v=47';
import { checkedVideo, chooseCamera, endVideo, keepVideo, showLive, startVideo } from './video.js?v=47';
import { at16k, toBuffer } from './sound.js?v=47';
import { newSecret, openLink } from './link.js?v=47';
import { qrCode } from './qr.js?v=47';

export const WEBSITE = 'https://cookbreh.github.io/singalong-app/app/'; // a phone gives its microphone only to https pages
export const version = document.querySelector('[name=singalong-version]').content;
let link = null;

/* ---------- On the PC ---------- */
export const hasPhone = () => document.body.classList.contains('duet');
export const readyText = () =>
  state.source?.ready?.() || // a TV, see tv.js
  (state.singer && `${state.singer}, press Sing when you are ready.`) || // Party mode
  (hasPhone() ? 'The phone is ready. Share headphones, then press Record.' : ''); // nothing to say: the button says what to do
// What the camera has to say (video.js), or with no text the usual line again. The phone has its own status line, without the button
export function cameraSays(text, warn, button) {
  if (!document.body.classList.contains('phone')) return text ? say(text, warn, button) : state.song && say(readyText());
  camNote = text && { text, warn };
  if (mic) showStatus();
  else if (text) say(text, warn); // before Join
}
// On the phone: the computer shows live what its camera sees. track: null when it is closed
let myCam = null;
export function cameraToPc(track) {
  if (!document.body.classList.contains('phone')) return;
  myCam = track;
  link?.show(track);
  link?.say({ camera: !!track });
}
let phoneSees = null; // the live picture
let phoneFilms = false; // its camera is on
const drawPhone = () => showLive(hasPhone() && phoneFilms ? phoneSees : null, true);
// Only one camera films. The list on the computer and the phone's own follow each other
let asked = false; // the phone's camera was chosen here
$('cam').addEventListener('change', () => {
  if (!hasPhone()) return;
  asked = $('cam').value === 'duet';
  if (asked === phoneFilms) return;
  phoneFilms = false; // until the phone says so
  drawPhone();
  link.say({ film: asked });
  if (asked) say('Look at the phone: allow the camera there, or choose "With video".');
});
function phoneCamera(on) {
  phoneFilms = on;
  const chosen = $('cam').value;
  if (on && chosen === 'own') {
    if (state.recording) return; // the running video goes on. See setInterval below
    toast('The phone films now, so the webcam is off.');
  }
  if (on) chooseCamera('duet');
  else if (chosen === 'duet') {
    $('cam').value = '';
    if (asked) toast("The phone's camera is off. Look at the phone.");
  }
  if (on || asked) aboutPhone(); // the usual line again
  asked = false;
  drawPhone();
}
let waiting = false; // the phone has recorded a voice that isn't here yet
let filmComing = false; // and a video of which only a part is here
const FILM_COMING = 'The phone is sending its video…';
export function aboutPhone() {
  if (state.recording) return;
  if (state.view === 'sing' && state.song) say(readyText());
  if (state.view !== 'edit' || !(waiting || filmComing)) return;
  if (!hasPhone()) say('The phone is gone. Its recording is safe there.');
  else say(waiting ? 'The phone is sending its voice…' : FILM_COMING);
}
let useVoice, useVideo; // main.js keeps the phone's recordings
export const onPhoneVoice = (fn) => (useVoice = fn);
export const onPhoneVideo = (fn) => (useVideo = fn);

let told, sentSong; // what the phone knows
// For the page "Songs" on the phone. A phone with an older version leaves it out
function songsNow() {
  const said = $('controls').querySelector('[data-status]').firstChild?.data;
  return {
    next: nextList()
      .all()
      .map((song) => ({ key: song.key, line: nextLine(song).slice(0, 120) })),
    search: hasKey(),
    record: !$('rec').disabled,
    video: true, // this computer takes the phone's video
    status: state.view !== 'edit' && !state.recording && said !== readyText() ? said : '', // why nothing plays, for example
  };
}
const changes = () => [clock.epoch, clock.running, state.round].join();
function tell(asked) {
  told = changes();
  waiting ||= !!state.round;
  link.say({ ...songNow(asked), round: state.round }); // first, because a recording that ends now belongs to the song before
  const song = JSON.stringify({ song: state.song, lyrics: state.song && lyricsNow(), ...songsNow() });
  if (song !== sentSong) link.say(JSON.parse(song));
  sentSong = song;
}
setInterval(() => {
  if (!hasPhone()) return;
  if (changes() !== told) tell();
  if (phoneFilms && $('cam').value === 'own' && !state.recording) phoneCamera(true);
}, 50);

/* What the phone asks for. Both people have the same rights, but nothing from the phone changes a recording that runs: it can only
   end it. These messages come from outside, so only a short text and the words of the buttons count. */
const wished = newest();
async function wish(text, by) {
  const outdated = wished(text);
  const answer = await askFor(text, by, outdated, $('controls'));
  if (answer.added) toast(answer.said + ' From the phone.');
  if (!outdated()) link.say({ answer });
}
// key: the song that was the next one on the phone. Here it may be another one by now
function press(button, key) {
  const { recording, song, view } = state;
  const { hasBeenActive = true } = navigator.userActivation || {};
  if (!hasBeenActive) return say("Click once on the computer's page. Then the phone can start songs there.", true);
  if (recording ? button !== 'Stop' : button === 'Stop') return;
  if (button === 'Sing now' && key && key === nextList().all()[0]?.key) $('nextNow').click();
  else if (button === 'Record' && !$('rec').disabled) {
    if (view !== 'sing') {
      $('tab-sing').click();
      state.source.seek(0);
    }
    $('rec').click();
  } else if (button === 'Stop') $('rec').click();
  else if (song && button === (state.source.playing() ? 'Pause' : 'Play')) {
    if (view === 'song') $('tab-sing').click();
    $(view === 'edit' ? 'listen' : 'play').click();
  } else return;
  document.querySelector('.side[open]')?.close(); // it would cover the lyrics
  toast(`The phone pressed "${button}".`);
}
export function checkVersion(phones) {
  if (phones && phones !== version)
    toast('The phone has another version of Singalong. If something fails, get the new version on this computer.');
}
// kind: 'duet', or 'camera' for a phone that only films (camera.js)
export function showCode(kind, secret) {
  try {
    sessionStorage.setItem(kind, secret); // so the phone stays connected if this page is loaded again
  } catch {
    /* this browser keeps nothing: then the code must be scanned again */
  }
  const page = location.protocol === 'https:' ? location.origin + location.pathname : WEBSITE;
  $(kind + 'Code').replaceChildren(qrCode(`${page}#${kind}=${secret}`));
}
async function openDuet(secret) {
  const newCode = (code) => showCode('duet', code);
  newCode(secret);
  link = await openLink(secret, 'pc', {
    onSecret: newCode,
    onState(linked) {
      sentSong = null;
      document.body.classList.toggle('duet', linked);
      setText($('duetMsg'), 'The phone is gone. Scan the code again.');
      $('duetMsg').classList.add('warn');
      drawPhone();
      if (linked) aboutPhone();
      else setTimeout(() => !hasPhone() && aboutPhone(), 4000); // often it is back at once
    },
    onMessage(news) {
      if (news.asked) tell(news.asked);
      if (typeof news.wish === 'string' && news.wish.trim()) wish(news.wish.trim().slice(0, 300), news.by);
      if (news.press) press(news.press, news.key);
      if ('camera' in news) phoneCamera(news.camera === true);
      if (news.nothing) {
        waiting = false;
        if (state.view === 'edit') say('The phone recorded nothing.', true);
      }
      if (news.sending === false) filmComing = false; // the phone was opened again: its video stayed there
      if (waiting && news.sending === false) {
        waiting = false;
        if (state.view === 'edit') say('That recording stayed on the phone. Open Singalong there to find it.', true);
      }
      checkVersion(news.version);
    },
    onShow(stream) {
      phoneSees = stream;
      drawPhone();
    },
    onProgress(bytes, size, about) {
      if (filmComing || !about?.video || bytes >= size) return;
      filmComing = true;
      aboutPhone();
    },
    async onFile(file, { voice, loudest, video, ...details }) {
      if (video) {
        filmComing = false;
        if ($('controls').querySelector('[data-status]').textContent === FILM_COMING) say('');
        const checked = checkedVideo(video);
        return checked && useVideo(file, checked, details.round);
      }
      if (typeof details.song?.title !== 'string') return;
      waiting = false;
      voice.pcm = new Float32Array(new Int16Array(await file.arrayBuffer())).map((v) => v / 32767);
      useVoice(voice, details);
      if (loudest < 0.01) toast("The phone's microphone was almost silent. Hold it closer next time.");
    },
  });
}
$('duetBtn').onclick = () => {
  if (!link) openDuet(newSecret());
  $('duetDlg').showModal();
};
$('duetGo').onclick = () => $('duetDlg').close();
$('duetEnd').onclick = () => {
  link.say({ over: true });
  sessionStorage.removeItem('duet');
  setTimeout(() => location.reload(), 200);
};
try {
  const earlier = sessionStorage.getItem('duet');
  if (earlier && !location.hash.startsWith('#duet=')) openDuet(earlier);
} catch {
  /* see above */
}

// How many seconds later the phone's voice is than the PC's. Both microphones hear both singers, and that shows it.
// 0 if they heard too little in common: then the clocks alone must do.
export async function lateness(...voices) {
  const heard = await Promise.all(voices.map(async ({ pcm, sr, start }) => ({ sound: await at16k(toBuffer(pcm, sr)), start })));
  const worker = new Worker('together.js?v=47', { type: 'module' });
  const late = await new Promise((done) => {
    worker.onmessage = ({ data }) => done(data);
    worker.onerror = () => done(0);
    worker.postMessage(heard);
  });
  worker.terminate();
  return late;
}

/* ---------- On the phone ---------- */
let mic;
let sending = 0;
let sendingFilm = ''; // how much of a video the computer has: "40%"
let camNote = null; // see cameraSays
let problem = '';
export function joinDuet(secret) {
  if (state.source) return location.reload(); // another code was scanned
  document.body.classList.add('phone');
  state.source = sources.pc;
  openSongs();
  $('join').hidden = false;
  say('Did you just scan this in your room? Then press Join and allow the microphone. That computer gets your recording.', false, {
    textContent: 'Privacy notes',
    onclick: () => $('privDlg').showModal(),
  });
  $('join').onclick = async () => {
    $('join').disabled = true;
    stayAwake();
    mic?.close();
    say('Allow the microphone if your browser asks.');
    try {
      mic = await openMic(); // before the connection: only then some browsers tell the PC the phone's address in the Wi-Fi
    } catch {
      $('join').disabled = false;
      return say('The microphone is blocked. Allow it for this page, or open the link in Safari or Chrome, not inside another app.', true);
    }
    $('join').hidden = true;
    if (link) return showStatus(); // only the microphone had stopped
    say('Connecting to the computer…');
    link = await openLink(secret, 'phone', { onState, onSecret, onMessage, onProgress, waits: () => state.recording });
    setInterval(() => {
      link.say({ asked: now() });
      // A phone call can take the microphone away, for a while or for good
      if (!state.recording && mic.off() === $('join').hidden) {
        $('join').hidden = !mic.off();
        $('join').disabled = false;
        showStatus();
      }
      const { playing, time, duration } = sources.pc;
      if (state.recording && playing() && time() >= (duration() || Infinity)) sendVoice(); // the connection broke, and the song is over
    }, 250);
  };
}
// Android 17 asks no question for this, and without it the phone can't reach the computer
const ANDROID = /Android/.test(navigator.userAgent) ? ' Or allow "Nearby devices" for this browser in the settings of the phone.' : '';
export const noConnection = (reached) =>
  reached
    ? 'The connection broke. Trying again…'
    : "The computer doesn't answer. Are both in the same Wi-Fi? If it stays like this, scan the code on the computer again." + ANDROID;
const LEAVE = { textContent: 'Leave the duet', onclick: () => location.replace(location.pathname) };
function showStatus() {
  if (state.recording) return; // main.js shows the time
  if (mic.off()) say('The microphone stopped. Press Join again.', true);
  else if (problem) say(problem + (sending ? ' Your voice is safe on this phone.' : ''), true, LEAVE);
  else if (sendingFilm) say(`Sending the video… ${sendingFilm} Keep this page open.`);
  else if (sending) say('Sending your voice to the computer… Keep this page open.');
  else if (camNote) {
    say(camNote.text, camNote.warn);
    if (!camNote.warn) camNote = null; // a hint goes with the next news, a problem stays until the next recording
  } else say(readyHere());
}
function readyHere() {
  const songs = !$('next').hidden; // the open page
  if (songs && pcSays) return 'Computer: ' + pcSays;
  if (!state.song && songs) return 'Add a song, then press Sing now. It plays on the computer.';
  if (!state.song) return `Ready. Now choose a song on the computer${tabs.hidden ? '' : ', or here under Songs'}.`;
  if (canRecord === false) return 'The big screen is on. Nothing is recorded there.';
  return `Ready. Now press Record${songs ? ', here or' : ''} on the computer.`;
}
function onState(linked, reached) {
  setText($('nextMsg'), ''); // an answer that hasn't come won't come any more
  if (linked) {
    link.say({ version, sending: sending > 0 || state.recording, camera: !!myCam });
    problem = '';
  } else problem = noConnection(reached);
  showStatus();
}
// A video is sent in more than a thousand pieces: the line changes at every tenth of the way
function onProgress(bytes, size, about) {
  const now = about?.video && bytes < size ? Math.floor((10 * bytes) / size) * 10 + '%' : '';
  if (now === sendingFilm) return;
  sendingFilm = now;
  showStatus();
}
const onSecret = (secret) => history.replaceState(null, '', '#duet=' + secret); // for when this page is loaded again
function onMessage(news) {
  if (news.over) return location.replace(location.pathname);
  if (news.answer) return showAnswer(news.answer, ({ key }) => askPc('https://youtu.be/' + key));
  if ('song' in news) return openSongOfPc(news);
  if ('film' in news) return filmHere(news.film === true);
  hearPc(news);
  if (news.round === state.round) return;
  if (state.recording) sendVoice();
  state.round = news.round;
  if (news.round) {
    camNote = null;
    if (sending) toast('The rest of your last recording is sent after this song.');
    showPage('sing');
    beginRecording(mic, crypto.randomUUID(), { song: state.song });
    startVideo(mic);
  }
  drawButtons();
}
// The camera was chosen on the computer
function filmHere(on) {
  if (state.recording || on === ($('cam').value === 'own')) return;
  chooseCamera(on ? 'own' : '');
  if (!on) cameraSays('The computer switched this camera off.');
}
function openSongOfPc({ song, lyrics, ...songs }) {
  const isNew = song?.key !== state.song?.key;
  state.song = song;
  showLyricsOfPc(lyrics);
  drawSongs(songs);
  if (!isNew) return;
  setText($('songTitle'), song ? niceTitle(song.title) : '');
  clock.reset();
  showStatus();
}

/* Its two pages: "Sing" has the lyrics, "Songs" the songs to sing next and two buttons. The strip below stays. */
const tabs = document.querySelector('nav');
let pcSays, canRecord, takesVideo; // see songsNow
function openSongs() {
  tabs.hidden = true; // until the PC tells its songs: one with an older version can't
  tabs.prepend($('tab-sing'), $('tab-song'));
  setText($('tab-song'), 'Songs');
  $('tab-sing').disabled = $('rec').disabled = $('play').disabled = false;
  $('tab-sing').onclick = () => showPage('sing');
  $('tab-song').onclick = () => showPage('song');
  removeEventListener('storage', drawNext); // that is the phone's own list
  $('deck').before($('next'));
  $('next').prepend($('nextForm'), $('nextMsg'), $('nextFound'), $('nextSongs'));
  $('nextForm').onsubmit = (e) => {
    e.preventDefault();
    const text = typed();
    if (text) askPc(text);
    else $('nextLink').focus();
  };
  $('play').onclick = () => tellPc({ press: $('play').textContent });
  $('rec').onclick = () => {
    if (!state.recording) return tellPc({ press: 'Record' });
    toast('Stop the recording for both of you?', { label: 'Stop now', act: () => tellPc({ press: 'Stop' }) }); // never by accident
  };
  showPage('sing');
}
function showPage(page) {
  const sing = page === 'sing';
  $('v-sing').hidden = !sing;
  $('next').hidden = sing;
  $('tab-sing').ariaCurrent = sing ? 'step' : null;
  $('tab-song').ariaCurrent = sing ? null : 'step';
  if (sing) focusLyrics();
  if (!mic) return;
  drawButtons();
  showStatus();
}
function drawButtons() {
  $('rec').parentNode.hidden = $('next').hidden || !state.song;
  setText($('rec').lastElementChild, state.recording ? 'Stop' : 'Record');
  $('rec').hidden = !state.recording && !canRecord;
  $('play').hidden = state.recording;
}
function drawSongs({ next, search, record, status, video }) {
  const isNew = tabs.hidden || canRecord !== record;
  takesVideo = video;
  tabs.hidden = !next;
  if (!next) return;
  if (!search && !$('nextMsg').textContent) setText($('nextMsg'), 'On YouTube, press Share, then Copy link.');
  pcSays = status;
  canRecord = record;
  $('nextLink').placeholder = search ? 'Search a song on YouTube' : 'Paste a YouTube link';
  $('nextSongs').hidden = !next.length;
  const singNow = (key) =>
    el('button', { type: 'button', className: 'text', textContent: 'Sing now', onclick: () => tellPc({ press: 'Sing now', key }) });
  $('nextSongs').replaceChildren(
    ...next.map(({ key, line }, i) => el('li', {}, el('span', { textContent: (i ? '' : 'Next: ') + line }), i ? '' : singNow(key))),
  );
  drawButtons();
  if (isNew || !$('next').hidden) showStatus();
}
// Answers false if the PC can't hear it now
function tellPc(message) {
  const heard = !problem && link.say(message) !== false;
  if (!heard) toast('No connection to the computer. Try again in a moment.');
  return heard;
}
function askPc(text) {
  document.activeElement.blur(); // the phone's keyboard would cover the answer
  if (tellPc({ wish: text, by: $('nextBy').value })) showAnswer({ said: 'One moment…' });
}

async function sendVoice() {
  const { round, song } = state;
  const { id } = mic;
  const film = endVideo(); // before the voice, as on the computer
  const result = endRecording(true);
  if (!result) {
    dropParts(id);
    link.say({ nothing: true });
    return showStatus();
  }
  const { pcm, loudest, pieces, ...voice } = result;
  sending++;
  showStatus();
  // The phone keeps it until the PC has it. If this page closes before, it is in the phone's own list of recordings.
  const take = { ...voice, id, length: pcm.length / voice.sr, made: Date.now(), song, fx: {} };
  await saveTake(take, pcm).catch(() => {});
  const kept = keepVideo(take, pieces, film).catch(() => {}); // the voice doesn't wait for it
  await link.sendFile(new Blob([new Int16Array(pcm.map((v) => clamp(v, -1, 1) * 32767))]), { voice, song, round, loudest });
  // The video is a second file without a song: a computer with an older version would leave it alone.
  // One that doesn't know videos at all keeps none: then the recording stays in this phone's own list, with its video
  const video = await kept;
  tidy(id);
  const taken = video && takesVideo; // read once: the computer's page may be another one afterwards
  if (taken) await link.sendFile(video, { video: take.video, round });
  if (!video || taken) deleteTake(take.id);
  sending--;
  showStatus();
  if (sending || state.recording) return;
  if (video && !taken) say('Your voice is on the computer. The video stays on this phone: the computer has an older version.');
  else say(video ? 'Your voice and your video are on the computer.' : 'Your voice is on the computer. Listen to it there.');
}
