// Lyrics: finds them on lrclib.net, shows them and moves them with the song.
import { $, el, mmss, now, settings, state, toast, until } from './base.js';
import { clock } from './player.js';

let lyrics = null; // { text, name, offset, lines: [{ t, text }] }, lines is empty without times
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

function show(found, message = '') {
  lyrics = found && { ...found, lines: parseLyrics(found.text) };
  const timed = !!lyrics?.lines.length;
  $('lines').classList.toggle('moving', timed);
  $('lines').replaceChildren(
    ...(timed
      ? lyrics.lines.map((l) =>
          el('button', { type: 'button', textContent: l.text || '♪', title: 'Go to this line', onclick: () => goTo(l) }),
        )
      : [el('p', { textContent: lyrics?.text || message })]),
  );
  $('lines').scrollTop = 0;
  focusLyrics();
  showOffset();
}
function goTo(line) {
  if (state.recording) return;
  state.source.seek(Math.max(0, line.t + lyrics.offset));
  freeScrollUntil = 0;
}
export function focusLyrics() {
  currentLine = -2; // draws and scrolls again, even if the line is the same
  freeScrollUntil = 0;
}
function remember() {
  const all = settings.get('lyrics', {});
  delete all[state.song.key]; // the newest goes last, the oldest of 60 goes away
  const { text, name, offset } = lyrics;
  const kept = Object.entries({ ...all, [state.song.key]: { text, name, off: offset } }).slice(-60);
  settings.set('lyrics', Object.fromEntries(kept));
}
function choose(text, name) {
  show({ text, name, offset: 0 });
  remember();
}

function showOffset() {
  const timed = !!lyrics?.lines.length;
  const o = lyrics?.offset || 0;
  $('lyrOff').textContent =
    lyrics && !timed ? 'No line times' : o ? `Lyrics ${Math.abs(o).toFixed(1)} s ${o > 0 ? 'later' : 'earlier'}` : 'Lyrics on time';
  $('lyrLess').disabled = $('lyrMore').disabled = !timed;
}
function shiftLyrics(seconds) {
  lyrics.offset = Math.round((lyrics.offset + seconds) * 10) / 10;
  remember();
  showOffset();
}

export function drawLyrics(songTime) {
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
  const longBreak = next && (!lines[i]?.text || next.t - lines[i].t > 8);
  const squares = clock.running && longBreak && wait > 0.15 && wait < 3 ? Math.ceil(wait) : 0;
  if ($('cue').childElementCount !== squares) $('cue').replaceChildren(...Array.from({ length: squares }, () => el('i')));
}

/* ---------- Finding lyrics ---------- */
// Words that YouTube titles add after the song's name. Only cut off at the end: "Video Games" stays.
const EXTRAS =
  /[\s\-–—|,]*\b(with\s+)?(official\b.*|(music|lyrics?)\s+video|lyrics?|karaoke(\s+version)?|instrumental|visuali[sz]er|hd|hq|4k|remaster(ed)?(\s+\d{4})?|\d{4}\s+remaster(ed)?)\s*$/i;
function withoutExtras(title) {
  let name =
    title
      .replace(/[([{][^)\]}]*[)\]}]/g, ' ')
      .replace(/["“”]/g, '')
      .replace(/\s+/g, ' ')
      .trim() || title;
  for (let shorter; (shorter = name.replace(EXTRAS, '').trim()) && shorter !== name;) name = shorter;
  return name;
}
export function guessSong({ title, author }) {
  const parts = withoutExtras(title)
    .split(/\s+[-–—|]\s+/)
    .map((p) => p.replace(/\s(ft|feat)\.?\s.*$/i, ''));
  const channel = author.replace(/(\s*VEVO|\s+-\s+Topic|\s+Official)$/i, '');
  return parts.length > 1 ? { artist: parts[0], track: parts[1] } : { artist: channel, track: parts[0] };
}

async function searchLyrics(params) {
  const reply = await fetch('https://lrclib.net/api/search?' + new URLSearchParams(params)).catch(() => {
    throw Error("Couldn't reach the lyrics website.");
  });
  if (reply.status === 429 || reply.status === 503) throw Error('The lyrics website is busy. Try again in a minute.');
  if (!reply.ok) throw Error(`The lyrics website answered with an error (${reply.status}).`);
  const songLength = state.source?.duration() || 0;
  const rank = (x) => (x.syncedLyrics ? 0 : 1000) + (songLength ? Math.abs(x.duration - songLength) : 0);
  return (await reply.json())
    .map((x) => ({
      text: x.syncedLyrics || x.plainLyrics,
      timed: !!x.syncedLyrics,
      name: `${x.trackName} – ${x.artistName}`,
      length: x.duration,
      rank: rank(x),
    }))
    .filter((x) => x.text)
    .sort((a, b) => a.rank - b.rank);
}

export async function loadLyrics(song) {
  const saved = settings.get('lyrics', {})[song.key];
  const { artist, track } = guessSong(song);
  $('lyrQ').value = `${artist} ${track}`.trim();
  if (saved) return show({ text: saved.text, name: saved.name, offset: saved.off });
  show(null, 'Looking for lyrics…');
  const outdated = () => state.song !== song || lyrics;
  try {
    await until(() => state.source.duration(), 3000); // the length helps to pick the right version
    let found = artist ? await searchLyrics({ track_name: track, artist_name: artist }) : [];
    if (!found.length && !outdated()) found = await searchLyrics({ q: `${artist} ${track}` });
    if (!found.length && !outdated()) found = await searchLyrics({ q: track });
    if (outdated()) return;
    if (!found.length) return show(null, 'No lyrics found. Use "Change lyrics" to search or paste them.');
    const best = found[0];
    choose(best.text, best.name);
    const difference = Math.round(best.length - state.source.duration());
    if (best.timed && state.source.duration() && Math.abs(difference) > 4)
      toast(
        `These lyrics are for a version ${Math.abs(difference)} s ${difference > 0 ? 'longer' : 'shorter'}. Use − and + below them if they don't match.`,
      );
  } catch (e) {
    if (!outdated()) show(null, e.message);
  }
}

/* ---------- Buttons ---------- */
$('lyrLess').onclick = () => shiftLyrics(-0.2);
$('lyrMore').onclick = () => shiftLyrics(0.2);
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
          { type: 'button', onclick: () => use(x.text, x.name) },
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
  if (text) use(text, 'your own lyrics');
};
function use(text, name) {
  choose(text, name);
  $('lyrDlg').close();
}
