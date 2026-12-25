// Tries the Paste button and a link that comes from a phone's Share menu, in a real browser,
// with a stand-in for YouTube's player (youtube-stand-in.js). It needs no internet.
// Run it from the repository's folder: node tests/paste-browser.mjs
// Its name keeps it out of "node --test", which has to work without a browser.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('..', import.meta.url).pathname;
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};
const server = createServer(async (request, reply) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname)).replace(/\/$/, '/index.html');
  try {
    const body = await readFile(join(ROOT, path));
    reply.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
  } catch {
    reply.writeHead(404).end();
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const APP = `http://127.0.0.1:${server.address().port}/app/`;
const player = await readFile(join(ROOT, 'tests/youtube-stand-in.js'), 'utf8');
const json = (route, status, data = {}) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });

let failed = 0;
function check(name, ok, seen = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + JSON.stringify(seen)}`);
}

const browser = await chromium.launch();
const errors = [];
// A new page. phone: a touch screen. copied: what the device has copied
async function start({ phone = true, copied, address = '' } = {}) {
  const context = await browser.newContext({ ...(phone ? devices['Pixel 7'] : {}), permissions: ['clipboard-read', 'clipboard-write'] });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    const url = new URL(route.request().url());
    if (url.href.startsWith('https://www.youtube.com/iframe_api')) return route.fulfill({ contentType: 'text/javascript', body: player });
    if (url.href.startsWith('https://www.youtube.com/oembed')) return json(route, 200, { title: 'A Shared Song', author_name: 'A Singer' });
    if (url.hostname === 'lrclib.net') return json(route, 404);
    route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(APP + address);
  if (copied !== undefined) await page.evaluate((text) => navigator.clipboard.writeText(text), copied);
  return page;
}
const opens = (page, id) =>
  page
    .waitForFunction(
      (id) => document.body.dataset.view === 'sing' && window.standIn?.opened.at(-1) === id && location.hash === '#song=' + id,
      id,
    )
    .then(
      () => true,
      () => false,
    );

try {
  {
    const page = await start({ copied: 'https://youtu.be/songOneAAAA?si=abc' });
    check('a phone shows the Paste button', await page.locator('#paste').isVisible());
    check('it has a name for screen readers', (await page.getByRole('button', { name: 'Paste', exact: true }).count()) === 1);
    await page.click('#paste');
    check('one tap opens the copied song', await opens(page, 'songOneAAAA'));
    check('with its title', (await page.textContent('#songTitle')) === 'A Shared Song');
  }
  {
    const page = await start({ phone: false, address: '#song=songOneAAAA' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForFunction(() => document.body.dataset.view === 'sing');
    await page.click('#home');
    check('a click on the name opens the Song page', await page.locator('#link').isVisible());
    await page.locator('#resume i').waitFor();
    check('a picture that does not load is a sign, not a broken picture', !(await page.locator('#resume img').count()));
  }
  {
    const page = await start();
    const says = () => page.textContent('#v-song [data-status]');
    await page.click('#tab-sing');
    check('a step that needs a song first says so', (await says()) === 'Choose a song first.', await says());
    await page.click('#tab-edit');
    check('so does Edit', (await says()) === 'Record a song first.', await says());
  }
  {
    const page = await start({ copied: '' });
    await page.click('#paste');
    await page.locator('#suggest .note').waitFor();
    check('with nothing copied it says so', (await page.textContent('#suggest .note')).startsWith('No link was copied.'));
    check('and stays on the Song page', (await page.evaluate(() => document.body.dataset.view)) === 'song');
  }
  {
    const page = await start({ copied: 'see you at eight' });
    const pages = page.context().pages().length;
    await page.click('#paste');
    await page.locator('#suggest .note').waitFor();
    check(
      'copied words that are no link stay where they are: not in the field, not sent anywhere',
      (await page.inputValue('#link')) === '' &&
        page.context().pages().length === pages &&
        (await page.evaluate(() => document.body.dataset.view)) === 'song',
    );
  }
  {
    const page = await start({ phone: false });
    check('a computer with a mouse shows no Paste button', !(await page.locator('#paste').isVisible()));
  }
  {
    const shared = '?title=A%20Shared%20Song&text=' + encodeURIComponent('Watch this https://youtu.be/songTwoAAAA?si=xyz');
    const page = await start({ address: shared });
    check('a link from the Share menu opens its song', await opens(page, 'songTwoAAAA'));
    check('and the address is the short one, without the shared text', (await page.evaluate(() => location.search)) === '');
  }
  {
    const page = await start({ address: '?text=hello' });
    await page.waitForTimeout(500);
    check('shared text without a video opens nothing', (await page.evaluate(() => document.body.dataset.view + location.hash)) === 'song');
  }
  {
    const page = await start();
    const manifest = await page.evaluate(async () => {
      const link = document.querySelector('link[rel=manifest]').href;
      const data = await (await fetch(link)).json();
      const sizes = [];
      for (const icon of data.icons) {
        const picture = await createImageBitmap(await (await fetch(new URL(icon.src, link))).blob());
        sizes.push(`${picture.width}x${picture.height}` === icon.sizes);
      }
      return { ...data, sizes };
    });
    check('the page names its manifest, and the icons have the sizes it says', manifest.sizes.join() === 'true,true', manifest.sizes);
    check(
      'the manifest asks for shared links as text',
      manifest.share_target.method === 'GET' && manifest.share_target.params.text === 'text',
    );
  }
  check('no errors in the pages', !errors.length, errors);
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
