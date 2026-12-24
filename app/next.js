// The songs to sing next: a short list that is kept on this computer.
// Knows nothing about the page, so it can be tested alone (tests/next.test.js).
import { niceTitle } from './base.js?v=10';

const MOST = 30;
const text = (value, length) => (typeof value === 'string' ? value.trim().slice(0, length) : '');
// Only what a song needs. Anything else is no song: broken storage can never break the app.
const clean = (song) =>
  song?.kind === 'yt' && /^[\w-]{11}$/.test(song.key) && typeof song.title === 'string'
    ? { kind: 'yt', key: song.key, title: text(song.title, 200), author: text(song.author, 200), by: text(song.by, 40) } // by: who sings
    : null;

// store: like `settings` in base.js. It is read every time, so two open tabs share one list.
export function nextSongs(store) {
  const all = () => [store.get('next', [])].flat().map(clean).filter(Boolean);
  const set = (songs) => store.set('next', songs);
  return {
    all, // the first one is next
    add(song) {
      const songs = all();
      song = clean(song);
      if (!song || songs.length >= MOST || songs.some((s) => s.key === song.key)) return false;
      set([...songs, song]);
      return true;
    },
    remove: (key) => set(all().filter((s) => s.key !== key)),
    take() {
      const [first, ...rest] = all();
      if (first) set(rest);
      return first;
    },
  };
}

// "Ana, Đurđevdan", or only the song if nobody is named
export const nextLine = (song) => (song.by ? song.by + ', ' : '') + niceTitle(song.title);

// Opens the next song that can play. `open` answers true if it does, `skipped` hears of each one that doesn't.
// Every try takes one song off the list, so this always ends.
export async function playNext(list, open, skipped = () => {}) {
  for (let song; (song = list.take()); skipped(song))
    if (
      await Promise.resolve(song)
        .then(open)
        .catch(() => false)
    )
      return song;
}
