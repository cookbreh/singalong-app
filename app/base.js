// Small helpers and the few facts that every part of the app shares.
export const $ = (id) => document.getElementById(id);
export function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}
export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
export const now = () => performance.now() / 1000;
export function mmss(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export function median(list) {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 0;
}
export async function until(test, ms) {
  for (const end = now() + ms / 1000; !test() && now() < end;) await new Promise((r) => setTimeout(r, 50));
}
const withoutNumbers = (text) => text.replace(/\d/g, '');
// A text that ends with "…" says that something is still going on: a line runs below it (see .busy)
export const setText = (e, text) => {
  if (e.textContent === text) return;
  // A screen reader says new messages, but not every second of a clock and every percent of a download
  e.ariaLive = withoutNumbers(e.textContent) === withoutNumbers(text) ? 'off' : null;
  e.textContent = text;
  e.classList.toggle('busy', text.endsWith('…'));
};

// Moves something once, but not for people who asked their computer for less motion
export const animate = (e, frames, duration, easing) => e.animate(frames, { duration: lessMotion() ? 0 : duration, easing });

// What is left behind when something was cut from the end of a title: "Robinja - "
export const withoutLooseEnd = (text) => text.replace(/[\s\-–—|,+/]+$/, '').trim();

// "Queen – Bohemian Rhapsody (Official Video)" is shown as "Queen – Bohemian Rhapsody"
export const niceTitle = (title) =>
  withoutLooseEnd(title.replace(/\s*[([][^)\]]*\b(official|video|audio|lyrics?|remaster(ed)?|hd|hq|4k|mv)\b[^)\]]*[)\]]/gi, '')) || title;

// Cyrillic letters in Latin ones: the lyrics website mostly has Serbian songs that way
const LATIN = Object.fromEntries(
  'а=a б=b в=v г=g д=d ђ=đ е=e ж=ž з=z и=i ј=j к=k л=l љ=lj м=m н=n њ=nj о=o п=p р=r с=s т=t ћ=ć у=u ф=f х=h ц=c ч=č џ=dž ш=š щ=šč ъ= ы=i ь= э=e ю=ju я=ja ё=jo й=j є=je і=i ї=ji ґ=g ў=u'
    .split(' ')
    .map((pair) => pair.split('=')),
);
export const inLatin = (text) => text.replace(/\p{Script=Cyrillic}/gu, (letter) => LATIN[letter.toLowerCase()] ?? letter);
// "Ђорђе", "Đorđe" and "Djordje" are the same letters
const PLAIN = { đ: 'dj', ß: 'ss', œ: 'oe', æ: 'ae', ø: 'o', ł: 'l' };
export const plainLetters = (text) =>
  inLatin(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đßœæøł]/g, (letter) => PLAIN[letter]);

export const state = {
  view: 'song', // the open step: song, sing or edit
  song: null, // { kind: 'yt' | 'file', key, title, author }
  source: null, // what plays the song (see player.js)
  take: null, // the recording open in Edit
  pcm: null, // the sound of that recording, loaded when Edit opens
  voices: [], // the recordings you hear with the song: in Edit the open one and the other voice of a duet, in Sing the one you sing with
  recording: false,
  id: null, // the id of the recording that runs
  singer: null, // in Party mode: the name of who sings now
  round: null, // in a duet with a phone: the id of the recording that both make now
};

// Small settings, kept in the browser
export const settings = {
  get(name, fallback) {
    try {
      return JSON.parse(localStorage.getItem('sing.' + name)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  // true if it was kept: not in some private windows, and not if the browser has no room left
  set(name, value) {
    try {
      localStorage.setItem('sing.' + name, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
};

// mark: true for a problem, 'done' for the stamp
export function say(text, mark = false, button) {
  for (const e of document.querySelectorAll('[data-status]')) {
    setText(e, text);
    if (button) e.append(' ', el('button', { type: 'button', className: 'text', ...button }));
    e.classList.toggle('warn', mark === true);
    e.classList.toggle('done', mark === 'done');
  }
}

// A short message. With `undo`: { label, act, lapse }, lapse runs once if the button wasn't used.
let toastTimer, lapse;
export function toast(text, undo) {
  if (lapse && !undo) return void setTimeout(toast, 8000, text); // "Undo" stays until its time is over
  closeToast();
  const [message, button] = $('toast').children;
  setText(message, text);
  button.hidden = !undo;
  button.textContent = undo?.label || '';
  button.onclick = () => {
    lapse = null;
    closeToast();
    undo.act();
  };
  lapse = undo?.lapse;
  (document.querySelector('dialog[open]') || document.body).append($('toast')); // an open window would cover it
  $('toast').hidden = false;
  if (!message.classList.contains('busy')) toastTimer = setTimeout(closeToast, 8000); // or else the next message ends it
}
export function closeToast() {
  clearTimeout(toastTimer);
  $('toast').hidden = true;
  lapse?.();
  lapse = null;
}

export const lessMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// Brings something into view that may be below the edge of a small screen
export const seen = (e, block = 'nearest') => e.scrollIntoView({ block, behavior: lessMotion() ? 'auto' : 'smooth' });
