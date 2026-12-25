// A direct connection between two pages, for small messages, for files, and for what the phone's camera sees. The phone calls and the PC answers.
// The phone calls again by itself after a reload, a lock or a lost network, so the PC's page only has to stay open.
// A TV loads this file too (tv-page.js), so nothing here may be newer than Chromium 68: no "?.", for example. tests/tv.test.js finds it.
import { introduce } from './introduce.js?v=39';

const PIECE = 16 * 1024; // bytes of a file in one message
const RING_AGAIN = 2000; // milliseconds
const GIVE_UP = 12000;
const LIVE = 500000; // bits of the live picture in a second
const OLD_VERSION = 3000; // a page with an older version doesn't say where a file should go on
// It tells a device its own address on the internet. Only needed when the two aren't in the same network.
const ICE = [{ urls: 'stun:stun.cloudflare.com:3478' }];

const bytesOf = (text) => new TextEncoder().encode(text);
const packed = (bytes) => btoa(String.fromCharCode(...bytes));
const unpacked = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const hash = async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytesOf(text)));

// It is in the QR code, after the # of the address, so no server ever sees it
export const newSecret = () =>
  packed(crypto.getRandomValues(new Uint8Array(16)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');

// me: 'pc' or 'phone'. onState(linked, reached): `reached` is false if the other page never answered.
// Once linked, both change to a new secret, so a photo of the code is worth nothing: onSecret(secret) tells it.
// onProgress(bytes, size, about), if wanted: how much of a file is sent or has arrived. On both pages.
// onShow(stream), if wanted: what the phone's camera sees, live. Only on the PC.
// relays: true if messages may go through the relays where no direct connection opens, as on some TVs. Only for few and small ones.
// waits(), if wanted: while it is true, no piece of a file is sent. A full line would delay the messages, and with them the song's clock.
export async function openLink(
  secret,
  me,
  { onState, onSecret, onMessage, onFile, onProgress = () => {}, onShow = () => {}, relays = false, waits = () => false },
) {
  let key, notes;
  let peer, talk, files;
  let call; // goes up in smoke with every new attempt, so late notes of the last one are ignored
  let offer; // the PC's side of the call
  let ringing, giveUp;
  let linked = false;
  let closed = false;
  let coming = null; // the file that is arriving. It is kept when the connection breaks, and goes on from there
  const unsent = []; // files the other page doesn't have yet
  let shown = null; // the picture of the phone's camera

  /* Notes, as long as there is no direct connection */
  async function say(note) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytesOf(JSON.stringify({ me, call, ...note })));
    return notes.say(packed([...iv, ...new Uint8Array(sealed)]));
  }
  async function meet() {
    if (notes) notes.close();
    key = await crypto.subtle.importKey('raw', await hash('key ' + secret), 'AES-GCM', false, ['encrypt', 'decrypt']);
    const topic = [...(await hash('topic ' + secret))].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (!closed) notes = introduce(topic, hear);
  }
  async function hear(sealed) {
    let note;
    try {
      const bytes = unpacked(sealed);
      const opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
      note = JSON.parse(new TextDecoder().decode(opened));
    } catch {
      return; // not from the other page
    }
    if (note.me === me || closed || (linked && !through)) return;
    if (note.pub) return useRelays(note.pub);
    if (note.messages) return take(note.messages);
    if (note.anew) return through && lost();
    if (me === 'pc') answer(note);
    else if (note.call === call && note.sdp && !peer.called) {
      const mine = peer;
      mine.called = true; // the same offer may come twice
      clearInterval(ringing);
      await mine.setRemoteDescription({ type: 'offer', sdp: note.sdp });
      if (mine === peer) describe('createAnswer');
    }
  }
  async function answer(note) {
    if (note.sdp) {
      if (note.call === call && peer.signalingState === 'have-local-offer') peer.setRemoteDescription({ type: 'answer', sdp: note.sdp });
    } else if (note.call !== call) {
      if (through) unlink(); // the other page began anew
      call = note.call;
      offer = null;
      try {
        start();
      } catch (e) {
        return relays && offerRelays(); // this browser has no direct connections
      }
      describe('createOffer');
    } else if (offer) say({ sdp: offer }); // it still rings, so it didn't get this
  }
  // The own side of the connection. Waits until all addresses are in it, so that one note is enough.
  async function describe(create) {
    const mine = peer;
    await mine.setLocalDescription(await mine[create]());
    if (mine.iceGatheringState !== 'complete')
      await new Promise((done) => {
        mine.onicegatheringstatechange = () => mine.iceGatheringState === 'complete' && done();
        setTimeout(done, 1500);
      });
    if (mine === peer) say({ sdp: (offer = mine.localDescription.sdp) });
  }
  // The phone rings until the PC answers. If no connection opens in time, it starts again.
  function ring() {
    clearInterval(ringing);
    if (document.hidden || closed) return; // `back` does it. Two open pages would take the connection from each other
    call = newSecret();
    start();
    say();
    ringing = setInterval(say, RING_AGAIN);
    const again = async () => {
      onState(false, false);
      await meet(); // the lines to the relays may be dead without a sign
      ring();
    };
    giveUp = setTimeout(() => {
      if (!relays) return again();
      offerRelays();
      giveUp = setTimeout(again, GIVE_UP / 2);
    }, GIVE_UP);
  }

  /* No direct connection: messages stay notes. Both pages make a key pair, and the new secret comes from the two. So nobody can read
     them who only knows the secret of now: the four letters on a TV are easy to guess */
  let through = false;
  let pair, before, silence;
  const pending = []; // what is said in one moment goes as one note: the relays want few
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  async function offerRelays() {
    pair = pair || crypto.subtle.generateKey(curve, false, ['deriveBits']);
    const { publicKey } = await pair;
    await say({ pub: packed(new Uint8Array(await crypto.subtle.exportKey('raw', publicKey))) });
  }
  async function useRelays(pub) {
    if (!relays || linked) return;
    linked = true;
    clearInterval(ringing);
    clearTimeout(giveUp);
    const old = peer;
    peer = null;
    if (old) old.close();
    await offerRelays(); // the other page needs the key of this one
    const { privateKey } = await pair;
    const theirs = await crypto.subtle.importKey('raw', unpacked(pub), curve, false, []);
    pair = null;
    before = secret; // it stays the right one until the other page is heard with the new one
    secret = packed(new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, privateKey, 256)));
    await meet();
    through = true;
    listen(15000);
    onState(true);
  }
  function take(messages) {
    if (!through) return;
    if (before) onSecret(secret);
    before = null;
    listen();
    messages.forEach(onMessage);
  }
  // The other page says something every few seconds, or once a minute if it is in the background. Or else it is gone
  function listen(patience = 70000) {
    clearTimeout(silence);
    silence = setTimeout(lost, patience);
  }
  // Answers false if the other page can't hear it now
  function tell(message) {
    if (closed) return false;
    if (!through) return !!talk && talk.readyState === 'open' && (talk.send(JSON.stringify(message)), true);
    if (!pending.length) setTimeout(() => say({ messages: pending.splice(0) }), 200);
    pending.push(message);
    return true;
  }

  /* The direct connection */
  function start() {
    clearTimeout(giveUp);
    const old = peer;
    const mine = (peer = new RTCPeerConnection({ iceServers: ICE }));
    if (old) old.close(); // after `peer` has changed, or its end would count as a lost connection
    talk = mine.createDataChannel('talk', { negotiated: true, id: 0 });
    files = mine.createDataChannel('files', { negotiated: true, id: 1 });
    files.binaryType = 'arraybuffer';
    files.bufferedAmountLowThreshold = 64 * 1024;
    talk.onopen = () => {
      clearTimeout(giveUp);
      linked = true;
      notes.close();
      if (me === 'pc') talk.send(JSON.stringify({ secret: newSecret() }));
      onState(true);
      if (shown) show(shown);
    };
    talk.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (!linked) talk.onopen(); // the phone only slept, and the old connection still works
      if (message.secret) {
        if (me === 'phone') talk.send(data); // now the PC changes too
        return onSecret((secret = message.secret));
      }
      if (message.sdp) return agree(message.sdp);
      if (message.from) return unsent[0] && unsent[0].id === message.from && sendPieces(message.at);
      if (!message.got) return onMessage(message);
      if (!unsent[0] || unsent[0].id !== message.got) return;
      unsent.shift().done();
      sendFiles();
    };
    talk.onclose = () => mine === peer && lost();
    mine.ontrack = ({ track }) => onShow(new MediaStream([track]));
    files.onopen = () => sendFiles();
    files.onmessage = ({ data }) => receive(data);
    mine.onconnectionstatechange = () => {
      if (mine !== peer) return;
      clearTimeout(mine.wait);
      if (mine.connectionState === 'failed') lost();
      if (mine.connectionState === 'disconnected') mine.wait = setTimeout(() => mine === peer && lost(), 3000); // often it comes back
    };
  }
  function unlink() {
    linked = through = false;
    clearTimeout(silence);
    onState(false, true);
  }
  async function lost() {
    if (!linked || closed) return; // `giveUp` takes care of it
    unlink();
    secret = before || secret;
    before = null;
    await meet();
    if (me === 'phone') ring();
  }

  /* The live picture. It is added when the connection stands, so the two find each other as fast as without it */
  const halfway = (act) => (what) => act(what).catch(() => {}); // the connection may end halfway. The next one starts it anew
  const show = halfway(async (track) => {
    shown = track;
    const mine = peer;
    if (!linked || (!track && !mine.picture)) return;
    if (mine.picture) return mine.picture.replaceTrack(track);
    mine.picture = mine.addTransceiver(track, { direction: 'sendonly', sendEncodings: [{ maxBitrate: LIVE }] }).sender;
    await mine.setLocalDescription();
    talk.send(JSON.stringify({ sdp: mine.localDescription.sdp }));
  });
  const agree = halfway(async (sdp) => {
    const mine = peer;
    await mine.setRemoteDescription({ type: me === 'pc' ? 'offer' : 'answer', sdp });
    if (me !== 'pc') return;
    await mine.setLocalDescription();
    talk.send(JSON.stringify({ sdp: mine.localDescription.sdp }));
  });

  /* Files: a message that says what comes, an answer that says from where, then the bytes in pieces */
  function receive(data) {
    if (typeof data === 'string') {
      const news = JSON.parse(data);
      if ('at' in news) return void (coming && (coming.goesOn = news.at === coming.have));
      if (!coming || coming.id !== news.id) coming = { ...news, parts: [], have: 0 };
      coming.goesOn = false;
      if (news.resumes && talk.readyState === 'open') talk.send(JSON.stringify({ from: news.id, at: coming.have }));
      return;
    }
    if (!coming.goesOn) Object.assign(coming, { parts: [], have: 0, goesOn: true }); // these bytes start at the beginning
    coming.parts.push(data);
    coming.have += data.byteLength;
    onProgress(coming.have, coming.size, coming.about);
    if (coming.have < coming.size) return;
    const { id, parts, about } = coming;
    const line = talk;
    coming = null;
    // The other page forgets the file now. onFile may take a moment to save it first
    const got = () => line.readyState === 'open' && line.send(JSON.stringify({ got: id }));
    Promise.resolve(onFile(new Blob(parts), about)).then(got, got);
  }
  function sendFiles() {
    const [file] = unsent;
    if (!file || files.readyState !== 'open') return; // it is sent when the connection is back
    const { id, blob, about } = file;
    files.send(JSON.stringify({ id, about, size: blob.size, resumes: true }));
    clearTimeout(file.asking);
    file.asking = setTimeout(sendPieces, OLD_VERSION, 0);
  }
  // from: how many bytes the other page already has, from before the connection broke
  async function sendPieces(from) {
    const [file] = unsent;
    const line = files;
    if (!file || !file.asking || line.readyState !== 'open') return; // not asked, or already answered
    clearTimeout(file.asking);
    file.asking = null;
    const { blob, about } = file;
    if (from) line.send(JSON.stringify({ at: from }));
    let at = from;
    do {
      while (waits()) await new Promise((go) => setTimeout(go, 200));
      // Little is on its way at a time, so the line is soon free when it has to wait
      if (line.bufferedAmount > 256 * 1024) await new Promise((go) => (line.onbufferedamountlow = line.onclose = go));
      const piece = await blob.slice(at, at + PIECE).arrayBuffer();
      if (line.readyState !== 'open') return;
      line.send(piece);
      onProgress(at + piece.byteLength, blob.size, about);
    } while ((at += PIECE) < blob.size); // an empty file is one empty piece
  }

  await meet();
  const back = () => me === 'phone' && !document.hidden && !linked && ring();
  document.addEventListener('visibilitychange', back);
  addEventListener('online', back);
  addEventListener('pagehide', () => peer && peer.close()); // tells the other page at once
  if (me === 'phone') ring();
  else if (relays) say({ anew: true }); // a phone that still speaks through the relays rings again
  return {
    show, // a track, or null. Only on the phone
    say: tell,
    slow: () => through, // the messages go through the relays: then say little
    close() {
      closed = true;
      for (const timer of [ringing, giveUp, silence]) clearTimeout(timer);
      notes.close();
      if (peer) peer.close();
    },
    // Ends when the other page has the whole file. After a break it is sent again.
    sendFile: (blob, about) =>
      new Promise((done) => {
        unsent.push({ id: newSecret(), blob, about, done });
        if (unsent.length === 1) sendFiles();
      }),
  };
}
