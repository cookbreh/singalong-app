// Connects everything: the three steps, opening songs, the list of recordings, and the buttons.
import { $, animate, clamp, el, lessMotion, mmss, niceTitle, now, say, setText, settings, state, toast } from './base.js?v=46';
import {
  deleteTake,
  dropParts,
  loadFile,
  loadParts,
  loadSound,
  loadTakes,
  saveDetails,
  saveFile,
  saveTake,
  sweepFiles,
  tidy,
  unfinished,
  unsaved,
} from './storage.js?v=46';
import { clock, onSongEnd, onSongFail, OWNER_BLOCKS, sources } from './player.js?v=46';
import {
  beginRecording,
  endRecording,
  joinPieces,
  keepAwake,
  micStopped,
  openMic,
  recordedSeconds,
  savedPieces,
  saveSound,
  stayAwake,
} from './recorder.js?v=46';
import { drawLyrics, focusLyrics, loadLyrics, show as showLyrics } from './lyrics.js?v=46';
import { drawStrip, listenAlong, newRecording } from './listener.js?v=46';
import {
  chooseSource,
  drawWave,
  newRecordingFx,
  openEdit,
  replaceSound,
  sameRoom,
  selectTake,
  stopVoice,
  syncVoice,
  wakeSound,
} from './edit.js?v=46';
import { nameFiles } from './files.js?v=46';
import { card, findOtherUpload, onPick, picture } from './search.js?v=46';
import { addAll, nextComes, onOpen, songOpens, songOver, songPlays, stopLooking } from './upnext.js?v=46';
import { sungSongs } from './sung.js?v=46';
import { drawSmall, smallWave } from './wave.js?v=46';
import { copyHere, onShare } from './share.js?v=46';
import { linkedSongs } from './playlist.js?v=46';
import { isBy, linkedVideo } from './titles.js?v=46';
import { aboutPhone, hasPhone, joinDuet, lateness, cameraSays, cameraToPc, onPhoneVideo, onPhoneVoice, readyText } from './duet.js?v=46';
import { bringFilmBack, connectAgain, fetching, filmComes, filmFor, keepFilm, onVoice, showLine } from './camera.js?v=46';
import { canJudge, hearSinger, judge, onParty, partyLine } from './party.js?v=46';
import { joinTv, onMove, onTv, playerOf } from './tv.js?v=46';
import { endVideo, keepVideo, saveFilmed, saveVideo, setup as setupVideo, startVideo } from './video.js?v=46';

/* ---------- The three steps ---------- */
const STEPS = ['song', 'sing', 'edit'];
function show(view, singWith) {
  if (state.recording) return;
  if (view === 'song') stopLooking();
  if (view !== state.view && state.song) state.source.pause();
  if (view !== state.view && view === 'song') drawSung();
  if (view !== state.view) scrollTo({ top: 0, behavior: 'instant' });
  stopVoice();
  state.view = document.body.dataset.view = view;
  document.body.classList.toggle('big', big && view === 'sing');
  if (state.song) chooseSource();
  say(view === 'sing' && state.song ? readyText() : '');
  showLine(); // of a phone that is the camera
  state.voices = view === 'edit' ? duet(state.take) : singWith ? [singWith] : [];
  for (const step of STEPS) $('tab-' + step).ariaCurrent = step === view ? 'step' : null;
  focusLyrics();
  if (view === 'sing') drawStrip(); // what it offers depends on the recording
  if (view !== 'edit') return;
  $('takeTitle').replaceChildren(niceTitle(state.take.song.title), el('small', { textContent: about(state.take) }));
  return openEdit().catch((e) => say("This recording couldn't be opened: " + e.message, true));
}
// The picture that was pressed grows into the player
function grow({ currentTarget }, go) {
  const image = currentTarget.querySelector('img');
  if (!image || !document.startViewTransition || lessMotion()) return go();
  image.style.viewTransitionName = 'player';
  document.startViewTransition(() => {
    image.style.viewTransitionName = '';
    go();
  });
}
// Sing opens the last song again, and Edit the newest recording. A step that needs something first says so: it is never grey
const goTo = {
  song: () => show('song'),
  sing() {
    if (state.song) return show('sing');
    const last = settings.get('last');
    last ? openSong(last) : say('Choose a song first.');
  },
  edit() {
    if (state.take) return openTake(state.take);
    takes.length && !state.song ? openTake(takes[0]) : say(state.song ? 'Record this song first.' : 'Record a song first.');
  },
};
for (const step of STEPS) $('tab-' + step).onclick = () => step !== state.view && goTo[step]();
$('home').onclick = () => state.recording || $('tab-song').click();

function updateButtons() {
  const { song, recording } = state;
  setText($('rec').lastElementChild, recording ? 'Stop' : state.singer ? 'Sing' : 'Record');
  $('lyrBtn').disabled = !song;
  $('rec').disabled = !song || ((big || onTv()) && !state.singer); // there nothing is recorded, but Party mode gives points
  for (const id of ['play', 'toStart', 'seek']) $(id).disabled = !song || recording;
}

/* ---------- Opening a song ---------- */
let lastOpened = 0;
let lastRecorded = 0; // a link that still loads when you press Record must not replace the song: it goes on the list
let openFile; // the song, if it is an audio file. It is saved with the first recording
// failed: gets the error instead of the Song page's usual help, see upnext.js. here: not on the TV
async function openSong(song, file, failed, here) {
  const turn = ++lastOpened;
  const outdated = () => turn !== lastOpened; // another song was chosen meanwhile
  if (location.pathname + location.hash !== addressOf(song)) history.pushState(null, '', addressOf(song));
  if (state.song) state.source.pause();
  state.song = null;
  selectTake(null);
  showLyrics(null);
  songOpens(song);
  show('sing');
  updateButtons();
  say('Loading…');
  $('songTitle').replaceChildren(el('span', { textContent: niceTitle(song.title) })); // new, so that it comes in again
  try {
    if (song.kind === 'file') {
      file ||= await loadFile(song.key);
      if (!file) throw Error(`Choose the file "${song.title}" again with "Use an audio file".`);
    }
    if (outdated()) return;
    state.source = playerOf(song, here);
    $('ytBox').hidden = state.source !== sources.yt;
    $('fileBox').hidden = !$('ytBox').hidden;
    document.body.classList.toggle('file', $('ytBox').hidden); // "Play" is ours
    setText($('fileName'), onTv() ? 'On the TV' : song.title);
    clock.reset();
    await state.source.load(song, file);
    if (outdated()) return;
    if (state.source !== playerOf(song, here)) return openSong(song, file, failed, here); // a TV came or went meanwhile
  } catch (e) {
    if (!outdated()) songFailed(song, e, failed);
    return;
  }
  state.song = song;
  lightRoom();
  openFile = file;
  chooseSource(); // the song's volume
  selectTake(takes.find((t) => t.song.key === song.key) || null);
  if (song.kind === 'yt') settings.set('last', song);
  drawLast();
  updateButtons();
  say(readyText());
  showLine();
  loadLyrics(song).then(() => state.song === song && state.view === 'sing' && canJudge());
  $('more').hidden = song.kind !== 'yt';
  return true;
}

function songFailed(song, e, failed) {
  show('song');
  state.song = state.source = null;
  setText($('songTitle'), '');
  updateButtons();
  if (failed) return failed(e);
  if (e.message === OWNER_BLOCKS) return findOtherUpload(song);
  // The address keeps the song, so a reload opens it again. Without internet the page must stay
  const again = () => (navigator.onLine ? location.reload() : openSong(song));
  sayWithRetry(e, again);
}
const sayWithRetry = (e, again) => say(e.message, true, e.again && { textContent: 'Try again', onclick: again });
// YouTube refuses some videos only when they should play
onSongFail((e) => {
  const { song } = state;
  if (!song) return; // it still loads: openSong tells it
  if (state.recording) endOfRecording(true);
  if (!state.singer && nextComes(e.message)) return;
  if (state.view === 'sing') songFailed(song, e);
  else say(e.message, true); // what you sang stays open
});

// A video opens. Of a playlist the first song opens, and the others are sung next
async function openLink(text) {
  const turn = ++lastOpened;
  say('Loading…');
  try {
    const { songs, refused } = await linkedSongs(text, $('loadForm'), () => turn !== lastOpened);
    if (turn !== lastOpened) return;
    if (turn > lastRecorded && !state.recording) openSong(songs.shift());
    if (songs.length) toast(addAll(songs, refused));
  } catch (e) {
    if (turn !== lastOpened) return;
    if (turn <= lastRecorded) return toast(e.message);
    return e.message === OWNER_BLOCKS ? findOtherUpload({ key: linkedVideo(text) }) : sayWithRetry(e, () => openLink(text));
  }
}
onPick({ song: openSong, link: openLink });
// "Sing now" needs no second click for "Record". Without a microphone, on the big screen and on a TV, the song only plays
onOpen(openSong, async () => {
  const { song } = state;
  if (((big || onTv()) && !state.singer) || (!(await record()) && state.song === song && state.view === 'sing')) state.source.play();
});

/* ---------- A song or a duet in the address ---------- */
// "#song=VIDEO" comes from the button on YouTube, a link, Back or a reload. "#duet=SECRET" and "#camera=SECRET" are in a QR code.
// What follows # is never sent to a server, and a new song there doesn't reload the page.
const addressOf = (song) => location.pathname + (song.kind === 'yt' ? '#song=' + song.key : '');
function openAddress() {
  if (state.recording) {
    history.replaceState(null, '', addressOf(state.song)); // so the same link works again afterwards
    return toast('You are recording. Press Stop, then open the other song again.');
  }
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  show('song');
  const address = new URLSearchParams(location.hash.slice(1));
  if (address.has('duet')) {
    show('sing');
    return joinDuet(address.get('duet'));
  }
  if (address.has('camera')) {
    show('camera');
    return filmFor(address.get('camera'));
  }
  if (address.has('tv')) {
    history.replaceState(null, '', location.pathname); // these letters work once
    return joinTv(address.get('tv'));
  }
  if (address.has('copy')) return copyHere(address.get('copy'));
  const text = address.get('song');
  if (!text) return;
  const id = linkedVideo(text) || linkedVideo('?v=' + text);
  if (!id) return say('Open a song on YouTube first, then click "Sing this" there. Or paste a YouTube link above.', true);
  history.replaceState(null, '', '#song=' + id); // the long address of the bookmark would open the song again at every Back
  if (state.song?.key === id) return show('sing');
  openLink(linkedVideo(text) ? text : '?v=' + id);
}
// An address that opened already, while the page started, is another one by now
addEventListener('hashchange', ({ newURL }) => newURL === location.href && openAddress());

$('songFile').onchange = async () => {
  const [file] = $('songFile').files;
  if (!file) return;
  $('songFile').value = '';
  const song = { kind: 'file', key: `file:${file.name}:${file.size}`, title: file.name.replace(/\.[^.]+$/, ''), author: '' };
  await openSong(song, file);
  if (state.song === song && state.take) saveSongFile(song, file); // it was missing if you were asked to choose it again
};
const saveSongFile = ({ key }, file) =>
  saveFile(key, file).catch(() => toast("The song file couldn't be saved, so you'll need to choose it again next time."));

/* ---------- Recording ---------- */
let askingForMic = false;
async function record() {
  if (askingForMic || !canJudge()) return;
  lastRecorded = lastOpened;
  stayAwake();
  const { song, source } = state;
  askingForMic = true;
  say('Allow the microphone if your browser asks.');
  let mic;
  try {
    mic = await openMic();
    if (state.song !== song || state.view !== 'sing' || (big && !state.singer)) return mic.close();
    if (state.singer) beginRecording(mic); // without a name nothing goes to the disk
    else {
      state.id = crypto.randomUUID();
      beginRecording(mic, state.id, { song, sungWith: state.voices[0]?.id });
      startVideo(mic);
      if (!state.voices.length) state.round = state.id; // a phone in the duet records too
      listenAlong();
    }
  } catch (e) {
    return say(e.message, true);
  } finally {
    askingForMic = false;
  }
  updateButtons();
  if (state.singer && !(await hearSinger(mic))) return;
  if (state.singer || source.time() > source.duration() - 1) source.seek(0);
  source.play();
  updateButtons();
  return true;
}
let stopping = false;
async function stopRecording() {
  if (!state.recording || stopping) return;
  if (state.singer) return endOfRecording();
  stopping = true;
  const { id } = state;
  // First everything goes to the disk, and only then the song stops: some browsers close when a long video stops
  await Promise.race([Promise.all([saveSound(), saveFilmed()]), new Promise((ok) => setTimeout(ok, 700))]);
  stopping = false;
  if (state.id === id) endOfRecording(); // or else the song failed meanwhile, and it has ended already
}
// failed: YouTube stopped the song
function endOfRecording(failed) {
  state.source.pause();
  if (state.singer) {
    const sound = endRecording();
    updateButtons();
    return failed || !sound ? say(readyText()) : judge(sound);
  }
  const film = endVideo(); // before the microphone closes
  const result = endRecording();
  const { id } = state;
  state.id = state.round = null;
  if (!result) {
    dropParts(id);
    updateButtons();
    return say("Nothing was recorded because the song didn't play. If an ad was showing, wait until the song starts.", true);
  }
  const { pcm, loudest } = result;
  const { take, saved } = keep(result, { id, song: state.song, fx: newRecordingFx(), sungWith: state.voices[0]?.id }, openFile);
  selectTake(take, pcm);
  Promise.all([saved, keepVideo(take, result.pieces, film)]).then(() => filmComes(id) || tidy(id));
  updateButtons();
  show('edit');
  newRecording();
  if (clock.last > state.source.duration() * 0.85) songOver(); // sung to the end, or almost
  const heard = loudest >= 0.01;
  if (!keepFilm(take, result.pieces, heard) && !heard)
    say('Your microphone was almost silent.', true, { textContent: 'Check it', onclick: () => $('micDlg').showModal() });
  else aboutPhone();
}
function keep({ start, sr, pcm }, details, file) {
  const take = { start, sr, length: pcm.length / sr, made: Date.now(), ...details };
  takes.unshift(take);
  const saved = saveTake(take, pcm)
    .then(() => {
      navigator.storage?.persist?.();
      if (file) saveSongFile(take.song, file); // only now: if there is little room, the recording gets it
      if (state.take === take && !$('deck').querySelector('[data-status]').textContent) say('Saved in this browser', 'done');
    })
    .catch(() => say("This recording couldn't be saved here. Download it before you close the page.", true));
  drawLibrary();
  return { take, saved };
}
// The page closed during this recording. What was on the disk by then is a recording like the others
async function bringBack(id) {
  const [[about], sound, filmed] = await Promise.all(['about', 'sound', 'film'].map((kind) => loadParts(id, kind)));
  const film = filmed.filter(({ n }, i) => n === i); // after a gap, nothing of it can be shown
  const before = (await loadTakes()).find((t) => t.id === id); // it was saved, and perhaps only its video wasn't
  const result = about && !before?.deleted && !before?.video && joinPieces(savedPieces(sound));
  if (!result) return dropParts(id);
  const { take, saved } = before ? { take: takes.find((t) => t.id === id) } : keep(result, { id, fx: newRecordingFx(), ...about });
  takes.sort((a, b) => b.made - a.made);
  drawLibrary();
  await saved;
  if (!before)
    toast('The page closed while you recorded. What you sang until then is saved.', { label: 'Listen', act: () => openTake(take, true) });
  // The phone may have the rest
  if (film[0]?.at) return bringFilmBack(take, result.pieces, film, before ? await loadSound(id) : result.pcm); // the next start tidies up
  if (film.length) {
    const [{ type, began }] = film;
    const files = film.map(({ file }) => file);
    await keepVideo(take, result.pieces, { blob: new Blob(files, { type }), began });
  }
  tidy(id);
}
const BOTH = 'Both voices play together. Volume and timing change one voice.';
// The voice of someone who sang along on a phone, in the same room. `round` is the recording made here meanwhile.
onPhoneVoice(async (result, { round, song }) => {
  await started;
  const mine = takes.find((t) => t.id === round);
  const fx = mine?.fx || newRecordingFx();
  const { take } = keep(result, { id: crypto.randomUUID(), song, fx, sungWith: round, sameRoom: true });
  if (mine) take.start -= await lateness({ ...mine, pcm: await loadSound(round) }, result);
  if (takes.includes(take)) saveDetails(take);
  if (state.take !== mine || state.view !== 'edit') return toast("The phone's voice is here. Find it under Recordings.");
  listChanged();
  say(BOTH);
  aboutPhone(); // its video may still be on the way
});
// The phone filmed its singer too. The video comes after the voice and belongs to the newest recording of that round.
// If that one was deleted meanwhile, the video is dropped. On Edit it shows by itself (video.js)
onPhoneVideo((file, video, round) => {
  const take = typeof round === 'string' && takes.find((t) => t.sameRoom && t.sungWith === round);
  if (!take) return;
  saveVideo(take, video, file);
  if (state.view === 'edit' && state.voices.includes(take)) say(BOTH);
});
// A phone that is the camera recorded the voice too, better than this computer: it takes the place of the voice from here
onVoice(async (take, { start, sr, pcm }) => {
  const old = await loadSound(take.id);
  if (!old) return;
  start -= await lateness({ ...take, pcm: old }, { start, sr, pcm });
  if (!takes.includes(take)) return;
  const was = { start: take.start, sr: take.sr, length: take.length };
  const become = (about) => {
    for (const part of take.video?.parts || []) for (const key of ['from', 'to', 'ahead']) part[key] += take.start - about.start;
    Object.assign(take, about);
  };
  const onlyHere = unsaved.has(take.id);
  become({ start, sr, length: pcm.length / sr });
  try {
    await saveTake(take, pcm);
    unsaved.delete(take.id);
  } catch (e) {
    become(was); // the old sound stays where it was
    onlyHere ? unsaved.set(take.id, old) : unsaved.delete(take.id);
    throw e;
  }
  replaceSound(take, pcm);
  listChanged();
});
onSongEnd(async () => {
  if (state.recording) return stopRecording();
  if (state.singer) return; // the next singer chooses a song
  if ((await songOver()) || !big || state.view !== 'sing') return;
  show('song'); // a group chooses the next one
  $('link').focus();
});

onParty(
  (next) => {
    show('song');
    updateButtons();
    if (next && !$('nextStart').hidden)
      $('nextStart').click(); // somebody has already put a song on the list
    else $('link').focus();
  },
  () => {
    show('sing');
    state.source.seek(0);
    state.source.pause();
    updateButtons();
  },
);

/* ---------- A TV comes or goes (tv.js): the song moves there or back, and stands still where it was ---------- */
onMove(async () => {
  const { song, view, recording } = state;
  if (song?.kind !== 'yt' || recording || view === 'edit') return updateButtons();
  const time = clock.last;
  if ((await openSong(song)) && time) {
    state.source.seek(time);
    state.source.pause();
  }
  if (view === 'song') show('song');
});

/* ---------- Big screen: large lyrics for a group, on a TV ---------- */
let big = false; // stays on while you choose the next song
function bigScreen(on) {
  big = on;
  document.body.classList.toggle('big', on);
  setText($('bigBtn'), on ? 'Leave big screen' : 'Big screen');
  updateButtons();
  focusLyrics();
  lightRoom();
  if (!on) return document.fullscreenElement && document.exitFullscreen();
  $('lines').focus(); // or the space key would press "Leave big screen"
  document.documentElement.requestFullscreen?.().catch(() => {}); // iPhones can't: there it fills the page
}
$('bigBtn').onclick = () => bigScreen(!big);
// The picture of the song lights the room, see big.css and style.css. Without one (an audio file) it has a calm light of its own
let lit;
async function lightRoom() {
  const { kind, key } = state.song || settings.get('last') || {};
  if (key === lit) return;
  lit = key;
  const picture = new Image();
  if (kind === 'yt') picture.src = `https://i.ytimg.com/vi/${key}/mqdefault.jpg`;
  await picture.decode().catch(() => {});
  if (key !== lit) return; // another song came meanwhile
  const light = picture.naturalWidth ? `url(${picture.src})` : '';
  $('room').firstElementChild.style.backgroundImage = light;
  $('scoreDlg').style.setProperty('--picture', light); // the points stand in it too
  animate($('room'), { opacity: [0, 1] }, 900, 'ease-in-out');
}
// While the song plays and nobody touches anything, the buttons hide
let touched = 0;
for (const type of ['pointermove', 'pointerdown', 'keydown', 'focusin'])
  addEventListener(type, (e) => {
    if (type === 'pointermove' && Math.abs(e.movementX) + Math.abs(e.movementY) < 3) return; // the page moved, or the table shook
    touched = now();
    document.body.classList.remove('quiet');
  });
document.addEventListener('fullscreenchange', () => {
  // Esc leaves the big screen too. Without focus another tab came to the front: then it waits here for the next song
  if (big && !document.fullscreenElement && document.hasFocus()) bigScreen(false);
  focusLyrics(); // the lines have another size now
});
// How the video and the lyrics share the big screen, see big.css. It is only restyled, so the video plays on
const layouts = ['below', 'lyrics', 'video'];
const useLayout = (name) => (document.body.dataset.layout = layouts.includes(name) ? name : layouts[0]);
useLayout(settings.get('layout'));
new ResizeObserver(() => big && focusLyrics()).observe($('lines')); // another layout, or a message took some room: the line of now stays in sight
$('layoutBtn').onclick = (e) => {
  useLayout(layouts[(layouts.indexOf(document.body.dataset.layout) + 1) % layouts.length]);
  settings.set('layout', document.body.dataset.layout);
  if (e.detail) $('lines').focus(); // a click with the mouse: the space key is for the song again
};

/* ---------- Mostly lyrics: for people who don't want to watch the video ---------- */
// The video gets as small as YouTube allows, and the lyrics get its room, see style.css. It is only restyled, so the song plays on
$('mostly').checked = settings.get('mostly', false);
$('mostly').onchange = () => {
  document.body.classList.toggle('mostly', $('mostly').checked);
  settings.set('mostly', $('mostly').checked);
  focusLyrics(); // the lines have more or less room now
};
document.body.classList.toggle('mostly', $('mostly').checked);

/* ---------- The list of recordings ---------- */
let takes = []; // newest first
// The second voice of a duet knows the first one: of several tries, the newest is heard
const partnerOf = ({ id, sungWith }) => takes.find((t) => t.id === sungWith || t.sungWith === id);
const duet = (take) => [take, partnerOf(take)].filter(Boolean).sort((a, b) => a.made - b.made);
const date = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const about = (take) => `${date(take.made)}, ${mmss(take.length)}${partnerOf(take) ? ', duet' : ''}${take.sameRoom ? ', phone' : ''}`;
function drawLibrary() {
  $('library').hidden = !takes.length;
  $('takes').replaceChildren(
    ...takes.map((take) =>
      el(
        'li',
        { className: 'take' },
        el(
          'button',
          { type: 'button', className: 'open', title: 'Listen', onclick: (e) => (wakeSound(), grow(e, () => openTake(take, true))) },
          ...card({ ...take.song, author: about(take) }),
          el('span', { className: 'wave' }, take.wave ? drawSmall(take.wave) : ''),
        ),
        menu(
          `More for ${niceTitle(take.song.title)}, ${date(take.made)}`,
          el('button', { type: 'button', className: 'text i bin', textContent: 'Delete', onclick: () => remove(take) }),
        ),
      ),
    ),
  );
  $('allTakes').hidden = takes.length <= FEW || $('takes').classList.contains('all');
  $('allTakes').textContent = `Show all ${takes.length}`;
}
const FEW = 6; // recordings that are shown at first
$('allTakes').onclick = () => {
  $('takes').classList.add('all');
  drawLibrary();
  $('takes').children[FEW].firstChild.focus();
};
// "...": it opens what isn't wanted by accident, and closes when you go on with something else
const menu = (name, ...buttons) => {
  const box = el('details', { className: 'menu' }, el('summary', { ariaLabel: name, title: 'More' }), ...buttons);
  box.addEventListener('focusout', ({ relatedTarget }) => box.contains(relatedTarget) || (box.open = false));
  return box;
};
// Recordings from before have no small wave yet. Their sound is read for it once, one after the other
async function drawOldWaves() {
  for (const take of takes.filter((t) => !t.wave)) {
    const pcm = await loadSound(take.id);
    if (!pcm?.length || !takes.includes(take)) continue;
    take.wave = smallWave(pcm);
    await saveDetails(take);
    drawLibrary();
  }
}
// The last song, large
function drawLast() {
  const last = settings.get('last');
  $('goOn').hidden = !last;
  if (!last) return;
  $('resume').replaceChildren(...card(last), el('span', { className: 'chip i', textContent: 'Sing' }));
  // The small picture is 320 wide. The large one is there for most videos, and comes over it once it is loaded
  const image = $('resume').querySelector('img');
  const large = new Image();
  large.onload = () => large.naturalWidth > 320 && image.isConnected && (image.src = large.src);
  if (image) large.src = `https://i.ytimg.com/vi/${last.key}/maxresdefault.jpg`;
  lightRoom();
  $('resume').onclick = (e) => grow(e, () => (state.song?.key === last.key ? show('sing') : openSong(last)));
}
// A few songs by the singers of the last days. They were found while you sang, so nobody is asked now
const sung = sungSongs(settings);
function drawSung() {
  const besides = [settings.get('last'), ...takes.map((take) => take.song)].filter(Boolean);
  const songs = sung.few(besides);
  $('sung').hidden = !songs.length;
  $('sung').lastElementChild.replaceChildren(
    ...songs.map(({ by, added, ...song }) =>
      el(
        'li',
        {},
        el(
          'button',
          { type: 'button', className: 'open', onclick: (e) => grow(e, () => openSong(song)) },
          ...card({ ...song, author: isBy({ title: song.title, author: '' }, by) ? '' : by }),
        ),
      ),
    ),
  );
}
// Recordings that another device of the same person sends (share.js)
onShare({
  all: () => takes,
  keep(take, pcm) {
    if (takes.some((t) => t.id === take.id)) return;
    delete take.video; // only the voice is copied
    takes.push(take);
    takes.sort((a, b) => b.made - a.made);
    const saved = saveTake(take, pcm).catch(() => toast("A recording couldn't be saved on this device."));
    drawLibrary();
    return saved;
  },
});
function listChanged() {
  if (state.view === 'edit') show(state.take ? 'edit' : 'sing');
  drawLibrary();
  updateButtons();
}
// play: it is heard at once
async function openTake(take, play) {
  if (state.song?.key !== take.song.key || onTv()) await openSong(take.song, null, null, true);
  if (state.song?.key !== take.song.key) return; // it couldn't be opened
  if (state.take !== take) selectTake(take);
  updateButtons();
  await show('edit');
  if (play && state.take === take && state.view === 'edit' && !state.source.playing()) $('listen').click();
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
    lapse: () => deleteTake(take.id),
  });
}

/* ---------- Buttons and keys ---------- */
for (const button of document.querySelectorAll('.privacy')) button.onclick = () => $('privDlg').showModal();
$('ytbBtn').onclick = () => $('ytbDlg').showModal();
if (/Mac/.test(navigator.platform)) $('ytbKeys').textContent = '⌘ Cmd';
$('ytbMark').onclick = $('ytbMark').ondragstart = (e) => {
  if (e.type === 'click') e.preventDefault();
  toast('↑ Hold it and pull it up here, into the bar of your browser ↑');
};
$('ytbMark').ondragend = (e) => {
  if (e.dataTransfer.dropEffect !== 'none') toast('↑ Now open a song on YouTube and click it up here ↑');
};
$('rec').onclick = () => (state.recording ? stopRecording() : record());
$('play').onclick = () => (state.source.playing() ? state.source.pause() : state.source.play());
$('toStart').onclick = () => {
  state.source.seek(0);
  focusLyrics();
};
function singAgain(singWith) {
  const from = Math.max(0, state.take.start);
  bigScreen(false); // nothing is recorded there
  wakeSound();
  show('sing', singWith);
  state.source.seek(from);
  state.source.pause(); // a jump starts a YouTube video that has not played yet
  if (singWith) say('Put on headphones. You hear the other voice while you sing.');
  showLine(!!singWith);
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
    document.querySelector('dialog[open]') ||
    e.target.closest(e.key === 'Escape' ? 'input' : 'input,textarea,select,button:not(#lines button),summary')
  )
    return;
  if (e.key === 'Escape' && big) return bigScreen(false);
  const space = { sing: 'play', edit: 'listen' }[state.view];
  const button = $(e.key === ' ' ? space : e.key.toLowerCase() === 'r' && state.view === 'sing' ? 'rec' : null);
  if (!button) return;
  e.preventDefault(); // also while the key is held down, or it would press the line that you clicked before
  if (!e.repeat) button.click();
});
// The browser asks before it closes the page if a recording would be lost
addEventListener('beforeunload', (e) => (state.recording || unsaved.size || fetching()) && e.preventDefault());

/* ---------- Following the song ---------- */
setInterval(() => {
  clock.poll();
  syncVoice();
}, 20);

let waitingSince = 0;
function recordingStatus() {
  const party = state.singer && partyLine();
  if (party) return party;
  if (clock.running) {
    waitingSince = 0;
    return `Recording${state.round && hasPhone() ? ' both voices' : ''}, ${mmss(recordedSeconds())}`;
  }
  waitingSince ||= now();
  if (now() - waitingSince < 6) return 'Waiting for the song to play…';
  return 'Still waiting for the song. If the video shows an ad, wait or skip it. If it is paused, press play on the video.';
}
setInterval(() => {
  const playing = !!state.song && state.source.playing();
  if (state.source !== sources.pc) keepAwake(askingForMic || state.recording || (playing && state.view === 'sing'));
  if (playing) songPlays();
  if (!state.song || state.view === 'song') return;
  const time = clock.time();
  const length = state.source.duration();
  if (!dragging) {
    setText($('now'), mmss(time));
    $('seek').max = length || 1;
    $('seek').value = time;
    $('seek').style.setProperty('--b', clamp((time / (length || 1)) * 100, 0, 100) + '%');
  }
  setText($('len'), length ? mmss(length) : '');
  setText($('play'), playing ? 'Pause' : 'Play');
  setText($('listen'), playing ? 'Pause' : 'Listen');
  document.body.classList.toggle('playing', playing);
  drawLyrics(time); // also on a phone that is the camera
  document.body.classList.toggle('quiet', big && clock.running && now() - touched > 3);
  if (state.view === 'edit') {
    drawWave(time);
    nameFiles();
  }
  if (!state.recording || state.view === 'camera') return;
  if (micStopped()) say('The microphone stopped. What you sang until now is kept: press Stop.', true);
  else say(recordingStatus());
}, 80);

/* ---------- Start ---------- */
// From the Share menu of an Android phone (manifest.webmanifest): the shared link arrives after "?"
const shared = linkedVideo([...new URLSearchParams(location.search).values()].join(' '));
if (shared) history.replaceState(null, '', location.pathname + '#song=' + shared);
setupVideo(clock, cameraSays, cameraToPc);
show('song');
updateButtons();
const started = loadTakes()
  .then(async (list) => {
    takes = list.filter((t) => !t.deleted).sort((a, b) => b.made - a.made);
    drawLibrary();
    for (const { id } of list.filter((t) => t.deleted)) deleteTake(id);
    for (const id of await unfinished()) await bringBack(id).catch(() => {}); // then its parts stay, for the next start
    sweepFiles();
  })
  .catch(() => toast("This browser window doesn't keep recordings. Download them before you close it."))
  .then(() => {
    connectAgain();
    drawSung(); // only now: it leaves out what was recorded
    drawOldWaves().catch(() => {});
    if (location.hash && !lastOpened) openAddress(); // a link that came meanwhile is open already
  });
drawLast();
$('link').focus();
