// Passes raw sound (your microphone, or the song for the line finder) to the page in small pieces, each with its exact time.
registerProcessor(
  'voice-tap',
  class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.b = new Float32Array(2048);
      this.n = 0;
      this.t = 0;
    }
    process([input]) {
      const c = input[0];
      if (!c) return true;
      if (!this.n) this.t = currentTime;
      this.b.set(c, this.n);
      this.n += c.length;
      if (this.n >= this.b.length) {
        this.port.postMessage({ t: this.t, pcm: this.b }, [this.b.buffer]);
        this.b = new Float32Array(2048);
        this.n = 0;
      }
      return true;
    }
  },
);
