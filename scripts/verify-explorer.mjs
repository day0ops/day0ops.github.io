// Local smoke test for /agent-identity/: drives every stack, chapter, variant and step in dist/.
import { createServer } from 'node:http';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import puppeteer from 'puppeteer';
import { CHAPTERS } from '../src/explorer/chapters/index.ts';
import { ALL_STACKS } from '../src/explorer/stack.ts';

const DIST = resolve('dist');
const BAD_TEXT = ['undefined', 'NaN', '[object Object]'];
const RENDER_TIMEOUT_MS = 2000;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml',
  '.json': 'application/json',
  '.txt': 'text/plain',
  '.woff2': 'font/woff2',
};

const failures = [];
const fail = (where, message) => failures.push(`${where}: ${message}`);

function serve(root) {
  const server = createServer(async (req, res) => {
    let path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = join(root, normalize(path));
    if (!file.startsWith(root + sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

async function checkUnlisted(page, url) {
  await page.goto(url, { waitUntil: 'load' });
  const robots = await page.$eval('meta[name="robots"]', (el) => el.content).catch(() => null);
  if (robots !== 'noindex') fail('robots meta', `expected "noindex", got ${robots}`);

  const sitemaps = (await readdir(DIST)).filter((f) => /^sitemap.*\.xml$/.test(f));
  if (sitemaps.length === 0) fail('sitemap', 'no sitemap files in dist/');
  for (const name of sitemaps) {
    const xml = await readFile(join(DIST, name), 'utf8');
    if (xml.includes('/agent-identity/')) fail('sitemap', `${name} lists /agent-identity/`);
  }
}

function readView(page) {
  return page.evaluate(() => {
    const root = document.getElementById('explorer');
    return {
      render: root?.dataset.render ?? '',
      chapter: root?.dataset.chapter ?? '',
      variant: root?.dataset.variant ?? '',
      step: root?.dataset.step ?? '',
    };
  });
}

/** Moves to a state through the hash, waiting for the explorer to render it. */
async function visit(page, where, slug, variant, step) {
  const before = await readView(page);
  if (before.chapter === slug && before.variant === variant && before.step === String(step)) return;
  await page.evaluate((hash) => (location.hash = hash), `#${slug}/${variant}/${step}`);
  await page
    .waitForFunction(
      (render) => (document.getElementById('explorer')?.dataset.render ?? '') !== render,
      { timeout: RENDER_TIMEOUT_MS },
      before.render,
    )
    .catch(() => fail(where, `no render within ${RENDER_TIMEOUT_MS} ms`));
}

async function checkState(page, where, stack, slug, variant, step) {
  const view = await readView(page);
  if (view.chapter !== slug) fail(where, `data-chapter is "${view.chapter}"`);
  if (view.variant !== variant) fail(where, `data-variant is "${view.variant}"`);
  if (view.step !== String(step)) fail(where, `data-step is "${view.step}"`);
  const pickers = await page.evaluate(() => [
    document.getElementById('idp-picker')?.value,
    document.getElementById('cloud-picker')?.value,
  ]);
  if (pickers[0] !== stack.idp || pickers[1] !== stack.cloud) {
    fail(where, `pickers show ${pickers.join('/')}`);
  }

  const { active, rail, status, live, text } = await page.evaluate(() => {
    const svg = document.querySelector('svg.diagram');
    const attrs = svg
      ? [...svg.querySelectorAll('*')].flatMap((el) => [...el.attributes].map((a) => a.value))
      : [];
    return {
      active: document.querySelector('svg.diagram .is-active') !== null,
      rail: [...document.querySelectorAll('#rail [aria-current]')].map(
        (el) => `${el.dataset.slug}=${el.getAttribute('aria-current')}`,
      ),
      status: document.getElementById('step-status')?.textContent,
      live: document.querySelectorAll('#narration[aria-live], #narration [aria-live]').length,
      text: [
        document.body.innerText,
        document.getElementById('explorer')?.textContent ?? '',
        ...attrs,
      ].join('\n'),
    };
  });
  if (!active) fail(where, 'svg.diagram .is-active missing');
  if (rail.join() !== `${slug}=page`) fail(where, `rail aria-current on [${rail}]`);
  const title = CHAPTERS.find((c) => c.slug === slug)
    .build(stack)
    .variants.find((v) => v.id === variant).steps[step - 1].title;
  if (!status?.startsWith(`Step ${step} of `) || !status.includes(`: ${title}. `)) {
    fail(where, `#step-status reads "${status}"`);
  }
  if (live > 0) fail(where, '#narration is a live region; #step-status announces the step');
  for (const bad of BAD_TEXT) if (text.includes(bad)) fail(where, `page text contains "${bad}"`);
}

const server = await serve(DIST);
const { port } = server.address();
const base = `http://127.0.0.1:${port}/agent-identity/`;
const browser = await puppeteer.launch({ headless: true });
let checked = 0;

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  // Answer third-party requests (fonts, analytics) locally so the run is offline and deterministic.
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (new URL(req.url()).hostname === '127.0.0.1') req.continue();
    else req.respond({ status: 204, body: '' });
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') fail('console', msg.text());
  });
  page.on('pageerror', (err) => fail('pageerror', err.message));

  await checkUnlisted(page, base);

  for (const stack of ALL_STACKS) {
    await page.goto(`${base}?idp=${stack.idp}&cloud=${stack.cloud}`, { waitUntil: 'load' });
    for (const chapter of CHAPTERS) {
      for (const variant of chapter.build(stack).variants) {
        for (let step = 1; step <= variant.steps.length; step++) {
          const where = `${stack.idp}/${stack.cloud} #${chapter.slug}/${variant.id}/${step}`;
          await visit(page, where, chapter.slug, variant.id, step);
          await checkState(page, where, stack, chapter.slug, variant.id, step);
          checked++;
        }
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}

for (const line of failures.slice(0, 50)) console.error(`  FAIL  ${line}`);
if (failures.length > 50) console.error(`  ... and ${failures.length - 50} more`);
console.log(`${checked} states checked, ${failures.length} failures`);
process.exit(failures.length > 0 ? 1 : 0);
