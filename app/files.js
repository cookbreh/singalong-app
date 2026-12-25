// "Download" and "Share" on Edit: one file with what was recorded. With a video it holds the picture and the voice.
import { $, closeToast, el, niceTitle, setText, state, toast } from './base.js?v=35';
import { songPlaysAlong, soundFile } from './edit.js?v=35';
import { filmFile } from './video.js?v=35';

const hasFilm = () => !$('film').hidden;
const withMusic = () => songPlaysAlong() && state.song.kind === 'file'; // YouTube's music never goes into a file
const soundName = () => (withMusic() ? 'song' : state.voices.length > 1 ? 'voices' : 'voice');
let making = false;

// The button says what the file will be. A video holds one voice as it was sung: a second one, or the music, is only in the sound
export function nameFiles() {
  setText($('dl'), 'Download ' + (hasFilm() ? 'video' : soundName()));
  setText($('dlSound'), 'Download ' + soundName());
  $('dlSound').hidden = !hasFilm() || soundName() === 'voice';
}

async function makeFile(ofFilm = hasFilm()) {
  if (making) return;
  const { title } = state.take.song;
  const what = ofFilm ? 'video' : { song: 'mix' }[soundName()] || soundName();
  const whose = ofFilm ? '' : state.voices.length > 1 ? 'our ' : 'my ';
  const buttons = [$('dl'), $('dlSound'), $('send')];
  for (const button of buttons) button.disabled = true;
  making = true;
  toast('Making your file…');
  try {
    const blob = await (ofFilm ? filmFile() : soundFile(withMusic()));
    const type = blob.type.split(';')[0]; // without the codecs: other apps don't know them
    const name = niceTitle(title)
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .trim()
      .slice(0, 80);
    return new File([blob], `${name} (${whose}${what}).${type.split('/')[1]}`, { type });
  } catch (e) {
    toast("The file couldn't be made: " + e.message);
  } finally {
    making = false;
    for (const button of buttons) button.disabled = false;
  }
}

function save(file) {
  const href = URL.createObjectURL(file);
  el('a', { href, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}
async function download(ofFilm) {
  const file = await makeFile(ofFilm);
  if (!file) return;
  save(file);
  toast(songPlaysAlong() && state.song?.kind === 'yt' ? "Downloaded. YouTube's music is not in the file." : 'Downloaded.');
}

/* ---------- Share ---------- */
// On a phone, its own window opens with WhatsApp, Instagram and the rest. A computer mostly doesn't have these as apps, and
// their websites take no file from another page: there, the file is saved and the website opens
let shared; // the file in the window
const appsTake = (file) => !!navigator.canShare?.({ files: [file] });
const giveToApps = (file) => navigator.share({ files: [file] });
async function share() {
  const file = await makeFile();
  if (!file) return;
  closeToast(); // "Making your file…"
  if (matchMedia('(hover:none)').matches && appsTake(file)) {
    // Making a long file takes a moment, and then a browser may want another tap first: the window has a button for it
    const error = await giveToApps(file).catch((e) => e);
    if (!error || error.name === 'AbortError') return;
  }
  shared = { file, saved: false };
  $('sendApp').hidden = !appsTake(file);
  for (const link of $('sendDlg').querySelectorAll('.film')) link.hidden = !file.type.startsWith('video/'); // they take no sound files
  $('sendDlg').showModal();
}

$('dl').onclick = () => download();
$('dlSound').onclick = () => download(false);
$('send').onclick = share;
$('sendApp').onclick = () =>
  giveToApps(shared.file).then(
    () => $('sendDlg').close(),
    (e) => e.name !== 'AbortError' && toast("That didn't work. The file may be too large. Choose a website above instead."),
  );
for (const link of $('sendDlg').querySelectorAll('a'))
  link.onclick = () => {
    if (!shared.saved) save(shared.file);
    shared.saved = true;
  };
$('sendDlg').onclose = () => (shared = null); // frees the memory
