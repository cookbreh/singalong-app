// Two people in one room sing one song. The PC plays it, a phone shows the same lyrics and records the second voice.
// The phone opens this app with the QR code. From then on it follows the PC, which tells it the song, the lyrics, the time
// and when to record. Its recording goes straight to the PC. On its page "Songs" the phone asks the PC for songs.
import { $, clamp, el, niceTitle, now, say, setText, state, toast } from './base.js?v=14';
import { clock, hearPc, songNow, sources } from './player.js?v=14';
import { beginRecording, endRecording, openMic, stayAwake } from './recorder.js?v=14';
import { focusLyrics, lyricsNow, showLyricsOfPc } from './lyrics.js?v=14';
import { nextLine } from './next.js?v=14';
import { hasKey } from './search.js?v=14';
import { askFor, drawNext, nextList, showAnswer } from './upnext.js?v=14';
import { deleteTake, saveTake } from './storage.js?v=14';
import { at16k, toBuffer } from './sound.js?v=14';
import { newSecret, openLink } from './link.js?v=14';
import { qrCode } from './qr.js?v=14';

export const WEBSITE = 'https://cookbreh.github.io/singalong-app/app/'; // a phone gives its microphone only to https pages
const version = document.querySelector('[name=singalong-version]').content;
let link = null;

/* ---------- On the PC ---------- */
export const hasPhone = () => document.body.classList.contains('duet');
export const readyText = () =>
  hasPhone() ? 'The phone is ready. Share headphones, then press Record.' : 'Put on headphones, then press Record.';
let waiting = false; // the phone has recorded a voice that isn't here yet
export function aboutPhone() {
  if (state.recording) return;
  if (state.view === 'sing' && state.song) say(readyText());
  if (state.view === 'edit' && waiting)
    say(hasPhone() ? 'The phone is sending its voice…' : 'The phone is gone. Its recording is safe there.');
}
let useVoice; // main.js keeps the phone's recordings
export const onPhoneVoice = (fn) => (useVoice = fn);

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
setInterval(() => hasPhone() && changes() !== told && tell(), 50);

/* What the phone asks for. Both people have the same rights, but nothing from the phone changes a recording that runs: it can only
   end it. These messages come from outside, so only a short text and the words of the buttons count. */
let wishes = 0;
async function wish(text, by) {
  const turn = ++wishes;
  const outdated = () => turn !== wishes;
  const answer = await askFor(text.trim().slice(0, 300), by, outdated, $(state.view === 'song' ? 'loadForm' : 'controls'));
  if (outdated()) return;
  link.say({ answer });
  if (answer.added) toast(answer.said + ' From the phone.');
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
function showCode(secret) {
  try {
    sessionStorage.setItem('duet', secret); // so the phone stays connected if this page is loaded again
  } catch {
    /* this browser keeps nothing: then the code must be scanned again */
  }
  const page = location.protocol === 'https:' ? location.origin + location.pathname : WEBSITE;
  $('duetCode').replaceChildren(qrCode(page + '#duet=' + secret));
}
async function openDuet(secret) {
  showCode(secret);
  link = await openLink(secret, 'pc', {
    onSecret: showCode,
    onState(linked) {
      sentSong = null;
      document.body.classList.toggle('duet', linked);
      setText($('duetMsg'), 'The phone is gone. Scan the code again.');
      $('duetMsg').classList.add('warn');
      if (linked) aboutPhone();
      else setTimeout(() => !hasPhone() && aboutPhone(), 4000); // often it is back at once
    },
    onMessage(news) {
      if (news.asked) tell(news.asked);
      if (typeof news.wish === 'string' && news.wish.trim()) wish(news.wish, news.by);
      if (news.press) press(news.press, news.key);
      if (news.nothing) {
        waiting = false;
        if (state.view === 'edit') say('The phone recorded nothing.', true);
      }
      if (waiting && news.sending === false) {
        waiting = false;
        if (state.view === 'edit') say('That recording stayed on the phone. Open Singalong there to find it.', true);
      }
      if (news.version && news.version !== version)
        toast('The phone has another version of Singalong. If something fails, get the new version on this computer.');
    },
    async onFile(file, { voice, loudest, ...details }) {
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
  const worker = new Worker('together.js?v=14', { type: 'module' });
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
    link = await openLink(secret, 'phone', { onState, onSecret, onMessage });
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
const LEAVE = { textContent: 'Leave the duet', onclick: () => location.replace(location.pathname) };
function showStatus() {
  if (state.recording) return; // main.js shows the time
  if (mic.off()) say('The microphone stopped. Press Join again.', true);
  else if (problem) say(problem + (sending ? ' Your voice is safe on this phone.' : ''), true, LEAVE);
  else if (sending) say('Sending your voice to the computer… Keep this page open.');
  else say(readyHere());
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
    link.say({ version, sending: sending > 0 || state.recording });
    problem = '';
  } else if (reached) problem = 'The connection broke. Trying again…';
  else
    problem =
      "The computer doesn't answer. Are both in the same Wi-Fi? If it stays like this, scan the code on the computer again." + ANDROID;
  showStatus();
}
const onSecret = (secret) => history.replaceState(null, '', '#duet=' + secret); // for when this page is loaded again
function onMessage(news) {
  if (news.over) return location.replace(location.pathname);
  if (news.answer) return showAnswer(news.answer, ({ key }) => askPc('https://youtu.be/' + key));
  if ('song' in news) return openSongOfPc(news);
  hearPc(news);
  if (news.round === state.round) return;
  if (state.recording) sendVoice();
  state.round = news.round;
  if (news.round) {
    showPage('sing');
    beginRecording(mic);
  }
  drawButtons();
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
let pcSays, canRecord; // see songsNow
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
    const text = $('nextLink').value.trim();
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
function drawSongs({ next, search, record, status }) {
  const isNew = tabs.hidden || canRecord !== record;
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
  const result = endRecording(true);
  if (!result) {
    link.say({ nothing: true });
    return showStatus();
  }
  const { pcm, loudest, ...voice } = result;
  sending++;
  showStatus();
  // The phone keeps it until the PC has it. If this page closes before, it is in the phone's own list of recordings.
  const take = { ...voice, id: crypto.randomUUID(), length: pcm.length / voice.sr, made: Date.now(), song, fx: {} };
  await saveTake(take, pcm).catch(() => {});
  await link.sendFile(new Blob([new Int16Array(pcm.map((v) => clamp(v, -1, 1) * 32767))]), { voice, song, round, loudest });
  deleteTake(take.id);
  sending--;
  showStatus();
  if (!sending && !state.recording) say('Your voice is on the computer. Listen to it there.');
}
