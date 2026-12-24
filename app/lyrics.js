// Lyrics: finds them on lrclib.net, shows them and moves them with the song.
import { $, el, mmss, now, settings, state, toast, until } from './base.js?v=10';
import { clock } from './player.js?v=10';
import { wantTimes } from './listener.js?v=10';
import { bestFirst, guessSong, isSameSong, parseLyrics, pickLyrics, searchesFor } from './titles.js?v=10';

// { text, name, artist, offset, chosen, marks, guessed, found, lines: [{ t, text }] }
// guessed: the text has no times, so they are estimated. marks: { line: time } from your clicks and from the line finder.
// found: the line finder was here. chosen: you picked it yourself.
let lyrics = null;
let currentLine = -1;
let freeScrollUntil = 0; // you scrolled by hand: don't pull the text away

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
async function searchLyrics(params) {
  const failed = () => {
    throw Error("The lyrics website doesn't answer. Try again in a minute.");
  };
  // The website asks every app to tell its name
  const how = { headers: { 'Lrclib-Client': 'Singalong' }, signal: AbortSignal.timeout(10000) };
  const reply = await fetch('https://lrclib.net/api/search?' + new URLSearchParams(params), how).catch(failed);
  if (reply.status === 429 || reply.status === 503) throw Error('The lyrics website is busy. Try again in a minute.');
  if (!reply.ok) throw Error(`The lyrics website answered with an error (${reply.status}).`);
  const answers = await reply.json().catch(failed);
  if (!Array.isArray(answers)) failed();
  const songLength = state.source.duration();
  return answers
    .map((x) => ({
      text: x.syncedLyrics || x.plainLyrics,
      plain: x.plainLyrics || x.syncedLyrics?.replace(/\[.*?\]/g, ''),
      timed: !!x.syncedLyrics,
      title: x.trackName,
      name: `${x.trackName} – ${x.artistName}`,
      artist: x.artistName,
      length: x.duration,
      difference: songLength ? Math.round(x.duration - songLength) : 0,
    }))
    .filter((x) => x.text)
    .sort(bestFirst);
}

// Who sings: named in the title, or else by the lyrics that were found
export function singer() {
  const { artist, fromChannel } = guessSong(state.song);
  return (fromChannel && lyrics?.artist) || artist;
}

const OWN = 'your own lyrics';
export async function loadLyrics(song) {
  let saved = settings.get('lyrics', {})[song.key];
  const yours = saved?.chosen || saved?.name === OWN;
  // Older versions could find another song's lyrics. If you moved them, they are right.
  if (saved && !yours && !saved.off && !Object.keys(saved.marks || {}).length && !isSameSong(saved.name, song)) saved = null;
  const { artist, track } = guessSong(song);
  $('lyrQ').value = `${artist} ${track}`.trim();
  if (saved) show({ ...saved, offset: saved.off });
  else show(null, 'Looking for lyrics…');
  // Saved lyrics without times are looked up again, unless they are your choice: there may be better ones now
  if (saved && (yours || !isRough())) return;
  const shown = lyrics;
  const outdated = () => state.song !== song || lyrics !== shown;

  try {
    await until(() => state.source.duration(), 3000); // the length helps to pick the right version
    const found = [];
    let best;
    for (const search of searchesFor(song)) {
      if (best || outdated()) break;
      found.push(...(await searchLyrics(search)));
      best = pickLyrics(found, song);
    }
    if (outdated()) return;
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
