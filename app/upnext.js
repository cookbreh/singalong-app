// The songs to sing next, as the page shows them: one line beside the player, the list behind it, and a field to add a song.
// When a song is over and nobody records, the next one starts by itself. If the list is empty, YouTube's mix has more songs.
import { $, el, niceTitle, now, say, seen, setText, settings, state, toast } from './base.js?v=15';
import { MOST, nextLine, nextSongs, playNext } from './next.js?v=15';
import { isListening } from './listener.js?v=15';
import { singer } from './lyrics.js?v=15';
import { moreSongs } from './more.js?v=15';
import { OWNER_BLOCKS, YT_ERRORS } from './player.js?v=15';
import { linkedSongs } from './playlist.js?v=15';
import { card, findVideos, hasKey, isLink } from './search.js?v=15';
import { isBy, linkedList, linkedVideo } from './titles.js?v=15';
import { readyText } from './duet.js?v=15';

export const list = nextSongs(settings);
// What the app offers while the list is empty. It is forgotten when the page closes
let offered;
const offers = nextSongs({ get: () => offered, set: (_, songs) => (offered = songs) });
export const nextList = () => (list.all().length ? list : offers);
const coming = () => nextList().all()[0];
function tell(text) {
  setText($('nextMsg'), text);
  seen($('nextMsg'));
}

export function drawNext() {
  const songs = list.all();
  const next = coming();
  const first = next ? nextLine(next) : '';
  $('nextLine').textContent = first ? 'Next: ' + first : 'Add the next song';
  $('nextStart').textContent = 'Sing next: ' + first;
  $('nextNow').hidden = !next;
  $('nextStart').hidden = $('nextSongs').hidden = !songs.length;
  $('nextLink').placeholder = hasKey() ? 'Search a song on YouTube' : 'Paste a YouTube link';
  $('nextSongs').replaceChildren(
    ...songs.map((song) =>
      el(
        'li',
        {},
        el('span', { textContent: nextLine(song) }),
        el('button', {
          type: 'button',
          className: 'text',
          textContent: 'Remove',
          ariaLabel: 'Remove ' + niceTitle(song.title),
          onclick: () => remove(song),
        }),
      ),
    ),
  );
}
function remove(song) {
  list.remove(song.key);
  drawNext();
  tell('');
  $('nextLine').parentNode.focus(); // the button that had the focus is gone
}
function add(song, by) {
  if (list.add({ ...song, by })) {
    drawNext();
    return { said: `Added: ${niceTitle(song.title)}.`, added: true };
  }
  const songs = list.all();
  if (songs.some((s) => s.key === song.key)) return { said: 'This song is already on the list.' };
  return { said: songs.length < MOST ? "This song couldn't be added." : 'The list is full.' };
}

// What somebody typed into the field, here or on the phone of a duet: the song of a link is added, other words are searched.
// Answers { said, added, found }, see showAnswer. outdated: tells if something else was asked meanwhile.
// place: where YouTube's player may be seen for a second, see playlist.js
export async function askFor(text, by, outdated, place) {
  if (!isLink(text)) {
    if (!hasKey()) return { said: 'Paste the link of a YouTube video.' };
    const found = await findVideos(text).catch((e) => e);
    if (found instanceof Error) return { said: found.message };
    return { said: found.length ? '' : 'YouTube found nothing. Try other words.', found: found.slice(0, 5) };
  }
  if (!linkedVideo(text) && !linkedList(text))
    return { said: 'That is not a link to a YouTube video or playlist. Open it on YouTube and copy its link.' };
  try {
    const { songs, refused } = await linkedSongs(text, place);
    if (outdated()) return {};
    return linkedVideo(text) ? add(songs[0], by) : { said: addAll(songs, refused), added: true };
  } catch (e) {
    return { said: e.message === OWNER_BLOCKS ? OWNER_BLOCKS + ' Try another upload.' : e.message };
  }
}
// said: a message, added: a song is on the list now, found: songs to choose from, pick: what a click on one does
export function showAnswer({ said, added, found = [] }, pick) {
  if (added) $('nextLink').value = '';
  const row = (song) => el('li', {}, el('button', { type: 'button', onclick: () => pick(song) }, ...card(song)));
  $('nextFound').replaceChildren(...found.map(row));
  $('nextFound').hidden = !found.length;
  tell(said);
  if (found.length) seen($('nextFound'));
}

let asked = 0;
$('nextForm').onsubmit = async (e) => {
  e.preventDefault();
  const turn = ++asked;
  const outdated = () => turn !== asked;
  const text = $('nextLink').value.trim();
  const by = () => $('nextBy').value.trim();
  const show = (answer) => {
    if (answer.added) $('nextBy').value = ''; // the song after this one is someone else's
    showAnswer(answer, (song) => show(add(song, by())));
  };
  $('nextFound').hidden = true;
  if (!text) return $('nextLink').focus();
  tell(isLink(text) ? 'Loading…' : 'Searching…');
  const answer = await askFor(text, by(), outdated, $('nextForm'));
  if (!outdated()) show(answer);
};
$('nextLine').closest('details').ontoggle = (e) => {
  drawNext(); // the key for the search may be new
  setText($('nextMsg'), '');
  if (e.target.open) seen($('next'));
};
// For other parts of the app, like a playlist: puts songs ({ kind: 'yt', key, title, author }) on the list.
// Answers how many were added. A song that is already there, or one too many (the list holds 200), is left out.
export function addSongs(songs) {
  const added = list.add(...songs);
  drawNext();
  return added;
}
// A playlist. Says what became of it: "24 songs added. 3 can't play outside YouTube."
export function addAll(songs, refused) {
  const added = addSongs(songs);
  const full = list.all().length >= MOST;
  return [
    added === 1 ? '1 song added.' : `${added} songs added.`,
    refused && `${refused} can't play outside YouTube.`,
    added < songs.length && (full ? 'The list is full.' : `On the list already: ${songs.length - added}.`),
  ]
    .filter(Boolean)
    .join(' ');
}
addEventListener('storage', drawNext); // another tab changed the list
drawNext();

/* ---------- The next song starts by itself ---------- */
const WAIT = 15; // seconds in which the next song can still be stopped
const ALONE = 5; // so many offered songs start in a row if nobody touches anything: they may have left the room
const CANT_PLAY = [2, 5, 100, 101, 150].map((code) => YT_ERRORS[code]); // what YouTube says about one video, not about the connection
let open, busy;
export const onOpen = (fn) => (open = fn); // main.js opens the songs

const plain = ({ by, added, ...song }) => song;

// The answers that playNext wants
async function plays(song) {
  let error;
  if (await open(plain(song), null, (e) => void (error = e))) {
    if (state.view === 'sing') state.source.play();
    return true;
  }
  if (!error) return; // another song was chosen meanwhile: this one stays on the list
  say(error.message, true); // the Song page is open now
  if (CANT_PLAY.includes(error.message)) return false;
}
async function singNext() {
  endWait();
  if (busy || state.recording) return;
  busy = true;
  setText($('nextMsg'), '');
  await playNext(nextList(), plays, (song) => toast(`Skipped, it can't play here: ${niceTitle(song.title)}.`)).finally(
    () => (busy = false),
  );
  drawNext();
}
$('nextNow').onclick = $('nextStart').onclick = singNext;

// Says that the next song comes, and starts it after a few seconds if nobody does anything else meanwhile.
// reason: why the open song can't play. Answers false if nothing comes next.
let endWait = () => {};
export function nextComes(reason = '') {
  const { song } = state;
  const next = coming();
  if (state.view !== 'sing' || state.recording || !next) return false;
  endWait(); // never two at once
  const end = now() + WAIT;
  const here = () => state.song === song && state.view === 'sing' && !state.recording;
  const watch = setInterval(() => {
    if (!here() || state.source.playing()) endWait();
    else if (coming()?.key !== next.key)
      nextComes(reason) || endWait(); // somebody changed the list
    else if (now() > end && !isListening()) {
      if (!list.all().length) alone++;
      singNext();
    }
  }, 250);
  // Record, Play, the time bar, Stop, another page, typing: every click and every typed letter keeps the next song from starting.
  // Not a look at the list, and not another layout of the big screen
  const acted = (e) => (e.type === 'click' && e.target.closest('#next,#layoutBtn')) || endWait();
  for (const type of ['click', 'input']) addEventListener(type, acted, true);
  endWait = () => {
    clearInterval(watch);
    for (const type of ['click', 'input']) removeEventListener(type, acted, true);
    endWait = () => {};
    if (here()) say(reason || readyText(), !!reason); // else the status already says something newer
  };
  const stop = { textContent: 'Stop', onclick: () => $('nextNow').focus() }; // its own button is gone after the click
  say(`${reason} The next song starts in a few seconds.`.trim(), false, stop);
  return true;
}

/* ---------- More songs, if the list is empty ---------- */
const opened = []; // not offered again
let touched = 0; // when somebody last clicked or typed anything
let alone = 0; // offered songs that started by themselves since then
for (const type of ['click', 'input', 'keydown']) addEventListener(type, () => ((touched = now()), (alone = 0)), true);

// main.js opens a song. What was offered stays only if this song was among it
export function songOpens(song) {
  $('more').hidden = true;
  if (!offers.all().some(({ key }) => key === song.key)) offered = [];
  offers.remove(song.key);
  opened.push(song);
  drawNext();
}

// A song is over: says what comes next. If the list is empty, it offers three songs. Answers false if there is nothing to sing
let looking;
export async function songOver() {
  const { song } = state;
  if (list.all().length) return nextComes();
  if (song?.kind !== 'yt') return false;
  if (looking === song) return true;
  looking = song;
  const since = now();
  const name = singer();
  setText($('moreTitle'), 'Looking for more songs…');
  $('moreSongs').replaceChildren();
  $('more').hidden = false;
  const songs = await moreSongs(song, [...opened, ...offers.all()], 3 - offers.all().length, $('more'));
  looking = null;
  if (state.song !== song) return true; // somebody chose another one meanwhile
  offers.add(...songs);
  drawNext();
  const three = offers.all();
  $('more').hidden = !three.length;
  if (!three.length) return false;
  setText($('moreTitle'), three.every((s) => isBy(s, name)) ? 'More from ' + name : 'More like this');
  $('moreSongs').replaceChildren(
    ...three.map((s) =>
      el(
        'li',
        {},
        el(
          'button',
          { type: 'button', onclick: () => open(plain(s)) },
          ...card({ ...s, image: `https://i.ytimg.com/vi/${s.key}/mqdefault.jpg` }),
        ),
      ),
    ),
  );
  if (touched < since && alone < ALONE) nextComes();
  seen($('more'));
  return true;
}
