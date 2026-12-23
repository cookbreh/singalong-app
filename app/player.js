// Plays the song: YouTube's own player or an audio file, both used the same way.
// Also keeps the song clock that lyrics, recording and playback follow.
import { $, el, median, now, say, state, toast, until } from './base.js';

const OWNER_BLOCKS = "This video's owner only allows it on YouTube itself. Try another upload of the song.";
const YT_ERRORS = {
  2: "That link doesn't look right.",
  5: "YouTube couldn't play this video here.",
  100: 'This video was removed or is private.',
  101: OWNER_BLOCKS,
  150: OWNER_BLOCKS,
  153: 'YouTube refused this page. Start the app with the start file, not by opening index.html.',
};

let songEnded = () => {};
export const onSongEnd = (fn) => (songEnded = fn);

let api, making, yt, ytError;
const loadApi = () =>
  (api ||= new Promise((ok, no) => {
    window.onYouTubeIframeAPIReady = ok;
    const script = el('script', { src: 'https://www.youtube.com/iframe_api' });
    script.onerror = () => {
      api = null;
      no(Error("Couldn't reach YouTube. Check your internet connection."));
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
          say(ytError, true);
        },
        onPlaybackRateChange: (e) => {
          if (e.data === 1) return;
          player.setPlaybackRate(1);
          toast('The speed has to stay normal so your voice fits the song.');
        },
      },
    });
    setTimeout(() => no(Error("YouTube's player didn't start. Check your connection or ad blocker.")), 20000);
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
    volume: (v) => (audio.volume = v / 100),
  },
};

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
