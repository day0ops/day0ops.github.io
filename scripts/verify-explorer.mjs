// Local smoke test for /agent-identity/: drives the overview and every stack, chapter, variant and
// step in dist/ in both themes, then checks layout overflow, the drawer, presentation mode and
// playback.
import { createServer } from 'node:http';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import puppeteer from 'puppeteer';
import { CHAPTERS } from '../src/explorer/chapters/index.ts';
import { CAST_NODES, WHICH_FLOW_WHEN, guideRefs } from '../src/explorer/overview.ts';
import { ALL_STACKS, CLOUDS, DEFAULT_STACK, IDPS } from '../src/explorer/stack.ts';

const DIST = resolve('dist');
const BAD_TEXT = ['undefined', 'NaN', '[object Object]'];
const RENDER_TIMEOUT_MS = 2000;
const THEMES = ['dark', 'light'];
const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 768, height: 1024 },
  { width: 375, height: 812 },
];
// The default stack, plus Entra, whose chapters swap in different flows.
const LAYOUT_STACKS = [DEFAULT_STACK, { idp: 'entra', cloud: 'azure' }];
const STAMP = 'Verified against agentgateway Enterprise 2026.12';
const RAW_CAPTION = 'Illustrative token. The signature is not real.';
const YAML_CAPTION = 'Names and hosts are illustrative.';
// The player advances every 2400 ms at 1x.
const STEP_MS_2X = 1200;
const SLUGS = CHAPTERS.map((c) => c.slug);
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
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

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

/** A page in the given theme that answers third-party requests locally and records errors. */
async function openPage(browser, theme) {
  const page = await browser.newPage();
  await page.setViewport(VIEWPORTS[0]);
  await page.evaluateOnNewDocument((value) => {
    localStorage.setItem('day0ops-theme', value);
    localStorage.setItem('day0ops-analytics-consent', 'denied');
  }, theme);
  // Answer third-party requests (fonts, analytics) locally so the run is offline and deterministic.
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (new URL(req.url()).hostname === '127.0.0.1') req.continue();
    else req.respond({ status: 204, body: '' });
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') fail(`console (${theme})`, msg.text());
  });
  page.on('pageerror', (err) => fail(`pageerror (${theme})`, err.message));
  return page;
}

async function load(page, url, where, theme) {
  await page.goto(url, { waitUntil: 'load' });
  const shown = await page.evaluate(() => document.documentElement.dataset.theme);
  if (shown !== theme) fail(where, `data-theme is "${shown}", expected "${theme}"`);
}

async function checkUnlisted(browser, url) {
  const page = await openPage(browser, 'dark');
  await page.goto(url, { waitUntil: 'load' });
  const robots = await page.$eval('meta[name="robots"]', (el) => el.content).catch(() => null);
  if (robots !== 'noindex') fail('robots meta', `expected "noindex", got ${robots}`);

  const sitemaps = (await readdir(DIST)).filter((f) => /^sitemap.*\.xml$/.test(f));
  if (sitemaps.length === 0) fail('sitemap', 'no sitemap files in dist/');
  for (const name of sitemaps) {
    const xml = await readFile(join(DIST, name), 'utf8');
    if (xml.includes('/agent-identity/')) fail('sitemap', `${name} lists /agent-identity/`);
  }
  await page.close();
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

async function waitForRender(page, where, before) {
  await page
    .waitForFunction(
      (render) => (document.getElementById('explorer')?.dataset.render ?? '') !== render,
      { timeout: RENDER_TIMEOUT_MS },
      before,
    )
    .catch(() => fail(where, `no render within ${RENDER_TIMEOUT_MS} ms`));
}

/** Moves to a state through the hash, waiting for the explorer to render it. */
async function visit(page, where, slug, variant, step) {
  const before = await readView(page);
  if (before.chapter === slug && before.variant === variant && before.step === String(step)) return;
  await page.evaluate((hash) => (location.hash = hash), `#${slug}/${variant}/${step}`);
  await waitForRender(page, where, before.render);
}

/** Every state of the given stacks: chapter, built content, variant and 1-based step. */
function* states(stacks) {
  for (const stack of stacks) {
    for (const chapter of CHAPTERS) {
      const content = chapter.build(stack);
      for (const variant of content.variants) {
        for (let step = 1; step <= variant.steps.length; step++) {
          const where = `${stack.idp}/${stack.cloud} #${chapter.slug}/${variant.id}/${step}`;
          yield { where, stack, chapter, content, variant, step };
        }
      }
    }
  }
}

/** Text of the page, the explorer and every SVG attribute, for the bad-text scan. */
function pageText(page) {
  return page.evaluate(() => {
    const attrs = [...document.querySelectorAll('#explorer svg *')].flatMap((el) =>
      [...el.attributes].map((a) => a.value),
    );
    return [
      document.body.innerText,
      document.getElementById('explorer')?.textContent ?? '',
      ...attrs,
    ].join('\n');
  });
}

// The three renderings of the cast: both maps and the phone list.
const CAST_VIEWS = [
  '#overview svg.cast-map[data-layout="wide"]',
  '#overview svg.cast-map[data-layout="compact"]',
  '#overview .cast-list',
];

/** The landing: rail entry, cast, flow guide and start button, named for the stack. */
async function checkOverview(page, where, stack) {
  const view = await readView(page);
  if (view.chapter !== 'overview') fail(where, `data-chapter is "${view.chapter}"`);
  const got = await page.evaluate((views) => {
    const shown = (el) => el !== null && el.getClientRects().length > 0;
    const start = document.querySelector('#overview a.start');
    return {
      current: document
        .querySelector('#rail a[data-slug="overview"]')
        ?.getAttribute('aria-current'),
      overview: shown(document.getElementById('overview')),
      chapter: shown(document.getElementById('chapter-view')),
      casts: views.map((selector) => {
        const cast = document.querySelector(selector);
        const label = (id) =>
          cast?.querySelector(`[data-node="${id}"] :is(.node-label, .cast-name)`)?.textContent;
        return {
          selector,
          shown: shown(cast),
          nodes: [...(cast?.querySelectorAll('[data-node]') ?? [])].map((el) => el.dataset.node),
          linked: [...(cast?.querySelectorAll('a[data-node]') ?? [])].map(
            (el) => `${el.dataset.node}:${el.dataset.chapter}`,
          ),
          idp: label('idp'),
          model: label('model'),
        };
      }),
      rows: [...document.querySelectorAll('#overview .flow-guide tbody tr')].map(
        (tr) => tr.textContent,
      ),
      rowLinks: [...document.querySelectorAll('#overview .flow-guide a[data-chapter]')].map(
        (el) => `${el.dataset.chapter} ${el.getAttribute('href')}`,
      ),
      start: start ? `${start.textContent?.trim()} ${start.getAttribute('href')}` : null,
    };
  }, CAST_VIEWS);
  if (got.current !== 'page') fail(where, `rail Overview entry has aria-current "${got.current}"`);
  if (!got.overview || got.chapter) fail(where, 'the overview is not the view shown');
  if (!got.casts.some((cast) => cast.shown)) fail(where, 'no cast map or list is shown');
  const ids = CAST_NODES.map((node) => node.id);
  const linked = CAST_NODES.filter((node) => SLUGS.includes(node.chapter)).map(
    (node) => `${node.id}:${node.chapter}`,
  );
  for (const cast of got.casts) {
    const at = `${where} ${cast.selector}`;
    if (cast.nodes.join() !== ids.join()) fail(at, `cast nodes [${cast.nodes}]`);
    if (cast.linked.join() !== linked.join()) {
      fail(at, `linked nodes [${cast.linked}], expected [${linked}]`);
    }
    if (cast.idp !== IDPS[stack.idp].name) fail(at, `IdP node reads "${cast.idp}"`);
    if (cast.model !== CLOUDS[stack.cloud].name) fail(at, `model node reads "${cast.model}"`);
  }
  if (got.rows.length !== WHICH_FLOW_WHEN.length)
    fail(where, `flow guide has ${got.rows.length} rows`);
  const none = `Not available with ${IDPS[stack.idp].name}`;
  for (const [i, row] of WHICH_FLOW_WHEN.entries()) {
    const shown = guideRefs(row, stack);
    for (const ref of row.chapters) {
      const has = got.rows[i]?.includes(`(${ref.note})`);
      if (ref.note && has !== shown.includes(ref)) {
        fail(where, `flow guide row ${i + 1} ${has ? 'shows' : 'lacks'} "(${ref.note})"`);
      }
    }
    const says = got.rows[i]?.includes(none);
    if (says !== (shown.length === 0)) {
      fail(where, `flow guide row ${i + 1} ${says ? 'says' : 'lacks'} "${none}"`);
    }
  }
  const query = `/agent-identity/?idp=${stack.idp}&cloud=${stack.cloud}`;
  const refs = WHICH_FLOW_WHEN.flatMap((row) => guideRefs(row, stack));
  const rowLinks = refs
    .filter((ref) => SLUGS.includes(ref.slug))
    .map((ref) => {
      const def = CHAPTERS.find((c) => c.slug === ref.slug);
      const variants = def.build(stack).variants.map((v) => v.id);
      // The first variant is the chapter's default, which the link leaves out.
      const deep = ref.variant && variants.indexOf(ref.variant) > 0 ? `${ref.variant}/` : '';
      return `${ref.slug} ${query}#${ref.slug}/${deep}1`;
    });
  if (got.rowLinks.join() !== rowLinks.join()) {
    fail(where, `flow guide links [${got.rowLinks}], expected [${rowLinks}]`);
  }
  const first = CHAPTERS[0];
  const start = `Start with chapter ${first.n} ${query}#${first.slug}/1`;
  if (got.start !== start) fail(where, `start button is "${got.start}"`);
  const text = await pageText(page);
  for (const bad of BAD_TEXT) if (text.includes(bad)) fail(where, `page text contains "${bad}"`);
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

/** Inspector, tokens in play, chips, callouts and footer agree with the chapter data. */
async function checkPanels(page, where, content, step) {
  const got = await page.evaluate(() => {
    const shown = (el) => el !== null && el.closest('[hidden]') === null;
    const count = (selector) => document.querySelectorAll(selector).length;
    const inspector = document.getElementById('inspector');
    const stamp = document.querySelector('.stamp');
    return {
      inspector: shown(inspector) ? (inspector?.textContent ?? '').trim() : '',
      emptyTables: [...document.querySelectorAll('#inspector table')].filter(
        (table) => table.querySelector('tbody tr') === null,
      ).length,
      // A wrapped JSON line hangs: its later rows start right of where its first row starts.
      unhung: [...document.querySelectorAll('#inspector .claims .ln')].filter((line) => {
        const range = document.createRange();
        range.selectNodeContents(line);
        const [first, ...rest] = range.getClientRects();
        return rest.some((rect) => rect.top >= first.bottom - 1 && rect.left <= first.left + 0.5);
      }).length,
      badges: [...document.querySelectorAll('#tokens-in-play button.tok')].map(
        (b) => `${b.dataset.issuer}:${b.querySelector('.iss')?.textContent}`,
      ),
      chips: [...document.querySelectorAll('#chapter-chips .chip')].map(
        (chip) => `${chip.dataset.kind}:${chip.textContent?.trim()}`,
      ),
      banner: shown(document.getElementById('banner'))
        ? document.getElementById('banner-text')?.textContent
        : null,
      // The narrow card restyles rows, so the table parts carry explicit roles.
      roleless: count(
        '#inspector table:not([role="table"]), #inspector table :is(tbody, tr, th, td):not([role])',
      ),
      stepChips: count('#narration .chip'),
      callouts: count('#callouts .callout'),
      sources: count('#sources a[href^="https://"]'),
      stamp: shown(stamp) ? (stamp?.textContent ?? '').trim() : '',
    };
  });
  if (step.inspect && got.inspector === '') fail(where, '#inspector is empty');
  if (got.emptyTables > 0) fail(where, `#inspector has ${got.emptyTables} table(s) with no rows`);
  if (got.unhung > 0) fail(where, `#inspector has ${got.unhung} JSON line(s) without a hang`);
  const expected = step.inPlay.map((id) => {
    const token = content.tokens.find((t) => t.id === id);
    return `${token?.issuer}:${token?.issuerLabel}`;
  });
  if (got.badges.join() !== expected.join()) {
    fail(where, `tokens in play [${got.badges}], expected [${expected}]`);
  }
  const chips = content.status.map((chip) => `${chip.kind}:${chip.label}`);
  if (got.chips.join() !== chips.join()) fail(where, `status chips [${got.chips}]`);
  if (got.banner !== (content.banner ?? null)) fail(where, `banner reads "${got.banner}"`);
  if (got.roleless > 0) fail(where, `${got.roleless} inspector table part(s) without a role`);
  if (got.stepChips !== (step.chips?.length ?? 0)) fail(where, `${got.stepChips} step chips`);
  if (got.callouts !== content.callouts.length) fail(where, `${got.callouts} callouts`);
  if (got.sources !== content.sources.length) fail(where, `${got.sources} source links`);
  if (got.stamp !== STAMP) fail(where, `stamp reads "${got.stamp}"`);
}

function readDrawer(page) {
  return page.evaluate(() => {
    const drawer = document.getElementById('yaml-drawer');
    const visible = (el) => el.getClientRects().length > 0;
    return {
      expanded: drawer?.querySelector('[aria-expanded]')?.getAttribute('aria-expanded') ?? null,
      highlighted: [...(drawer?.querySelectorAll('.is-hl') ?? [])].filter(visible).length,
      caption: [...(drawer?.querySelectorAll('.caption') ?? [])]
        .filter(visible)
        .map((el) => el.textContent?.trim())
        .join(),
    };
  });
}

/** `c` opens the drawer on the step's highlighted lines, and closes it again. */
async function checkDrawer(page, where, [start, end]) {
  await page.keyboard.press('c');
  const open = await readDrawer(page);
  if (open.expanded !== 'true') fail(where, 'c did not open #yaml-drawer');
  if (open.highlighted !== end - start + 1) {
    fail(where, `${open.highlighted} visible .is-hl lines, expected ${end - start + 1}`);
  }
  if (open.caption !== YAML_CAPTION) fail(where, `drawer caption reads "${open.caption}"`);
  await page.keyboard.press('c');
  const closed = await readDrawer(page);
  if (closed.expanded !== 'false') fail(where, 'c did not close #yaml-drawer');
}

async function walkStates(browser, base, theme) {
  const page = await openPage(browser, theme);
  let checked = 0;
  let loaded = '';
  for (const { where: at, stack, chapter, content, variant, step } of states(ALL_STACKS)) {
    const where = `${theme} ${at}`;
    const query = `?idp=${stack.idp}&cloud=${stack.cloud}`;
    if (query !== loaded) {
      await load(page, `${base}${query}`, where, theme);
      await checkOverview(page, `${theme} ${stack.idp}/${stack.cloud} overview`, stack);
      loaded = query;
      checked++;
    }
    await visit(page, where, chapter.slug, variant.id, step);
    await checkState(page, where, stack, chapter.slug, variant.id, step);
    const data = variant.steps[step - 1];
    await checkPanels(page, where, content, data);
    if (data.yamlLines) await checkDrawer(page, where, data.yamlLines);
    checked++;
  }
  await page.close();
  return checked;
}

/**
 * No page-level horizontal overflow, no box wider than the box it sits in (unless that one
 * scrolls sideways), and the sources heading clear of the stamp.
 */
async function checkOverflow(page, where) {
  const got = await page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    const name = (el) =>
      `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${[...el.classList].map((c) => `.${c}`).join('')}`;
    const spills = [];
    for (const el of document.querySelectorAll('#explorer *')) {
      const parent = el.parentElement;
      if (!parent || el.getClientRects().length === 0) continue;
      const style = getComputedStyle(parent);
      if (style.display === 'contents' || /auto|scroll/.test(style.overflowX)) continue;
      if (getComputedStyle(el).position === 'absolute') continue;
      const box = el.getBoundingClientRect();
      const outer = parent.getBoundingClientRect();
      if (box.left < outer.left - 1 || box.right > outer.right + 1) {
        spills.push(`${name(el)} spills out of ${name(parent)}`);
      }
    }
    const label = document.querySelector('.chapter-foot .foot-label');
    const stamp = document.querySelector('.chapter-foot .stamp');
    let overlap = false;
    if (label?.getClientRects().length && stamp?.getClientRects().length) {
      // The text, not the box: a squeezed grid column lets the heading text run past its box.
      const range = document.createRange();
      range.selectNodeContents(label);
      const a = range.getBoundingClientRect();
      const b = stamp.getBoundingClientRect();
      overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    }
    return { scrollWidth, clientWidth, spills: [...new Set(spills)], overlap };
  });
  if (got.scrollWidth > got.clientWidth) {
    fail(where, `page scrollWidth ${got.scrollWidth} > clientWidth ${got.clientWidth}`);
  }
  for (const spill of got.spills) fail(where, spill);
  if (got.overlap) fail(where, 'the sources heading overlaps the stamp');
}

// Smallest on-screen sizes of diagram text, in px.
const MIN_LABEL_PX = 11;
const MIN_LANE_SUB_PX = 9;

/**
 * Diagram text renders at a legible size, lane names fit their boxes, and no text runs past the
 * diagram's edges, where its scrolling container could not reach it.
 */
async function checkDiagramText(page, where) {
  const got = await page.evaluate(() => {
    const svg = document.querySelector('svg.diagram');
    if (!svg) return null;
    // getScreenCTM includes presentation zoom; the computed font size does not.
    const scale = svg.getScreenCTM().a;
    // To 0.1px, as the scale CSS sets lands a hair either side of it.
    const px = (selector) =>
      Math.min(
        ...[...svg.querySelectorAll(selector)].map(
          (el) => Math.round(parseFloat(getComputedStyle(el).fontSize) * scale * 10) / 10,
        ),
      );
    const width = svg.viewBox.baseVal.width;
    const unfit = [...svg.querySelectorAll('g[data-lane]')].flatMap((lane) => {
      const box = lane.querySelector('.lane-box').getBBox();
      return [...lane.querySelectorAll('text')]
        .filter((text) => text.getComputedTextLength() > box.width - 4)
        .map((text) => text.textContent);
    });
    const outside = [...svg.querySelectorAll('text')]
      .filter((text) => {
        const box = text.getBBox();
        return box.x < 0 || box.x + box.width > width;
      })
      .map((text) => text.textContent);
    return { label: px('.label'), sub: px('.lane-sub'), unfit, outside };
  });
  if (!got) return;
  if (got.label < MIN_LABEL_PX) fail(where, `diagram labels render at ${got.label.toFixed(1)}px`);
  if (got.sub < MIN_LANE_SUB_PX) fail(where, `lane subtitles render at ${got.sub.toFixed(1)}px`);
  for (const text of got.unfit) fail(where, `"${text}" overflows its lane box`);
  for (const text of got.outside) fail(where, `"${text}" runs past the diagram's edge`);
}

/**
 * Inspector values never wrap at a hyphen, which would split a name such as agent-a, unless the
 * name is wider than its box and must break somewhere.
 */
async function checkHyphenBreaks(page, where) {
  const split = await page.evaluate(() => {
    const range = document.createRange();
    const rect = (node, i) => {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      return range.getClientRects()[0];
    };
    const tooWide = (node) => {
      const word = node.parentElement.closest('.unbroken');
      const box = word?.parentElement.closest('td, .ln, pre');
      if (!box) return false;
      const style = getComputedStyle(box);
      const room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return word.getBoundingClientRect().width >= room - 1;
    };
    const out = [];
    for (const el of document.querySelectorAll('#inspector :is(.claims .v, pre.cel)')) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.data;
        for (
          let i = text.indexOf('-');
          i >= 0 && i < text.length - 1;
          i = text.indexOf('-', i + 1)
        ) {
          const [a, b] = [rect(node, i), rect(node, i + 1)];
          if (a && b && b.top >= a.bottom - 1 && !tooWide(node)) out.push(text);
        }
      }
    }
    return [...new Set(out)];
  });
  for (const text of split) fail(where, `"${text}" wraps at a hyphen`);
}

/** The overview shows exactly one rendering of the cast, and the flow guide. */
async function checkOverviewLayout(page, where) {
  const got = await page.evaluate((views) => {
    const shown = (selector) => document.querySelector(selector)?.getClientRects().length > 0;
    return { casts: views.filter(shown), guide: shown('#overview .flow-guide') };
  }, CAST_VIEWS);
  if (got.casts.length !== 1) fail(where, `cast renderings shown: [${got.casts}]`);
  if (!got.guide) fail(where, 'flow guide is not shown');
}

// Laptop and projector sizes a presenter uses, then short screens (phones in landscape, a landscape
// tablet) where the map must scroll rather than shrink. `fits`: the whole cast card fits the
// viewport, so one scroll brings it into view. `shows`: a map wherever one is legible, the list
// only on phones.
const FIT_CHECKS = [
  { width: 1280, height: 800, present: false, fits: true, shows: 'map' },
  { width: 1280, height: 800, present: true, fits: true, shows: 'map' },
  { width: 1366, height: 768, present: false, fits: true, shows: 'map' },
  { width: 1366, height: 768, present: true, fits: true, shows: 'map' },
  { width: 1024, height: 768, present: false, fits: true, shows: 'map' },
  { width: 1024, height: 768, present: true, fits: true, shows: 'map' },
  { width: 768, height: 1024, present: false, fits: true, shows: 'map' },
  { width: 375, height: 812, present: false, fits: false, shows: 'list' },
  { width: 844, height: 390, present: false, fits: false, shows: 'map' },
  { width: 844, height: 390, present: true, fits: false, shows: 'map' },
  { width: 812, height: 375, present: false, fits: false, shows: 'map' },
  { width: 915, height: 412, present: false, fits: false, shows: 'map' },
  { width: 1024, height: 600, present: false, fits: false, shows: 'map' },
  { width: 1024, height: 600, present: true, fits: false, shows: 'map' },
];
// Smallest on-screen size of a map sub-label, in px.
const MIN_SUB_PX = 9;

/** The cast card fits presenter viewports, and the map shows at a legible size where it fits. */
async function checkOverviewFit(browser, base) {
  const page = await openPage(browser, 'dark');
  for (const { width, height, present, fits, shows } of FIT_CHECKS) {
    const where = `${width}x${height}${present ? ' present' : ''} cast fit`;
    await page.setViewport({ width, height });
    await load(page, base, where, 'dark');
    if (present) await page.keyboard.press('p');
    const got = await page.evaluate(() => {
      const shown = (el) => el !== null && el.getClientRects().length > 0;
      const map = [...document.querySelectorAll('#overview svg.cast-map')].find(shown);
      const sub = map?.querySelector('.node-sub');
      return {
        card: document.querySelector('#overview .cast')?.getBoundingClientRect().height,
        viewport: document.documentElement.clientHeight,
        map: Boolean(map),
        list: shown(document.querySelector('#overview .cast-list')),
        // getScreenCTM includes presentation zoom; the computed font size does not.
        subPx: sub ? parseFloat(getComputedStyle(sub).fontSize) * map.getScreenCTM().a : null,
      };
    });
    if (fits && !(got.card <= got.viewport)) {
      fail(where, `cast card is ${got.card?.toFixed(0)}px tall, viewport ${got.viewport}px`);
    }
    if (shows === 'map' && (!got.map || got.list)) fail(where, 'the cast list shows, not a map');
    if (shows === 'list' && (got.map || !got.list)) fail(where, 'a cast map shows, not the list');
    if (got.subPx !== null && got.subPx < MIN_SUB_PX) {
      fail(where, `map sub-labels render at ${got.subPx.toFixed(1)}px`);
    }
  }
  await page.close();
}

/** No page-level horizontal overflow at each viewport, in and out of presentation mode. */
async function checkLayout(browser, base) {
  const page = await openPage(browser, 'dark');
  for (const viewport of VIEWPORTS) {
    for (const present of [false, true]) {
      await page.setViewport(viewport);
      const mode = `${viewport.width}x${viewport.height}${present ? ' present' : ''}`;
      for (const stack of LAYOUT_STACKS) {
        await load(page, `${base}?idp=${stack.idp}&cloud=${stack.cloud}`, mode, 'dark');
        if (present) {
          await page.keyboard.press('p');
          const shown = await page.evaluate(() => ({
            present: document.documentElement.dataset.present,
            topbar: document.querySelector('.topbar')?.getClientRects().length,
            rail: document.getElementById('rail')?.getClientRects().length,
          }));
          if (shown.present !== 'true') fail(mode, 'p did not set data-present');
          if (shown.topbar !== 0 || shown.rail !== 0) fail(mode, 'topbar or rail still shown');
        }
        const overview = `${mode} ${stack.idp}/${stack.cloud} overview`;
        await checkOverflow(page, overview);
        await checkOverviewLayout(page, overview);
        let drawerOpen = false;
        for (const { where, chapter, variant, step } of states([stack])) {
          const at = `${mode} ${where}`;
          await visit(page, at, chapter.slug, variant.id, step);
          if (!drawerOpen) {
            await page.keyboard.press('c');
            drawerOpen = true;
          }
          await checkOverflow(page, at);
          await checkDiagramText(page, at);
          await checkHyphenBreaks(page, at);
          const raw = await page.$('#inspector button[data-view="raw"]');
          if (raw) {
            await raw.click();
            await checkOverflow(page, `${at} raw`);
            await page.click('#inspector button[data-view="decoded"]');
          }
        }
      }
    }
  }
  await page.close();
}

// A presenter's laptop, in and out of presentation mode, and a projector in presentation mode.
const REVEAL_CHECKS = [
  { width: 1280, height: 800, present: false },
  { width: 1280, height: 800, present: true },
  { width: 1920, height: 1080, present: true },
];

/**
 * After each step, the active diagram row, the controls and the top of the narration are in the
 * viewport, below the sticky TopBar when it shows.
 */
async function checkStepReveal(browser, base) {
  for (const { width, height, present } of REVEAL_CHECKS) {
    const mode = `${width}x${height}${present ? ' present' : ''}`;
    for (const chapter of CHAPTERS) {
      for (const variant of chapter.build(DEFAULT_STACK).variants) {
        // A page per variant: a new hash alone would keep the last variant's scroll and modes.
        const page = await openPage(browser, 'dark');
        await page.setViewport({ width, height });
        // Instant scrolling, so the check reads where a step lands, not a frame of the animation.
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
        const url = `${base}?idp=${DEFAULT_STACK.idp}&cloud=${DEFAULT_STACK.cloud}`;
        await load(page, `${url}#${chapter.slug}/${variant.id}/1`, mode, 'dark');
        if (present) await page.keyboard.press('p');
        for (let step = 2; step <= variant.steps.length; step++) {
          const where = `${mode} #${chapter.slug}/${variant.id}/${step}`;
          const before = await readView(page);
          await page.keyboard.press('ArrowRight');
          await waitForRender(page, where, before.render);
          const got = await page.evaluate(() => {
            const topbar = document.querySelector('.topbar');
            const rect = (el) => {
              const box = el?.getBoundingClientRect();
              return box ? { top: box.top, bottom: box.bottom } : null;
            };
            return {
              top: topbar?.getClientRects().length ? rect(topbar).bottom : 0,
              bottom: innerHeight,
              row: rect(document.querySelector('svg.diagram .row.is-active')),
              controls: rect(document.getElementById('controls')),
              narration: rect(document.getElementById('narration')),
            };
          });
          const out = (box, edge) => !box || box[edge] < got.top - 1 || box[edge] > got.bottom + 1;
          if (out(got.row, 'top') || out(got.row, 'bottom')) fail(where, 'active row out of view');
          if (out(got.controls, 'top') || out(got.controls, 'bottom')) {
            fail(where, 'controls out of view');
          }
          if (out(got.narration, 'top')) fail(where, 'top of the narration out of view');
          const picked = await page.evaluate(() => {
            const badge = document.querySelector('#tokens-in-play button.tok');
            if (!badge) return null;
            badge.click();
            const topbar = document.querySelector('.topbar');
            const column = document
              .querySelector('.chapter-main > .detail')
              .getBoundingClientRect();
            return {
              top: Math.max(
                column.top,
                topbar?.getClientRects().length ? topbar.getBoundingClientRect().bottom : 0,
              ),
              bottom: Math.min(column.bottom, innerHeight),
              inspector: document.getElementById('inspector').getBoundingClientRect().top,
            };
          });
          // Its heading at least: the top of the card and a line below it.
          if (
            picked &&
            (picked.inspector < picked.top - 1 || picked.inspector > picked.bottom - 48)
          ) {
            fail(where, 'a picked token leaves the inspector out of view');
          }
        }
        // Scrolled to the end, the sticky column must stop above what spans both columns.
        await page.keyboard.press('c');
        const covered = await page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight);
          const detail = document.querySelector('#chapter-view .detail').getBoundingClientRect();
          return [...document.querySelectorAll('#callouts, #yaml-drawer, .chapter-foot')]
            .filter((el) => {
              const box = el.getBoundingClientRect();
              return (
                el.getClientRects().length > 0 &&
                box.top < detail.bottom - 1 &&
                detail.top < box.bottom - 1 &&
                box.left < detail.right &&
                detail.left < box.right
              );
            })
            .map((el) => el.id || el.className);
        });
        if (covered.length > 0) {
          fail(`${mode} #${chapter.slug}/${variant.id}`, `the right column covers [${covered}]`);
        }
        await page.close();
      }
    }
  }
}

/** Picking Entra on the last Cross App Access step lands on a valid step of its OBO swap. */
async function checkPickerSwitch(browser, base) {
  const where = 'picker switch okta -> entra on #xaa/5';
  const page = await openPage(browser, 'dark');
  await page.goto(`${base}?idp=okta&cloud=aws#xaa/5`, { waitUntil: 'load' });
  const before = await readView(page);
  await page.select('#idp-picker', 'entra');
  await waitForRender(page, where, before.render);
  const view = await readView(page);
  const obo = CHAPTERS.find((c) => c.slug === 'xaa')
    .build({ idp: 'entra', cloud: 'aws' })
    .variants.find((v) => v.id === 'obo');
  const count = obo?.steps.length ?? 0;
  if (view.variant !== 'obo') fail(where, `data-variant is "${view.variant}"`);
  const step = Number(view.step);
  if (!(step >= 1 && step <= count)) fail(where, `data-step ${view.step} outside 1-${count}`);
  await page.close();
}

/** Space at 2x plays to the last step, then the player stops. */
async function checkPlayToEnd(browser, base) {
  const where = 'play to end okta #xaa/main at 2x';
  const count = CHAPTERS.find((c) => c.slug === 'xaa').build(DEFAULT_STACK).variants[0].steps
    .length;
  const page = await openPage(browser, 'dark');
  await page.goto(`${base}?idp=okta&cloud=aws#xaa/1`, { waitUntil: 'load' });
  await page.click('#controls button[data-speed="2"]');
  // Space on a focused button presses it, so give focus back to the page first.
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Space');
  await sleep(count * STEP_MS_2X + 1500);
  const end = await readView(page);
  if (end.step !== String(count)) fail(where, `data-step is ${end.step}, expected ${count}`);
  const control = await readPlayControl(page);
  if (control.playing !== 'false' || control.label !== 'Play') {
    fail(where, `play control is ${control.playing}/"${control.label}" at the end, not paused`);
  }
  await sleep(2000);
  const after = await readView(page);
  if (after.render !== end.render) fail(where, 'rendered again after the last step');
  await page.close();
}

function readPlayControl(page) {
  return page.$eval('#controls [data-action="play"]', (el) => ({
    playing: el.dataset.playing ?? '',
    label: el.querySelector('.play-label')?.textContent ?? '',
  }));
}

/** Starts playing at 2x from step 1 and waits for the first advance, so play is under way. */
async function startPlaying(page, where, url) {
  await page.goto(url, { waitUntil: 'load' });
  await page.click('#controls button[data-speed="2"]');
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Space');
  await page
    .waitForFunction(() => document.getElementById('explorer')?.dataset.step === '2', {
      timeout: STEP_MS_2X + 1000,
    })
    .catch(() => fail(where, 'play did not reach step 2'));
}

/** After `change` settles, the player is paused and nothing renders for two step intervals. */
async function expectStopped(page, where, before) {
  await waitForRender(page, where, before.render);
  const settled = await readView(page);
  await sleep(2 * STEP_MS_2X + 300);
  const after = await readView(page);
  if (after.render !== settled.render) fail(where, 'still playing after the change');
  if ((await readPlayControl(page)).playing !== 'false') fail(where, 'play control not paused');
  return settled;
}

/** Replay restarts at step 1 and plays; a chapter, variant or stack change mid-play stops it. */
async function checkPlayback(browser, base) {
  const page = await openPage(browser, 'dark');
  const okta = `${base}?idp=okta&cloud=aws`;

  await attempt('replay from #xaa/3', async (where) => {
    await page.goto(`${okta}#xaa/3`, { waitUntil: 'load' });
    await page.click('#controls button[data-speed="2"]');
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('r');
    const start = await readView(page);
    if (start.step !== '1') fail(where, `data-step is ${start.step} after r, expected 1`);
    if ((await readPlayControl(page)).playing !== 'true') fail(where, 'not playing after r');
    await page
      .waitForFunction(() => document.getElementById('explorer')?.dataset.step === '2', {
        timeout: STEP_MS_2X + 1000,
      })
      .catch(() => fail(where, 'replay did not advance to step 2'));
  });

  await attempt('chapter change mid-play', async (where) => {
    // Another chapter when there is one; with a single chapter, `[` goes back to the overview.
    const key = CHAPTERS.length > 1 ? ']' : '[';
    await startPlaying(page, where, `${okta}#${CHAPTERS[0].slug}/1`);
    const before = await readView(page);
    await page.keyboard.press(key);
    const settled = await expectStopped(page, where, before);
    if (settled.chapter === before.chapter) fail(where, `${key} did not change the chapter`);
  });

  await attempt('stack change mid-play', async (where) => {
    await startPlaying(page, where, `${okta}#xaa/1`);
    const before = await readView(page);
    await page.select('#idp-picker', 'keycloak');
    await expectStopped(page, where, before);
  });

  const multi = [...states(ALL_STACKS)].find(({ content }) => content.variants.length > 1);
  if (multi) {
    await attempt(`variant change mid-play ${multi.where}`, async (where) => {
      const { stack, chapter, content } = multi;
      const [first, second] = content.variants;
      const url = `${base}?idp=${stack.idp}&cloud=${stack.cloud}#${chapter.slug}/${first.id}/1`;
      await startPlaying(page, where, url);
      const before = await readView(page);
      await page.click(`#variant-switch [data-variant="${second.id}"]`);
      const settled = await expectStopped(page, where, before);
      if (settled.variant !== second.id) fail(where, `data-variant is "${settled.variant}"`);
    });
  } else {
    console.log('  SKIP  variant change mid-play: no chapter has two variants yet');
  }
  await page.close();
}

/** Keys, pickers and links in and out of the overview. */
async function checkOverviewNav(browser, base) {
  const page = await openPage(browser, 'dark');
  const okta = `${base}?idp=okta&cloud=aws`;
  const first = CHAPTERS[0];
  const label = (id) =>
    page.$eval(`#overview [data-node="${id}"] .node-label`, (el) => el.textContent);
  const expectView = async (where, before, chapter, step) => {
    await waitForRender(page, where, before.render);
    const view = await readView(page);
    if (view.chapter !== chapter) fail(where, `data-chapter is "${view.chapter}", not ${chapter}`);
    if (step !== undefined && view.step !== step) fail(where, `data-step is ${view.step}`);
  };

  await attempt('] from the overview', async (where) => {
    await page.goto(okta, { waitUntil: 'load' });
    const before = await readView(page);
    await page.keyboard.press(']');
    await expectView(where, before, first.slug, '1');
  });

  await attempt('[ from the first chapter', async (where) => {
    await page.goto(`${okta}#${first.slug}/2`, { waitUntil: 'load' });
    const before = await readView(page);
    await page.keyboard.press('[');
    await expectView(where, before, 'overview');
    const hash = await page.evaluate(() => location.hash);
    if (hash !== '') fail(where, `hash is "${hash}"`);
  });

  await attempt('pickers on the overview', async (where) => {
    await page.goto(okta, { waitUntil: 'load' });
    let before = await readView(page);
    await page.select('#idp-picker', 'keycloak');
    await expectView(where, before, 'overview');
    if ((await label('idp')) !== IDPS.keycloak.name)
      fail(where, `IdP reads "${await label('idp')}"`);
    before = await readView(page);
    await page.select('#cloud-picker', 'azure');
    await expectView(where, before, 'overview');
    const model = await label('model');
    if (model !== CLOUDS.azure.name) fail(where, `model reads "${model}"`);
    const href = await page.$eval('#overview a.start', (el) => el.getAttribute('href'));
    if (!href?.includes('?idp=keycloak&cloud=azure')) fail(where, `start href is ${href}`);
  });

  const node = CAST_NODES.find((n) => SLUGS.includes(n.chapter));
  const wide = '#overview svg.cast-map[data-layout="wide"]';
  await attempt(`cast node ${node.id} by click, then Back`, async (where) => {
    await page.goto(okta, { waitUntil: 'load' });
    let before = await readView(page);
    await page.click(`${wide} a[data-node="${node.id}"]`);
    await expectView(where, before, node.chapter, '1');
    before = await readView(page);
    await page.goBack();
    await expectView(where, before, 'overview');
  });

  await attempt(`cast node ${node.id} by keyboard`, async (where) => {
    await page.goto(okta, { waitUntil: 'load' });
    const target = `${wide} a[data-node="${node.id}"]`;
    let focused = false;
    for (let i = 0; i < 40 && !focused; i++) {
      await page.keyboard.press('Tab');
      focused = await page.evaluate((sel) => document.activeElement?.matches(sel), target);
    }
    if (!focused) throw new Error(`Tab never reached ${target}`);
    const before = await readView(page);
    await page.keyboard.press('Enter');
    await expectView(where, before, node.chapter, '1');
  });

  await attempt('pending cast nodes take no focus', async (where) => {
    await page.goto(okta, { waitUntil: 'load' });
    const linked = CAST_NODES.filter((n) => SLUGS.includes(n.chapter)).length;
    for (const selector of CAST_VIEWS) {
      const focusable = await page.$$eval(
        `${selector} :is(a[href], [tabindex])`,
        (els) => els.length,
      );
      if (focusable !== linked) {
        fail(where, `${selector}: ${focusable} focusable nodes, expected ${linked}`);
      }
    }
  });

  await attempt(`cast list ${node.id} on a phone`, async (where) => {
    await page.setViewport(VIEWPORTS[2]);
    await page.goto(okta, { waitUntil: 'load' });
    const before = await readView(page);
    await page.click(`#overview .cast-list a[data-node="${node.id}"]`);
    await expectView(where, before, node.chapter, '1');
    await page.setViewport(VIEWPORTS[0]);
  });

  await attempt('flow guide link', async (where) => {
    await page.goto(okta, { waitUntil: 'load' });
    const slug = WHICH_FLOW_WHEN.flatMap((row) => guideRefs(row, DEFAULT_STACK)).find((ref) =>
      SLUGS.includes(ref.slug),
    ).slug;
    const before = await readView(page);
    await page.click(`#overview .flow-guide a[data-chapter="${slug}"]`);
    await expectView(where, before, slug, '1');
  });

  await attempt('start button', async (where) => {
    await page.goto(okta, { waitUntil: 'load' });
    const before = await readView(page);
    await page.click('#overview a.start');
    await expectView(where, before, first.slug, '1');
  });

  await attempt('rail Overview entry', async (where) => {
    await page.goto(`${okta}#${first.slug}/3`, { waitUntil: 'load' });
    const before = await readView(page);
    await page.click('#rail a[data-slug="overview"]');
    await expectView(where, before, 'overview');
  });
  await page.close();
}

/**
 * Steps forward through `steps` with focus on the open config drawer's toggle. After each step
 * focus stays there and the step's first highlighted line is in view; when its lines were in view
 * already, the page did not move.
 */
async function stepFromConfig(page, where, steps) {
  // Instant scrolling, so a scroll shows as soon as the step renders.
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  // A drawer control that does not scroll sideways, so the arrow steps.
  await page.focus('#yaml-drawer .drawer-toggle');
  const read = (first, last) =>
    page.evaluate(
      (first, last) => {
        const line = (n) => document.querySelector(`#yaml-drawer .l[data-n="${n}"]`);
        return {
          y: scrollY,
          vh: innerHeight,
          bar: document.getElementById('topbar').getBoundingClientRect().bottom,
          top: line(first)?.getBoundingClientRect().top,
          bottom: line(last)?.getBoundingClientRect().bottom,
          focused: document.activeElement?.matches('#yaml-drawer .drawer-toggle'),
        };
      },
      first,
      last,
    );
  for (const step of steps) {
    const at = `${where}: ${step.title}`;
    const [first, last] = step.yamlLines ?? [0, 0];
    const before = await read(first, last);
    // The drawer keeps 16px clear of the bar and the bottom edge, and scrolls only past that.
    const shown = !first || (before.top >= before.bar + 16 && before.bottom <= before.vh - 16);
    const view = await readView(page);
    await page.keyboard.press('ArrowRight');
    await waitForRender(page, at, view.render);
    const after = await read(first, first);
    if (shown && after.y !== before.y) fail(at, `the page scrolled from ${before.y} to ${after.y}`);
    if (first && (after.top < after.bar || after.bottom > after.vh)) {
      fail(at, `highlighted line ${first} is out of view at ${Math.round(after.top)}px`);
    }
    if (!after.focused) fail(at, 'focus left the config');
  }
  await page.emulateMediaFeatures([]);
}

/** Runs one interaction check; a thrown error (a missing element, say) is a failure. */
async function attempt(where, check) {
  try {
    await check(where);
  } catch (err) {
    fail(where, err instanceof Error ? err.message : String(err));
  }
}

/** Claim definitions, Raw view, badge inspection, See config, presentation mode and help. */
async function checkInteractions(browser, base) {
  const page = await openPage(browser, 'dark');
  const text = (selector) =>
    page.$eval(selector, (el) => el.textContent?.trim() ?? '').catch(() => null);
  const attr = (selector, name) =>
    page.$eval(selector, (el, n) => el.getAttribute(n), name).catch(() => null);
  const present = () => page.evaluate(() => document.documentElement.dataset.present ?? null);
  const xaa = CHAPTERS.find((c) => c.slug === 'xaa').build(DEFAULT_STACK);
  const steps = xaa.variants[0].steps;
  await page.goto(`${base}?idp=okta&cloud=aws#xaa/1`, { waitUntil: 'load' });

  await attempt('claim definition by keyboard', async (where) => {
    const claim = '#inspector [data-claim="sub"] button';
    await page.focus(claim);
    await page.keyboard.press('Enter');
    const define = await text('#inspector .define');
    if (!define?.startsWith('sub')) fail(where, `definition reads "${define}"`);
    if ((await attr(claim, 'aria-pressed')) !== 'true') fail(where, 'claim button not pressed');
  });

  await attempt('raw view', async (where) => {
    await page.click('#inspector button[data-view="raw"]');
    const raw = await text('#inspector pre.raw');
    if (raw?.split('.').length !== 3) fail(where, `raw token "${raw}" is not three segments`);
    if ((await text('#inspector .caption')) !== RAW_CAPTION) fail(where, 'caption missing');
    await page.click('#inspector button[data-view="decoded"]');
    if ((await page.$('#inspector pre.raw')) !== null) fail(where, 'Decoded still shows raw');
  });

  await attempt('badge inspection on #xaa/3', async (where) => {
    await page.evaluate(() => (location.hash = '#xaa/3'));
    await page.waitForFunction(() => document.getElementById('explorer')?.dataset.step === '3');
    const own = xaa.tokens.find((t) => t.id === steps[2].inspect?.token);
    const other = xaa.tokens.find((t) => steps[2].inPlay.includes(t.id) && t.id !== own?.id);
    if (!own || !other) throw new Error('step 3 needs an inspected token and one more in play');
    const title = () => text('#inspector h3');
    const badge = (token) => `#tokens-in-play button.tok[data-token="${token.id}"]`;
    const current = () =>
      page.$$eval('#tokens-in-play button.tok[aria-current="true"]', (els) =>
        els.map((el) => el.dataset.token),
      );
    if ((await title()) !== own.name) fail(where, `inspector shows "${await title()}"`);
    if ((await current()).join() !== own.id) fail(where, `aria-current on [${await current()}]`);
    await page.click(badge(other));
    if ((await title()) !== other.name) fail(where, `click shows "${await title()}"`);
    if ((await current()).join() !== other.id) fail(where, `aria-current on [${await current()}]`);
    await page.click(badge(other));
    if ((await title()) !== own.name) fail(where, `second click shows "${await title()}"`);
    await page.click(badge(own));
    if ((await title()) !== own.name) fail(where, `own badge shows "${await title()}"`);
    if ((await current()).join() !== own.id) fail(where, `aria-current on [${await current()}]`);
  });

  await attempt('See config on #xaa/3', async (where) => {
    await page.click('#narration .see-config');
    const drawer = await readDrawer(page);
    const [start, end] = steps[2].yamlLines;
    if (drawer.expanded !== 'true' || drawer.highlighted !== end - start + 1) {
      fail(where, `drawer ${drawer.expanded}, ${drawer.highlighted} lines highlighted`);
    }
    const focused = await page.evaluate(() =>
      document.activeElement?.matches('#yaml-drawer pre.yaml'),
    );
    if (!focused) fail(where, 'See config did not move focus to the YAML');
  });

  await attempt('stepping from the config keeps it and its lines in view', async (where) => {
    await stepFromConfig(page, where, steps.slice(3, 4));
  });

  await attempt('stepping from a long config shows the lines of each step', async (where) => {
    // Connectors' YAML is long, and its highlighted lines jump far between steps.
    const config = await openPage(browser, 'dark');
    await load(config, `${base}?idp=okta&cloud=aws#connectors/1`, where, 'dark');
    await config.click('#narration .see-config');
    const connectors = CHAPTERS.find((c) => c.slug === 'connectors').build(DEFAULT_STACK);
    await stepFromConfig(config, where, connectors.variants[0].steps.slice(1));
    await config.close();
  });

  await attempt('arrow keys scroll a wide panel', async (where) => {
    await page.setViewport({ width: 375, height: 812 });
    for (const selector of ['#narration pre.wire', '#yaml-drawer pre.yaml']) {
      const before = await readView(page);
      const wide = await page.$eval(selector, (el) => {
        el.focus();
        el.scrollLeft = 0;
        return el.scrollWidth > el.clientWidth;
      });
      if (!wide) throw new Error(`${selector} does not scroll sideways at 375px`);
      await page.keyboard.press('ArrowRight');
      await page
        .waitForFunction((s) => document.querySelector(s).scrollLeft > 0, {}, selector)
        .catch(() => fail(where, `ArrowRight did not scroll ${selector}`));
      const after = await readView(page);
      if (after.step !== before.step) fail(where, `ArrowRight in ${selector} changed the step`);
    }
    await page.setViewport(VIEWPORTS[0]);
  });

  await attempt('presentation mode', async (where) => {
    await page.click('#present-btn');
    if ((await present()) !== 'true') fail(where, '#present-btn did not set data-present');
    if ((await attr('#present-btn', 'aria-pressed')) !== 'true') fail(where, 'not pressed');
    await page.keyboard.press('Escape');
    if ((await present()) !== null) fail(where, 'Escape did not clear data-present');
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('p');
    if ((await present()) !== 'true') fail(where, 'p did not set data-present');
    await page.keyboard.press('p');
    if ((await present()) !== null) fail(where, 'p did not clear data-present');
  });

  await attempt('shortcuts dialog', async (where) => {
    await page.keyboard.press('p');
    await page.keyboard.press('?');
    const isOpen = () => page.$eval('#shortcuts', (el) => el.open).catch(() => false);
    if (!(await isOpen())) fail(where, '? did not open #shortcuts');
    await page.keyboard.press('Escape');
    if (await isOpen()) fail(where, 'Escape did not close #shortcuts');
    if ((await present()) !== 'true') fail(where, 'Escape in the dialog left presentation mode');
  });
  await page.close();
}

const server = await serve(DIST);
const { port } = server.address();
const base = `http://127.0.0.1:${port}/agent-identity/`;
const browser = await puppeteer.launch({ headless: true });
let checked = 0;

try {
  await checkUnlisted(browser, base);
  for (const theme of THEMES) checked += await walkStates(browser, base, theme);
  await checkLayout(browser, base);
  await checkStepReveal(browser, base);
  await checkOverviewFit(browser, base);
  await checkPickerSwitch(browser, base);
  await checkPlayToEnd(browser, base);
  await checkPlayback(browser, base);
  await checkInteractions(browser, base);
  await checkOverviewNav(browser, base);
} finally {
  await browser.close();
  server.close();
}

for (const line of failures.slice(0, 50)) console.error(`  FAIL  ${line}`);
if (failures.length > 50) console.error(`  ... and ${failures.length - 50} more`);
console.log(`${checked} states checked, ${failures.length} failures`);
process.exit(failures.length > 0 ? 1 : 0);
