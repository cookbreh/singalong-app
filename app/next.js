// The songs to sing next: a short list that is kept on this computer.
// Knows nothing about the page, so it can be tested alone (tests/next.test.js).
import { niceTitle } from './base.js?v=33';

export const MOST = 200; // as many as a playlist gives
const KEEP = 30 * 24 * 60 * 60 * 1000; // Google wants titles from YouTube to be deleted after 30 days
const text = (value, length) => (typeof value === 'string' ? value.trim().slice(0, length) : '');
// Only what a song needs. Anything else is no song: broken storage can never break the app.
export const clean = (song) =>
  song?.kind === 'yt' && /^[\w-]{11}$/.test(song.key) && text(song.title)
    ? {
        kind: 'yt',
        key: song.key,
        title: text(song.title, 200),
        author: text(song.author, 200),
        by: text(song.by, 40), // who sings
        added: +song.added || Date.now(),
      }
    : null;
export const songsIn = (store, name) =>
  [store.get(name, [])]
    .flat()
    .map(clean)
    .filter((song) => song && Date.now() - song.added < KEEP);

// store: like `settings` in base.js. It is read every time, so two open tabs share one list.
export function nextSongs(store) {
  const all = () => songsIn(store, 'next');
  const set = (songs) => store.set('next', songs);
  set(all());
  return {
    all, // the first one is next
    // Answers how many were added: not a song that is already there, and none beyond the limit
    add(...news) {
      const songs = all();
      const before = songs.length;
      for (const song of news.map(clean)) if (song && songs.length < MOST && !songs.some((s) => s.key === song.key)) songs.push(song);
      if (songs.length > before) set(songs);
      return songs.length - before;
    },
    remove: (key) => set(all().filter((s) => s.key !== key)),
  };
}

// "Ana, Đurđevdan", or only the song if nobody is named
export const nextLine = (song) => (song.by ? song.by + ', ' : '') + niceTitle(song.title);

// Opens the next song that can play. `skipped` hears of each one that can't.
// `open` answers true if the song plays, false if this video can't play, and nothing if it couldn't be told: then the song stays.
// Every song is tried once at most, so this can never loop.
export async function playNext(list, open, skipped = () => {}) {
  for (const song of list.all()) {
    const plays = await Promise.resolve(song)
      .then(open)
      .catch(() => {});
    if (plays === undefined) return;
    list.remove(song.key);
    if (plays) return song;
    skipped(song);
  }
}
