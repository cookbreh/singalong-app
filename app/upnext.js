// The songs to sing next, as the page shows them: one line beside the player, the list behind it, and a field to add a song.
// When a song is over and nobody records, the next one starts by itself.
import { $, el, niceTitle, now, say, settings, state, toast } from './base.js?v=11';
import { MOST, nextLine, nextSongs, playNext } from './next.js?v=11';
import { onSongError, OWNER_BLOCKS, YT_ERRORS } from './player.js?v=11';
import { card, findVideos, hasKey, isLink, linkedVideo, showMore } from './search.js?v=11';
import { readyText } from './duet.js?v=11';

export const list = nextSongs(settings);
const seen = (e) => e.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); // on a small screen it may be below the edge
function tell(text) {
  $('nextMsg').textContent = text;
  seen($('nextMsg'));
}

export function drawNext() {
  const songs = list.all();
  const first = songs.length ? nextLine(songs[0]) : '';
  $('nextLine').textContent = first ? 'Next: ' + first : 'Add the next song';
  $('nextStart').textContent = 'Sing next: ' + first;
  $('nextNow').hidden = $('nextStart').hidden = $('nextSongs').hidden = !songs.length;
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
function add(song) {
  if (!list.add({ ...song, by: $('nextBy').value.trim() })) {
    const songs = list.all();
    if (songs.some((s) => s.key === song.key)) return tell('This song is already on the list.');
    return tell(songs.length < MOST ? "This song couldn't be added." : 'The list is full.');
  }
  $('nextLink').value = $('nextBy').value = ''; // the song after this one is someone else's
  $('nextFound').hidden = true;
  drawNext();
  tell(`Added: ${niceTitle(song.title)}.`);
}

let asked = 0;
$('nextForm').onsubmit = async (e) => {
  e.preventDefault();
  const turn = ++asked;
  const text = $('nextLink').value.trim();
  $('nextFound').hidden = true;
  if (!text) return $('nextLink').focus();
  if (!isLink(text)) {
    if (!hasKey()) return tell('Paste the link of a YouTube video.');
    tell('Searching…');
    const songs = await findVideos(text).catch((e) => (tell(e.message), null));
    if (turn !== asked || !songs) return;
    tell(songs.length ? '' : 'YouTube found nothing. Try other words.');
    const row = ({ image, ...song }) =>
      el('li', {}, el('button', { type: 'button', onclick: () => add(song) }, ...card({ image, ...song })));
    $('nextFound').replaceChildren(...songs.slice(0, 5).map(row));
    $('nextFound').hidden = !songs.length;
    seen($('nextFound'));
    return;
  }
  const id = linkedVideo(text);
  if (!id) return tell('That is not a link to one YouTube video. Open the video on YouTube and copy its link.');
  tell('Loading…');
  const song = { kind: 'yt', key: id, title: 'YouTube video', author: '' };
  // The same question as for a song that is opened. Without an answer the song is added too, only without its title
  const page = encodeURIComponent('https://www.youtube.com/watch?v=' + id);
  const signal = AbortSignal.timeout(8000);
  const reply = await fetch('https://www.youtube.com/oembed?format=json&url=' + page, { signal }).catch(() => null);
  if (turn !== asked) return;
  if ([401, 403].includes(reply?.status)) return tell(OWNER_BLOCKS + ' Try another upload.');
  if ([400, 404].includes(reply?.status)) return tell("YouTube doesn't know this video. Check the link.");
  if (reply?.ok) {
    const { title, author_name } = await reply.json();
    Object.assign(song, { title: title || song.title, author: author_name || '' });
  }
  add(song);
};
$('nextLine').closest('details').ontoggle = (e) => {
  drawNext(); // the key for the search may be new
  $('nextMsg').textContent = '';
  if (e.target.open) seen($('next'));
};
// For other parts of the app, like a playlist: puts songs ({ kind: 'yt', key, title, author }) on the list.
// Answers how many were added. A song that is already there, or one too many (the list holds 30), is left out.
export function addSongs(songs) {
  const added = songs.filter((song) => list.add(song)).length;
  drawNext();
  return added;
}
addEventListener('storage', drawNext); // another tab changed the list
drawNext();

/* ---------- The next song starts by itself ---------- */
const WAIT = 8; // seconds in which the next song can still be stopped
const CANT_PLAY = [2, 5, 100, 101, 150].map((code) => YT_ERRORS[code]); // what YouTube says about one video, not about the connection
let open, busy;
export const onOpen = (fn) => (open = fn); // main.js opens the songs

// The answers that playNext wants
async function plays({ by, ...song }) {
  let error;
  if (await open(song, null, (e) => void (error = e))) {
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
  $('nextMsg').textContent = '';
  await playNext(list, plays, (song) => toast(`Skipped, it can't play here: ${niceTitle(song.title)}.`)).finally(() => (busy = false));
  drawNext();
}
$('nextNow').onclick = $('nextStart').onclick = singNext;

// Says that the next song comes, and starts it after a few seconds if nobody does anything else meanwhile.
// reason: why the open song can't play. Answers false if nothing comes next.
let endWait = () => {};
function wait(reason = '') {
  const { song } = state;
  const [next] = list.all();
  if (state.view !== 'sing' || state.recording || !next) return false;
  endWait(); // never two at once
  const end = now() + WAIT;
  const here = () => state.song === song && state.view === 'sing' && !state.recording;
  const watch = setInterval(() => {
    if (!here() || state.source.playing() || list.all()[0]?.key !== next.key) endWait();
    else if (now() > end) singNext();
  }, 250);
  // Record, Play, the time bar, Stop, another page, typing: every click and every typed letter keeps the next song from starting.
  // Not a look at the list
  const acted = (e) => (e.type === 'click' && e.target.closest('#next')) || endWait();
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
export const songOver = () => wait() || showMore();
onSongError((reason) => state.song && wait(reason));
