// The songs to sing next, as the page shows them: one line beside the player, the list behind it, and a field to add a song.
import { $, el, niceTitle, settings } from './base.js?v=10';
import { nextLine, nextSongs } from './next.js?v=10';
import { OWNER_BLOCKS } from './player.js?v=10';
import { card, findVideos, hasKey, isLink, linkedVideo } from './search.js?v=10';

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
