// The songs behind a pasted YouTube link: one video, or all videos of a public playlist. It needs no key and no login.
import { $, el, until } from './base.js?v=37';
import { loadApi, noPlayer, OWNER_BLOCKS } from './player.js?v=37';
import { linkedList, linkedVideo, listOfVideo } from './titles.js?v=37';

const UNKNOWN = "YouTube doesn't know this video. Check the link.";
const REFUSED = { 400: UNKNOWN, 401: OWNER_BLOCKS, 403: OWNER_BLOCKS, 404: UNKNOWN };
const PRIVATE = 'This playlist is private. On YouTube, set it to Unlisted and paste the link again.';
const BLOCKED = "This playlist can't be opened here. Its songs only play on YouTube itself.";
const AT_ONCE = 50; // titles

// YouTube's short answer about a page: the title and the channel, or why it can't be shown elsewhere
const about = (page) => {
  const url = encodeURIComponent('https://www.youtube.com/' + page);
  return fetch('https://www.youtube.com/oembed?format=json&url=' + url, { signal: AbortSignal.timeout(8000) }).catch(() => null);
};
export async function songOf(id) {
  const reply = await about('watch?v=' + id);
  if (REFUSED[reply?.status]) throw Error(REFUSED[reply.status]);
  // Without an answer it is a song too, only without its title
  const { title, author_name } = (reply?.ok && (await reply.json().catch(() => null))) || {};
  return { kind: 'yt', key: id, title: title || 'YouTube video', author: author_name || '' };
}

// Without a key, only YouTube's player tells which videos a list has, at most 200. So a small one is shown in `place` for a second,
// because a song may be playing in the big one. It keeps silent about the list if the video it begins with can't play here:
// then it begins with a later one. Always in a new player, because a used one still answers with the list it had before.
// One list after the other, so there is never more than one small player. outdated: tells if nobody waits for this list any more.
let last = Promise.resolve();
export function videosIn(list, place, outdated, patience = 8000) {
  const videos = last.then(() => read(list, place, outdated, patience));
  last = videos.catch(() => {});
  return videos;
}
async function read(list, place, outdated, patience) {
  if (outdated()) throw noPlayer();
  await loadApi();
  const box = el('div', { className: 'lister' });
  const gone = () => !box.isConnected || outdated();
  // The page may have changed during the wait: then the player goes where it can be seen
  for (const at of [place, $('controls'), $('loadForm')]) if (!box.offsetWidth) at.append(box);
  box.scrollIntoView({ block: 'nearest' });
  let silent = 0;
  try {
    for (const index of [0, 1, 2, 4, 8, 16]) {
      if (gone()) throw noPlayer();
      let refused = false;
      box.replaceChildren(el('div'));
      const player = new window.YT.Player(box.firstChild, {
        width: '100%',
        height: '100%',
        playerVars: { listType: 'playlist', list, index },
        events: { onError: () => (refused = true) },
      });
      const videos = () => player.getPlaylist?.() || [];
      await until(() => refused || videos().length || gone(), patience);
      const ids = new Set(videos());
      player.destroy();
      if (ids.size) return [...ids];
      silent += !refused;
      if (silent > 1) throw noPlayer();
    }
  } finally {
    box.remove();
  }
  throw Error((await about('playlist?list=' + list))?.ok ? BLOCKED : PRIVATE);
}

// refused: how many videos of a playlist were left out because they can't play here
export async function linkedSongs(text, place, outdated) {
  const video = linkedVideo(text);
  // list: what may be sung after it, see more.js
  if (video) return { songs: [{ ...(await songOf(video)), list: listOfVideo(text) }], refused: 0 };
  const ids = await videosIn(linkedList(text), place, outdated);
  const songs = [];
  for (let i = 0; i < ids.length; i += AT_ONCE)
    songs.push(...(await Promise.all(ids.slice(i, i + AT_ONCE).map((id) => songOf(id).catch(() => null)))).filter(Boolean));
  if (!songs.length) throw Error(BLOCKED);
  return { songs, refused: ids.length - songs.length };
}
