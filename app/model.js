// Keeps the speech model of the line finder on this computer, in the browser's private files.
// A download that broke off goes on where it stopped. A file counts only once its SHA-256 is right.
const HOST = 'https://huggingface.co/cqwerity/nemo-fastconformer-ctc-int8/resolve/ca5ce44af6c4380e98bd62d0c3e2009bfbcdc402/multi/';
// Other files need other names here, or the browser keeps using the old ones
const TOKENS = {
  name: 'tokens-1.txt',
  url: HOST + 'tokens.txt',
  size: 24057,
  sha256: 'bc7068b51c00a995dd9562385768b45a9f8ca41fffa5cb11137bdbcc04e7f6f0',
};
export const MODEL = {
  name: 'model-1.onnx',
  url: HOST + 'model.int8.onnx',
  size: 132445134,
  sha256: 'e3ea888bcc90cafdeeedeea26f6e8ca2186d8af7939236e0eb246206f5098c00',
};

async function folder() {
  try {
    // A bucket of its own: if the computer runs out of space, the browser can drop the model and leave the recordings
    const bucket = await navigator.storageBuckets?.open('listener');
    return await (bucket || navigator.storage).getDirectory();
  } catch {
    throw Error("This window can't keep the download. Open Singalong in a normal window.");
  }
}
const hex = (buffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');

export const hasModel = () =>
  folder()
    .then((dir) => dir.getFileHandle(MODEL.name))
    .then(
      () => true,
      () => false,
    );
export async function deleteModel() {
  const dir = await folder();
  for (const { name } of [TOKENS, MODEL]) for (const file of [name, name + '.part']) await dir.removeEntry(file).catch(() => {});
}

// Returns the model and the text of its tokens. Only works in a worker: pages get no direct access to these files.
export async function loadModel(onProgress) {
  const tokens = new TextDecoder().decode(await load(TOKENS, () => {}));
  return { tokens, model: await load(MODEL, onProgress) };
}
async function load({ name, url, size, sha256 }, onProgress) {
  const dir = await folder();
  const ready = await dir.getFileHandle(name).catch(() => null);
  if (ready) return (await ready.getFile()).arrayBuffer();

  const unfinished = await dir.getFileHandle(name + '.part', { create: true });
  const file = await unfinished.createSyncAccessHandle().catch(() => {
    throw Error('Another Singalong tab is loading this file already.');
  });
  try {
    let at = file.getSize();
    if (at < size) {
      // no-store: otherwise the browser would keep a second copy
      const get = (headers) => fetch(url, { cache: 'no-store', headers });
      let reply = at && (await get({ Range: `bytes=${at}-` }).catch(() => null));
      if (reply?.status !== 206) {
        at = 0;
        reply = await get();
      }
      if (!reply.ok) throw Error(`The download didn't work (${reply.status}). Try again later.`);
      file.truncate(at);
      const stream = reply.body.getReader(); // Safari can't use a stream in a for loop
      for (let part; !(part = await stream.read()).done; onProgress(at / size)) at += file.write(part.value, { at });
      file.flush();
    }
    const bytes = new Uint8Array(at);
    file.read(bytes, { at: 0 });
    if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== sha256) {
      file.truncate(0);
      throw Error('The download was damaged. Try again.');
    }
    file.close();
    await unfinished.move(name);
    return bytes.buffer;
  } catch (e) {
    if (e.name === 'QuotaExceededError') {
      file.truncate(0);
      throw Error(`Not enough free space on this computer: ${Math.ceil(size / 1e6)} MB are needed.`);
    }
    if (e.name === 'TypeError') throw Error('The download broke off. Try again: it goes on where it stopped.');
    throw e;
  } finally {
    file.close();
  }
}
