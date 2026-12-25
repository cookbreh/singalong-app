// Party mode: three rounds, one song for everybody in each of them, and points for how well it was sung (points.js).
// Nothing is recorded: the microphone is only listened to on this device, and only the points are kept.
import { $, animate, clamp, el, lessMotion, now, say, setText, settings, state } from './base.js?v=46';
import { flow, hearLoudness, ownLevel, points, ROUNDS, standing, turnOf } from './points.js?v=46';
import { newestSound, recordedSeconds } from './recorder.js?v=46';
import { lyricsNow } from './lyrics.js?v=46';
import { countWords, downloadModel, stopCounting } from './listener.js?v=46';
import { hasModel } from './model.js?v=46';
import { clock } from './player.js?v=46';

const EVENING = 12 * 60 * 60 * 1000; // a party that nobody touched for so long is over
const saved = settings.get('party', { players: [] });
const { players } = saved; // [{ name, points }]. The names stay for the next party
let on = !!saved.on && Date.now() - saved.at < EVENING;
let choose, again; // main.js opens the Song page, or the song of now once more
export const onParty = (...fns) => ([choose, again] = fns);

function changed() {
  settings.set('party', { on, at: Date.now(), players });
  const turn = on && turnOf(players);
  state.singer = turn ? turn.player.name : null; // who sings now, for the other files
  document.body.classList.toggle('party', on);
  $('askSong').textContent = turn ? `${state.singer}, what do you want to sing?` : 'What do you want to sing?';
  $('round').hidden = !turn;
  $('round').textContent = turn ? `Round ${turn.round} of ${ROUNDS}` : '';
}
function start() {
  for (const player of players) player.points = [];
  on = true;
  changed();
  choose();
}
function end() {
  on = false;
  changed();
}

/* ---------- The window: who is playing? ---------- */
function drawPlayers() {
  $('players').replaceChildren(
    ...players.map((player) =>
      el(
        'li',
        {},
        el('b', { textContent: player.name }),
        on ? el('span', { textContent: standing([player])[0].total }) : '',
        el('button', {
          type: 'button',
          className: 'text',
          textContent: 'Remove',
          ariaLabel: 'Remove ' + player.name,
          onclick: () => leaves(player),
        }),
      ),
    ),
  );
  $('partyGo').disabled = !players.length && !$('playerName').value.trim();
  setText($('partyGo'), on ? 'Go on' : 'Start');
  $('partyEnd').hidden = !on;
}
function leaves(player) {
  players.splice(players.indexOf(player), 1);
  if (!players.length) on = false;
  changed();
  drawPlayers();
  $('playerName').focus(); // the button that had the focus is gone
}
// "Ana, Max, Mia" are three
function addNames() {
  for (const text of $('playerName').value.split(/[,;\n]+/)) {
    const name = text.trim().slice(0, 20);
    if (name && !players.some((player) => player.name.toLowerCase() === name.toLowerCase())) players.push({ name, points: [] });
  }
  $('playerName').value = '';
  changed();
  drawPlayers();
}
$('partyBtn').onclick = async () => {
  drawPlayers();
  $('partyDlg').showModal();
  if (!players.length) $('playerName').focus();
  $('countWords').checked = settings.get('partyWords', true) && (await hasModel());
};
$('playerName').oninput = drawPlayers;
$('playerForm').onsubmit = (e) => {
  e.preventDefault();
  addNames();
  $('playerName').focus();
};
$('partyGo').onclick = () => {
  addNames(); // a name that is still in the field
  if (!players.length) return;
  $('partyDlg').close();
  if (!on) start();
  else if (!state.singer) win(); // everybody has sung: the last one to sing left, or the page was opened again
};
$('partyEnd').onclick = () => {
  $('partyDlg').close();
  end();
  choose();
};
$('countWords').onchange = async () => {
  settings.set('partyWords', $('countWords').checked);
  if ($('countWords').checked && !(await hasModel())) downloadModel();
};

/* ---------- One song ---------- */
// The lines with their times. If the times are only guessed, those count that you tapped or that were found by listening
const songLines = () => {
  const { lines = [], offset = 0, guessed, marks } = lyricsNow() || {};
  const known = guessed ? lines.filter((_, i) => i in marks) : lines;
  return known.length > lines.length / 2 ? known.map(({ t, text }) => ({ t: t + offset, text })) : [];
};
// Without line times nobody can say who was in time. Then it says so, and another song has to be chosen
export function canJudge() {
  if (!state.singer || songLines().length) return true;
  say("This song's lyrics have no line times, so it gives no points.", true, {
    textContent: 'Choose another song',
    onclick: () => choose(),
  });
}

const SOFT = 12; // dB below the singer's own level that are still their voice, as in points.js
let own = null; // how loud the singer is, from the few words before the song. null: not heard yet
let quiet = false; // nothing was heard for some seconds
let slots, watch, line;
// Before the song: how loud is this singer? main.js waits for the answer. False: somebody pressed Stop
let turn; // whoever pressed Stop may press Sing again at once
export async function hearSinger(mic) {
  const mine = (turn = {});
  const over = () => !state.recording || turn !== mine;
  own = null;
  quiet = false;
  slots = [];
  line = '';
  const { onSound } = mic;
  const heard = [];
  const began = now();
  mic.onSound = (piece) => {
    heard.push(piece.pcm);
    onSound(piece);
  };
  const sr = mic.ctx.sampleRate;
  const listen = () => {
    if (over()) return true;
    const last = heard.slice(-Math.ceil((10 * sr) / (heard[0]?.length || 1)));
    const pcm = new Float32Array(last.reduce((sum, part) => sum + part.length, 0));
    last.reduce((at, part) => (pcm.set(part, at), at + part.length), 0);
    const levels = hearLoudness([], { start: 0, pcm, sr });
    const level = ownLevel(levels);
    quiet = level === null && now() > began + 6;
    const loud = levels.map((v) => level !== null && v > level - SOFT);
    const voice = loud.filter(Boolean).length; // 20 are a second
    if (voice > 50 || (voice > 14 && !loud.slice(-8).includes(true))) own = level;
    return own !== null;
  };
  for (let done = false; !done; done = listen()) await new Promise((ok) => setTimeout(ok, 200));
  if (over()) return false;
  mic.onSound = onSound;
  watch = setInterval(follow, 500);
  return true;
}
const isGood = (judged) => judged.sung && judged.inTime !== false;
function follow() {
  if (!state.recording) return clearInterval(watch);
  if (!clock.running || recordedSeconds() < 1) return;
  hearLoudness(slots, newestSound(4));
  const lines = flow(slots, songLines(), own, clock.last - 0.5).lines.filter(Boolean);
  if (!lines.length) return;
  line = `${lines.filter(isGood).length} of ${lines.length} lines in time`;
  const row = lines.length - 1 - lines.findLastIndex((judged) => !isGood(judged));
  if (row > 1 && row > +$('row').textContent) animate($('row'), { transform: ['scale(1.5)', 'none'] }, 400, 'cubic-bezier(.2,.8,.2,1)');
  $('row').textContent = row;
  $('streak').hidden = row < 2;
}
// What the status says meanwhile. Nothing: the song should play, but it doesn't
export function partyLine() {
  if (own === null)
    return quiet
      ? "I can't hear you yet. Sing louder, or press Stop and look at Microphone."
      : `${state.singer}, sing a few words, as loud as in the song.`;
  return clock.running ? line || 'Here we go!' : '';
}

/* ---------- The points ---------- */
const mouth = $('scoreDlg').querySelector('svg');
const opens = (v) => mouth.style.setProperty('--open', v.toFixed(2));
// The mouth sings while the number grows
async function countUp(total) {
  if (lessMotion()) return void ($('score').textContent = total);
  const began = now();
  const LONG = 1.6;
  while ($('scoreDlg').open) {
    const part = clamp((now() - began) / LONG, 0, 1);
    $('score').textContent = Math.round(total * (1 - (1 - part) ** 3));
    opens(part < 1 ? 0.75 + 0.5 * Math.abs(Math.sin(part * 14)) : 1);
    if (part === 1) return;
    await new Promise(requestAnimationFrame);
  }
}
let places = []; // the names as they stood before
function drawStanding() {
  const all = standing(players);
  const most = Math.max(1, all[0].total);
  const row = ({ player, total, place }) =>
    el(
      'li',
      {},
      el('i', { textContent: place }),
      el('b', { textContent: player.name }),
      el('span', { textContent: total }),
      el('u', { style: `--part:${total / most}` }),
    );
  $('standing').replaceChildren(...all.map(row));
  const names = all.map(({ player }) => player.name);
  const height = $('standing').firstChild.offsetHeight;
  names.forEach((name, i) => {
    const was = places.indexOf(name);
    if (was >= 0 && was !== i)
      animate($('standing').children[i], { transform: [`translateY(${(was - i) * height}px)`, 'none'] }, 700, 'cubic-bezier(.2,.8,.2,1)');
  });
  places = names;
}
// The song is over: main.js gives the sound of the microphone, and nobody keeps it
export async function judge(sound) {
  clearInterval(watch);
  $('streak').hidden = true;
  $('row').textContent = '';
  const { player } = turnOf(players);
  const lines = songLines();
  const heard = flow(hearLoudness(slots, sound), lines, own);
  places = standing(players).map((one) => one.player.name);
  $('scoreDlg').classList.remove('won');
  setText($('scoreName'), player.name);
  $('score').textContent = '';
  $('standing').replaceChildren();
  $('scoreAgain').hidden = true;
  $('scoreNext').hidden = true;
  $('scoreDlg').showModal();
  opens(0.6);
  const counting = ({ part }) => {
    setText($('scoreWhy'), `Counting your words, ${Math.floor(part * 100)}%`);
    setText($('scoreNext'), "Don't wait");
    $('scoreNext').hidden = false;
    $('scoreNext').onclick = stopCounting;
  };
  const words = settings.get('partyWords', true) ? await countWords(sound, lines, counting).catch(() => null) : null;
  const total = points(heard, words);
  player.points.push(total);
  changed();
  const all = heard.lines.filter(Boolean);
  const sum = (key) => words.reduce((n, w) => n + w[key], 0);
  setText(
    $('scoreWhy'),
    [
      `${all.filter(isGood).length} of ${all.length} lines in time`,
      heard.row > 1 && `${heard.row} in a row`,
      words && sum('of') && `${sum('sung')} of ${sum('of')} words`,
    ]
      .filter(Boolean)
      .join(', '),
  );
  setText($('scoreMsg'), heard.music ? 'The microphone hears the music too, so these points may be too high. Turn the music down.' : '');
  $('scoreNext').hidden = $('scoreAgain').hidden = false;
  setText($('scoreAgain'), 'Sing it again');
  $('scoreAgain').onclick = () => {
    player.points.pop();
    changed();
    $('scoreDlg').close();
    again();
  };
  setText($('scoreNext'), state.singer ? 'Next: ' + state.singer : 'Who won?');
  $('scoreNext').onclick = () => (state.singer ? ($('scoreDlg').close(), choose(true)) : win());
  $('scoreNext').focus();
  await countUp(total);
  drawStanding();
}
// The last scene: the letters of the name dance, and the mouth sings
function win() {
  const all = standing(players);
  const best = all.filter(({ place }) => place === 1).map(({ player }) => player.name);
  const text = `${best.join(' and ')} ${best.length > 1 ? 'win' : 'wins'}!`;
  $('scoreName').ariaLabel = text;
  $('scoreName').replaceChildren(
    ...text
      .split(' ')
      .flatMap((word, k) => [
        k ? ' ' : '',
        el('span', { ariaHidden: true }, ...[...word].map((letter) => el('i', { textContent: letter }))),
      ]),
  );
  $('scoreName')
    .querySelectorAll('i')
    .forEach((letter, i) => letter.style.setProperty('--n', i));
  if (!$('scoreDlg').open) $('scoreDlg').showModal();
  $('scoreNext').hidden = $('scoreAgain').hidden = false;
  $('scoreDlg').classList.add('won');
  setText($('scoreWhy'), '');
  setText($('scoreMsg'), '');
  countUp(all[0].total);
  drawStanding();
  setText($('scoreNext'), 'Another party');
  $('scoreNext').onclick = () => ($('scoreDlg').close(), start());
  setText($('scoreAgain'), 'Done');
  $('scoreAgain').onclick = () => ($('scoreDlg').close(), end(), choose());
}
// Esc goes on, as the button does
$('scoreDlg').oncancel = (e) => {
  e.preventDefault();
  $('scoreNext').click();
};
changed();
