// Before two pages have a direct connection, they must swap a few short notes. Public Nostr relays pass them on. The notes are
// encrypted (see link.js), so a relay sees only a random topic, noise and the address of the visitor. It doesn't keep them.
import { hex, schnorr, unhex } from './schnorr.js?v=18';

// Run by volunteers, so all are used at once and the first that delivers a note wins. They answered in a test in December 2026.
const RELAYS = ['relay.primal.net', 'relay.snort.social', 'relay.ditto.pub', 'relay.nostr.net', 'nostr.sathoarder.com', 'nostr.data.haus'];
const KIND = 25395; // any number from 20000 to 29999 means: pass it on, don't keep it

// A connection to one relay that opens again when it closes
function openLine(url, onOpen, onNote) {
  let socket, waiting;
  let closed = false;
  let pause = 500;
  const send = (note) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(note));
    else waiting = note; // only the newest note still matters
  };
  (function open() {
    socket = new WebSocket(url);
    socket.onopen = () => {
      pause = 500;
      send(onOpen);
      if (waiting) send(waiting);
      waiting = null;
    };
    socket.onmessage = ({ data }) => onNote(JSON.parse(data));
    socket.onclose = () => !closed && setTimeout(open, (pause = Math.min(pause * 2, 15000)));
  })();
  return {
    send,
    close() {
      closed = true;
      socket.close();
    },
  };
}

// hear(text) gets the notes of the other page
export function introduce(topic, hear) {
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const pubkey = hex(schnorr.getPublicKey(secret));
  const heard = new Set();
  const lines = RELAYS.map((relay) =>
    openLine('wss://' + relay, ['REQ', 'duet', { kinds: [KIND], '#x': [topic] }], ([type, , note]) => {
      if (type !== 'EVENT' || note.pubkey === pubkey || heard.has(note.content)) return;
      heard.add(note.content);
      hear(note.content);
    }),
  );
  return {
    async say(content) {
      const created_at = Math.floor(Date.now() / 1000);
      const tags = [['x', topic]];
      const text = new TextEncoder().encode(JSON.stringify([0, pubkey, created_at, KIND, tags, content]));
      const id = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', text)));
      const sig = hex(await schnorr.signAsync(unhex(id), secret));
      for (const line of lines) line.send(['EVENT', { id, pubkey, created_at, kind: KIND, tags, content, sig }]);
    },
    close: () => lines.forEach((line) => line.close()),
  };
}
