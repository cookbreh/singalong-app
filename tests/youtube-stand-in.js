// Stands in for YouTube's player in tests: tests/next-browser.mjs serves this instead of https://www.youtube.com/iframe_api.
// It has only what app/player.js uses. Time runs on the real clock while a video "plays".
// The first letters of a video's id decide what it does:
//   blocked…  error 150 as soon as it is opened (the owner only allows it on YouTube)
//   removed…  error 100 as soon as it is opened
//   playFail… opens fine, error 150 when Play is pressed
//   long…     lasts 5 minutes; every other video lasts 3 seconds
// A player that is made for a list only tells what is in it, as app/playlist.js asks: see window.lists. A list that isn't there stays silent.
(() => {
  const ERRORS = { blocked: 150, removed: 100 };
  const lengthOf = (id) => (id.startsWith('long') ? 300 : 3);
  const SLOW = 100; // ms until a video is ready
  const ENDED = 0,
    PLAYING = 1,
    PAUSED = 2,
    CUED = 5;

  class Player {
    constructor(box, { events = {}, playerVars = {} }) {
      if (playerVars.list) {
        this.box = Object.assign(document.createElement('div'), { className: 'listStandIn', textContent: playerVars.list });
        this.box.style.cssText = 'width:100%;height:100%;background:#333;color:#eee';
        box.replaceWith(this.box);
        (window.listsAsked ||= []).push(playerVars.list);
        setTimeout(() => (this.list = window.lists?.[playerVars.list]), 600);
        return;
      }
      this.events = events;
      this.id = '';
      this.state = -1;
      this.from = 0; // the song's time when it last started or stopped
      this.since = 0; // the real time of that start
      this.volume = 100;
      this.opened = []; // every id that was asked for, for tests
      // A box of the player's size, where YouTube's iframe would be
      this.box = Object.assign(document.createElement('div'), { id: 'standIn' });
      this.box.style.cssText = 'width:100%;height:100%;min-height:200px;display:grid;place-items:center;background:#333;color:#eee';
      box.replaceWith(this.box);
      window.standIn = this; // tests may look at it
      setInterval(() => this.state === PLAYING && this.getCurrentTime() >= this.getDuration() && this.set(ENDED), 50);
      setTimeout(() => events.onReady?.({ target: this }));
    }
    set(state) {
      this.from = state === ENDED ? this.getDuration() : this.getCurrentTime();
      this.since = performance.now();
      this.state = state;
      this.box.textContent = `${this.id} ${['ended', 'playing', 'paused', , , 'ready'][state]}`;
      this.events.onStateChange?.({ data: state, target: this });
    }
    fail(code) {
      this.box.textContent = `${this.id} error ${code}`;
      setTimeout(() => this.events.onError?.({ data: code, target: this }));
    }
    cueVideoById(id) {
      this.state = -1; // the video before stops
      this.id = id;
      this.from = 0;
      this.opened.push(id);
      const code = ERRORS[Object.keys(ERRORS).find((start) => id.startsWith(start))];
      if (code) return this.fail(code);
      setTimeout(() => this.id === id && this.set(CUED), SLOW);
    }
    loadVideoById(id, from = 0) {
      this.id = id;
      this.opened.push(id);
      this.set(PLAYING);
      this.from = from;
    }
    playVideo() {
      if (!this.id || this.state === -1 || this.state === PLAYING) return;
      if (this.id.startsWith('playFail')) return this.fail(150);
      if (this.state === ENDED) this.from = 0;
      this.set(PLAYING);
    }
    pauseVideo() {
      if (this.state === PLAYING) this.set(PAUSED);
    }
    seekTo(t) {
      this.from = Math.min(Math.max(0, t), this.getDuration());
      this.since = performance.now();
      if (this.state === ENDED) this.state = PAUSED;
      if (this.state === CUED) this.set(PLAYING); // as YouTube does
    }
    getCurrentTime() {
      const t = this.state === PLAYING ? this.from + (performance.now() - this.since) / 1000 : this.from;
      return Math.min(t, this.getDuration());
    }
    getDuration() {
      return this.state === -1 ? 0 : lengthOf(this.id);
    }
    getPlayerState() {
      return this.state;
    }
    getVideoData() {
      return { video_id: this.state === -1 ? '' : this.id };
    }
    setVolume(v) {
      this.volume = v;
    }
    setPlaybackRate() {}
    getPlaylist() {
      return this.list;
    }
    destroy() {
      this.box.remove();
    }
  }

  window.YT = { Player };
  window.onYouTubeIframeAPIReady?.();
})();
