// Pictures of a voice: bars, as high as the voice is loud.
import { clamp } from './base.js?v=37';

// The loudest moment of each of `count` equal pieces, 0 to 1. Soft parts are drawn higher than they are, or you would not see them
export function loudness(pcm, count) {
  const size = pcm.length / count;
  const peaks = Array.from({ length: count }, (_, i) => {
    let peak = 0;
    for (let k = Math.floor(i * size); k < (i + 1) * size; k += 3) peak = Math.max(peak, Math.abs(pcm[k]));
    return peak;
  });
  const top = Math.max(0.02, ...peaks);
  return peaks.map((p) => Math.sqrt(p / top));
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
