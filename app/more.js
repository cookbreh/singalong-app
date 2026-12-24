// Songs to sing after a song, without a key: YouTube has a mix for every video, and its player tells which videos are in it.
import { lyricsOf, singer } from './lyrics.js?v=11';
import { songOf, videosIn } from './playlist.js?v=11';
import { isBy, isSameSong } from './titles.js?v=11';

const TITLES = 15; // asked at once
const LYRICS = 3; // asked at once: once or twice, and up to four times if no song has any
const PATIENCE = 3000; // ms. YouTube answers within 1.5 seconds, or not at all

let mix = []; // the videos after the song it was made for, and that song itself first
const known = new Map(); // what was asked about them already: a song, or nothing if it can't play here

// The list in the song's link, or else YouTube's mix. It serves for all songs that come from it
async function mixOf({ key, list }, place) {
  for (const name of [list, 'RD' + key]) {
    const ids = (name && (await videosIn(name, place, PATIENCE).catch(() => null))) || [];
    const at = ids.indexOf(key) + 1;
    if (ids.length > 1) return [key, ...ids.slice(at), ...ids.slice(0, at)];
  }
  return [];
}
const same = (a, b) => isSameSong(a.title, b) || isSameSong(b.title, a);

// The best ones of the next videos: first the same singer, and songs with lyrics.
// besides: songs that aren't wanted. place: where YouTube's player may be seen for a second
export async function moreSongs(song, besides, count, place) {
  const name = singer();
  if (!mix.includes(song.key)) mix = await mixOf(song, place);
  const ids = mix.filter((id) => ![song, ...besides].some((s) => s.key === id)).slice(0, TITLES);
  await Promise.all(ids.map(async (id) => known.has(id) || known.set(id, await songOf(id).catch(() => null))));
  const songs = [];
  for (const s of ids.map((id) => known.get(id))) if (s && ![song, ...besides, ...songs].some((other) => same(s, other))) songs.push(s);
  songs.sort((a, b) => isBy(b, name) - isBy(a, name));
  const good = () => songs.filter((s) => s.lyrics);
  for (let i = 0; good().length < count && i < (good().length ? 2 : 4) * LYRICS; i += LYRICS)
    await Promise.all(songs.slice(i, i + LYRICS).map(async (s) => (s.lyrics ??= await lyricsOf(s))));
  return songs.sort((a, b) => (b.lyrics || 0) - (a.lyrics || 0)).slice(0, count);
}
