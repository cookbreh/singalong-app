// Checks what is kept in step by hand: the version number in all files, and the ZIP with the browser extension.
// Run "node --test" in the main folder.
const test = require('node:test');
const assert = require('node:assert');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { inflateRawSync } = require('node:zlib');

const folder = (name) => join(__dirname, '..', name);
const app = readdirSync(folder('app'));
const texts = app.filter((name) => /\.(html|css|js)$/.test(name)).map((name) => [name, readFileSync(join(folder('app'), name), 'utf8')]);
const version = Object.fromEntries(texts)['index.html'].match(/name="singalong-version" content="(\d+)"/)[1];

test('the same version number everywhere', () => {
  for (const [name, text] of texts)
    for (const [found, number] of text.matchAll(/\?v=(\d+)/g)) assert.equal(number, version, `${name} has ${found}`);
});

test('every file that is loaded has the version number', () => {
  for (const [name, text] of texts)
    for (const [, file, query] of text.matchAll(/['"`](?:\.\/)?([\w-]+\.(?:js|css))(\?v=\d)?/g))
      if (app.includes(file)) assert.ok(query, `${name} loads ${file} without "?v="`);
});

test('index.html asks early for every file that main.js needs', () => {
  const read = (name) => readFileSync(join(folder('app'), name), 'utf8');
  const needed = new Set(['main.js']);
  for (const name of needed) for (const [, file] of read(name).matchAll(/ from '\.\/([\w-]+\.js)/g)) needed.add(file);
  const early = [...read('index.html').matchAll(/modulepreload" href="([\w-]+\.js)/g)].map(([, file]) => file);
  assert.deepEqual(early.sort(), [...needed].sort());
});

// { name: contents } of a ZIP. The list at its end says where each file is
function unzip(zip) {
  const files = {};
  const end = zip.lastIndexOf('PK\x05\x06');
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left; left--) {
    const [nameLength, extra, comment] = [28, 30, 32].map((k) => zip.readUInt16LE(at + k));
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const start = zip.readUInt32LE(at + 42);
    const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
    const packed = zip.subarray(from, from + zip.readUInt32LE(at + 20));
    files[name] = zip.readUInt16LE(at + 10) ? inflateRawSync(packed) : packed;
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

test('app/singalong-button.zip holds the files of the folder "extension"', () => {
  const zipped = unzip(readFileSync(join(folder('app'), 'singalong-button.zip')));
  const names = readdirSync(folder('extension'));
  assert.deepEqual(Object.keys(zipped).sort(), names.sort());
  for (const name of names)
    assert.ok(zipped[name].equals(readFileSync(join(folder('extension'), name))), `${name} is another version in the ZIP`);
});
