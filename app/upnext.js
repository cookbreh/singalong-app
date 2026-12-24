// The songs to sing next, as the page shows them: one line beside the player, the list behind it, and a field to add a song.
// When a song is over and nobody records, the next one starts by itself.
import { $, el, niceTitle, say, settings, state, toast } from './base.js?v=10';
import { nextLine, nextSongs, playNext } from './next.js?v=10';
import { onSongError, OWNER_BLOCKS } from './player.js?v=10';
import { card, findVideos, hasKey, isLink, linkedVideo, showMore } from './search.js?v=10';
import { readyText } from './duet.js?v=10';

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
  $('nextNow').hidden = $('nextStart').hidden = $('nextSongs').hidden = !first;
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
  if (!list.add({ ...song, by: $('nextBy').value.trim() }))
    return tell(list.all().some((s) => s.key === song.key) ? 'This song is already on the list.' : 'The list is full.');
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
    Object.assign(song, { title, author: author_name });
  }
  add(song);
};
$('nextLine').closest('details').ontoggle = (e) => {
  drawNext(); // the key for the search may be new
  if (e.target.open) seen($('next'));
};
addEventListener('storage', drawNext); // another tab changed the list
drawNext();

/* ---------- The next song starts by itself ---------- */
const WAIT = window.nextWait ?? 8000; // ms in which "Stop" keeps the next song from starting. Tests make it shorter
let open, timer, busy;
export const onOpen = (fn) => (open = fn); // main.js opens the songs

async function plays({ by, ...song }) {
  drawNext();
  await open(song);
  if (state.song === song) state.source.play();
  return state.song === song || state.view !== 'song'; // else it couldn't be opened, and the Song page says why
}
async function singNext() {
  clearTimeout(timer);
  if (busy || state.recording) return;
  busy = true;
  await playNext(list, plays, (song) => toast(`Skipped, it can't play here: ${niceTitle(song.title)}.`));
  busy = false;
  drawNext();
}
$('nextNow').onclick = $('nextStart').onclick = singNext;

// Says what comes next and starts it after a few seconds, if nobody does anything else meanwhile.
// reason: why the open song can't play. Answers false if nothing comes next.
function wait(reason = '') {
  const { song } = state;
  const [next] = list.all();
  if (state.view !== 'sing' || state.recording || !next) return false;
  clearTimeout(timer); // never two at once
  const calm = () => say(reason || readyText(), !!reason);
  const stop = () => {
    clearTimeout(timer);
    calm();
    $('nextNow').focus(); // the button that had the focus is gone
  };
  say(`${reason} Next: ${nextLine(next)}. It starts in a few seconds.`.trim(), false, { textContent: 'Stop', onclick: stop });
  timer = setTimeout(() => {
    if (state.song !== song || state.view !== 'sing' || state.recording) return;
    state.source.playing() ? calm() : singNext(); // if someone pressed Play again, nothing starts
  }, WAIT);
  return true;
}
export const songOver = () => wait() || showMore();
onSongError((reason) => state.song && wait(reason));
