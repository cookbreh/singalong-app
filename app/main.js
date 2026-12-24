// Connects everything: the three steps, opening songs, the list of recordings, and the buttons.
import { $, clamp, el, mmss, niceTitle, now, say, setText, settings, state, toast } from './base.js?v=9';
import { deleteFile, deleteTake, loadFile, loadTakes, saveDetails, saveFile, saveTake } from './storage.js?v=9';
import { clock, onSongEnd, OWNER_BLOCKS, sources } from './player.js?v=9';
import { beginRecording, endRecording, openMic, recordedSeconds } from './recorder.js?v=9';
import { drawLyrics, focusLyrics, loadLyrics, show as showLyrics } from './lyrics.js?v=9';
import { listenAlong, newRecording } from './listener.js?v=9';
import { audioContext } from './sound.js?v=9';
import { drawWave, musicVolume, newRecordingFx, openEdit, sameRoom, selectTake, stopVoice, syncVoice, wakeSound } from './edit.js?v=9';
import { findOtherUpload, linkedVideo, onPick, showMore } from './search.js?v=9';

/* ---------- The three steps ---------- */
const STEPS = ['song', 'sing', 'edit'];
function show(view, singWith) {
  if (state.recording) return;
  if (view !== state.view && state.song) state.source.pause();
  stopVoice();
  state.view = document.body.dataset.view = view;
  state.voices = view === 'edit' ? duet(state.take) : singWith ? [singWith] : [];
  for (const step of STEPS) $('tab-' + step).ariaCurrent = step === view ? 'step' : null;
  if (view === 'sing') focusLyrics();
  if (view === 'edit') openEdit().catch((e) => say("This recording couldn't be opened: " + e.message, true));
}
for (const step of STEPS) $('tab-' + step).onclick = () => step !== state.view && show(step);

function updateButtons() {
  const { song, recording, take } = state;
  document.body.classList.toggle('recording', recording);
  setText($('rec').lastElementChild, recording ? 'Stop' : 'Record');
  $('rec').disabled = !song;
  for (const id of ['play', 'toStart', 'seek']) $(id).disabled = !song || recording;
  $('tab-sing').disabled = !song;
  $('tab-edit').disabled = !song || !take;
}

/* ---------- Opening a song ---------- */
let lastOpened = 0;
async function openSong(song, file) {
  const turn = ++lastOpened;
  const outdated = () => turn !== lastOpened; // another song was chosen meanwhile
  if (location.pathname + location.hash !== addressOf(song)) history.pushState(null, '', addressOf(song));
  if (state.song) state.source.pause();
  state.song = null;
  selectTake(null);
  showLyrics(null);
  $('more').hidden = true;
  show('sing');
  updateButtons();
  say('Loading…');
  setText($('songTitle'), niceTitle(song.title));
  try {
    if (song.kind === 'file') {
      file ||= await loadFile(song.key);
      if (!file) throw Error(`Choose the file "${song.title}" again with "Use an audio file".`);
    }
    if (outdated()) return;
    $('ytBox').hidden = song.kind !== 'yt';
    $('fileBox').hidden = song.kind !== 'file';
    setText($('fileName'), song.title);
    clock.reset();
    state.source = sources[song.kind];
    await state.source.load(song, file);
    if (outdated()) return;
  } catch (e) {
    if (outdated()) return;
    state.source = null;
    setText($('songTitle'), '');
    show('song');
    return e.message === OWNER_BLOCKS ? findOtherUpload(song) : say(e.message, true);
  }
  state.song = song;
  state.source.volume(musicVolume());
  selectTake(takes.find((t) => t.song.key === song.key) || null);
  if (song.kind === 'yt') settings.set('last', song);
  $('resume').hidden = true;
  updateButtons();
  say('Put on headphones, then press Record.');
  loadLyrics(song);
}

async function openLink(id) {
  const turn = ++lastOpened;
  const song = { kind: 'yt', key: id, title: 'YouTube video', author: '' };
  say('Loading…');
  const page = encodeURIComponent('https://www.youtube.com/watch?v=' + id);
  // Without an answer the song opens too, only without its title
  const signal = AbortSignal.timeout(8000);
  const reply = await fetch('https://www.youtube.com/oembed?format=json&url=' + page, { signal }).catch(() => null);
  if (turn !== lastOpened) return;
  if ([401, 403].includes(reply?.status)) return findOtherUpload(song);
  if ([400, 404].includes(reply?.status)) return say("YouTube doesn't know this video. Check the link.", true);
  if (reply?.ok) {
    const { title, author_name } = await reply.json();
    Object.assign(song, { title, author: author_name });
  }
  openSong(song);
}
onPick({ song: openSong, link: openLink });

/* ---------- A song in the address ---------- */
// "#song=VIDEO" comes from the button on YouTube, a link, Back or a reload.
// What follows # is never sent to a server, and a new song there doesn't reload the page.
const addressOf = (song) => location.pathname + (song.kind === 'yt' ? '#song=' + song.key : '');
function openAddress() {
  if (state.recording) {
    history.replaceState(null, '', addressOf(state.song)); // so the same link works again afterwards
    return toast('You are recording. Press Stop, then open the other song again.');
  }
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  show('song');
  const text = new URLSearchParams(location.hash.slice(1)).get('song');
  if (!text) return;
  const id = linkedVideo(text) || linkedVideo('?v=' + text);
  if (!id) return say('This link has no YouTube video in it. Ask for a new one, or paste a YouTube link above.', true);
  if (state.song?.key === id && location.hash === '#song=' + id) return show('sing');
  openLink(id);
}
addEventListener('hashchange', openAddress);

$('songFile').onchange = async () => {
  const [file] = $('songFile').files;
  if (!file) return;
  $('songFile').value = '';
  const song = { kind: 'file', key: `file:${file.name}:${file.size}`, title: file.name.replace(/\.[^.]+$/, ''), author: '' };
  await openSong(song, file);
  if (state.song !== song) return;
  saveFile(song.key, file).catch(() => toast("The song file couldn't be saved, so you'll need to choose it again next time."));
};

/* ---------- Recording ---------- */
let askingForMic = false;
// A phone would switch its screen off while you sing. iPhones allow this only right after a tap.
let awake;
const stayAwake = () => (awake = navigator.wakeLock?.request('screen').catch(() => null));
// Back from another app or the locked screen: the browser has let go of the screen and perhaps of the sound
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !state.recording) return;
  stayAwake();
  audioContext();
});
async function record() {
  if (askingForMic) return;
  stayAwake();
  const { song, source } = state;
  askingForMic = true;
  say('Allow the microphone if your browser asks.');
  try {
    const mic = await openMic();
    if (state.song !== song || state.view !== 'sing') return mic.close();
    beginRecording(mic);
    listenAlong();
  } catch (e) {
    return say(e.message, true);
  } finally {
    askingForMic = false;
  }
  if (source.time() > source.duration() - 1) source.seek(0);
  source.play();
  updateButtons();
}
async function stopRecording() {
  if (!state.recording) return;
  awake?.then((lock) => lock?.release());
  state.source.pause();
  const result = endRecording();
  if (!result) {
    updateButtons();
    return say("Nothing was recorded because the song didn't play. If an ad was showing, wait until the song starts.", true);
  }
  const { pcm, loudest } = result;
  const take = keep(result, { song: state.song, fx: newRecordingFx(), sungWith: state.voices[0]?.id });
  selectTake(take, pcm);
  updateButtons();
  show('edit');
  newRecording();
  if (clock.last > state.source.duration() * 0.85) showMore(); // sung to the end, or almost
  if (loudest < 0.01) say('Your microphone was almost silent. Choose another one, or check it under Microphone, and try again.', true);
  else say('');
}
function keep({ start, sr, pcm }, details) {
  const take = { id: crypto.randomUUID(), start, sr, length: pcm.length / sr, made: Date.now(), ...details };
  takes.unshift(take);
  drawLibrary();
  saveTake(take, pcm)
    .then(() => navigator.storage?.persist?.())
    .catch(() => toast("This recording couldn't be saved on this computer. Download it before you close the page."));
  return take;
}
onSongEnd(() => (state.recording ? stopRecording() : showMore()));

/* ---------- The list of recordings ---------- */
let takes = []; // newest first
// The second voice of a duet knows the first one: of several tries, the newest is heard
const partnerOf = ({ id, sungWith }) => takes.find((t) => t.id === sungWith || t.sungWith === id);
const duet = (take) => [take, partnerOf(take)].filter(Boolean).sort((a, b) => a.made - b.made);
const date = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
function drawLibrary() {
  $('library').hidden = !takes.length;
  $('takes').replaceChildren(
    ...takes.map((take) =>
      el(
        'li',
        { className: 'take' },
        el(
          'button',
          { type: 'button', className: 'open', onclick: () => openTake(take) },
          niceTitle(take.song.title),
          el('small', { textContent: `${date(take.made)}, ${mmss(take.length)}${partnerOf(take) ? ', duet' : ''}` }),
        ),
        el('button', { type: 'button', className: 'text', textContent: 'Delete', onclick: () => remove(take) }),
      ),
    ),
  );
}
function listChanged() {
  if (state.view === 'edit') show(state.take ? 'edit' : 'sing');
  drawLibrary();
  updateButtons();
}
async function openTake(take) {
  if (state.song?.key !== take.song.key) await openSong(take.song);
  if (state.song?.key !== take.song.key) return; // it couldn't be opened
  if (state.take !== take) selectTake(take);
  updateButtons();
  say('');
  show('edit');
}
// A deleted recording is marked at once, so it stays away even if the page closes.
// Its sound is thrown away when "Undo" is gone, or at the next start.
function remove(take) {
  const at = takes.indexOf(take);
  const { key } = take.song;
  takes.splice(at, 1);
  saveDetails({ ...take, deleted: true });
  if (state.take === take) selectTake(partnerOf(take) || takes.find((t) => t.song.key === key) || null);
  listChanged();
  toast('Recording deleted.', {
    label: 'Undo',
    act() {
      takes.splice(at, 0, take);
      saveDetails(take);
      if (state.song?.key === key && !state.take) selectTake(take);
      listChanged();
    },
    lapse: () => throwAway(take),
  });
}
function throwAway({ id, song: { key, kind } }) {
  deleteTake(id);
  if (kind === 'file' && state.song?.key !== key && !takes.some((t) => t.song.key === key)) deleteFile(key);
}

/* ---------- Buttons and keys ---------- */
$('privBtn').onclick = () => $('privDlg').showModal();
$('ytbBtn').onclick = () => $('ytbDlg').showModal();
$('ytbMark').onclick = (e) => {
  e.preventDefault();
  toast('Hold it with the mouse and pull it into your bookmarks bar.');
};
$('rec').onclick = () => (state.recording ? stopRecording() : record());
$('play').onclick = () => (state.source.playing() ? state.source.pause() : state.source.play());
$('toStart').onclick = () => {
  state.source.seek(0);
  focusLyrics();
};
function singAgain(singWith) {
  const from = Math.max(0, state.take.start);
  wakeSound();
  show('sing', singWith);
  state.source.seek(from);
  say(singWith ? 'Put on headphones. You hear the other voice while you sing.' : 'Press Record when you are ready.');
}
$('again').onclick = () => singAgain(sameRoom() ? null : state.voices.find((t) => t !== state.take));
$('addVoice').onclick = () => singAgain(state.take);
[...$('voices').children].forEach((button, i) => (button.onclick = () => openTake(state.voices[i])));
$('del').onclick = () => remove(state.take);
let dragging = false;
$('seek').oninput = () => {
  dragging = true;
  setText($('now'), mmss($('seek').value));
};
$('seek').onchange = () => {
  dragging = false;
  state.source.seek(+$('seek').value);
  focusLyrics();
};
addEventListener('keydown', (e) => {
  if (
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.repeat ||
    document.querySelector('dialog[open]') ||
    e.target.closest('input,textarea,select,button,summary')
  )
    return;
  const space = { sing: 'play', edit: 'listen' }[state.view];
  const button = $(e.key === ' ' ? space : e.key.toLowerCase() === 'r' && state.view === 'sing' ? 'rec' : null);
  if (!button || button.disabled) return;
  e.preventDefault();
  button.click();
});
addEventListener('beforeunload', (e) => state.recording && e.preventDefault());

/* ---------- Following the song ---------- */
setInterval(() => {
  if (state.view === 'song') return;
  clock.poll();
  syncVoice();
}, 20);

let waitingSince = 0;
function recordingStatus() {
  if (clock.running) {
    waitingSince = 0;
    return `Recording, ${mmss(recordedSeconds())}`;
  }
  waitingSince ||= now();
  if (now() - waitingSince < 6) return 'Waiting for the song to play…';
  return 'Still waiting for the song. If the video shows an ad, wait or skip it. If it is paused, press play on the video.';
}
setInterval(() => {
  if (!state.song || state.view === 'song') return;
  const time = clock.time();
  const length = state.source.duration();
  const playing = state.source.playing();
  if (!dragging) {
    setText($('now'), mmss(time));
    $('seek').max = length || 1;
    $('seek').value = time;
    $('seek').style.setProperty('--b', clamp((time / (length || 1)) * 100, 0, 100) + '%');
  }
  setText($('len'), length ? mmss(length) : '');
  setText($('play'), playing ? 'Pause' : 'Play');
  setText($('listen'), playing ? 'Pause' : 'Listen');
  if (state.view === 'sing') drawLyrics(time);
  else drawWave(time);
  if (state.recording) say(recordingStatus());
}, 80);

/* ---------- Start ---------- */
show('song');
updateButtons();
loadTakes()
  .then((list) => {
    takes = list.filter((t) => !t.deleted).sort((a, b) => b.made - a.made);
    drawLibrary();
    list.filter((t) => t.deleted).forEach(throwAway);
  })
  .catch(() => toast("This browser window doesn't keep recordings. Download them before you close it."))
  .then(() => location.hash && openAddress());
const last = settings.get('last', null);
if (last) {
  $('resume').hidden = false;
  $('resume').textContent = 'Continue with ' + niceTitle(last.title);
  $('resume').onclick = () => openSong(last);
}
$('link').focus();
