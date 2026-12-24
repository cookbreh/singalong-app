// Songs by the singers you sang lately, for the Song page. They were found while a song of that singer was open,
// so the page can show them without asking anyone. Knows nothing about the page, so it can be tested alone (tests/sung.test.js).
import { plainLetters } from './base.js?v=17';
import { clean, songsIn } from './next.js?v=17';
import { isBy, isSameSong } from './titles.js?v=17';

const SINGERS = 3;
const EACH = 4; // songs of one singer
const SHOWN = 4;

// store: like `settings` in base.js. One list for all singers, the newest first. `by` is the singer
export function sungSongs(store) {
  const all = () => songsIn(store, 'sung').filter((song) => song.by);
  const set = (songs) => store.set('sung', songs);
  set(all());
  return {
    all,
    // The songs that were found for a singer. Those by somebody else are left out
    keep(singer, songs) {
      const found = songs.map((song) => clean({ ...song, by: singer, added: Date.now() })).filter((song) => song && isBy(song, singer));
      if (!found.length) return;
      const old = all();
      const isHere = (song) => plainLetters(song.by) === plainLetters(found[0].by);
      const here = [...found, ...old.filter(isHere)].filter((song, i, all) => all.findIndex((s) => s.key === song.key) === i);
      const others = old.filter((song) => !isHere(song) && !here.some((s) => s.key === song.key));
      const singers = [...new Set(others.map((song) => song.by))].slice(0, SINGERS - 1);
      set([...here.slice(0, EACH).map((song) => ({ ...song, by: singer })), ...others.filter((song) => singers.includes(song.by))]);
    },
    // Up to 4 songs: one of each singer, then the second of each. besides: songs that aren't wanted, nor another upload of them
    few(besides = []) {
      const songs = all().filter((song) => !besides.some((s) => s.key === song.key || isSameSong(s.title, song)));
      const turn = (song) => songs.filter((s) => s.by === song.by).indexOf(song);
      return [...songs].sort((a, b) => turn(a) - turn(b)).slice(0, SHOWN);
    },
  };
}
