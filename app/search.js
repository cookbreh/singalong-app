// The song field: a pasted link or, with a key in Settings, suggestions from YouTube while you type.
// Uses YouTube's official search. Google gives every key 100 free searches a day,
// so it waits until you pause typing and never asks the same thing twice.
import { $, el, niceTitle, say, setText, settings } from './base.js?v=45';
import { OWNER_BLOCKS } from './player.js?v=45';
import { guessSong, linkedList, linkedVideo } from './titles.js?v=45';

const API = 'https://www.googleapis.com/youtube/v3/';
const PAUSE = 500; // ms
const website = location.origin + '/*'; // how Google wants the app's address written
const answers = new Map();
let timer, request, picked, blocked;

export const hasKey = () => !!settings.get('ytKey');
export const isLink = (text) => /^(https?:\/\/|www\.|youtu)\S+$/i.test(text);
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
    throw Error('This key works, but "YouTube Data API v3" is not enabled for it yet (step 2 of the guide).');
  if (/REFERRER_BLOCKED|API_KEY_SERVICE_BLOCKED/i.test(reasons))
    throw Error(`This key is limited to another website or service. Allow ${website} and "YouTube Data API v3".`);
  if (/API_KEY_INVALID|keyInvalid/i.test(reasons)) throw Error('YouTube does not accept this key. Check that you copied all of it.');
  throw Error(`YouTube search answered with an error (${reply.status}).`);
}

export async function findVideos(text, { signal } = {}) {
  const q = text.toLowerCase().replace(/\s+/g, ' ');
  if (!answers.has(q)) {
    // Only videos that are allowed to play outside youtube.com
    const params = { part: 'snippet', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', maxResults: 10, q };
    const { items } = await ask('search', params, settings.get('ytKey'), signal);
    const songs = items.map(({ id, snippet }) => ({
      kind: 'yt',
      key: id.videoId,
      title: plainText(snippet.title),
      author: plainText(snippet.channelTitle),
      image: snippet.thumbnails.medium?.url || snippet.thumbnails.default.url,
    }));
    answers.set(q, songs);
  }
  return answers.get(q);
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

// YouTube has a small picture of every video. An audio file has none, and offline there is none either: then a sign stands there
export function picture({ kind, key, image }) {
  const sign = el('i', { className: 'i pic' });
  if (kind === 'file') return sign;
  const img = el('img', { className: 'pic', loading: 'lazy', alt: '' });
  img.onerror = () => img.replaceWith(sign);
  img.onload = () => img.naturalWidth === 120 && img.onerror(); // YouTube's own grey picture for a video that is gone
  img.src = image || `https://i.ytimg.com/vi/${key}/mqdefault.jpg`;
  return img;
}
export const card = (song) => [
  picture(song),
  el('span', {}, el('b', { textContent: niceTitle(song.title) }), el('small', { textContent: song.author })),
];
function suggest(songs) {
  if (!songs.length) return open(note('YouTube found nothing. Try other words.'));
  open(
    ...songs
      .slice(0, 5)
      .map((song, i) => el('li', { id: 'option-' + i, role: 'option', ariaSelected: 'false', onclick: () => pick(song) }, ...card(song))),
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
  const mine = (request = new AbortController());
  try {
    const songs = await findVideos(text, mine);
    if (!mine.signal.aborted) suggest(songs);
  } catch (e) {
    if (!mine.signal.aborted)
      open(
        note(
          e.message,
          button('Settings', () => openSettings()),
        ),
      );
  }
}

$('link').oninput = ({ inputType }) => {
  const text = $('link').value.trim();
  clearTimeout(timer);
  if (hasKey() && text.length > 1 && !isLink(text)) return void (timer = setTimeout(search, PAUSE, text));
  close();
  // A pasted link starts by itself
  if (/Paste|Drop/.test(inputType) && isLink(text) && (linkedVideo(text) || linkedList(text))) $('loadForm').requestSubmit();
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
  if (!isLink(text)) {
    if (hasKey()) return search(text);
    window.open('https://www.youtube.com/results?search_query=' + encodeURIComponent(text), '_blank', 'noopener');
    return open(note('YouTube opened in a new tab. Copy the link of your song there and paste it here.'));
  }
  if (!linkedVideo(text) && !linkedList(text))
    return open(note('That is not a link to a YouTube video or playlist. Open it on YouTube and copy its link.'));
  close();
  $('link').value = '';
  picked.link(text);
};

/* ---------- Paste: one tap on a phone, instead of holding the field ---------- */
$('paste').hidden = !navigator.clipboard?.readText;
$('paste').onclick = async () => {
  const text = (await navigator.clipboard.readText().catch(() => '')).trim();
  // Only a link goes on by itself: other words that were copied are nobody else's business
  if (!isLink(text)) return open(note('No link was copied. On YouTube, press Share under the song, then Copy link, and come back.'));
  $('link').value = text;
  $('loadForm').requestSubmit();
};

/* ---------- A video that only plays on YouTube itself ---------- */
export async function findOtherUpload(song) {
  if (!hasKey())
    return say(OWNER_BLOCKS + ' Try another upload. With a free Google key, the app finds one for you.', true, {
      textContent: 'Add your key',
      onclick: () => openSettings(song),
    });
  say(OWNER_BLOCKS + ' Looking for another upload…', true);
  request?.abort();
  const mine = (request = new AbortController());
  // YouTube tells the title of such a video only with a key. This doesn't use up a search.
  const details = await ask('videos', { part: 'snippet', id: song.key }, settings.get('ytKey'), mine.signal).catch(() => null);
  if (mine.signal.aborted) return;
  const video = details?.items[0]?.snippet;
  say(OWNER_BLOCKS + (video ? ' Choose another upload above.' : ' Try another upload of the song.'), true);
  if (!video) return;
  const { artist, track } = guessSong({ title: video.title, author: video.channelTitle });
  $('link').value = `${artist} ${track}`.trim();
  search($('link').value);
}

/* ---------- Settings: the free key for YouTube's search ---------- */
function drawSearch() {
  const on = hasKey();
  document.body.classList.toggle('can-search', on);
  $('link').placeholder = on ? 'Song name or link' : 'Paste a YouTube link';
  $('go').textContent = on ? 'Search' : 'Continue';
  $('ytKey').value = settings.get('ytKey', '');
  setText($('keyMsg'), on ? 'Search is on.' : 'Search is off. You can always paste links.');
}
// song: the blocked video that the key is needed for
function openSettings(song) {
  blocked = song;
  drawSearch();
  $('setDlg').showModal();
}
$('keyForm').onsubmit = async (e) => {
  e.preventDefault();
  const key = $('ytKey').value.trim();
  setText($('keyMsg'), 'Checking…');
  try {
    if (key) await ask('videos', { part: 'id', id: 'M7lc1UVf-VE' }, key); // doesn't use up a search
    settings.set('ytKey', key);
    drawSearch();
    if (!key || !blocked) return;
    $('setDlg').close();
    findOtherUpload(blocked);
  } catch (err) {
    setText($('keyMsg'), err.message);
  }
};
$('setDlg').onclose = () => $('link').focus();
$('setBtn').onclick = $('turnOn').onclick = () => openSettings();
$('keyHelp').onclick = () => $('keyDlg').showModal();
$('keyDlg').onclose = () => $('ytKey').focus();
$('website').textContent = website;
drawSearch();

// handlers: song({ kind, key, title, author }) for a suggestion, link(text) for a pasted link
export const onPick = (handlers) => (picked = handlers);
