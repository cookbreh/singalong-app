// Plays the song: YouTube's own player or an audio file, both used the same way.
// On the phone in a duet the song plays on the PC instead: `pc` is used like the others, but it can't start or stop anything.
// Also keeps the song clock that lyrics, recording and playback follow.
import { $, el, median, now, state, toast, until } from './base.js?v=42';

export const OWNER_BLOCKS = "This video's owner only allows it on YouTube itself.";
export const YT_ERRORS = {
  2: "That link doesn't look right.",
  5: "YouTube couldn't play this video here. Try another one.",
  100: 'This video was removed or is private. Try another one.',
  101: OWNER_BLOCKS,
  150: OWNER_BLOCKS,
  153: 'YouTube refused this page. Start the app with the start file, not by opening index.html.',
};

let songEnded = () => {};
export const onSongEnd = (fn) => (songEnded = fn);
let songFailed = () => {};
export const onSongFail = (fn) => (songFailed = fn);
export const songEnds = () => songEnded(); // on a TV, see tv.js
export const songFails = (e) => songFailed(e);

let api, making, yt, ytError;
export const mayWorkSoon = (text) => Object.assign(Error(text), { again: true }); // then main.js offers "Try again"
export const noPlayer = () => mayWorkSoon("YouTube's player didn't start. Check your connection or ad blocker.");
const giveUp = (no) => setTimeout(() => no(noPlayer()), 20000);
export const loadApi = () =>
  (api ||= new Promise((ok, no) => {
    giveUp((e) => {
      if (!window.YT?.Player) api = null;
      no(e);
    });
    window.onYouTubeIframeAPIReady = ok;
    const script = el('script', { src: 'https://www.youtube.com/iframe_api' });
    script.onerror = () => {
      api = null;
      no(mayWorkSoon("Couldn't reach YouTube. Check your internet connection."));
    };
    document.head.append(script);
  }));
const makePlayer = () =>
  new Promise((ok, no) => {
    const box = el('div');
    $('ytBox').replaceChildren(box);
    const player = new window.YT.Player(box, {
      width: '100%',
      height: '100%',
      playerVars: { playsinline: 1, rel: 0 },
      events: {
        onReady: () => ok(player),
        onStateChange: (e) => e.data === 0 && songEnded(),
        onError: (e) => {
          ytError = YT_ERRORS[e.data] || `YouTube reported a problem (${e.data}).`;
          songFailed(Error(ytError));
        },
        onPlaybackRateChange: (e) => {
          if (e.data === 1) return;
          player.setPlaybackRate(1);
          toast('The speed has to stay normal so your voice fits the song.');
        },
      },
    });
    giveUp(no);
  });

const audio = $('audio');
let fileUrl;
audio.onended = () => songEnded();

export const sources = {
  yt: {
    async load(song) {
      await loadApi();
      making ||= makePlayer();
      try {
        yt = await making;
      } catch (e) {
        making = null;
        throw e;
      }
      ytError = '';
      yt.cueVideoById(song.key);
      // Wait for the new video, or the previous one's length would be used for the lyrics
      await until(() => ytError || yt.getVideoData?.()?.video_id === song.key, 8000);
      if (ytError) throw Error(ytError);
    },
    play: () => yt.playVideo(),
    pause: () => yt.pauseVideo(),
    seek: (t) => yt.seekTo(t, true),
    time: () => yt?.getCurrentTime?.() || 0,
    duration: () => yt?.getDuration?.() || 0,
    playing: () => yt?.getPlayerState?.() === 1,
    rests: () => ![1, 3].includes(yt?.getPlayerState?.()), // 3: it loads, and goes on by itself
    volume: (v) => yt?.setVolume?.(v),
  },
  file: {
    load(song, file) {
      URL.revokeObjectURL(fileUrl);
      audio.src = fileUrl = URL.createObjectURL(file);
      return new Promise((ok, no) => {
        audio.onloadedmetadata = ok;
        audio.onerror = () => no(Error("This file can't be played. Try an MP3, M4A or WAV."));
      });
    },
    play: () => audio.play(),
    pause: () => audio.pause(),
    seek: (t) => (audio.currentTime = t),
    time: () => audio.currentTime,
    duration: () => audio.duration || 0,
    playing: () => !audio.paused && !audio.ended,
    rests: () => audio.paused,
    volume: (v) => (audio.volume = v / 100),
  },
  pc: {
    pause() {},
    seek() {},
    time: () => (pc.running ? Math.min(pc.ahead + pcAhead() + now(), pc.length || Infinity) : pc.stands), // goes on if the connection breaks
    duration: () => pc.length,
    playing: () => pc.running,
  },
};

/* ---------- Phone and PC: the same song at the same moment ---------- */
let pc = { running: false, stands: 0, length: 0 }; // what the PC said last, see songNow
// The PC's clock minus the phone's. No message arrives before it was sent, so every answer sets two limits: [at least, at most].
// Messages take 5 to 80 ms, and the fastest ones decide. The two clocks run apart slowly, so only the last 30 seconds count.
const limits = [];
const atLeast = () => Math.max(...limits.map(([low]) => low));
const atMost = () => Math.min(...limits.map(([, high]) => high));
export const pcAhead = () => (atLeast() + atMost()) / 2;

// Phone: it asks four times a second, and this gets the answers
export function hearPc({ asked, ...news }) {
  if (asked) limits.push([news.at - now(), news.at - asked]);
  if (limits.length > 120) limits.shift();
  while (atLeast() > atMost()) limits.shift(); // a clock was stopped because its device slept, or the PC's page was loaded again
  if (limits.length) pc = news;
}
// PC: answers with this, and also sends it without being asked when the song starts, stops or jumps
export const songNow = (asked) => ({
  asked,
  at: now(),
  running: clock.running,
  ahead: median(clock.offsets), // song time minus the PC's clock
  stands: clock.moves ? clock.from : clock.last, // while it isn't running
  length: state.source?.duration() || 0,
});

// YouTube reports its time in steps, so this smooths it out.
export const clock = {
  running: false, // false during ads, loading and pauses: the song's own time stands still
  epoch: 0, // goes up at every start or jump
  last: 0, // the last time the player reported
  from: 0, // where the song stood just before it began to move
  offsets: [], // song time minus real time, for the latest reports
  changed: 0,
  moves: 0,

  reset() {
    Object.assign(this, { running: false, epoch: this.epoch + 1, last: 0, from: 0, offsets: [], changed: 0, moves: 0 });
  },
  poll() {
    if (!state.source) return;
    const time = state.source.time();
    const playing = state.source.playing();
    if (time !== this.last) {
      const offset = time - now();
      if (this.running && Math.abs(offset - median(this.offsets)) > 0.3) {
        this.offsets = [];
        this.epoch++;
      }
      this.offsets.push(offset);
      if (this.offsets.length > 15) this.offsets.shift();
      this.moves = playing ? this.moves + 1 : 0;
      if (this.moves === 1 && !this.running) this.from = this.last;
      this.last = time;
      this.changed = now();
    }
    const running = playing && now() - this.changed < 0.8 && this.moves > 1;
    if (running === this.running) return;
    this.running = running;
    if (running) {
      this.epoch++;
      this.offsets = this.offsets.slice(-1);
    } else this.moves = 0;
  },
  at(realTime) {
    return this.running ? median(this.offsets) + realTime : this.last;
  },
  time() {
    return this.at(now());
  },
};
