// Hears the song from the sound of this tab, so the line finder can listen to it. Only Chrome and Edge on a computer can do this.
// The sound is only passed on to be listened to. Nothing here saves or sends it, and each piece is dropped once it was passed on.
import { clock } from './player.js?v=15';
import { placed, songPieces } from './recorder.js?v=15';

const RATE = 16000; // one channel with 16000 values a second is what the line finder wants
const DELAY = 0.015; // the tab's sound gets here this much later than the player tells its time (measured)
const START = 0.3 * RATE; // the first moment of a piece is left out: it can hold the end of an ad, or the song from before a jump
const END = 0.2; // the last moment of a piece is left out too: seconds
const LOUD = 0.5; // the loudest sound so far is made this loud, because the level follows the volume of the player
const HEAR_ERRORS = {
  NotAllowedError: 'Singalong was not allowed to listen to the song. Press the button again, then "Allow".',
  InvalidStateError: 'Press the button again to let Singalong listen to the song.',
};
const failed = (e) => Error('Listening to the song did not start: ' + e.message);
const NO_SOUND = 'The browser passed on no sound. Press the button again and leave the sound of the tab switched on.';

// Phones, tablets and other browsers can't share the sound of a tab
const browser = navigator.userAgentData; // only Chrome, Edge and their relatives have this
export const canHear = !!navigator.mediaDevices?.getDisplayMedia && !!browser && !browser.mobile && browser.platform !== 'Android';

// Call this right after a click: the browser then asks whether this tab may be shared.
// onSound({ start, sound, lead }) gets the newest sound of the song about every `every` seconds: `sound` begins at the song time `start`,
// and its first `lead` seconds were passed on before, so no word is cut in two. onEnd() is called when the browser ends the sharing.
// Returns { stop, level }. level() is the loudest value of the last three seconds, from 0 to 1.
export async function hearSong(onSound, onEnd, { every = 6, lead = 2 } = {}) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'browser' }, // without a picture the browser refuses, so it is asked for and stopped at once
      audio: { suppressLocalAudioPlayback: false, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
      systemAudio: 'exclude',
    });
  } catch (e) {
    throw HEAR_ERRORS[e.name] ? Error(HEAR_ERRORS[e.name]) : failed(e);
  }
  for (const track of stream.getVideoTracks()) track.stop();
  const [track] = stream.getAudioTracks();
  if (!track) throw Error(NO_SOUND);

  let ctx;
  try {
    ctx = new AudioContext({ sampleRate: RATE }); // the browser changes the sound to this rate
  } catch (e) {
    track.stop();
    throw failed(e);
  }
  let nodes = [];
  const sorted = songPieces(ctx, DELAY, -END); // only sound up to a moment before the last time the player reported counts
  const { pieces } = sorted;
  let { hear } = sorted;
  let peaks = [];
  let loudest = 0; // in the sound that was passed on. Each piece by itself would turn a quiet break into loud noise.
  const stop = () => {
    track.onended = null; // or a late "ended" would end the next listening
    track.stop();
    for (const node of nodes) node.disconnect();
    ctx.close().catch(() => {});
    for (const piece of pieces) piece.parts.length = 0;
    pieces.length = 0;
    nodes = peaks = [];
    hear = null; // with it goes the sound that waited for the song to run
  };
  track.onended = () => {
    stop();
    onEnd?.();
  };

  // Passes on what is new in a piece, with the end of what was passed on before in front of it
  const give = (piece, ended) => {
    piece.given ||= START; // so much was passed on
    piece.gone ||= 0; // so much was dropped
    const { start, parts, n } = placed(piece);
    if (n - piece.given >= (ended ? 1 : every) * RATE) {
      const first = Math.max(START, piece.given - lead * RATE);
      const sound = new Float32Array(n - first);
      let at = piece.gone - first;
      for (const part of parts) {
        if (at + part.length > 0 && at < sound.length) sound.set(part.subarray(Math.max(0, -at), sound.length - at), Math.max(0, at));
        at += part.length;
      }
      loudest = sound.reduce((m, v) => Math.max(m, Math.abs(v)), loudest);
      if (loudest > 0.001) for (let i = 0; i < sound.length; i++) sound[i] *= LOUD / loudest;
      const before = (piece.given - first) / RATE;
      piece.given = n;
      onSound({ start: start + first / RATE, sound, lead: before });
    }
    if (ended) parts.length = 0;
    else while (parts.length && piece.gone + parts[0].length <= piece.given - lead * RATE) piece.gone += parts.shift().length;
  };

  try {
    await ctx.audioWorklet.addModule('recorder-worklet.js?v=15');
    await ctx.resume();
    if (track.readyState === 'ended') throw Error(NO_SOUND);
    const input = ctx.createMediaStreamSource(stream);
    const tap = new AudioWorkletNode(ctx, 'voice-tap', { channelCount: 1, channelCountMode: 'explicit' });
    const mute = new GainNode(ctx, { gain: 0 }); // keeps the sound coming without playing it a second time
    nodes = [input, tap, mute];
    input.connect(tap).connect(mute).connect(ctx.destination);
    tap.port.onmessage = ({ data }) => {
      if (!hear) return;
      peaks.push(data.pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0));
      if (peaks.length > (3 * RATE) / data.pcm.length) peaks.shift();
      // While the song's time stands still (an ad, a pause, loading) and after a jump, the piece has ended.
      // A recording never plays with the song here: listener.js doesn't listen then.
      hear(data);
      while (pieces.length > 1 || (pieces.length && !clock.running)) give(pieces.shift(), true);
      if (pieces.length) give(pieces[0]);
    };
  } catch (e) {
    stop();
    throw e.message === NO_SOUND ? e : failed(e);
  }
  return { stop, level: () => Math.max(0, ...peaks) };
}
