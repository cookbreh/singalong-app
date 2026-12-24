// Your recordings on your other device. One device shows a QR code, the other scans it,
// and each sends the other the recordings it doesn't have yet. They talk directly, like the phone in a duet (link.js).
import { $, clamp, say, setText, toast } from './base.js?v=18';
import { loadSound } from './storage.js?v=18';
import { newSecret, openLink } from './link.js?v=18';
import { qrCode } from './qr.js?v=18';
import { WEBSITE } from './duet.js?v=18';

let mine; // main.js keeps the recordings: { all(), keep(take, pcm) }
export const onShare = (hooks) => (mine = hooks);
let link;

const isTake = (t) =>
  [t?.id, t?.song?.key, t?.song?.title].every((text) => typeof text === 'string') && t.sr > 0 && Number.isFinite(t.start) && !!t.fx;

// me: 'pc' shows the code, 'phone' scanned it (see link.js). tell(text, warn) shows how far it is.
async function copy(secret, me, tell, onSecret = () => {}) {
  let sent = 0;
  let got = 0;
  let sending, mineDone, theirsDone;
  const show = () =>
    tell(
      mineDone && theirsDone
        ? `Done. Received: ${got}. Sent: ${sent}.`
        : `Copying… Received: ${got}. Sent: ${sent}. Keep this page open on both devices.`,
    );
  async function send(have) {
    if (sending) return; // after a break the other device asks again, and link.js sends the rest by itself
    sending = true;
    show();
    for (const take of mine.all().filter((t) => !have.includes(t.id))) {
      const pcm = await loadSound(take.id).catch(() => null);
      if (!pcm) continue;
      await link.sendFile(new Blob([new Int16Array(pcm.map((v) => clamp(v, -1, 1) * 32767))]), { take });
      sent++;
      show();
    }
    mineDone = true;
    link.say({ over: true });
    show();
  }
  link = await openLink(secret, me, {
    onSecret,
    onState(linked, reached) {
      if (linked) return link.say({ have: mine.all().map((t) => t.id) });
      if (mineDone && theirsDone) return;
      tell(reached ? 'The connection broke. Trying again…' : "The other device doesn't answer. Are both in the same Wi-Fi?", true);
    },
    onMessage({ have, over }) {
      if (Array.isArray(have)) send(have);
      if (over) theirsDone = true;
      if (over) show();
    },
    async onFile(file, { take }) {
      if (!isTake(take)) return;
      const pcm = new Float32Array(new Int16Array(await file.arrayBuffer())).map((v) => v / 32767);
      await mine.keep({ ...take, length: pcm.length / take.sr }, pcm);
      got++;
      show();
    },
  });
}

// This device shows the code
$('shareBtn').onclick = () => {
  $('setDlg').close();
  $('shareDlg').showModal();
  if (link) return;
  const secret = newSecret();
  const page = location.protocol === 'https:' ? location.origin + location.pathname : WEBSITE;
  $('shareCode').replaceChildren(qrCode(page + '#copy=' + secret));
  const tell = (text, warn) => {
    setText($('shareMsg'), text);
    $('shareMsg').classList.toggle('warn', !!warn);
    if (text.startsWith('Done') && !$('shareDlg').open) toast('Your recordings are copied. ' + text);
  };
  copy(secret, 'pc', tell, () => ($('shareCode').hidden = true)); // the code works once
};

// This device scanned the code. It asks first: who scans a stranger's code would send them their recordings.
export function copyHere(secret) {
  if (link) return location.reload(); // another code was scanned
  history.replaceState(null, '', location.pathname); // the code works once
  say('Did you just scan this on your own device? Then both devices get the recordings of the other.', false, {
    textContent: 'Copy recordings',
    onclick() {
      say('Connecting to the other device…');
      copy(secret, 'phone', say);
    },
  });
}
