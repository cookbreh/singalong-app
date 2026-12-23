'use strict';
// Changes a recorded voice without changing its timing: pitch, voice size, auto-tune, robot.
// Runs in a background worker. Method: pitch tracking, then pitch-synchronous overlap-add.
const VoiceEngine = (() => {
  const HOP = 0.01,
    FMIN = 70,
    FMAX = 900;
  const SCALES = {
    chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    major: [0, 2, 4, 5, 7, 9, 11],
    minor: [0, 2, 3, 5, 7, 8, 10],
  };
  const median = (a) => {
    const s = Array.from(a).sort((p, q) => p - q);
    return s.length ? s[s.length >> 1] : 0;
  };
  const toMidi = (f) => 69 + 12 * Math.log2(f / 440);

  // Pitch in Hz every 10 ms, 0 where there is no sung note.
  function pitchTrack(x, sr) {
    const D = Math.max(1, Math.round(sr / 12000)),
      fs = sr / D,
      n = Math.floor(x.length / D);
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = 0; k < D; k++) s += x[i * D + k];
      y[i] = s / D;
    }
    const sq = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) sq[i + 1] = sq[i] + y[i] * y[i];
    const W = Math.round(fs * 0.032),
      lo = Math.floor(fs / FMAX),
      hi = Math.ceil(fs / FMIN);
    const frames = Math.ceil(x.length / sr / HOP) + 1,
      f0 = new Float32Array(frames),
      c = new Float32Array(hi + 2);
    let top = 0;
    for (let i = 0; i + W < n; i += W) top = Math.max(top, (sq[i + W] - sq[i]) / W);
    const floor = Math.max(top * 1e-4, 1e-7);
    for (let f = 0; f < frames; f++) {
      const a = Math.round(f * HOP * fs - (W + hi / 2) / 2);
      if (a < 0 || a + W + hi + 1 >= n) continue;
      const e0 = sq[a + W] - sq[a];
      if (e0 / W < floor) continue;
      let best = 0;
      for (let t = lo - 1; t <= hi + 1; t++) {
        let r = 0;
        for (let j = a, b = a + t, end = a + W; j < end; j++, b++) r += y[j] * y[b];
        c[t] = (2 * r) / (e0 + sq[a + t + W] - sq[a + t] + 1e-12);
      }
      for (let t = lo; t <= hi; t++) if (c[t] > best && c[t] >= c[t - 1] && c[t] >= c[t + 1]) best = c[t];
      if (best < 0.6) continue;
      for (let t = lo; t <= hi; t++)
        if (c[t] >= best * 0.92 && c[t] >= c[t - 1] && c[t] >= c[t + 1]) {
          const d = c[t - 1] - 2 * c[t] + c[t + 1];
          f0[f] = fs / (t + (d ? (0.5 * (c[t - 1] - c[t + 1])) / d : 0));
          break;
        }
    }
    const out = new Float32Array(frames);
    for (let f = 0; f < frames; f++) {
      if (!f0[f]) continue;
      const near = [];
      for (let k = -3; k <= 3; k++) if (f0[f + k]) near.push(f0[f + k]);
      if (near.length < 3) continue;
      const m = median(near);
      out[f] = Math.abs(Math.log2(f0[f] / m)) > 0.3 ? m : f0[f];
    }
    return out;
  }

  // One mark per vocal-cord cycle; evenly spaced marks where nothing is sung.
  function findMarks(x, sr, f0) {
    const pos = [],
      per = [],
      voiced = [],
      n = x.length,
      step = Math.round(sr * 0.008);
    let t = 0,
      was = false;
    while (t < n) {
      const f = f0[Math.round(t / sr / HOP)] || 0;
      if (!f) {
        pos.push(t);
        per.push(step);
        voiced.push(0);
        t += step;
        was = false;
        continue;
      }
      const P = sr / f;
      let m = t;
      if (!was) {
        let v = -1;
        for (let i = t; i < Math.min(n, t + P); i++)
          if (Math.abs(x[i]) > v) {
            v = Math.abs(x[i]);
            m = i;
          }
      } else {
        const p = pos[pos.length - 1],
          half = Math.round(P / 2),
          r = Math.round(P * 0.15),
          g = Math.round(p + P);
        let v = -Infinity;
        m = g;
        for (let q = g - r; q <= g + r; q++) {
          let s = 0;
          for (let j = -half; j <= half; j += 2) s += (x[p + j] || 0) * (x[q + j] || 0);
          if (s > v) {
            v = s;
            m = q;
          }
        }
      }
      if (m >= n) break;
      pos.push(m);
      per.push(P);
      voiced.push(1);
      was = true;
      t = m + Math.max(1, Math.round(P * 0.9));
      if (f0[Math.round(t / sr / HOP)]) t = Math.round(m + P); // stay in step while the note lasts
    }
    return { pos, per, voiced };
  }

  const analyse = (x, sr) => {
    const f0 = pitchTrack(x, sr);
    return { f0, marks: findMarks(x, sr, f0) };
  };

  function snap(m, root, steps) {
    let best = m,
      d = 99;
    for (let o = -1; o <= 1; o++)
      for (const s of steps) {
        const note = 12 * (Math.floor((m - root) / 12) + o) + root + s;
        if (Math.abs(note - m) < d) {
          d = Math.abs(note - m);
          best = note;
        }
      }
    return best;
  }

  // How far to move each 10 ms frame, as a frequency ratio.
  function ratios(f0, o) {
    const R = new Float32Array(f0.length).fill(1),
      sung = f0.filter((f) => f > 0);
    const mono = sung.length ? Math.round(toMidi(median(sung))) : 57;
    const steps = SCALES[o.scale] || SCALES.chromatic,
      a = Math.exp(-HOP / (0.004 + (1 - o.tune) * 0.12));
    let held = null,
      fix = 0;
    for (let f = 0; f < f0.length; f++) {
      if (!f0[f]) {
        held = null;
        continue;
      }
      const m = toMidi(f0[f]);
      let to = snap(m, o.key, steps);
      if (held !== null && Math.abs(held - m) < Math.abs(to - m) + 0.25) to = held; // no flicker between two notes
      fix = held === null ? to - m : a * fix + (1 - a) * (to - m);
      held = to;
      let out = m + o.tune * fix;
      out += (mono - out) * o.robot;
      R[f] = Math.min(4, Math.max(0.25, 2 ** ((out + o.pitch - m) / 12)));
    }
    return R;
  }

  const neutral = (o) => !o.pitch && !o.size && !o.tune && !o.robot;

  // o: pitch (semitones), size (semitones, + is smaller/brighter), tune 0..1, robot 0..1, key 0..11, scale
  function render(x, sr, an, o) {
    if (neutral(o)) return x;
    const { pos, per, voiced } = an.marks,
      n = x.length,
      R = ratios(an.f0, o),
      S = 2 ** (o.size / 12);
    const y = new Float32Array(n),
      w = new Float32Array(n);
    let t = 0,
      i = 0;
    while (t < n && pos.length) {
      while (i + 1 < pos.length && Math.abs(pos[i + 1] - t) <= Math.abs(pos[i] - t)) i++;
      const P = per[i],
        r = voiced[i] ? R[Math.round(pos[i] / sr / HOP)] || 1 : 1;
      if (!voiced[i]) t = Math.max(t, pos[i]);
      const L = voiced[i] ? P / S : P,
        a = Math.max(0, Math.ceil(t - L)),
        b = Math.min(n - 1, Math.floor(t + L));
      for (let k = a; k <= b; k++) {
        const u = k - t,
          q = pos[i] + u * S,
          j = Math.floor(q),
          z = q - j;
        if (j < 1 || j + 2 >= n) continue;
        const g = 0.5 + 0.5 * Math.cos((Math.PI * u) / L),
          p0 = x[j - 1],
          p1 = x[j],
          p2 = x[j + 1],
          p3 = x[j + 2];
        const s = p1 + 0.5 * z * (p2 - p0 + z * (2 * p0 - 5 * p1 + 4 * p2 - p3 + z * (3 * (p1 - p2) + p3 - p0)));
        y[k] += s * g;
        w[k] += g;
      }
      t += voiced[i] ? P / r : P;
    }
    for (let k = 0; k < n; k++) if (w[k] > 1) y[k] /= Math.sqrt(w[k]);
    return y;
  }
  return { analyse, render, pitchTrack, neutral };
})();

if (typeof module !== 'undefined') module.exports = VoiceEngine;
else {
  const cache = { id: null, an: null, x: null, sr: 0 };
  onmessage = ({ data: d }) => {
    try {
      if (d.x) {
        cache.id = d.take;
        cache.x = d.x;
        cache.sr = d.sr;
        cache.an = null;
      }
      if (cache.id !== d.take) throw Error('recording not loaded');
      if (!cache.an && !VoiceEngine.neutral(d.o)) cache.an = VoiceEngine.analyse(cache.x, cache.sr);
      postMessage({ job: d.job, y: VoiceEngine.render(cache.x, cache.sr, cache.an, d.o) });
    } catch (e) {
      postMessage({ job: d.job, error: String(e.message || e) });
    }
  };
}
