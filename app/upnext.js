// The songs to sing next, as the page shows them: one line beside the player, the list behind it, and a field to add a song.
// When a song is over and nobody records, the next one starts by itself. If the list is empty, YouTube's mix has more songs.
import { $, el, niceTitle, now, say, seen, setText, settings, state, toast, until } from './base.js?v=46';
import { MOST, nextLine, nextSongs, playNext } from './next.js?v=46';
import { isListening } from './listener.js?v=46';
import { singer, singerKnown } from './lyrics.js?v=46';
import { moreSongs } from './more.js?v=46';
import { OWNER_BLOCKS, YT_ERRORS } from './player.js?v=46';
import { linkedSongs } from './playlist.js?v=46';
import { card, findVideos, hasKey, isLink, picture } from './search.js?v=46';
import { sungSongs } from './sung.js?v=46';
import { isBy, linkedList, linkedVideo } from './titles.js?v=46';
import { readyText } from './duet.js?v=46';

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
  $('nextPic').replaceChildren(...(next ? [picture(next)] : []));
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
  drawPluses();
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
let asking; // what was in the field when it was last sent
export const typed = () => (asking = $('nextLink').value.trim());
// For each new text it gives the test `outdated`: was something else asked meanwhile? The song of a link still counts then: whoever
// sends two links quickly wants both. Only the same link sent again replaces it.
export function newest() {
  let last;
  return (text) => {
    const mine = (last = { text });
    return (link) => last !== mine && (!link || link === last.text);
  };
}
// Answers { said, added, found }, see showAnswer. outdated: see newest.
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
    const { songs, refused } = await linkedSongs(text, place, outdated);
    if (outdated(linkedVideo(text) && text)) return {};
    return linkedVideo(text) ? add(songs[0], by) : { said: addAll(songs, refused), added: true };
  } catch (e) {
    return { said: e.message === OWNER_BLOCKS ? OWNER_BLOCKS + ' Try another upload.' : e.message };
  }
}
// said: a message, added: a song is on the list now, found: songs to choose from, pick: what a click on one does
export function showAnswer({ said, added, found = [] }, pick) {
  if (added && $('nextLink').value.trim() === asking) $('nextLink').value = ''; // not a link that was typed meanwhile
  const row = (song) => el('li', {}, el('button', { type: 'button', onclick: () => pick(song) }, ...card(song)));
  $('nextFound').replaceChildren(...found.map(row));
  $('nextFound').hidden = !found.length;
  tell(said);
  if (found.length) seen($('nextFound'));
}

const asked = newest();
$('nextForm').onsubmit = async (e) => {
  e.preventDefault();
  const text = typed();
  const outdated = asked(text);
  const by = () => $('nextBy').value.trim();
  const show = (answer) => {
    showAnswer(answer, (song) => show(add(song, by())));
    if (answer.added && !$('nextLink').value) $('nextBy').value = ''; // the song after this one is someone else's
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
// While the songs below it are looked at, the player stays at the upper edge (style.css)
const measurePlayer = () => document.documentElement.style.setProperty('--player', $('screen').offsetHeight + 'px');
new ResizeObserver(measurePlayer).observe($('screen'));

/* ---------- The next song starts by itself ---------- */
const WAIT = 15; // seconds in which the next song can still be stopped
const ALONE = 5; // so many offered songs start in a row if nobody touches anything: they may have left the room
const CANT_PLAY = [2, 5, 100, 101, 150].map((code) => YT_ERRORS[code]); // what YouTube says about one video, not about the connection
let open, sing, busy;
export const onOpen = (...fns) => ([open, sing] = fns); // main.js opens the songs, and records them

const plain = ({ by, added, lyrics, ...song }) => song;

// The answers that playNext wants. pressed: somebody wants to sing it, so it is recorded from its first second.
// A song that comes by itself only plays: nobody may stand at the microphone
async function plays(song, pressed) {
  let error;
  if (await open(plain(song), null, (e) => void (error = e))) {
    if (state.view === 'sing' && !state.singer) pressed ? sing() : state.source.play(); // in Party mode the singer presses "Sing"
    return true;
  }
  if (!error) return; // another song was chosen meanwhile: this one stays on the list
  say(error.message, true); // the Song page is open now
  if (CANT_PLAY.includes(error.message)) return false;
}
async function singNext(pressed) {
  endWait();
  if (busy || state.recording) return;
  busy = true;
  setText($('nextMsg'), '');
  await playNext(
    nextList(),
    (song) => plays(song, pressed),
    (song) => toast(`Skipped, it can't play here: ${niceTitle(song.title)}.`),
  ).finally(() => (busy = false));
  drawNext();
}
$('nextNow').onclick = $('nextStart').onclick = () => singNext(true);

// Says that the next song comes, and starts it after a few seconds if nobody does anything else meanwhile.
// reason: why the open song can't play. Answers false if nothing comes next.
let endWait = () => {};
export function nextComes(reason = '') {
  const { song } = state;
  const next = coming();
  if (state.view !== 'sing' || state.recording || !next) return false;
  endWait(); // never two at once
  let end = now() + WAIT;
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
  // Not a look at the list, and not another layout of the big screen.
  // A plus in "More songs" begins the wait again, so there is time to choose another one
  const acted = (e) => {
    if (e.type === 'click' && e.target.closest('.plus')) end = now() + WAIT;
    else if (e.type !== 'click' || !e.target.closest('#next,#layoutBtn')) endWait();
  };
  for (const type of ['click', 'input']) addEventListener(type, acted, true);
  endWait = () => {
    clearInterval(watch);
    for (const type of ['click', 'input']) removeEventListener(type, acted, true);
    endWait = () => {};
    if (here()) say(reason || readyText(), !!reason); // else the status already says something newer
  };
  const stop = { textContent: 'Stop', onclick: () => $($('nextNow').checkVisibility() ? 'nextNow' : 'lines').focus() }; // its own button is gone after the click
  say(`${reason} The next song starts in a few seconds.`.trim(), false, stop);
  return true;
}

/* ---------- More songs: at any time, and by themselves after a song if the list is empty ---------- */
const MANY = 8;
const sung = sungSongs(settings);
const more = $('more');
const opened = []; // not offered again
let touched = 0; // when somebody last clicked or typed anything
let alone = 0; // offered songs that started by themselves since then
for (const type of ['click', 'input', 'keydown'])
  addEventListener(type, (e) => e.target.closest?.('#layoutBtn') || ((touched = now()), (alone = 0)), true); // another layout stops nothing
let found = []; // the songs in "More songs". Every opened song gets a new list
let looking; // while YouTube is asked
let byItself = false; // nobody pressed "More songs", it opened after a song

// main.js opens a song. What was offered stays only if this song was among it
export function songOpens(song) {
  const lost = more.contains(document.activeElement);
  more.hidden = true;
  if (more.open) close();
  found = [];
  looking = null;
  $('moreSongs').replaceChildren();
  if (!offers.all().some(({ key }) => key === song.key)) offered = [];
  offers.remove(song.key);
  opened.push(song);
  drawNext();
  if (lost) $('lines').focus({ preventScroll: true }); // the pressed row is gone
}
export function songPlays() {
  if (byItself) close();
}
function close() {
  more.open = byItself = false;
  if (looking) found = [...found]; // what is on its way is not wanted any more
  looking = null;
  more.querySelector('.lister')?.remove();
  // The player doesn't stay at the edge any more: it is brought back at once, before anybody sees it gone
  $('screen').scrollIntoView({ block: 'nearest' });
}
// The small player would be hidden there, or have no room. These clicks come before those in main.js, which does it for the Song page
export const stopLooking = () => looking && close();
for (const id of ['bigBtn', 'rec']) $(id).addEventListener('click', stopLooking);

const look = (count, pressed) => (looking ||= lookFor(count, pressed));
async function lookFor(count, pressed) {
  const mine = found;
  const outdated = () => mine !== found; // closed, or another song is open
  const tell = (text) => setText($('moreMsg'), text);
  // Its own sound is heard then (listener.js): no second player beside it
  if (isListening()) {
    tell('Singalong is listening to the song. More songs come after that.');
    await until(() => !isListening() || outdated(), Infinity);
    if (outdated()) return;
  }
  tell('Looking for more songs…');
  await singerKnown();
  if (outdated()) return;
  measurePlayer(); // in a low window it is smaller now
  const name = singer();
  const first = !mine.length;
  if (first) showMore(offers.all(), name);
  const missing = first ? count - mine.length : count;
  const songs = await moreSongs(state.song, [...opened, ...list.all(), ...mine], missing, more, pressed, outdated).catch(() => []);
  sung.keep(name, songs);
  if (outdated()) return;
  looking = null;
  showMore(songs, name);
  const news = first ? mine.length : songs.length;
  if (songs.length) tell(news === 1 ? '1 song found.' : `${news} songs found.`);
  else tell('No more songs from YouTube right now.');
  $('moreLoad').hidden = !songs.length;
}
// Adds rows at the end, those of the singer first
function showMore(songs, name) {
  found.push(...songs);
  for (const by of [true, false]) {
    const some = songs.filter((s) => isBy(s, name) === by);
    const title = by ? 'More from ' + name : 'More like this';
    if (!some.length) continue;
    if ($('moreSongs').lastChild?.previousSibling.textContent !== title)
      $('moreSongs').append(el('h2', { textContent: title }), el('ul', { className: 'songs' }));
    $('moreSongs').lastChild.append(...some.map(moreRow));
  }
  drawPluses();
}
const moreRow = (song) =>
  el(
    'li',
    {},
    el('button', { type: 'button', onclick: () => open(plain(song)) }, ...card(song)),
    el('button', { type: 'button', className: 'plus', value: song.key, onclick: () => plus(song) }),
  );
function plus(song) {
  const title = niceTitle(song.title);
  if (!list.all().some(({ key }) => key === song.key)) return setText($('moreMsg'), add(song).said);
  list.remove(song.key);
  drawNext();
  setText($('moreMsg'), `Removed: ${title}.`);
}
// The list may change anywhere, also in another tab. The buttons stay the same ones, so the keyboard doesn't lose its place
function drawPluses() {
  const keys = list.all().map(({ key }) => key);
  for (const button of $('moreSongs').querySelectorAll('.plus')) {
    const on = keys.includes(button.value);
    const title = button.previousSibling.querySelector('b').textContent;
    button.classList.toggle('on', on);
    button.title = button.ariaLabel = on ? `Remove ${title} from the next songs` : `Add ${title} to the next songs`;
  }
}

more.firstElementChild.onclick = (e) => {
  if (!more.open) return;
  e.preventDefault();
  close();
};
more.ontoggle = async () => {
  if (!more.open || byItself) return;
  $('moreLoad').hidden = !found.length;
  if (!looking) setText($('moreMsg'), '');
  if (!found.length) await look(MANY, true);
  if (more.open) seen(more, 'start');
};
$('moreLoad').onclick = async () => {
  if (looking) return;
  const rows = () => [...$('moreSongs').querySelectorAll('li')];
  const count = rows().length;
  await look(MANY, true);
  if (!more.open) return;
  // The keyboard goes on with the first new song
  const next = rows()[count] || rows()[count - 1];
  if (document.activeElement === $('moreLoad') || document.activeElement === document.body) next?.firstChild.focus();
  if ($('screen').getBoundingClientRect().top < -1) more.scrollIntoView({ block: 'end' }); // few came, and there is less beside the player
};

// A song is over: says what comes next. If the list is empty, it offers three songs. Answers false if there is nothing to sing
export async function songOver() {
  const { song } = state;
  if (list.all().length) return nextComes();
  if (song?.kind !== 'yt') return false;
  const since = now();
  const mine = found;
  if (!more.open) byItself = more.open = true;
  if (looking || !mine.length) await look(3, false);
  if (mine !== found) return true; // closed, or somebody chose another one meanwhile
  for (const s of found) if (offers.all().length < 3) offers.add(s);
  drawNext();
  if (!coming()) {
    if (byItself) close();
    return false;
  }
  if (touched < since && alone < ALONE) nextComes();
  if (more.open && more.offsetHeight) seen($('controls').querySelector('[data-status]'), 'start'); // it has "Stop", and the songs are below it
  return true;
}
