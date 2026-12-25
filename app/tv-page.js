// The page of a TV: YouTube's player and large lyrics. It decides nothing: a phone or a computer tells it what to do (tv.js there).
// The browsers of TVs are old. So nothing here, and in the files it imports, may be newer than Chromium 68: no "?.", "??" or "||=".
// tests/tv.test.js finds them. That is why this page doesn't use player.js and lyrics.js.
import { newSecret, openLink } from './link.js?v=46';
import { qrCode } from './qr.js?v=46';

window.singalong = true; // this browser can read the file, see tv.html
const $ = (id) => document.getElementById(id);
const now = () => performance.now() / 1000;
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
let line; // to the device that tells the songs: { say, close }
const say = (message) => line && line.say(message);

/* ---------- OK on the remote ---------- */
// It lets this page make sound. It is also the "yes" to the device that joined: only then something plays
let pressed = false;
function show() {
  $('hello').hidden = pressed && !!song;
  $('stage').hidden = !$('hello').hidden;
  const over = ready && yt.getPlayerState() === 0 && $('next').textContent; // the next song stands large until it begins
  const looks = [line ? 'joined' : '', theirs ? 'words' : mostly ? 'mostly' : '', over ? 'pause' : ''].join(' ');
  if (document.body.className !== looks) current = null; // the lines have another size
  document.body.className = looks;
  $('ok').hidden = !line || pressed;
  if (line)
    $('hint').textContent = pressed
      ? 'Now choose a song on your phone or computer.'
      : 'Your phone or computer is here. Press OK on the remote.';
  if (!$('ok').hidden) $('ok').focus();
}
function press({ type, key }) {
  if (!line || pressed || (type === 'keydown' && key !== 'Enter')) return;
  pressed = true;
  const page = document.documentElement;
  const full = page.requestFullscreen || page.webkitRequestFullscreen;
  const answer = full && full.call(page);
  if (answer) answer.catch(() => {});
  if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(() => {}); // for when no video plays here
  if (ready && from) {
    yt.seekTo(from, true);
    yt.pauseVideo(); // a jump starts a video that has not played yet
  }
  from = 0;
  show();
  tell();
}
addEventListener('keydown', press);
addEventListener('click', press);

/* ---------- The video ---------- */
let api, yt;
let song = null; // { key, title, turn }. Without a turn it plays on the other device
let theirs = null; // where it stands there, by the clock of this page
let ready = false; // its video is there
let offsets = []; // the song's time minus this page's clock, for the latest reports of the player
let last = 0;
let changed = 0;
let running = false; // false during ads, loading and pauses, as in player.js
let from = 0; // before OK a jump only says where the song will begin
const plays = () => ready && [1, 3].indexOf(yt.getPlayerState()) >= 0; // 3: it loads, and goes on by itself
let tries = 0; // some TVs need a second one
let goes = false; // it should play: after an error YouTube doesn't know it any more
const noPlayer = () => {
  if (!window.YT || !window.YT.Player) window.YT = api = undefined;
  if (tries++) return say({ failed: 'noPlayer' });
  if (yt && yt.destroy) yt.destroy();
  yt = null;
  $('video').innerHTML = '<div id="player"></div>';
  open();
};
const loadApi = () =>
  api ||
  (api = new Promise((ok) => {
    window.onYouTubeIframeAPIReady = ok;
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = noPlayer;
    document.head.appendChild(script);
  }));
async function open() {
  const { turn } = song;
  ready = running = false;
  offsets = [];
  last = from = 0;
  setTimeout(() => song && song.turn === turn && !ready && noPlayer(), 25000);
  await loadApi();
  if (!song || song.turn !== turn) return;
  if (yt) return yt.cueVideoById && yt.cueVideoById(song.key); // else onReady does it
  yt = new window.YT.Player($('player'), {
    width: '100%',
    height: '100%',
    playerVars: { playsinline: 1, rel: 0 },
    events: {
      onReady: () => yt.cueVideoById(song.key),
      onStateChange({ data }) {
        if (!song || !song.turn) return;
        if (data === 0) say({ ended: song.turn });
        if (data !== -1) goes = data === 1 || data === 3;
        show();
        if (data !== 5 || ready || yt.getVideoData().video_id !== song.key) return;
        ready = true;
        tell();
      },
      onError({ data }) {
        if (!song || !song.turn) return;
        if (data !== 5 || tries++) return say({ failed: data });
        if (goes) yt.loadVideoById(song.key, last);
        else yt.cueVideoById(song.key, last);
      },
      onAutoplayBlocked() {
        pressed = false;
        show();
        tell();
      },
    },
  });
}
function poll() {
  if (!ready) return;
  const time = yt.getCurrentTime() || 0;
  if (time !== last) {
    if (offsets.length && Math.abs(time - now() - median(offsets)) > 0.3) offsets = []; // it jumped
    offsets.push(time - now());
    if (offsets.length > 15) offsets.shift();
    last = time;
    changed = now();
  }
  running = yt.getPlayerState() === 1 && now() - changed < 0.8 && offsets.length > 1;
}
// What a computer tells the phone of a duet too, see songNow and hearPc in player.js
let told = {};
const seen = () => ({ running, plays: plays(), waits: !pressed, ahead: running ? median(offsets) : 0, stands: from || last });
function tell(asked) {
  told = seen();
  say(Object.assign({ asked, at: now(), page, turn: ready ? song.turn : 0, length: ready ? yt.getDuration() : 0 }, told));
}

/* ---------- The lyrics ---------- */
let page; // the number of what is shown, so the other device knows it
let mostly = false; // the lyrics are large, and the video is small
let lines = [];
let current;
addEventListener('resize', () => (current = null));
function follow() {
  if (!lines.length) return;
  const { running: moves, ahead, stands } = theirs || seen();
  const time = (moves ? ahead + now() : stands) + 0.15;
  let i = -1;
  while (i + 1 < lines.length && lines[i + 1][0] <= time) i++;
  if (i === current) return;
  const glides = Math.abs(i - current) < 3 && current !== null; // after a jump all lines come at once
  current = i;
  const rows = $('lines').children;
  const first = Math.max(0, i);
  for (let k = 0; k < rows.length; k++) {
    const down = k - first;
    const seen = down > -3 && down < 9;
    rows[k].className = seen ? (k === i ? 'seen cur' : 'seen') : '';
    rows[k].style.opacity = !seen ? 0 : k === i ? 1 : down < 0 ? 0.36 + down * 0.12 : 0.7 - down * 0.08;
    rows[k].style.transitionDelay = glides && down > 0 ? Math.min(down, 8) * 0.05 + 's' : '0s';
  }
  $('lines').style.setProperty('--y', -rows[first].offsetTop + 'px');
}
setInterval(() => {
  poll();
  follow();
  const { running: moves, plays: on, ahead, waits } = seen();
  if (moves !== told.running || on !== told.plays || waits !== told.waits || Math.abs(ahead - told.ahead) > 0.1) tell();
  if (gone && now() - gone > 60 && !plays()) location.reload(); // it shows letters again, for another device
}, 50);

/* ---------- What the other device tells ---------- */
function use(news) {
  const { key, turn } = song || {};
  song = news.song;
  if (!song || !song.turn) {
    ready = running = false;
    if (yt && yt.pauseVideo) yt.pauseVideo();
  } else if (song.key !== key || song.turn !== turn) {
    tries = 0;
    open();
  }
  mostly = news.mostly;
  $('title').textContent = song ? song.title : '';
  $('next').textContent = news.next;
  $('light').style.backgroundImage = song ? `url("https://i.ytimg.com/vi/${encodeURIComponent(song.key)}/mqdefault.jpg")` : '';
  if (JSON.stringify(news.lines) !== JSON.stringify(lines)) {
    lines = news.lines;
    current = null;
    $('lines').textContent = '';
    for (const [, text] of lines) {
      const row = document.createElement('p');
      if (text) row.textContent = text;
      else row.innerHTML = '<i></i><i></i><i></i>';
      $('lines').appendChild(row);
    }
  }
}
function hear(news) {
  if (news.over) return location.reload();
  if (news.show) {
    page = news.page;
    use(news.show);
  }
  if ('theirs' in news) theirs = news.theirs;
  if (news.show || 'theirs' in news) show();
  if (news.asked) tell(news.asked);
  if (!ready) return;
  if (!pressed) return void (from = news.seek || from);
  if (news.act === 'play') {
    goes = true;
    yt.playVideo();
  }
  if (news.act === 'pause') yt.pauseVideo();
  if ('seek' in news) yt.seekTo(news.seek, true);
}

/* ---------- Who tells the songs: the first one that joins. The other ways are closed then ---------- */
let links = [];
let gone = 0; // when it left
function join(mine) {
  line = mine;
  gone = 0;
  for (const other of links) if (other !== mine) other.close();
  links = [mine];
  show();
  tell();
}
function keep(secret) {
  try {
    localStorage.setItem('sing.tv', secret); // so the next time needs no letters
  } catch (e) {
    /* this TV keeps nothing */
  }
}
async function wait(secret) {
  const mine = await openLink(secret, 'pc', {
    relays: true,
    onSecret: keep,
    onState: (linked) => (linked ? join(mine) : (gone = now())),
    onMessage: (news) => mine === line && hear(news),
  });
  if (line) mine.close();
  else links.push(mine);
}
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels, so they never make a word
async function start() {
  const { receiver } = navigator.presentation || {};
  if (receiver) {
    // "Choose a TV" on a computer sent this page here (tv.js there). The browser itself brings the messages, and it needs no OK
    const [there] = (await receiver.connectionList).connections;
    there.onmessage = ({ data }) => hear(JSON.parse(data));
    pressed = true;
    return join({ say: (message) => there.send(JSON.stringify(message)) });
  }
  let kept;
  try {
    kept = localStorage.getItem('sing.tv');
  } catch (e) {
    /* see above */
  }
  if (kept) wait(kept);
  // The letters only help the two to find each other. They are no secret: OK on the remote says yes
  const letters = [...crypto.getRandomValues(new Uint8Array(4))].map((v) => LETTERS[v % 20]).join('');
  wait('tv ' + letters);
  $('letters').textContent = letters;
  $('qr').appendChild(qrCode(location.href.replace(/[^/]*$/, '') + '#tv=' + letters));
  $('hint').textContent = 'Then press OK on the remote.';
  setTimeout(() => line || location.reload(), 600000); // new letters
}
start();
