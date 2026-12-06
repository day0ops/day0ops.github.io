// Local smoke test for the landing, category, tag and article layouts: serves dist/ and checks the post
// list, the Topics column, the article column, overflow and meta contrast at desktop, tablet and phone
// widths in both themes.
import { resolve } from 'node:path';
import puppeteer from 'puppeteer';
import { serveDist } from './lib/serve-dist.mjs';
import { themedPages } from './lib/themed-pages.mjs';

const DIST = resolve('dist');
const THEMES = ['light', 'dark'];

const DESKTOP = { width: 1440, height: 900 };
const SHORT_DESKTOP = { width: 1440, height: 600 };
const NARROW_DESKTOP = { width: 1150, height: 800 };
const SINGLE_COLUMN = { width: 1099, height: 800 };
const TABLET = { width: 1000, height: 800 };
const PHONE = { width: 390, height: 844 };

const LIST_PAGES = ['/categories/cloud-native/', '/tags/kubernetes/'];
const LIST_PAGE_LABELS = {
  '/categories/cloud-native/': ['.category-subtitle', '.category-count'],
  '/tags/kubernetes/': ['.tag-count-label'],
};
const EMPTY_PAGE = '/categories/tinkering/';
const ARTICLES = [
  '/blog/istio-ambient-mesh/',
  '/blog/kubernetes-gateway-api/',
  '/blog/post-quantum-encryption/',
];
const LONG_TOC_ARTICLE = '/blog/kubernetes-gateway-api/';

const NAV_COLLAPSED_KEY = 'day0ops-nav-collapsed';
const MIN_CONTRAST = 4.5;
const MAX_FIRST_TITLE_BOTTOM = 400;
const MIN_LIST_WIDTH = 600;
const MAX_LIST_WIDTH = 800;
const MIN_LOGO_GAP = 6;
const MAX_MEASURE = 720;
const MIN_NARROW_MEASURE = 480;
const MIN_TOC_GAP = 40;
const PROSE_FONT_SIZE = '17px';
const EXTRA_TOPICS = 60;
const LONG_WORD = 'x'.repeat(120);
// Media may overhang the article column by subpixel rounding without being a real overflow.
const OVERFLOW_TOLERANCE = 0.5;

const failures = [];
const fail = (where, message) => failures.push(`${where}: ${message}`);
const { openPage, load } = themedPages(fail);

/**
 * Sets the viewport and loads the page.
 * @returns The label failures are reported under.
 */
async function visit(page, url, viewport, theme) {
  await page.setViewport(viewport);
  const where = `${new URL(url).pathname} ${viewport.width}x${viewport.height} (${theme})`;
  await load(page, url, where, theme);
  return where;
}

async function noSidewaysScroll(page, where) {
  const { scroll, inner } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  if (scroll > inner) fail(where, `page scrolls sideways (${scroll}px > ${inner}px)`);
}

/** Fails unless the element's text reaches the minimum WCAG contrast against the page background. */
async function checkContrast(page, where, selector) {
  const ratio = await page.evaluate((sel) => {
    const parse = (value) =>
      value
        .match(/[\d.]+/g)
        .slice(0, 3)
        .map(Number);
    const luminance = (rgb) => {
      const [r, g, b] = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const el = document.querySelector(sel);
    if (!el) return 0;
    const fg = luminance(parse(getComputedStyle(el).color));
    const bg = luminance(parse(getComputedStyle(document.documentElement).backgroundColor));
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
  }, selector);
  if (ratio < MIN_CONTRAST) {
    fail(where, `${selector} contrast is ${ratio.toFixed(2)}, expected >= ${MIN_CONTRAST}`);
  }
}

const rect = (page, selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const { top, right, bottom, left, width } = el.getBoundingClientRect();
    return { top, right, bottom, left, width, visible: getComputedStyle(el).display !== 'none' };
  }, selector);

/** Fails unless the page has exactly one `main` landmark and one `h1`. */
async function checkLandmarks(page, where) {
  const { mains, h1s } = await page.evaluate(() => ({
    mains: document.querySelectorAll('main').length,
    h1s: document.querySelectorAll('h1').length,
  }));
  if (mains !== 1) fail(where, `${mains} main elements, expected 1`);
  if (h1s !== 1) fail(where, `${h1s} h1 elements, expected 1`);
}

/** Fails unless the first post title ends high enough to show without scrolling. */
async function checkFirstTitleVisible(page, where) {
  const title = await rect(page, '.post-item-title');
  if (!title) fail(where, 'no .post-item-title found');
  else if (title.bottom >= MAX_FIRST_TITLE_BOTTOM) {
    fail(where, `first title ends at ${title.bottom}px, expected < ${MAX_FIRST_TITLE_BOTTOM}`);
  }
}

/** Fails unless the post list keeps a readable width with the Topics column to its right. */
async function checkListBesideTopics(page, where) {
  const list = await rect(page, '.post-list');
  const topics = await rect(page, '.topics');
  if (!list) fail(where, 'no .post-list found');
  else if (list.width < MIN_LIST_WIDTH || list.width > MAX_LIST_WIDTH) {
    fail(where, `.post-list is ${list.width}px wide`);
  }
  if (!topics?.visible) fail(where, '.topics is not visible');
  else if (list && topics.left <= list.right) fail(where, '.topics is not right of .post-list');
  await noSidewaysScroll(page, where);
}

/** Fails unless a Topics list taller than the window stays inside it and scrolls. */
async function checkLongTopics(page, where) {
  const result = await page.evaluate((extra) => {
    const topics = document.querySelector('.topics');
    const list = topics?.querySelector('ul');
    if (!list) return null;
    for (let i = 0; i < extra; i++) {
      const item = document.createElement('li');
      item.innerHTML = `<a href="#">extra-topic-${i}</a><span class="topics-count">1</span>`;
      list.append(item);
    }
    return {
      bottom: topics.getBoundingClientRect().bottom,
      inner: window.innerHeight,
      scrollable: topics.scrollHeight > topics.clientHeight,
    };
  }, EXTRA_TOPICS);
  if (!result) fail(where, 'no .topics list found');
  else {
    if (result.bottom > result.inner) {
      fail(where, `long .topics ends at ${result.bottom}px, below the ${result.inner}px window`);
    }
    if (!result.scrollable) fail(where, 'long .topics does not scroll');
  }
}

/** Fails if the page scrolls sideways once each selector's first match holds one long unbroken word. */
async function checkLongWords(page, where, selectors) {
  await page.evaluate(
    (sels, word) => {
      for (const sel of sels) {
        const el = document.querySelector(sel);
        if (el) el.textContent = word;
      }
    },
    selectors,
    LONG_WORD,
  );
  await noSidewaysScroll(page, `${where} long words`);
}

/** Prose images, tables and canvases that extend past the article column without a scrollable ancestor inside it. */
function findOverflowingMedia(page) {
  return page.evaluate((tolerance) => {
    const article = document.querySelector('.post-article');
    if (!article) return [];
    const limit = article.getBoundingClientRect().right;
    const scrolls = (el) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowX);
    const contained = (el) => {
      for (let node = el.parentElement; node && node !== article; node = node.parentElement) {
        if (scrolls(node) && node.getBoundingClientRect().right <= limit) return true;
      }
      return false;
    };
    return [...article.querySelectorAll('.prose img, .prose table, .prose canvas')]
      .filter((el) => el.getBoundingClientRect().right > limit + tolerance && !contained(el))
      .map((el) => el.tagName.toLowerCase());
  }, OVERFLOW_TOLERANCE);
}

/** Counts prose table cells that lack a visible border on any side. */
function countBorderlessCells(page) {
  return page.$$eval(
    '.prose table th, .prose table td',
    (cells) =>
      cells.filter((cell) => {
        const style = getComputedStyle(cell);
        return ['Top', 'Right', 'Bottom', 'Left'].some(
          (side) =>
            style[`border${side}Style`] === 'none' || parseFloat(style[`border${side}Width`]) === 0,
        );
      }).length,
  );
}

async function checkLanding(browser, origin, theme) {
  const page = await openPage(browser, theme);
  const url = `${origin}/`;

  let where = await visit(page, url, DESKTOP, theme);
  await checkFirstTitleVisible(page, where);
  const cards = await page.$$('.t-card, .featured-card');
  if (cards.length > 0) fail(where, `${cards.length} topic or featured card(s) still render`);
  await checkContrast(page, where, '.post-meta');
  await checkLandmarks(page, where);
  await checkListBesideTopics(page, where);
  await checkLongTopics(page, where);

  where = await visit(page, url, TABLET, theme);
  if ((await rect(page, '.topics'))?.visible) fail(where, '.topics should be hidden');
  await noSidewaysScroll(page, where);

  where = await visit(page, url, PHONE, theme);
  await checkFirstTitleVisible(page, where);
  const logo = await rect(page, '.mobile-bar .wordmark svg');
  const wordmark = await rect(page, '.mobile-bar .wordmark-text');
  if (!logo || !wordmark) fail(where, 'no mobile bar logo or wordmark found');
  else if (wordmark.left - logo.right < MIN_LOGO_GAP) {
    fail(
      where,
      `mobile wordmark is ${wordmark.left - logo.right}px from the logo, expected >= ${MIN_LOGO_GAP}`,
    );
  }
  await noSidewaysScroll(page, where);
  await checkLongWords(page, where, ['.post-item-title a', '.post-meta a', '.post-item-desc']);

  await page.close();
}

/**
 * Landing page checks with the side nav collapsed, the state SideNav restores from localStorage. Runs in
 * its own browser context so the stored state does not leak into the other checks.
 */
async function checkLandingNavCollapsed(browser, origin, theme) {
  const context = await browser.createBrowserContext();
  const page = await openPage(context, theme);
  await page.evaluateOnNewDocument((key) => localStorage.setItem(key, '1'), NAV_COLLAPSED_KEY);
  const url = `${origin}/`;

  let where = `${await visit(page, url, DESKTOP, theme)} nav collapsed`;
  if (!(await page.$('#sidenav.collapsed'))) fail(where, 'side nav is not collapsed');
  await checkListBesideTopics(page, where);

  where = `${await visit(page, url, SINGLE_COLUMN, theme)} nav collapsed`;
  if (!(await page.$('#sidenav.collapsed'))) fail(where, 'side nav is not collapsed');
  const list = await rect(page, '.post-list');
  if (!list) fail(where, 'no .post-list found');
  else if (list.width > MAX_LIST_WIDTH) {
    fail(where, `.post-list is ${list.width}px wide, expected <= ${MAX_LIST_WIDTH}`);
  }
  await noSidewaysScroll(page, where);

  await context.close();
}

async function checkListPages(browser, origin, theme) {
  const page = await openPage(browser, theme);

  for (const path of LIST_PAGES) {
    const where = await visit(page, origin + path, DESKTOP, theme);
    const items = await page.$$('.post-item');
    if (items.length < 1) fail(where, 'no .post-item found');
    if (!(await rect(page, '.topics'))?.visible) fail(where, '.topics is not visible');
    await checkLandmarks(page, where);
    for (const label of LIST_PAGE_LABELS[path]) await checkContrast(page, where, label);
    const heading = await rect(page, 'h1');
    const first = await rect(page, '.post-item');
    if (!heading) fail(where, 'no h1 found');
    else if (first && heading.bottom > first.top) fail(where, 'h1 is not above the first post');
    const rows = await page.$$('.post-row');
    if (rows.length > 0) fail(where, `${rows.length} .post-row element(s) still render`);
  }

  const emptyWhere = await visit(page, origin + EMPTY_PAGE, DESKTOP, theme);
  if (!(await rect(page, '.empty-state'))?.visible) fail(emptyWhere, '.empty-state is not visible');
  if (!(await rect(page, '.topics'))?.visible) fail(emptyWhere, '.topics is not visible');
  const emptyItems = await page.$$('.post-item');
  if (emptyItems.length > 0) fail(emptyWhere, `${emptyItems.length} .post-item(s) render`);

  for (const path of [...LIST_PAGES, EMPTY_PAGE]) {
    const where = await visit(page, origin + path, PHONE, theme);
    await noSidewaysScroll(page, where);
  }

  await page.close();
}

async function checkArticles(browser, origin, theme) {
  const page = await openPage(browser, theme);

  for (const path of ARTICLES) {
    let where = await visit(page, origin + path, DESKTOP, theme);
    const article = await rect(page, '.post-article');
    const toc = await rect(page, '.post-toc');
    if (!article) fail(where, 'no .post-article found');
    else if (article.width > MAX_MEASURE) {
      fail(where, `.post-article is ${article.width}px wide, expected <= ${MAX_MEASURE}`);
    }
    if (!toc?.visible) fail(where, '.post-toc is not visible');
    else if (article && toc.left < article.right + MIN_TOC_GAP) {
      fail(
        where,
        `.post-toc is ${toc.left - article.right}px from the article, expected >= ${MIN_TOC_GAP}`,
      );
    }
    const fontSize = await page.evaluate(() => {
      const p = document.querySelector('.prose p');
      return p && getComputedStyle(p).fontSize;
    });
    if (fontSize !== PROSE_FONT_SIZE) {
      fail(where, `first .prose p is ${fontSize}, expected ${PROSE_FONT_SIZE}`);
    }
    await checkLandmarks(page, where);
    const metas = await page.$$eval('.post-meta', (els) =>
      els.map((el) => !!el.closest('.post-header')),
    );
    if (metas.length !== 1 || !metas[0])
      fail(where, 'expected exactly one .post-meta, inside .post-header');
    await checkContrast(page, where, '.post-header .post-meta');
    const overflowing = await findOverflowingMedia(page);
    if (overflowing.length > 0)
      fail(where, `${overflowing.join(', ')} extend past the article column`);
    const borderless = await countBorderlessCells(page);
    if (borderless > 0) fail(where, `${borderless} table cell(s) lack a border on some side`);

    where = await visit(page, origin + path, NARROW_DESKTOP, theme);
    const narrowArticle = await rect(page, '.post-article');
    const narrowToc = await rect(page, '.post-toc');
    if (!narrowToc?.visible) fail(where, '.post-toc is not visible');
    else if (narrowArticle && narrowToc.left < narrowArticle.right + MIN_TOC_GAP) {
      fail(where, `.post-toc is ${narrowToc.left - narrowArticle.right}px from the article`);
    }
    if (narrowArticle && narrowArticle.width < MIN_NARROW_MEASURE) {
      fail(
        where,
        `.post-article is ${narrowArticle.width}px wide, expected >= ${MIN_NARROW_MEASURE}`,
      );
    }
    await noSidewaysScroll(page, where);

    where = await visit(page, origin + path, TABLET, theme);
    if ((await rect(page, '.post-toc'))?.visible) fail(where, '.post-toc should be hidden');
    await noSidewaysScroll(page, where);

    where = await visit(page, origin + path, PHONE, theme);
    await noSidewaysScroll(page, where);
    await checkLongWords(page, where, ['.post-title', '.post-header .post-meta a', '.prose p']);
  }

  const where = await visit(page, origin + LONG_TOC_ARTICLE, SHORT_DESKTOP, theme);
  const toc = await rect(page, '.toc');
  if (!toc?.visible) fail(where, '.toc is not visible');
  else if (toc.bottom > SHORT_DESKTOP.height) {
    fail(where, `.toc ends at ${toc.bottom}px, below the ${SHORT_DESKTOP.height}px window`);
  }

  await page.close();
}

const server = await serveDist(DIST);
const browser = await puppeteer.launch({ headless: true });

try {
  for (const theme of THEMES) {
    await checkLanding(browser, server.origin, theme);
    await checkLandingNavCollapsed(browser, server.origin, theme);
    await checkListPages(browser, server.origin, theme);
    await checkArticles(browser, server.origin, theme);
  }
} finally {
  await browser.close();
  await server.close();
}

for (const line of failures) console.error(`  FAIL  ${line}`);
console.log(`${THEMES.length} themes checked, ${failures.length} failures`);
process.exit(failures.length > 0 ? 1 : 0);
