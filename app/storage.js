// Recordings on this computer (IndexedDB). The sound is kept apart from the details,
// so the list opens fast and changing a slider saves a few bytes, not the whole recording.
import { toast } from './base.js?v=45';
import { smallWave } from './wave.js?v=45';

let opening;
const open = () =>
  (opening ||= new Promise((ok, no) => {
    const request = indexedDB.open('singalong', 2);
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      const sound = db.createObjectStore('sound');
      if (oldVersion < 1) {
        db.createObjectStore('takes', { keyPath: 'id' });
        db.createObjectStore('files');
        return;
      }
      // Version 1 kept the sound inside the details: move it out
      const cursor = request.transaction.objectStore('takes').openCursor();
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (!c) return;
        const { pcm, ...take } = c.value;
        sound.put(pcm, take.id);
        c.update({ ...take, length: pcm.length / take.sr });
        c.continue();
      };
    };
    request.onblocked = () => toast('Close the other Singalong tabs to see your recordings.');
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      ok(request.result);
    };
    request.onerror = () => no(request.error);
  }));

async function run(stores, mode, work) {
  const t = (await open()).transaction(stores, mode);
  const done = new Promise((ok, no) => {
    t.oncomplete = ok;
    t.onerror = t.onabort = () => no(t.error);
  });
  const request = work((name) => t.objectStore(name));
  // A long recording may arrive only after the end
  const answer = request && new Promise((ok) => (request.onsuccess = () => ok(request.result)));
  t.commit(); // sent at once, so nothing is lost if the page closes right now
  await done;
  return answer;
}

export const loadTakes = () => run(['takes'], 'readonly', (s) => s('takes').getAll());
export const unsaved = new Map(); // sound and video that couldn't be saved stay here while the page is open
export async function loadSound(id) {
  const sound = unsaved.get(id) ?? (await run(['sound'], 'readonly', (s) => s('sound').get(id)));
  return sound instanceof Blob ? new Float32Array(await sound.arrayBuffer()) : sound;
}
export const saveDetails = (take) => {
  const details = unsaved.has('video:' + take.id) ? { ...take, video: undefined } : take; // no video to find next time
  return run(['takes'], 'readwrite', (s) => s('takes').put(details));
};
export function saveTake(take, pcm) {
  take.wave = smallWave(pcm); // for the list
  // Chrome takes at most 133 MB in one piece, that is 11 minutes. As a file it may be longer
  const sound = pcm.length > 3e7 ? new Blob([pcm]) : pcm;
  const save = async () => {
    if (sound !== pcm) await whole(sound);
    return run(['takes', 'sound'], 'readwrite', (s) => {
      s('takes').put(take);
      s('sound').put(sound, take.id);
    });
  };
  // If it doesn't fit, its own parts (below) make room
  const makeRoom = () => run(['files'], 'readwrite', (s) => s('files').delete(partsOf(take.id, 'sound')));
  return save()
    .catch(() => makeRoom().then(save))
    .catch((e) => {
      unsaved.set(take.id, pcm);
      throw e;
    });
}
export function deleteTake(id) {
  unsaved.delete(id);
  unsaved.delete('video:' + id); // see video.js
  return run(['takes', 'sound', 'files'], 'readwrite', (s) => {
    s('takes').delete(id);
    s('sound').delete(id);
    s('files').delete('video:' + id);
    s('files').delete(partsOf(id)); // or the next start would bring it back
  });
}
export const loadFile = (key) => run(['files'], 'readonly', (s) => s('files').get(key));
// A Blob made of other Blobs is not whole at once. If it is saved before, Chromium (seen in version 159) may close completely:
// every window, without a message. Once a byte of it can be read, it is whole
const whole = (file) =>
  file instanceof Blob &&
  Promise.race([file.slice(0, 1).arrayBuffer(), new Promise((_, no) => setTimeout(no, 30000, Error('The file could not be read.')))]);
export async function saveFile(key, file) {
  await whole(file.file || file); // a part (below) holds its video in `file`
  return run(['files'], 'readwrite', (s) => s('files').put(file, key));
}
// A song file stays only as long as there is a recording of it. Another tab may be saving both right now, the recording first:
// so the recordings are looked up after the files.
export async function sweepFiles() {
  const saved = await run(['files'], 'readonly', (s) => s('files').getAllKeys());
  const takes = await loadTakes();
  // The parts of a recording (below) are lists, not names: they are looked after there
  const unused = saved.filter((key) => !Array.isArray(key) && !takes.some((t) => t.song.key === key || 'video:' + t.id === key)); // a video stays with its recording
  return run(['files'], 'readwrite', (s) => unused.forEach((key) => s('files').delete(key)));
}

/* ---------- A recording that isn't finished ---------- */
// The browser may close while you sing. So every second the new sound and video go to the disk, as parts of the recording,
// and the next start makes a recording of them (bringBack in main.js). They are thrown away when the whole recording is saved.
const partsOf = (...key) => IDBKeyRange.bound(['part', ...key], ['part', ...key, []]);
const lockOf = (id) => 'recording ' + id;
// Says to other tabs that this one looks after the recording, as long as this page is open. Answers false if another tab does
export const claim = (id) =>
  new Promise((ok) => {
    if (!navigator.locks) return ok(true);
    navigator.locks.request(lockOf(id), { ifAvailable: true }, (lock) => {
      ok(!!lock);
      return lock && new Promise(() => {});
    });
  });
export const savePart = (id, kind, n, part) => saveFile(['part', id, kind, n], part);
// The same, but answers with the video as it is on the disk. What was in memory can go
export async function moveToDisk(id, n, part) {
  await savePart(id, 'film', n, { ...part, n });
  return (await loadFile(['part', id, 'film', n])).file;
}
export const loadParts = (id, kind) => run(['files'], 'readonly', (s) => s('files').getAll(partsOf(id, kind)));
export const dropParts = (id) => run(['files'], 'readwrite', (s) => s('files').delete(partsOf(id)));
// Not if the recording itself couldn't be saved: then the next start tries it again
export const tidy = (id) => (unsaved.has(id) || unsaved.has('video:' + id) ? undefined : dropParts(id).catch(() => {}));
// The recordings that no open tab is making
export async function unfinished() {
  const keys = await run(['files'], 'readonly', (s) => s('files').getAllKeys(partsOf()));
  const mine = await Promise.all([...new Set(keys.map(([, id]) => id))].map(async (id) => (await claim(id)) && id));
  return mine.filter(Boolean);
}
