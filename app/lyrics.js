// Lyrics: finds them on lrclib.net, shows them and moves them with the song.
import { $, el, inLatin, mmss, now, plainLetters, settings, state, toast, until, withoutLooseEnd } from './base.js?v=10';
import { clock } from './player.js?v=10';
import { wantTimes } from './listener.js?v=10';

// { text, name, artist, offset, chosen, marks, guessed, found, lines: [{ t, text }] }
// guessed: the text has no times, so they are estimated. marks: { line: time } from your clicks and from the line finder.
// found: the line finder was here. chosen: you picked it yourself.
let lyrics = null;
let currentLine = -1;
let freeScrollUntil = 0; // you scrolled by hand: don't pull the text away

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

// Lyrics without times: spread the lines over the song by their length, through every line with a mark.
// Songs usually begin to sing at 8% and stop at 94% of their length.
function guessTimes(length) {
  const { lines, marks } = lyrics;
  lyrics.songLength = length;
  const times = Object.values(marks);
  const start = Math.min(length * 0.08, ...times.map((t) => t / 2));
  const end = Math.max(length * 0.94, ...times.map((t) => (t + length) / 2));
  const known = Object.entries({ 0: start, [lines.length - 1]: end, ...marks });
  let sung = 0;
  const amount = lines.map(({ text }) => (sung += text.length + 12) - text.length - 12);
  for (const [k, [line, time]] of known.entries()) {
    const [nextLine, nextTime] = known[k + 1] || [line, time];
    const pace = (nextTime - time) / (amount[nextLine] - amount[line] || 1);
    for (let i = +line; i <= nextLine; i++) lines[i].t = time + (amount[i] - amount[line]) * pace;
  }
  focusLyrics();
  showOffset();
}
export function show(found, message = '') {
  lyrics = found && { offset: 0, marks: {}, ...found, lines: parseLyrics(found.text) };
  if (lyrics && !lyrics.lines.length) {
    const verses = lyrics.text.replace(/\[[^\]]*\]/g, '').split(/\n\s*\n/);
    const linesOf = (verse) =>
      verse
        .split('\n')
        .map((text) => ({ text: text.trim() }))
        .filter((l) => l.text);
    lyrics.lines = verses.flatMap((verse) => linesOf(verse).map((l, i) => ({ ...l, verse: !i })));
    lyrics.guessed = true;
  }
  const title = lyrics?.guessed ? 'Click when this line is sung' : 'Go to this line';
  $('lines').classList.toggle('moving', !!lyrics);
  $('lines').replaceChildren(
    ...(lyrics
      ? lyrics.lines.map((l) =>
          el('button', {
            type: 'button',
            className: l.verse ? 'verse' : '',
            textContent: l.text || '♪',
            title,
            onclick: () => clickLine(l),
          }),
        )
      : [el('p', { textContent: message })]),
  );
  $('lines').scrollTop = 0;
  focusLyrics();
  showOffset();
  wantTimes(lyrics?.guessed ? lyrics : null, guessedTimes, useTimes);
}
// Duet: the phone shows the PC's lyrics, with the same times
export const lyricsNow = () => lyrics;
export function showLyricsOfPc(theirs) {
  if (theirs?.text !== lyrics?.text || !theirs) show(theirs, 'No lyrics here yet. They appear when the computer has them.');
  lyrics = theirs;
  showOffset();
}
function clickLine(line) {
  if (lyrics.guessed) return markLine(lyrics.lines.indexOf(line));
  if (state.recording) return;
  state.source.seek(Math.max(0, line.t + lyrics.offset));
  freeScrollUntil = 0;
}
function markLine(at) {
  if (!clock.running) return toast('Play the song first, then click the line that is being sung.');
  useMarks({ [at]: clock.time() });
}
// The line finder starts from the guessed times and brings better ones
const songTimes = () => lyrics.lines.map((l) => l.t + lyrics.offset);
function guessedTimes() {
  guessTimes(state.source.duration());
  return songTimes();
}
function useTimes(marks, whileSinging) {
  if (whileSinging) {
    // Rough times, only for now: they aren't kept, and the lines you clicked yourself stay
    const { marks: yours, offset } = lyrics;
    lyrics.marks = {};
    addMarks(marks);
    addMarks(Object.fromEntries(Object.entries(yours).map(([line, t]) => [line, t + offset])));
    guessTimes(state.source.duration());
    lyrics.marks = yours;
    return songTimes();
  }
  if (isRough()) lyrics.offset = 0;
  lyrics.found = true;
  useMarks(marks);
}
function useMarks(marks) {
  addMarks(marks);
  guessTimes(state.source.duration());
  remember();
}
function addMarks(marks) {
  for (const [line, songTime] of Object.entries(marks)) {
    const time = songTime - lyrics.offset;
    // A newer mark wins over older ones that can't be true any more
    const others = Object.entries(lyrics.marks).filter(([i, t]) => (+i < line && t < time) || (+i > line && t > time));
    lyrics.marks = { ...Object.fromEntries(others), [line]: time };
  }
}
export function focusLyrics() {
  currentLine = -2; // draws and scrolls again, even if the line is the same
  freeScrollUntil = 0;
}
function remember() {
  const all = settings.get('lyrics', {});
  delete all[state.song.key]; // the newest goes last, the oldest of 60 goes away
  const { text, name, artist, offset, marks, found, chosen } = lyrics;
  const kept = Object.entries({ ...all, [state.song.key]: { text, name, artist, off: offset, marks, found, chosen } }).slice(-60);
  settings.set('lyrics', Object.fromEntries(kept));
}
function choose({ text, name, artist }, chosen = false) {
  show({ text, name, artist, chosen });
  remember();
}

const isRough = () => !!lyrics?.guessed && !Object.keys(lyrics.marks).length;
function showOffset() {
  $('lines').classList.toggle('rough', isRough());
  const start = Math.max(0, Math.round(((firstLine()?.t || 0) + (lyrics?.offset || 0)) * 10) / 10);
  if (document.activeElement !== $('lyrStart'))
    $('lyrStart').value = lyrics ? mmss(start) + (start % 1).toFixed(1).slice(1).replace('.0', '') : '';
  $('lyrLess').disabled = $('lyrMore').disabled = $('lyrStart').disabled = !firstLine();
}
const firstLine = () => lyrics?.lines.find((l) => l.text);
function shiftLyrics(seconds) {
  lyrics.offset = Math.round((lyrics.offset + seconds) * 10) / 10;
  remember();
  showOffset();
}

export function drawLyrics(songTime) {
  const length = state.source.duration();
  if (lyrics?.guessed && length && lyrics.songLength !== length) guessTimes(length);
  const lines = lyrics?.lines || [];
  const t = songTime - (lyrics?.offset || 0);
  const i = lines.findLastIndex((l) => l.t <= t + 0.15);
  if (i !== currentLine && lines.length) {
    currentLine = i;
    const rows = [...$('lines').children];
    rows.forEach((row, k) => {
      row.classList.toggle('past', k < i);
      row.classList.toggle('cur', k === i);
    });
    if (now() > freeScrollUntil)
      $('lines').scrollTo({ top: rows[Math.max(0, i)].offsetTop - $('lines').clientHeight * 0.36, behavior: 'smooth' });
  }
  // Countdown squares before singing starts again after a long break
  const next = lines.find((l, k) => k > i && l.text);
  const wait = next ? next.t - t : 0;
  const longBreak = next && !lyrics.guessed && (!lines[i]?.text || next.t - lines[i].t > 8);
  const squares = clock.running && longBreak && wait > 0.15 && wait < 3 ? Math.ceil(wait) : 0;
  if ($('cue').childElementCount !== squares) $('cue').replaceChildren(...Array.from({ length: squares }, () => el('i')));
}

/* ---------- Finding lyrics ---------- */
// Words that YouTube titles add after the song's name. Only cut off at the end: "Video Games" stays.
const EXTRAS =
  /[\s\-–—|,+/]*\b((with|sa?)\s+)?(official\b.*|(music|lyrics?)\s+video|(video\s+)?spot|lyrics?|tekst(om)?(\s+pj?esme)?|u[zž]ivo|karaoke(\s+(version|verzija))?|instrumental|visuali[sz]er|hd|hq|4k|remaster(ed)?(\s+\d{4})?|\d{4}\s+remaster(ed)?)\s*$/i;
function withoutExtras(title) {
  let name =
    title
      .replace(/[([{][^)\]}]*[)\]}]/g, ' ')
      .replace(/["“”]|\p{Extended_Pictographic}/gu, '')
      .replace(/\s+/g, ' ')
      .trim() || title;
  for (let shorter; (shorter = withoutLooseEnd(name.replace(EXTRAS, ''))) && shorter !== name;) name = shorter;
  return name;
}
export function guessSong({ title, author }) {
  const parts = withoutExtras(title)
    .split(/\s+[-–—|]\s+/)
    .map((p) => p.replace(/\s(ft|feat)\.?\s.*$/i, ''));
  const channel = author.replace(/(\s*VEVO|\s+-\s+Topic|\s+Official)$/i, '');
  return parts.length > 1 ? { artist: parts[0], track: parts[1] } : { artist: channel, track: parts[0], fromChannel: true };
}
// "Đorđe Balašević" and "Djordje Balasevic" are the same words
const wordsOf = (text) =>
  plainLetters(text)
    .replaceAll('dj', 'd')
    .match(/[\p{L}\d]{3,}/gu) || [];

async function searchLyrics(params) {
  const reply = await fetch('https://lrclib.net/api/search?' + new URLSearchParams(params)).catch(() => {
    throw Error("Couldn't reach the lyrics website.");
  });
  if (reply.status === 429 || reply.status === 503) throw Error('The lyrics website is busy. Try again in a minute.');
  if (!reply.ok) throw Error(`The lyrics website answered with an error (${reply.status}).`);
  const songLength = state.source.duration();
  return (await reply.json())
    .map((x) => ({
      text: x.syncedLyrics || x.plainLyrics,
      timed: !!x.syncedLyrics,
      name: `${x.trackName} – ${x.artistName}`,
      artist: x.artistName,
      length: x.duration,
      difference: songLength ? Math.round(x.duration - songLength) : 0,
    }))
    .filter((x) => x.text)
    .sort(bestFirst);
}
const bestFirst = (a, b) => b.timed - a.timed || Math.abs(a.difference) - Math.abs(b.difference);

// Who sings: named in the title, or else by the lyrics that were found
export function singer() {
  const { artist, fromChannel } = guessSong(state.song);
  return (fromChannel && lyrics?.artist) || artist;
}
// Another upload of the song that is open now?
export function isSameSong(title) {
  const words = wordsOf(title);
  const track = wordsOf(guessSong(state.song).track);
  return track.length > 0 && track.every((word) => words.includes(word));
}

const OWN = 'your own lyrics';
export async function loadLyrics(song) {
  const saved = settings.get('lyrics', {})[song.key];
  const { artist, track, fromChannel } = guessSong(song);
  const both = `${artist} ${track}`.trim();
  $('lyrQ').value = both;
  if (saved) show({ ...saved, offset: saved.off });
  else show(null, 'Looking for lyrics…');
  // Saved lyrics without times are looked up again, unless they are your choice: there may be better ones now
  if (saved && (!lyrics.guessed || saved.chosen || saved.name === OWN || !isRough())) return;
  const shown = lyrics;
  const outdated = () => state.song !== song || lyrics !== shown;

  const texts = new Set([both, track, inLatin(both), inLatin(track)]);
  for (const text of [...texts]) texts.add(text.replace(/dj/gi, 'đ')); // the website doesn't find "Đorđe" as "Djordje"
  const searches = [...(artist ? [{ track_name: track, artist_name: artist }] : []), ...[...texts].map((q) => ({ q }))];
  // Searching by words also finds other singers' songs: keep those whose singer is named in this video.
  // If the title names no singer, an equally long song will do.
  const inVideo = new Set(wordsOf(`${song.title} ${song.author}`));
  const fitting = (results) => {
    const sameSinger = results.filter((x) => wordsOf(x.artist).some((word) => inVideo.has(word)));
    return sameSinger.length || !fromChannel ? sameSinger : results.filter((x) => Math.abs(x.difference) <= 3);
  };
  try {
    await until(() => state.source.duration(), 3000); // the length helps to pick the right version
    let found = [];
    for (const search of searches) {
      if (found[0]?.timed || outdated()) break;
      const results = await searchLyrics(search);
      found = [...found, ...(search.q ? fitting(results) : results)].sort(bestFirst);
    }
    if (outdated()) return;
    const [best] = found;
    if (!best) return saved || show(null, 'No lyrics found. Use "Change lyrics" to search or paste them.');
    if (saved && !best.timed) return;
    choose(best);
    const { difference } = best;
    if (best.timed && Math.abs(difference) > 4)
      toast(
        `These lyrics are for a version ${Math.abs(difference)} s ${difference > 0 ? 'longer' : 'shorter'}. Use − and + below them if they don't match.`,
      );
  } catch (e) {
    if (!outdated() && !saved) show(null, e.message);
  }
}

/* ---------- Buttons ---------- */
$('lyrLess').onclick = () => shiftLyrics(isRough() ? -1 : -0.2);
$('lyrMore').onclick = () => shiftLyrics(isRough() ? 1 : 0.2);
// You type when the first line is sung ("10", "10.5" or "1:05"), and all lines move with it
$('lyrStart').onchange = ({ target }) => {
  target.blur();
  const [, minutes = 0, seconds] = target.value.replace(',', '.').match(/^\s*(?:(\d+):)?(\d+(?:\.\d+)?)\s*(?:s\w*)?\s*$/i) || [];
  const start = minutes * 60 + +seconds;
  if (!(start < (state.source.duration() || Infinity))) return showOffset(); // not a time in this song
  if (isRough()) useMarks({ [lyrics.lines.indexOf(firstLine())]: start });
  else shiftLyrics(start - firstLine().t - lyrics.offset);
  focusLyrics();
};
for (const event of ['wheel', 'touchmove']) $('lines').addEventListener(event, () => (freeScrollUntil = now() + 4), { passive: true });
$('lyrBtn').onclick = () => {
  $('lyrText').value = lyrics?.text || '';
  $('lyrMsg').textContent = '';
  $('lyrList').replaceChildren();
  $('lyrDlg').showModal();
};
$('lyrForm').onsubmit = async (e) => {
  e.preventDefault();
  const q = $('lyrQ').value.trim();
  if (!q) return;
  $('lyrMsg').textContent = 'Searching…';
  $('lyrList').replaceChildren();
  try {
    const found = (await searchLyrics({ q })).slice(0, 20);
    const length = state.source.duration();
    $('lyrMsg').textContent = found.length
      ? `Choose the version closest to the length of your song${length ? ` (${mmss(length)})` : ''}.`
      : 'Nothing found. Try fewer words, or paste the lyrics below.';
    $('lyrList').append(
      ...found.map((x) =>
        el(
          'button',
          { type: 'button', onclick: () => use(x) },
          x.name,
          el('small', { textContent: mmss(x.length) + (x.timed ? '' : ', no line times') }),
        ),
      ),
    );
  } catch (err) {
    $('lyrMsg').textContent = err.message;
  }
};
$('lyrUse').onclick = () => {
  const text = $('lyrText').value.trim();
  if (text) use({ text, name: OWN });
};
function use(found) {
  choose(found, true);
  $('lyrDlg').close();
}
