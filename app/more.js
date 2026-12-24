// Songs to sing after a song, without a key: YouTube has a mix for every video, and its player tells which videos are in it.
import { lyricsOf, singer } from './lyrics.js?v=11';
import { songOf, videosIn } from './playlist.js?v=11';
import { isBy, isSameSong } from './titles.js?v=11';

const TITLES = 15; // asked at once
const LYRICS = 3; // asked at once: once or twice, and up to four times if no song has any
const PATIENCE = 3000; // ms. YouTube answers within 1.5 seconds, or not at all

const known = new Map(); // what was asked about videos already: a song, or nothing if it can't play here
let mix = []; // videos to choose from. It serves for all songs that come from it
let from; // the list that it began with

const listOf = (name, place) => videosIn(name, place, PATIENCE).catch(() => []);
const same = (a, b) => isSameSong(a.title, b) || isSameSong(b.title, a);

// The next songs of the mix that can play here, each only once
async function songsOf(ids, besides) {
  const next = ids.filter((id) => known.get(id) !== null && !besides.some(({ key }) => key === id)).slice(0, TITLES);
  await Promise.all(next.map(async (id) => known.has(id) || known.set(id, await songOf(id).catch(() => null))));
  const songs = [];
  for (const s of next.map((id) => known.get(id))) if (s?.author && ![...besides, ...songs].some((other) => same(s, other))) songs.push(s);
  return songs;
}

// The best ones for after this song: first the same singer, and songs with lyrics.
// They come from the list in the song's link, if it has one, or else from YouTube's mix for the song.
// besides: songs that aren't wanted. place: where YouTube's player may be seen for a second
export async function moreSongs(song, besides, count, place) {
  const name = singer();
  const { key, list } = song;
  if (!mix.includes(key) || (list && list !== from)) {
    const ids = list ? await listOf(list, place) : [];
    const at = ids.indexOf(key) + 1;
    mix = [key, ...ids.slice(at), ...ids.slice(0, at)];
    from = list;
  }
  let songs = await songsOf(mix, [song, ...besides]);
  if (songs.length < count) {
    mix = [...new Set([...mix, ...(await listOf('RD' + key, place))])];
    songs = await songsOf(mix, [song, ...besides]);
  }
  songs.sort((a, b) => isBy(b, name) - isBy(a, name));
  const good = () => songs.filter((s) => s.lyrics);
  for (let i = 0; good().length < count && i < (good().length ? 2 : 4) * LYRICS; i += LYRICS)
    await Promise.all(songs.slice(i, i + LYRICS).map(async (s) => (s.lyrics ??= await lyricsOf(s))));
  return songs.sort((a, b) => (b.lyrics || 0) - (a.lyrics || 0)).slice(0, count);
}
