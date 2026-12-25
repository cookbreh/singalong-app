// Pictures of a voice: bars, as high as the voice is loud.
import { clamp } from './base.js?v=42';

// The loudest moment of each of `count` equal pieces, 0 to 1. Soft parts are drawn higher than they are, or you would not see them
export function loudness(pcm, count) {
  const size = pcm.length / count;
  const peaks = Array.from({ length: count }, (_, i) => {
    let peak = 0;
    for (let k = Math.floor(i * size); k < (i + 1) * size; k += 3) peak = Math.max(peak, Math.abs(pcm[k]) || 0); // a rounded size can reach one step past the end
    return peak;
  });
  const top = Math.max(0.02, ...peaks);
  return peaks.map((p) => Math.sqrt(p / top));
}

// Draws them from the left edge on. played: how many were heard already, the others are pale
const STEP = 8; // a bar and the room beside it
export const barsIn = (canvas) => Math.floor(canvas.clientWidth / STEP);
export function drawBars(canvas, bars, played = bars.length) {
  const { clientWidth: width, clientHeight: height } = canvas;
  canvas.width = width * devicePixelRatio;
  canvas.height = height * devicePixelRatio;
  const g = canvas.getContext('2d');
  g.scale(devicePixelRatio, devicePixelRatio);
  g.strokeStyle = getComputedStyle(canvas).color;
  g.lineWidth = STEP / 2;
  g.lineCap = 'round';
  bars.forEach((bar, i) => {
    const half = Math.max(0.01, (bar * height - STEP / 2) / 2);
    g.globalAlpha = i < played ? 1 : 0.38;
    g.beginPath();
    g.moveTo((i + 0.5) * STEP, height / 2 - half);
    g.lineTo((i + 0.5) * STEP, height / 2 + half);
    g.stroke();
  });
}

// A small one for the list of recordings. It is kept with the recording, in whole percent
export const smallWave = (pcm) => loudness(pcm, 32).map((v) => Math.round(clamp(v * 100, 4, 100)));
const svg = (name, attributes, ...children) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const key in attributes) e.setAttribute(key, attributes[key]);
  e.append(...children);
  return e;
};
export const drawSmall = (wave) =>
  svg(
    'svg',
    { viewBox: `0 0 ${wave.length} 100`, preserveAspectRatio: 'none' },
    svg('path', { d: wave.map((v, i) => `M${i + 0.5} ${50 - v / 2}v${v}`).join('') }),
  );
