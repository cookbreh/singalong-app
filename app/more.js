// Songs to sing after a song, without a key: YouTube has a mix for every video, and its player tells which videos are in it.
import { lyricsOf, singer } from './lyrics.js?v=41';
import { songOf, videosIn } from './playlist.js?v=41';
import { findVideos, hasKey } from './search.js?v=41';
import { isBy, isSameSong } from './titles.js?v=41';

const TITLES = 15; // asked at once
const LYRICS = 3; // asked at once: once or twice, and up to four times if no song has any
const FEW = 3; // with fewer songs of the singer, a search is worth it
const PATIENCE = 3000; // ms. YouTube answers within 1.5 seconds, or not at all

const known = new Map(); // what was asked about videos already: a song, or nothing if it can't play here
let mix = []; // videos to choose from. It serves for all songs that come from it
let from; // the list that it began with

const lists = new Map(); // what YouTube answered about lists and mixes. A list that it refuses has no videos
async function listOf(name, place, outdated) {
  try {
    if (!lists.has(name)) lists.set(name, await videosIn(name, place, outdated, PATIENCE));
  } catch (e) {
    if (!e.again) lists.set(name, []); // else there was no answer: it may be asked again later
  }
  return lists.get(name) || [];
}
const same = (a, b) => isSameSong(a.title, b) || isSameSong(b.title, a);

// The next songs of the mix that can play here, each only once
async function songsOf(ids, besides) {
  const wanted = (id) => {
    if (besides.some(({ key }) => key === id)) return false;
    const s = known.get(id);
    return !known.has(id) || (s?.author && !besides.some((other) => same(s, other)));
  };
  const next = ids.filter(wanted).slice(0, TITLES);
  await Promise.all(next.map(async (id) => known.has(id) || known.set(id, await songOf(id).catch(() => null))));
  const songs = [];
  for (const s of next.map((id) => known.get(id))) if (s?.author && ![...besides, ...songs].some((other) => same(s, other))) songs.push(s);
  return songs;
}

// The best ones for after this song: first the same singer, and songs with lyrics.
// They come from the list in the song's link, if it has one, or else from YouTube's mix for the song.
// besides: songs that aren't wanted. place: where YouTube's player may be seen for a second.
// outdated: tells if nobody waits for them any more.
// pressed: somebody asks for more songs. Then all songs of the singer come before the others, a used up mix goes on with the mix of
// another song of the singer, and with a key the singer is searched if there are few: that costs one of 100 free searches a day
let last = Promise.resolve();
export function moreSongs(song, besides, count, place, pressed = false, outdated = () => false) {
  const name = singer(); // now, because another song may be open after the wait
  const songs = last.then(() => choose(song, name, besides, count, place, pressed, outdated));
  last = songs.catch(() => {}); // one after the other: they share the mix
  return songs;
}
async function choose(song, name, besides, count, place, pressed, outdated) {
  if (outdated()) return [];
  const { key, list } = song;
  const bySinger = (s) => isBy(s, name);
  const singerFirst = (a, b) => bySinger(b) - bySinger(a);
  if (!mix.includes(key) || (list && list !== from)) {
    const ids = list ? await listOf(list, place, outdated) : [];
    const at = ids.indexOf(key) + 1;
    mix = [key, ...ids.slice(at), ...ids.slice(0, at)];
    from = lists.has(list) && list;
  }
  let songs = await songsOf(mix, [song, ...besides]);
  if (songs.length < count) {
    const others = pressed ? besides.filter((s) => s.kind === 'yt' && bySinger(s)) : [];
    for (const mixOf of [song, ...others].map((s) => 'RD' + s.key)) {
      const asked = lists.has(mixOf);
      mix.push(...(await listOf(mixOf, place, outdated)));
      if (!asked) break; // one new mix is enough
    }
    mix = [...new Set(mix)];
    songs = await songsOf(mix, [song, ...besides]);
  }
  if (pressed && place.open && name && hasKey() && songs.filter(bySinger).length < FEW) {
    const found = (await findVideos(name, { signal: AbortSignal.timeout(8000) }).catch(() => [])).filter(bySinger);
    for (const { image, ...s } of found) known.has(s.key) || known.set(s.key, s);
    const ids = found.map((s) => s.key);
    songs.push(...(await songsOf(ids, [song, ...besides, ...songs])));
  }
  songs.sort(singerFirst);
  const good = () => songs.filter((s) => s.lyrics);
  for (let i = 0; good().length < count && i < (good().length ? 2 : 4) * LYRICS; i += LYRICS)
    await Promise.all(songs.slice(i, i + LYRICS).map(async (s) => (s.lyrics ??= await lyricsOf(s))));
  songs.sort((a, b) => (b.lyrics || 0) - (a.lyrics || 0));
  if (pressed) songs.sort(singerFirst);
  return songs.slice(0, count);
}
