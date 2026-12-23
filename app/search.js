// The song field: suggestions from YouTube while you type, or a pasted link.
// Uses YouTube's official search. Google gives every key 100 free searches a day,
// so it waits until you pause typing and never asks the same thing twice.
import { $, el, niceTitle, settings } from './base.js';

const API = 'https://www.googleapis.com/youtube/v3/';
const PAUSE = 500; // ms
const website = location.origin + '/*'; // how Google wants the app's address written
const answers = new Map();
let timer, request, picked;

const linkedVideo = (text) => text.match(/(?:youtu\.be\/|[?&]v=|\/(?:shorts|embed|live)\/)([\w-]{11})(?![\w-])/)?.[1];
const isLink = (text) => /^(https?:\/\/|www\.|youtu)\S+$/i.test(text);
const plainText = (html) => new DOMParser().parseFromString(html, 'text/html').body.textContent; // titles arrive with &amp; and the like

async function ask(path, params, key, signal) {
  const reply = await fetch(API + path + '?' + new URLSearchParams({ ...params, key }), { signal }).catch((e) => {
    throw e.name === 'AbortError' ? e : Error("Couldn't reach YouTube. Check your internet connection.");
  });
  const data = await reply.json();
  if (reply.ok) return data;
  const reasons = JSON.stringify(data.error || {});
  if (/quotaExceeded|dailyLimit|rateLimit|RESOURCE_EXHAUSTED/i.test(reasons))
    throw Error("Today's free searches are used up. Paste a YouTube link instead, or try again tomorrow.");
  if (/accessNotConfigured|SERVICE_DISABLED/i.test(reasons))
    throw Error('This key works, but "YouTube Data API v3" is not enabled for it yet (step 1).');
  if (/REFERRER_BLOCKED|API_KEY_SERVICE_BLOCKED/i.test(reasons))
    throw Error(`This key is limited to another website or service. Allow ${website} and "YouTube Data API v3".`);
  if (/API_KEY_INVALID|keyInvalid/i.test(reasons)) throw Error('YouTube does not accept this key. Check that you copied all of it.');
  throw Error(`YouTube search answered with an error (${reply.status}).`);
}

async function findVideos(text, signal) {
  const question = text.toLowerCase().replace(/\s+/g, ' ');
  if (!answers.has(question)) {
    // Only videos that are allowed to play outside youtube.com
    const params = { part: 'snippet', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', maxResults: 5, q: question };
    const { items } = await ask('search', params, settings.get('ytKey'), signal);
    const songs = items.map(({ id, snippet }) => ({
      kind: 'yt',
      key: id.videoId,
      title: plainText(snippet.title),
      author: plainText(snippet.channelTitle),
      image: snippet.thumbnails.medium?.url || snippet.thumbnails.default.url,
    }));
    answers.set(question, songs);
  }
  return answers.get(question);
}

const options = () => [...$('suggest').querySelectorAll('[role=option]')];
function close() {
  clearTimeout(timer);
  request?.abort();
  $('suggest').hidden = true;
  $('link').setAttribute('aria-expanded', 'false');
  $('link').removeAttribute('aria-activedescendant');
}
function open(...rows) {
  $('suggest').replaceChildren(...rows);
  $('suggest').hidden = false;
  $('link').setAttribute('aria-expanded', 'true');
  $('link').removeAttribute('aria-activedescendant');
}
const note = (text, ...buttons) => el('li', { className: 'note', role: 'presentation' }, el('span', { textContent: text }), ...buttons);
const button = (textContent, onclick) => el('button', { type: 'button', className: 'text', textContent, onclick });

function suggest(songs) {
  if (!songs.length) return open(note('YouTube found nothing. Try other words.'));
  open(
    ...songs.map((song, i) =>
      el(
        'li',
        { id: 'option-' + i, role: 'option', ariaSelected: 'false', onclick: () => pick(song) },
        el('img', { src: song.image, alt: '', width: 112, height: 63 }),
        el('span', {}, el('b', { textContent: niceTitle(song.title) }), el('small', { textContent: song.author })),
      ),
    ),
    note('Results from YouTube. Not there? Paste a YouTube link above.'),
  );
}
function pick({ image, ...song }) {
  close();
  $('link').value = '';
  picked.song(song);
}
function mark(step) {
  const all = options();
  if (!all.length) return;
  const at = all.findIndex((o) => o.ariaSelected === 'true');
  const next = all[(at + step + all.length + (at < 0 && step < 0)) % all.length];
  for (const o of all) o.ariaSelected = String(o === next);
  $('link').setAttribute('aria-activedescendant', next.id);
  next.scrollIntoView({ block: 'nearest' });
}

async function search(text) {
  request?.abort();
  if (!settings.get('ytKey')) {
    const elsewhere = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(text);
    return open(
      note(
        'Turn on YouTube search once, then songs appear here while you type.',
        button('Turn on', openKeyWindow),
        button('Search on youtube.com', () => window.open(elsewhere, '_blank', 'noopener')),
      ),
    );
  }
  const mine = (request = new AbortController());
  try {
    const songs = await findVideos(text, mine.signal);
    if (!mine.signal.aborted) suggest(songs);
  } catch (e) {
    if (!mine.signal.aborted) open(note(e.message, button('Search settings', openKeyWindow)));
  }
}

$('link').oninput = () => {
  const text = $('link').value.trim();
  clearTimeout(timer);
  if (text.length < 2 || isLink(text)) return close();
  timer = setTimeout(search, PAUSE, text);
};
$('link').onkeydown = (e) => {
  if (e.key === 'Escape') close();
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  mark(e.key === 'ArrowDown' ? 1 : -1);
};
$('loadForm').onsubmit = (e) => {
  e.preventDefault();
  const text = $('link').value.trim();
  const marked = options().find((o) => o.ariaSelected === 'true');
  if (!text) return $('link').focus();
  if (marked && !$('suggest').hidden) return marked.click();
  clearTimeout(timer);
  if (!isLink(text)) return search(text);
  const id = linkedVideo(text);
  if (!id) return open(note('That is not a link to one YouTube video. Open the video on YouTube and copy its link.'));
  close();
  $('link').value = '';
  picked.link(id);
};

/* ---------- The free key for YouTube's search ---------- */
function openKeyWindow() {
  $('ytKey').value = settings.get('ytKey', '');
  $('keyMsg').textContent = '';
  $('keyDlg').showModal();
}
$('keyForm').onsubmit = async (e) => {
  e.preventDefault();
  const key = $('ytKey').value.trim();
  $('keyMsg').textContent = 'Checking…';
  try {
    if (key) await ask('videos', { part: 'id', id: 'M7lc1UVf-VE' }, key); // doesn't use up a search
    settings.set('ytKey', key);
    $('keyDlg').close();
    $('link').focus();
    if (key) $('link').oninput();
  } catch (err) {
    $('keyMsg').textContent = err.message;
  }
};
for (const e of document.querySelectorAll('[data-origin]')) e.textContent = website;

// handlers: song({ kind, key, title, author }) for a suggestion, link(id) for a pasted link
export const onPick = (handlers) => (picked = handlers);
