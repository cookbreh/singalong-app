// Lyrics: finds them on lrclib.net, shows them and moves them with the song.
import { $, animate, clamp, el, mmss, now, setText, settings, state, toast, until } from './base.js?v=46';
import { goTo } from './edit.js?v=46';
import { clock } from './player.js?v=46';
import { drawStrip, wantTimes } from './listener.js?v=46';
import { bestFirst, guessSong, isOfSong, parseLyrics, pickLyrics, searchesFor, spreadTimes, tapsNeeded } from './titles.js?v=46';

// { text, name, artist, offset, chosen, marks, guessed, found, lines: [{ t, text }] }
// guessed: the text has no times, so they are estimated. marks: { line: time } from your taps and from the line finder.
// found: the line finder was here. chosen: you picked it yourself.
let lyrics = null;
let currentLine = -1;
let freeScrollUntil = 0; // you scrolled by hand: don't pull the text away
let lit; // which line has its words lit up, and from when: see lightWords
let gliding = []; // the lines that are on their way: see glide
let glidAt = 0; // when they began
let glidIn; // the size of the room for the text then

// The lines of a text in which not every line has a time. verse: it begins a verse
function linesOf(text) {
  const rows = text
    .replace(/\[\D[^\]]*\]/g, '') // labels such as [Refren]
    .split('\n')
    .map((row) => ({ t: parseLyrics(row)[0]?.t, text: row.replace(/\[[^\]]*\]/g, '').trim() }));
  return rows.map((row, i) => ({ ...row, verse: !rows[i - 1]?.text })).filter((l) => l.text);
}
function guessTimes(length) {
  lyrics.songLength = length;
  spreadTimes(lyrics.lines, lyrics.marks, length).forEach((t, i) => (lyrics.lines[i].t = t));
  focusLyrics();
  showOffset();
}
export function show(found, message) {
  draw(found, message);
  wantTimes(lyrics?.guessed ? lyrics : null, guessedTimes, useTimes);
  markVerses();
}
function draw(found, message = '') {
  lyrics = found && { offset: 0, marks: {}, ...found, lines: found.lines || parseLyrics(found.text) };
  const all = found && !found.lines ? linesOf(found.text) : []; // the lines of the PC are ready, see below
  const known = Object.fromEntries(all.flatMap(({ t }, i) => (t === undefined ? [] : [[i, t]])));
  const missing = all.length - Object.keys(known).length;
  if (missing > all.length / 2) {
    lyrics.lines = all;
    lyrics.guessed = true;
    if (isRough()) addMarks(known);
  } else if (missing) {
    // Only a few lines have no time: they get one between their neighbours
    const times = spreadTimes(all, known, lyrics.lines.at(-1).t + 60);
    const added = all.map(({ text }, i) => ({ text, t: times[i] })).filter((_, i) => !(i in known));
    lyrics.lines = [...lyrics.lines, ...added].sort((a, b) => a.t - b.t);
  }
  if (found && !firstLine()) {
    lyrics.lines = [];
    message = 'This song is instrumental.';
  }
  const note = el('p');
  setText(note, message);
  const last = lyrics?.lines.findLastIndex((l) => l.text);
  $('lines').classList.toggle('moving', !!firstLine());
  document.body.classList.toggle('no-lyrics', !firstLine() && !!message && !message.endsWith('…')); // the big screen puts the video in the middle
  $('lines').replaceChildren(
    ...(firstLine()
      ? lyrics.lines.map((l, i) =>
          el('button', {
            type: 'button',
            className: l.verse ? 'verse' : !l.text && i < last ? 'rest' : '',
            textContent: l.text || '♪',
            onclick: () => tapLine(l),
          }),
        )
      : [note]),
  );
  $('lines').scrollTop = 0;
  lit = null;
  // How long most of the lines are: the big screen makes the letters as large as this allows. Chinese, Japanese and Korean ones are wide
  const lengths = lyrics?.lines.map((l) => l.text.replace(/[\u3000-\uffef]/g, 'xx').length).sort((a, b) => a - b) || [];
  $('lines').style.setProperty('--long', lengths[Math.floor(lengths.length * 0.95)] || 1);
  if (firstLine()) animate($('lines'), { opacity: [0, 1], transform: ['translateY(16px)', 'none'] }, 500, 'ease-out');
  focusLyrics();
  showOffset();
}
// Duet: the phone shows the PC's lyrics, with the same lines and times
export const lyricsNow = () => lyrics;
export function showLyricsOfPc(theirs) {
  if (theirs?.text !== lyrics?.text || !theirs) draw(theirs, 'No lyrics here yet. They appear when the computer has them.');
  lyrics = theirs;
  showOffset();
}
function tapLine(line) {
  if (state.view === 'edit') return goTo(line.t + lyrics.offset);
  if (lyrics.guessed) return markLine(lyrics.lines.indexOf(line));
  if (state.recording) return;
  state.source.seek(Math.max(0, line.t + lyrics.offset));
  freeScrollUntil = 0;
}
const LATE = 0.3; // seconds: people tap a moment after they hear the line begin
function markLine(at) {
  if (!clock.running) return toast('Play the song first. Then tap the line when it begins.');
  const mine = lyrics;
  const { marks } = lyrics;
  const { done } = tapsNeeded(lyrics);
  const time = Math.max(0, clock.time() - LATE);
  const moved = Math.abs(time - lyrics.offset - lyrics.lines[at].t);
  useMarks({ [at]: time });
  const lost = Object.keys(marks).filter((line) => !(line in lyrics.marks)).length;
  // One mark that goes away was a mistake that you correct now. If more go, or a finished text changes much, this tap may be the mistake
  if (lost > 1 || (done && moved > 5))
    toast(`This line begins at ${mmss(time)} now.`, {
      label: 'Undo',
      act() {
        if (lyrics !== mine) return;
        lyrics.marks = marks;
        useMarks({});
      },
    });
  else if (!done && tapsNeeded(lyrics).done) toast('Thank you. The lyrics follow the song now.');
}
// A dot stands before each line that waits for a tap
function markVerses() {
  const { waiting } = lyrics?.guessed ? tapsNeeded(lyrics) : { waiting: [] };
  [...$('lines').children].forEach((row, i) => row.classList.toggle('waiting', waiting.includes(i)));
  drawStrip();
}
// The line finder starts from the guessed times and brings better ones
function guessedTimes() {
  guessTimes(state.source.duration());
  return lyrics.lines.map((l) => l.t + lyrics.offset);
}
// part: the song was not heard to its end, so the times count like lines you clicked, and the line finder still has work
function useTimes(marks, whileSinging, part) {
  if (whileSinging) {
    // Rough times, only for now: they aren't kept, and the lines you tapped yourself stay
    const { marks: yours, offset } = lyrics;
    lyrics.marks = {};
    addMarks(marks);
    addMarks(Object.fromEntries(Object.entries(yours).map(([line, t]) => [line, t + offset])));
    const times = guessedTimes();
    lyrics.marks = yours;
    return times;
  }
  if (isRough()) lyrics.offset = 0;
  lyrics.found = !part;
  useMarks(marks);
}
function useMarks(marks) {
  addMarks(marks);
  guessTimes(state.source.duration());
  remember();
  markVerses();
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
  const title = lyrics?.guessed && state.view !== 'edit' ? 'Tap when this line begins' : 'Go to this line';
  if (firstLine()) for (const row of $('lines').children) row.title = title;
}
function remember() {
  const all = settings.get('lyrics', {});
  delete all[state.song.key]; // the newest goes last, the oldest of 500 goes away
  const { text, name, artist, offset, marks, found, chosen } = lyrics;
  const songs = Object.entries({ ...all, [state.song.key]: { text, name, artist, off: offset, marks, found, chosen } });
  // 500 songs need about 1 of the 5 million letters that a browser keeps. If there is no room left, fewer songs are kept
  for (let n = 500; n && !settings.set('lyrics', Object.fromEntries(songs.slice(-n)));) n >>= 1;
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
    $('lyrStart').value = firstLine() ? mmss(start) + (start % 1).toFixed(1).slice(1).replace('.0', '') : '';
  $('lyrLess').disabled = $('lyrMore').disabled = $('lyrStart').disabled = !firstLine();
}
const firstLine = () => lyrics?.lines.find((l) => l.text);
function shiftLyrics(seconds) {
  lyrics.offset = Math.round((lyrics.offset + seconds) * 10) / 10;
  remember();
  showOffset();
}

// The text stands at its new place at once, and each line comes there from where it was seen: the one to sing first, each one behind it
// a step (ms) later. All moves have one length, and the waiting is a part of it: so the browser makes them alone, also while this page
// has other work. With different delays it would ask the page for every frame
const CURVE = 'cubic-bezier(.2,.8,.2,1)';
const places = (rows) => rows.map((row) => row.getBoundingClientRect());
function glide(rows, before, first, step) {
  const { top, bottom, height } = $('lines').getBoundingClientRect();
  const all = 600 + 8 * step;
  const after = places(rows);
  const more = step ? 0 : height; // lines that the next move brings into sight
  return rows.flatMap((row, k) => {
    const as = step ? k : first; // after a jump all lines come as one, and not from further than the lyrics are high
    const by = clamp(before[as].top - after[as].top, -height, height);
    const seen = after[k].top + Math.min(by, 0) < bottom + more && after[k].bottom + Math.max(by, 0) > top - more;
    if (!seen || Math.abs(by) < 1) return [];
    const wait = Math.min(Math.max(0, by > 0 ? k - first : first - k), 8) * step;
    const translate = [`0 ${by}px`, `0 ${by}px`, '0 0', '0 0'];
    return animate(row, { translate, offset: [0, wait / all, (wait + 600) / all, 1], easing: ['linear', CURVE, 'linear'] }, all);
  });
}

export function drawLyrics(songTime) {
  const length = state.source.duration();
  if (lyrics?.guessed && length && lyrics.songLength !== length) guessTimes(length);
  const lines = lyrics?.lines || [];
  const t = songTime - (lyrics?.offset || 0);
  const i = lines.findLastIndex((l) => l.t <= t + 0.15);
  const next = lines.find((l, k) => k > i && l.text);
  const big = document.body.classList.contains('big');
  if (i !== currentLine && lines.length) {
    const box = $('lines');
    const rows = [...box.children];
    const before = places(rows); // where they are seen now, also in the middle of a glide
    for (const move of gliding) move.cancel();
    // On the big screen a break has no row: the next line is the large one already
    const row = rows[big && next && !lines[i]?.text ? lines.indexOf(next) : Math.max(0, i)];
    const grows = big && !isRough() && !row.classList.contains('on');
    const old = rows.find((other) => other.classList.contains('on'));
    rows.forEach((other, k) => {
      other.classList.toggle('past', k < i);
      other.classList.toggle('cur', k === i);
      other.classList.toggle('on', other === row);
    });
    const room = box.clientHeight;
    const above = big ? parseFloat(getComputedStyle(box).paddingTop) : room * 0.36;
    // A long line in a small room stands higher, so that all of it is seen
    if (now() > freeScrollUntil) box.scrollTop = row.offsetTop - Math.min(above, Math.max(0, room - row.offsetHeight - 20));
    const since = now() - glidAt;
    const step = Math.abs(i - currentLine) < 3 && since > 0.25 ? Math.min(40, since * 60) : 0; // 0: you jump or drag through the song
    const size = box.clientWidth + ' ' + room;
    gliding = size === glidIn ? glide(rows, before, rows.indexOf(row), step) : []; // in another room the text only stands there
    glidIn = size;
    if (grows) animate(row, { transform: ['scale(.7)', 'none'] }, 600, CURVE);
    if (grows && step && old) {
      // The line before gets pale and small again, but not slowly small if its words stand in fewer rows then
      animate(old, [{ color: '#fff' }, {}], 300);
      if (before[rows.indexOf(old)].height < old.offsetHeight * 1.6) animate(old, { transform: ['scale(1.43)', 'none'] }, 600, CURVE);
    }
    currentLine = i;
    glidAt = now();
  }
  if (!big) lit = null;
  else if (lines[i]?.text && !lyrics.guessed) lightWords($('lines').children[i], lines[i], lines[i + 1]?.t ?? Infinity, t);
  // Countdown dots before singing starts again after a long break
  const wait = next ? next.t - t : 0;
  const longBreak = next && !lyrics.guessed && (!lines[i]?.text || next.t - lines[i].t > 8);
  const dots = clock.running && longBreak && wait > 0.15 && wait < 3 ? Math.ceil(wait) : 0;
  if ($('cue').childElementCount === dots) return;
  $('cue').replaceChildren(...Array.from({ length: dots }, () => el('i')));
  // They stand above the next line. A break has a row of its own with three dots: then they take the place of those
  const rest = lines[i]?.text === '';
  const row = $('lines').children[rest ? i : lines.indexOf(next)];
  if (row) $('cue').style.setProperty('--next', row.offsetTop - $('lines').scrollTop + (rest && row.offsetHeight / 2 + 3) + 'px');
}

// Big screen: the words of a line light up one after the other, see big.css. Only the line has a time, so they share it by their letters
function lightWords(row, line, end, t) {
  const turn = [line.t, lyrics.offset, clock.epoch, clock.running].join();
  if (turn === lit) return;
  lit = turn;
  // A long break after the line doesn't make its words slow
  const letter = Math.min((end - line.t) * 0.9, 0.7 + line.text.length * 0.17) / line.text.length;
  let at = line.t - t;
  row.replaceChildren(
    ...line.text.split(' ').flatMap((text) => {
      const word = el('span', { textContent: text });
      word.dataset.word = text;
      word.style = `--for:${(text.length * letter).toFixed(2)}s;--at:${at.toFixed(2)}s;--play:${clock.running ? 'running' : 'paused'}`;
      at += (text.length + 1) * letter;
      return [word, ' '];
    }),
  );
}

/* ---------- Finding lyrics ---------- */
async function searchLyrics(params, songLength = state.source.duration()) {
  const failed = () => {
    throw Error("The lyrics website doesn't answer.");
  };
  const reply = await fetch('https://lrclib.net/api/search?' + new URLSearchParams(params), { signal: AbortSignal.timeout(10000) }).catch(
    failed,
  );
  if (reply.status === 429 || reply.status === 503) throw Error('The lyrics website is busy.');
  if (!reply.ok) throw Error(`The lyrics website answered with an error (${reply.status}).`);
  const answers = await reply.json().catch(failed);
  if (!Array.isArray(answers)) failed();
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
    .filter((x) => x.text && x.title && x.artist)
    .sort(bestFirst);
}

// Has a song lyrics that isn't open? One question only. 2: with line times, 1: without, 0: none, or no answer
export async function lyricsOf(song) {
  const found = await searchLyrics(searchesFor(song)[0], 0).catch(() => []);
  const best = pickLyrics(found, song);
  return best ? 1 + best.timed : 0;
}

// Who sings: named in the title, or else by the lyrics that were found. The channel alone may be a label, so then nobody is named
export function singer() {
  const { artist, fromChannel } = guessSong(state.song);
  return fromChannel ? lyrics?.artist || '' : artist;
}
let searched; // the search for the open song's lyrics
export const loadLyrics = (song) => (searched = findLyrics(song));
// Waits a moment for the lyrics, if only they can name the singer
export const singerKnown = () => guessSong(state.song).fromChannel && Promise.race([searched, new Promise((ok) => setTimeout(ok, 3000))]);

// No lyrics: a message, and a button for the next step
function offer(message, textContent, onclick) {
  show(null, message);
  $('lines').append(el('button', { type: 'button', className: 'cur text', textContent, onclick }));
}

const OWN = 'your own lyrics';
async function findLyrics(song) {
  let saved = settings.get('lyrics', {})[song.key];
  const yours = saved?.chosen || saved?.name === OWN;
  // Older versions could find another song's lyrics. If you moved them, they are right.
  if (saved && !yours && !saved.off && !Object.keys(saved.marks || {}).length && !isOfSong(saved, song)) saved = null;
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
    if (!best) return saved || offer('No lyrics found for this song.', 'Search or paste them', () => $('lyrBtn').click());
    if (saved && (!best.timed || !isRough())) return; // you may have tapped lines meanwhile
    choose(best);
    const { difference } = best;
    if (best.timed && Math.abs(difference) > 4)
      toast(
        `These lyrics are for a version ${Math.abs(difference)} s ${difference > 0 ? 'longer' : 'shorter'}. Use − and + below them if they don't match.`,
      );
  } catch (e) {
    if (outdated() || saved) return;
    offer(e.message, 'Try again', () => loadLyrics(song));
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
new ResizeObserver(() => (currentLine = -2)).observe($('lines')); // in another room, the line stands at another place
for (const event of ['wheel', 'touchmove']) $('lines').addEventListener(event, () => (freeScrollUntil = now() + 4), { passive: true });
$('lyrBtn').onclick = () => {
  $('lyrText').value = lyrics?.text || '';
  setText($('lyrMsg'), '');
  $('lyrList').replaceChildren();
  $('lyrDlg').showModal();
};
$('lyrForm').onsubmit = async (e) => {
  e.preventDefault();
  const q = $('lyrQ').value.trim();
  if (!q) return;
  e.submitter.disabled = true; // one search after the other
  setText($('lyrMsg'), 'Searching…');
  $('lyrList').replaceChildren();
  try {
    const found = (await searchLyrics({ q })).slice(0, 20);
    const length = state.source.duration();
    setText(
      $('lyrMsg'),
      found.length
        ? `Choose the version closest to the length of your song${length ? ` (${mmss(length)})` : ''}.`
        : 'Nothing found. Try fewer words, or paste the lyrics below.',
    );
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
    setText($('lyrMsg'), err.message + ' Try again in a minute.');
  }
  e.submitter.disabled = false;
};
$('lyrUse').onclick = () => {
  const text = $('lyrText').value.trim();
  if (text) use({ text, name: OWN });
};
function use(found) {
  choose(found, true);
  $('lyrDlg').close();
}
