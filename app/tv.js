// The song on a TV. This device chooses the songs, finds the lyrics and records, as always. Only the player is another one: the page
// tv.html on the TV (tv-page.js) is used like YouTube's player here (player.js). So the rest of the app doesn't need to know about it.
// "Only lyrics" is the other way round: the song plays here, and the TV follows.
import { $, median, niceTitle, now, say, setText, settings, state, toast } from './base.js?v=43';
import { clock, hearPc, mayWorkSoon, noPlayer, pcAhead, songEnds, songFails, sources, YT_ERRORS } from './player.js?v=43';
import { lyricsNow } from './lyrics.js?v=43';
import { nextLine } from './next.js?v=43';
import { nextList } from './upnext.js?v=43';
import { readyText } from './duet.js?v=43';
import { openLink } from './link.js?v=43';

const LOST = 'No connection to the TV. Trying again…';
let link = null; // { say, slow, close }
let connected = false;
let silence = 0; // quarter seconds without a word from the TV. A phone that sleeps doesn't count them
const tell = (what) => link && (link.say(what) || toast(LOST));
const sayReady = () => onTv() && state.view === 'sing' && say(readyText());

/* ---------- The TV as a player ---------- */
let news = {}; // what it said last about the song
let playing = null; // the song that is there: { key, title, turn }. The turn tells it from the same song, opened once more
let opening = null; // { ok, no }, until its video is there
sources.tv = {
  ...sources.pc,
  load(song) {
    playing = { key: song.key, title: niceTitle(song.title), turn: now() };
    follow({});
    return new Promise((ok, no) => {
      opening = { ok, no };
      setTimeout(no, 60000, mayWorkSoon("The TV doesn't answer."));
    });
  },
  play: () => tell({ act: 'play' }),
  pause: () => tell({ act: 'pause' }),
  seek: (t) => tell({ seek: t }),
  playing: () => !!news.plays, // also during an ad
  rests: () => !news.plays,
  ready: () =>
    news.waits ? "Press OK on the TV's remote." : !state.singer && 'The TV plays this song. To record, press TV and choose "Only lyrics".',
};
export const onTv = () => state.source === sources.tv;
// What plays a song. here: this device, although there is a TV
export const playerOf = ({ kind }, here) => sources[kind === 'yt' && connected && !here && !$('tvWords').checked ? 'tv' : kind];
let move; // main.js opens the song of now once more, on the TV or here
export const onMove = (fn) => (move = fn);

// What it says about the song before counts only for its clock
function follow({ asked, at, turn, ...said }) {
  const { waits } = news;
  news = playing && turn === playing.turn ? said : {};
  hearPc({ asked, at, running: false, stands: 0, length: 0, ...news });
  if (news.waits !== waits) sayReady();
}
function hear({ ended, failed, ...said }) {
  if (ended && onTv() && ended === playing.turn) songEnds();
  if (failed && onTv()) videoFails(failed);
  if (!('at' in said)) return;
  silence = 0;
  pageThere = said.page;
  follow(said);
  if (!connected) use(true);
  if (!onTv()) return;
  if (said.turn === playing.turn) {
    opening?.ok();
    opening = null;
  } else if (!opening) move(); // the TV's page began anew
}
// Some TVs can't play YouTube's videos, or not for long. That isn't the fault of this video
function videoFails(code) {
  const was = opening;
  opening = null;
  if (code !== 5 && code !== 'noPlayer') {
    const e = Error(YT_ERRORS[code] || `YouTube reported a problem (${code}).`);
    return was ? was.no(e) : songFails(e);
  }
  $('tvWords').checked = true; // until the next time it connects
  if (was) return was.no(mayWorkSoon("YouTube's player doesn't start on this TV. Now the song plays here, and the TV shows the lyrics."));
  toast("YouTube's player stopped on this TV. Press Play: now the song plays here, and the TV shows the lyrics.");
  move();
}

/* ---------- What the TV shows ---------- */
let page = 0; // goes up with every change
let pageThere; // the one it has
let sent, sentAt, asked, moves;
setInterval(() => {
  if (!link) return;
  const { song } = state;
  const here = !onTv() && song;
  const { epoch, running, offsets, last } = clock;
  // Here plays the song: `ahead` is its time minus the TV's clock
  const theirs = here ? { running, ahead: median(offsets) - pcAhead(), stands: last } : null;
  const often = !link.slow() || moves !== (moves = [epoch, running].join());
  if ((often || now() - asked > 5) && link.say({ asked: now(), theirs })) asked = now();
  if (!connected) return;
  if (++silence > 240) {
    toast('The TV is gone. The songs play here again.');
    return leave();
  }
  const lyrics = song && lyricsNow();
  const next = nextList().all()[0];
  const show = JSON.stringify({
    song: here ? { key: song.key, title: niceTitle(song.title) } : onTv() ? playing : null,
    lines: lyrics?.lines[0]?.t >= 0 ? lyrics.lines.map(({ t, text }) => [t + lyrics.offset, text]) : [], // not before they have times
    next: next ? 'Next: ' + nextLine(next) : '',
    mostly: $('mostly').checked,
  });
  if (show !== sent) page++;
  else if (page === pageThere || now() - sentAt < 4) return; // or else it got lost on the way
  if (link.say({ page, show: JSON.parse(show) })) [sent, sentAt] = [show, now()];
  else page--;
}, 250);

/* ---------- Finding each other ---------- */
const message = (text, warn = false) => {
  setText($('tvMsg'), text);
  $('tvMsg').classList.toggle('warn', warn);
};
function remember(on) {
  try {
    on ? sessionStorage.setItem('tv', on) : sessionStorage.removeItem('tv'); // so the TV stays connected if this page is loaded again
  } catch {
    /* this browser keeps nothing */
  }
}
function use(on) {
  connected = on;
  remember(on && ($('tvWords').checked ? 'words' : 'video'));
  document.body.classList.toggle('tv', on);
  markShow();
  message('');
  move();
}
function leave() {
  link?.close();
  link = sent = pageThere = null;
  $('tvWords').checked = false;
  if (connected) use(false);
}
// secret: the letters on the TV, or what both kept from the last time
async function connect(secret, noAnswer) {
  leave();
  message('Looking for the TV…');
  link = await openLink(secret, 'phone', {
    relays: true,
    onSecret: (kept) => settings.set('tv', kept),
    onState(linked, reached) {
      if (!connected) {
        if (!linked) message(noAnswer, true);
        return linked || $('tvDlg').open || leave(); // it was only tried because the TV was there before
      }
      message(linked ? '' : LOST, !linked);
      if (linked) sayReady();
      else if (onTv()) say(LOST, true, { textContent: 'Play here', onclick: leave });
    },
    onMessage: hear,
  });
}
// The letters are the ones on the TV: typed here, or from its QR code
export function joinTv(letters) {
  if (!$('tvDlg').open) $('tvDlg').showModal();
  connect('tv ' + letters.trim().toUpperCase(), "The TV doesn't answer. Does it still show these letters? They change after ten minutes.");
}
$('tvForm').onsubmit = (e) => {
  e.preventDefault();
  if ($('tvCode').value.trim()) joinTv($('tvCode').value);
  else $('tvCode').focus();
};
const again = () => settings.get('tv') && connect(settings.get('tv'), 'Open the page on the TV. If it shows letters, type them here.');
$('tvBtn').onclick = () => {
  $('tvDlg').showModal();
  if (!link) again();
};
$('tvDlg').onclose = () => connected || leave(); // it stops looking
$('tvGo').onclick = () => $('tvDlg').close();
$('tvEnd').onclick = () => {
  link.say({ over: true });
  setTimeout(leave, 500);
};
// What the TV shows. "Mostly lyrics" is the one on Sing. A new connection begins with the music on the TV
const markShow = () => $('tvWords').checked || ($($('mostly').checked ? 'tvMostly' : 'tvVideo').checked = true);
$('tvShow').onchange = () => {
  if (!$('tvWords').checked && $('mostly').checked !== $('tvMostly').checked) $('mostly').click();
  remember($('tvWords').checked ? 'words' : 'video');
  if (onTv() === $('tvWords').checked) move();
};
$('mostly').addEventListener('change', markShow);
try {
  const was = sessionStorage.getItem('tv');
  if (was) again();
  $('tvWords').checked = was === 'words';
} catch {
  /* see above */
}

/* ---------- Chrome and Edge on a computer know the TVs around ---------- */
// They draw tv.html here and send it to the TV as a picture with sound. Android has this call too, but no web page goes through it there
const tvs = window.PresentationRequest && !/Android/.test(navigator.userAgent) && new PresentationRequest(['tv.html']);
$('tvPick').hidden = !tvs;
$('tvChoose').onclick = async () => {
  const line = await tvs.start().catch(() => null); // the browser's window was closed, or it found no TV
  if (!line) return;
  leave();
  const mine = (link = {
    say: (what) => line.state === 'connected' && (line.send(JSON.stringify(what)), true),
    slow: () => false,
    close: () => line.terminate(),
  });
  line.onmessage = ({ data }) => hear(JSON.parse(data));
  line.onclose = line.onterminate = () => link === mine && leave();
};
