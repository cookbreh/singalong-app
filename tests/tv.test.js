// The browsers of TVs are old, and one word they don't know stops the whole page. This looks for the ones that are easily written
// by habit, in every file that tv.html loads. Run "node --test" in the main folder.
const test = require('node:test');
const assert = require('node:assert');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const read = (name) => readFileSync(join(__dirname, '../app', name), 'utf8');
// Newer than Chromium 68, the browser of LG's TVs from 2020
const NEW_WORDS = [
  /\?\.(?!\d)/,
  /\?\?/,
  /(\|\||&&|\*\*)=/,
  /\d_\d/,
  /\b(globalThis|structuredClone|queueMicrotask|allSettled|fromEntries|createImageBitmap)\b/,
  /\.(replaceAll|matchAll|flat|flatMap|at|findLast|replaceChildren|toSorted|randomUUID|checkVisibility)\(/,
  /\bstatic \w+[;=]/,
  /[{;]\s*#\w+/,
  /^await /m, // outside of every function
];
const NEW_STYLE =
  /\b(clamp|min|max|color-mix)\(|:(is|where|has|focus-visible)\b|\d[dsl]v[hw]\b|\binset:|aspect-ratio|overflow:\s*clip|backdrop-filter|@layer|@container/;
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*/g, '$1');

test('no file of the TV page has a word that its browser may not know', () => {
  const files = new Set([...read('tv.html').matchAll(/src="([\w-]+\.js)/g)].map(([, file]) => file));
  for (const name of files) for (const [, file] of read(name).matchAll(/ from '\.\/([\w-]+\.js)/g)) files.add(file);
  assert.ok(files.has('link.js') && files.has('schnorr.js'));
  for (const name of files)
    for (const word of NEW_WORDS) {
      const [found] = code(read(name)).match(word) || [];
      assert.ok(!found, `${name} has "${found}"`);
    }
  const [style] = code(read('tv.css')).match(NEW_STYLE) || [];
  assert.ok(!style, `tv.css has "${style}"`);
});

// With this table in a typeface, Chromium 68 and 69 lay all letters on top of each other. Without it, they and today's browsers
// take the widths from the letters themselves. It goes away with fontTools: del font['HVAR']
test("the TV's typeface has no table HVAR", () => {
  const fonts = [...read('tv.css').matchAll(/url\(([\w-]+\.woff2)\)/g)].map(([, file]) => file);
  for (const name of fonts) assert.ok(!readFileSync(join(__dirname, '../app', name)).includes('HVAR'), name);
});
