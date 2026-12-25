// Recordings on this computer (IndexedDB). The sound is kept apart from the details,
// so the list opens fast and changing a slider saves a few bytes, not the whole recording.
import { toast } from './base.js?v=28';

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
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction(stores, mode);
    const request = work((name) => t.objectStore(name));
    t.commit(); // sent at once, so nothing is lost if the page closes right now
    t.oncomplete = () => ok(request?.result);
    t.onerror = t.onabort = () => no(t.error);
  });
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
export const saveTake = (take, pcm) =>
  run(['takes', 'sound'], 'readwrite', (s) => {
    s('takes').put(take);
    // Chrome takes at most 133 MB in one piece, that is 11 minutes. As a file it may be longer
    s('sound').put(pcm.length > 3e7 ? new Blob([pcm]) : pcm, take.id);
  }).catch((e) => {
    unsaved.set(take.id, pcm);
    throw e;
  });
export function deleteTake(id) {
  unsaved.delete(id);
  unsaved.delete('video:' + id); // see video.js
  return run(['takes', 'sound', 'files'], 'readwrite', (s) => {
    s('takes').delete(id);
    s('sound').delete(id);
    s('files').delete('video:' + id);
  });
}
export const loadFile = (key) => run(['files'], 'readonly', (s) => s('files').get(key));
export const saveFile = (key, file) => run(['files'], 'readwrite', (s) => s('files').put(file, key));
// A song file stays only as long as there is a recording of it. Another tab may be saving both right now, the recording first:
// so the recordings are looked up after the files.
export async function sweepFiles() {
  const saved = await run(['files'], 'readonly', (s) => s('files').getAllKeys());
  const takes = await loadTakes();
  const unused = saved.filter((key) => !takes.some((t) => t.song.key === key || 'video:' + t.id === key)); // a video stays with its recording
  return run(['files'], 'readwrite', (s) => unused.forEach((key) => s('files').delete(key)));
}
