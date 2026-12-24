// Titles, texts and times of songs. Nothing here needs the page, so it can be tested alone (see the folder "tests").
import { inLatin, median, plainLetters, withoutLooseEnd } from './base.js?v=20';

// Reads a pasted link: a video, or a playlist. The link of a video that was opened from a playlist names both, and is one video.
export const linkedVideo = (text) => text.match(/(?:youtu\.be\/|[?&]v=|\/(?:shorts|embed|live)\/)([\w-]{11})(?![\w-])/)?.[1];
export const linkedList = (text) => (linkedVideo(text) ? undefined : listOfVideo(text));
export const listOfVideo = (text) => text.match(/youtu.*[?&]list=([\w-]+)/)?.[1];

export function parseLyrics(text) {
  const lines = [];
  let offset = 0;
  for (const raw of text.split(/\r?\n/)) {
    const shift = raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i);
    if (shift) offset = shift[1] / 1000;
    const words = raw
      .replace(/\[[^\]]*\]|<\d+:[\d.:]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    for (const [, min, sec] of raw.matchAll(/\[(\d+):(\d{1,2}(?:[.:]\d+)?)\]/g))
      lines.push({ t: Math.max(0, min * 60 + +sec.replace(':', '.') - offset), text: words });
  }
  return lines.sort((a, b) => a.t - b.t);
}

/* ---------- Line times ---------- */
// Lyrics without times: spreads the lines over the song by their length, through every line with a mark { line: time }.
// Songs usually begin to sing at 8% and stop at 94% of their length.
// Where a verse would be sung slower than usual, it isn't: the rest of the time is a break before the next verse.
export function spreadTimes(lines, marks, length) {
  const given = Object.values(marks);
  const start = Math.min(length * 0.08, ...given.map((t) => t / 2));
  const end = Math.max(length * 0.94, ...given.map((t) => (t + length) / 2));
  const known = Object.entries({ 0: start, [lines.length - 1]: end, ...marks });
  let sung = 0;
  const amount = lines.map(({ text }) => (sung += text.length + 12) - text.length - 12);
  const paceOf = ([line, time], [next, nextTime]) => (nextTime - time) / (amount[next] - amount[line] || 1);
  const marked = Object.entries(marks);
  const usual = median(marked.slice(1).map((mark, k) => paceOf(marked[k], mark))) || Infinity;
  const times = [known[0][1]];
  for (const [k, [next, nextTime]] of known.slice(1).entries()) {
    const [line, time] = known[k];
    const breaks = lines.slice(+line + 1, +next + 1).filter((l) => l.verse).length + !(next in marks);
    const pace = Math.min(paceOf(known[k], [next, nextTime]), breaks ? usual : Infinity);
    const pause = breaks && (nextTime - time - (amount[next] - amount[line]) * pace) / breaks;
    for (let i = +line, paused = 0; i <= next; i++) {
      if (i > line && lines[i].verse) paused += pause;
      times[i] = time + (amount[i] - amount[line]) * pace + paused;
    }
  }
  return times;
}

// Which lines wait for a tap: the first of each verse, and every 8th after it, so long verses and texts in one piece don't run away.
// Such a part is done when any of its lines has a time. Gives the first lines of the parts to do, and the number of all parts.
export function tapsNeeded({ lines, marks, found }) {
  let verse = 0;
  const starts = lines.flatMap((l, i) => {
    if (l.verse) verse = i;
    return (i - verse) % 8 ? [] : [i];
  });
  const marked = Object.keys(marks).map(Number);
  const waiting = found ? [] : starts.filter((from, k) => !marked.some((i) => i >= from && i < (starts[k + 1] ?? lines.length)));
  return { parts: starts.length, waiting, done: !waiting.length };
}

/* ---------- Singer and title ---------- */
// Words that YouTube titles add after the song's name. Only cut off at the end: "Video Games" stays.
const EXTRAS =
  /[\s\-–—|,+/]*\b((with|sa?)\s+)?(((\d{4}\s+)?eurovision|official|offiziell\w*|clip\s+officiel|prod(\.|uced)?\s+by)\b.*|(music|lyrics?)\s+video|video\s+spot|lyrics?|testo|tekst(om)?(\s+pj?esme)?|u[zž]ivo|karaoke(\s+(version|verzija))?|instrumental|visuali[sz]er|audio|hd|hq|4k|remaster(ed)?(\s+\d{4})?|\d{4}\s+remaster(ed)?)\s*$/i;
// "Tamo daleko - srpska pesma" names no singer, only the kind of song
const KIND =
  /\b((srps|hrvats|bosans|crnogors|dalmatins|makedons|macedonian|roms|narodn|starograds|izvorn|etno|folk|de[cč]i?j|dje[cč]j|bo[zž]i[cć]n|christmas|children)\S*\s+(folk\s+)?(pj?esm|himn|songs?\b)|sevdalink|comptine|(weihnachts|kinder|volks)lied)/i;
function withoutExtras(title, singer = '') {
  let name =
    title
      .replace(/[([{][^)\]}]*[)\]}]/g, ' ')
      .replace(/["“”]|\p{Extended_Pictographic}/gu, '')
      .replace(/\s+/g, ' ')
      .trim() || title;
  // On Drake's channel, "Drake - Karaoke" is a song: the singer alone is never the title
  const cut = () => withoutLooseEnd(name.replace(EXTRAS, ''));
  for (let shorter; (shorter = cut()) && shorter !== name && !isSame(shorter, singer);) name = shorter;
  return name;
}
// fromChannel: the title names no singer, and the channel may be a singer, a label or a fan
export function guessSong({ title, author }) {
  const channel = author.replace(/(\s*VEVO|\s+-\s+Topic|\s+Official)?\s*$/i, '');
  const parts = withoutExtras(title, channel)
    .split(/\s+[-–—|]\s+/)
    .map((p) => p.replace(/\s(ft|feat)\.?\s.*$/i, ''));
  if (parts.length > 2 && isSame(parts[0], parts[1])) parts.shift(); // "The Beatles - The Beatles - Hey Jude"
  if (parts.length < 2) return { artist: channel, track: parts[0], fromChannel: !author.endsWith(' - Topic') };
  const isSinger = !KIND.test(parts[1]) || isSame(parts[0], channel);
  return isSinger ? { artist: parts[0], track: parts[1] } : { artist: '', track: parts[0] };
}

// "Đorđe Balašević" and "Djordje Balasevic" are the same words
const wordsOf = (text) =>
  plainLetters(text)
    .replaceAll('dj', 'd')
    .replace(/['’.]/g, '')
    .match(/[\p{L}\d]+/gu) || [];
// How much of some words is also in others, from 0 to 1, counted in letters
function share(words, others) {
  const known = new Set(others);
  return words.filter((word) => known.has(word)).join('').length / (words.join('').length || 1);
}
const likeness = (words, others) => Math.min(share(words, others), share(others, words));
const isSame = (text, other) => likeness(wordsOf(text), wordsOf(other)) === 1;
// Another upload of the same song? One word may be spelled differently, as in pickLyrics
export const isSameSong = (title, song) => share(wordsOf(guessSong(song).track), wordsOf(title)) > 0.7;
// Is the singer named, in the title or as the channel?
export const isBy = ({ title, author }, singer) => share(wordsOf(singer), wordsOf(`${title} ${author}`)) > 0.7;

/* ---------- lrclib.net ---------- */
// The website finds "Đorđe" also as "Dorde", but not as "Djordje": such words are left out, or written the other way if nothing else is left.
// It has most Serbian songs in Latin letters.
const findable = (text) => {
  const latin = inLatin(text);
  return latin.replace(/\S*(dj|đ)\S*/gi, '').trim() || latin.replace(/dj|đ/gi, (dj) => (dj[1] ? 'đ' : 'dj'));
};
// What to ask for, one after the other, until something fits
export function searchesFor(song) {
  const { artist, track, fromChannel } = guessSong(song);
  const [singer] = artist.split(/\s*[&,]\s*|\s+x\s+/i); // the first of several, the website may not name them all
  const searches = (who, name) => [
    who && { track_name: name, artist_name: who },
    who && !fromChannel && { q: `${who} ${name}` },
    { q: name },
  ];
  const asWritten = searches(singer, track);
  const all = searches(findable(singer), findable(track)).flatMap((search, i) => [search, asWritten[i]]);
  if (!artist) all.push({ q: findable(withoutExtras(song.title)) }); // "Paraf - Narodna pjesma" does name a singer
  return [...new Map(all.filter(Boolean).map((search) => [JSON.stringify(search), search])).values()];
}

export const bestFirst = (a, b) => b.timed - a.timed || Math.abs(a.difference) - Math.abs(b.difference);

// The answer that is this song. The website also finds the words in the names of albums and of other songs.
export function pickLyrics(answers, song) {
  const { artist, track, fromChannel } = guessSong(song);
  const [heading, name, singer, channel] = [withoutExtras(song.title), track, artist, song.author].map(wordsOf);
  const without = (words, others) => words.filter((word) => !others.includes(word));
  const found = answers.map((x) => {
    // "Kukavica - Ceca", "Ceca Kukavica" and just "Kukavica" are the same title
    const singers = wordsOf(x.artist);
    const words = wordsOf(withoutExtras(x.title));
    const title = share(words, singers) < 1 ? without(words, singers) : words;
    return {
      ...x,
      singers,
      words: wordsOf(x.plain),
      fits: Math.max(likeness(title, name), likeness(title, without(heading, singers))),
      sameSinger: Math.max(share(singers, [...without(heading, title), ...channel]), share(singer, singers)) > 0.75,
    };
  });
  const [best] = found.filter((x) => x.sameSinger && x.fits > 0.7).sort((a, b) => b.fits - a.fits || bestFirst(a, b));
  if (best) return best;

  // Somebody else sings it, and other songs may have the same name. So see which text most singers have.
  const texts = [];
  for (const x of found.filter((x) => x.fits === 1).sort(bestFirst)) {
    const same = texts.find(([first]) => likeness(first.words, x.words) > 0.5);
    if (same) same.push(x);
    else texts.push([x]);
  }
  const by = (text, { singers }) => text.filter((x) => share(x.singers, singers));
  const singersOf = (text) => text.filter((x) => by(text, x)[0] === x).length;
  const [text, ...others] = texts.sort((a, b) => singersOf(b) - singersOf(a));
  if (!text) return null;
  const folk = !artist; // many sing a folk song, but only one a newer song of the same name
  const counts = others.map(singersOf);
  const lead = singersOf(text) - (folk ? counts[0] || 0 : counts.reduce((sum, count) => sum + count, 0));
  const letters = [...new Set(name)].join('').length;
  // No singer named: if one singer has it nearly alone, and it is about as long as this video, it is this recording
  const recording =
    lead > 0 && fromChannel && text.find((x) => Math.abs(x.difference) <= letters * 1.5 && by(text, x).length > text.length / 2);
  if (recording) return recording;
  // Another recording has other times, so only the text is right. A long name is hardly ever used for two songs.
  return lead > 0 && (letters >= 16 || (folk ? singersOf(text) : lead) > 1) ? { ...text[0], text: text[0].plain, timed: false } : null;
}

// Are saved lyrics of this song? Their name is "Title – Singer", and the singer may be another one.
export const isOfSong = ({ name, artist = '', text }, song) =>
  !!pickLyrics([{ title: name.split(' – ')[0], artist, plain: text }], { ...song, author: `${song.author} ${artist}` });
