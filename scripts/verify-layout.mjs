// Local smoke test for the landing, category, tag and article layouts: serves dist/ and checks the post
// list, the Topics column, the article column, overflow and meta contrast at desktop, tablet and phone
// widths in both themes.
import { resolve } from 'node:path';
import puppeteer from 'puppeteer';
import { serveDist } from './lib/serve-dist.mjs';

const DIST = resolve('dist');
const THEMES = ['light', 'dark'];
const DESKTOP = { width: 1440, height: 900 };
const TABLET = { width: 1000, height: 800 };
const NARROW_DESKTOP = { width: 1150, height: 800 };
const MIN_NARROW_MEASURE = 480;
const PHONE = { width: 390, height: 844 };
const MIN_LOGO_GAP = 6;

const failures = [];
const fail = (where, message) => failures.push(`${where}: ${message}`);

/** A page in the given theme that answers third-party requests locally and records errors. */
async function openPage(browser, theme) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument((value) => {
    localStorage.setItem('day0ops-theme', value);
    localStorage.setItem('day0ops-analytics-consent', 'denied');
  }, theme);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (new URL(req.url()).hostname === '127.0.0.1') req.continue();
    else req.respond({ status: 204, headers: { 'access-control-allow-origin': '*' }, body: '' });
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') fail(`console (${theme})`, msg.text());
  });
  page.on('pageerror', (err) => fail(`pageerror (${theme})`, err.message));
  return page;
}

async function noSidewaysScroll(page, where) {
  const { scroll, inner } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  if (scroll > inner) fail(where, `page scrolls sideways (${scroll}px > ${inner}px)`);
}

/** WCAG contrast of the element's text colour against the page background. */
function contrast(page, selector) {
  return page.evaluate((sel) => {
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
}

const rect = (page, selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const { top, right, bottom, left, width } = el.getBoundingClientRect();
    return { top, right, bottom, left, width, visible: getComputedStyle(el).display !== 'none' };
  }, selector);

async function load(page, base, where, theme) {
  await page.goto(base, { waitUntil: 'load' });
  const shown = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  if (shown !== theme) fail(where, `data-theme is "${shown}", expected "${theme}"`);
}

/** Fails unless the page has exactly one `main` landmark and one `h1`. */
async function checkLandmarks(page, where) {
  const { mains, h1s } = await page.evaluate(() => ({
    mains: document.querySelectorAll('main').length,
    h1s: document.querySelectorAll('h1').length,
  }));
  if (mains !== 1) fail(where, `${mains} main elements, expected 1`);
  if (h1s !== 1) fail(where, `${h1s} h1 elements, expected 1`);
}

const MIN_LIST_WIDTH = 600;
const MAX_LIST_WIDTH = 800;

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

const NAV_COLLAPSED_KEY = 'day0ops-nav-collapsed';
const SINGLE_COLUMN = { width: 1099, height: 800 };

/**
 * Landing page checks with the side nav collapsed, the state SideNav restores from localStorage. Runs in
 * its own browser context so the stored state does not leak into the other checks.
 */
async function checkLandingNavCollapsed(browser, base, theme) {
  const context = await browser.createBrowserContext();
  const page = await openPage(context, theme);
  await page.evaluateOnNewDocument((key) => localStorage.setItem(key, '1'), NAV_COLLAPSED_KEY);

  await page.setViewport(DESKTOP);
  let where = `/ 1440 nav collapsed (${theme})`;
  await load(page, base, where, theme);
  if (!(await page.$('#sidenav.collapsed'))) fail(where, 'side nav is not collapsed');
  await checkListBesideTopics(page, where);

  await page.setViewport(SINGLE_COLUMN);
  where = `/ 1099 nav collapsed (${theme})`;
  await load(page, base, where, theme);
  if (!(await page.$('#sidenav.collapsed'))) fail(where, 'side nav is not collapsed');
  const list = await rect(page, '.post-list');
  if (!list) fail(where, 'no .post-list found');
  else if (list.width > MAX_LIST_WIDTH) {
    fail(where, `.post-list is ${list.width}px wide, expected <= ${MAX_LIST_WIDTH}`);
  }
  await noSidewaysScroll(page, where);

  await context.close();
}

const EXTRA_TOPICS = 60;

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

const LONG_WORD = 'x'.repeat(120);

/** Replaces the text of each selector's first match with one long unbroken word. */
function fillWithLongWord(page, selectors) {
  return page.evaluate(
    (sels, word) => {
      for (const sel of sels) {
        const el = document.querySelector(sel);
        if (el) el.textContent = word;
      }
    },
    selectors,
    LONG_WORD,
  );
}

async function checkLanding(browser, base, theme) {
  const page = await openPage(browser, theme);

  await page.setViewport(DESKTOP);
  let where = `/ 1440 (${theme})`;
  await load(page, base, where, theme);
  const title = await rect(page, '.post-item-title');
  if (!title) fail(where, 'no .post-item-title found');
  else if (title.bottom >= 400)
    fail(where, `first title ends at ${title.bottom}px, expected < 400`);
  const cards = await page.$$('.t-card, .featured-card');
  if (cards.length > 0) fail(where, `${cards.length} topic or featured card(s) still render`);
  const ratio = await contrast(page, '.post-meta');
  if (ratio < 4.5) fail(where, `.post-meta contrast is ${ratio.toFixed(2)}, expected >= 4.5`);
  await checkLandmarks(page, where);
  await checkListBesideTopics(page, where);
  await checkLongTopics(page, where);

  await checkLandingNavCollapsed(browser, base, theme);

  await page.setViewport(TABLET);
  where = `/ 1000 (${theme})`;
  await load(page, base, where, theme);
  if ((await rect(page, '.topics'))?.visible) fail(where, '.topics should be hidden');
  await noSidewaysScroll(page, where);

  await page.setViewport(PHONE);
  where = `/ 390 (${theme})`;
  await load(page, base, where, theme);
  const phoneTitle = await rect(page, '.post-item-title');
  if (!phoneTitle) fail(where, 'no .post-item-title found');
  else if (phoneTitle.bottom >= 400) {
    fail(where, `first title ends at ${phoneTitle.bottom}px, expected < 400`);
  }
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
  await fillWithLongWord(page, ['.post-item-title a', '.post-meta a', '.post-item-desc']);
  await noSidewaysScroll(page, `${where} long words`);

  await page.close();
}

const LIST_PAGES = ['/categories/cloud-native/', '/tags/kubernetes/'];
const LIST_PAGE_LABELS = {
  '/categories/cloud-native/': ['.category-subtitle', '.category-count'],
  '/tags/kubernetes/': ['.tag-count-label'],
};
const EMPTY_PAGE = '/categories/tinkering/';

async function checkListPages(browser, origin, theme) {
  const page = await openPage(browser, theme);

  await page.setViewport(DESKTOP);
  for (const path of LIST_PAGES) {
    const where = `${path} 1440 (${theme})`;
    await load(page, origin + path, where, theme);
    const items = await page.$$('.post-item');
    if (items.length < 1) fail(where, 'no .post-item found');
    if (!(await rect(page, '.topics'))?.visible) fail(where, '.topics is not visible');
    await checkLandmarks(page, where);
    for (const label of LIST_PAGE_LABELS[path]) {
      const ratio = await contrast(page, label);
      if (ratio < 4.5) fail(where, `${label} contrast is ${ratio.toFixed(2)}, expected >= 4.5`);
    }
    const heading = await rect(page, 'h1');
    const first = await rect(page, '.post-item');
    if (!heading) fail(where, 'no h1 found');
    else if (first && heading.bottom > first.top) fail(where, 'h1 is not above the first post');
    const rows = await page.$$('.post-row');
    if (rows.length > 0) fail(where, `${rows.length} .post-row element(s) still render`);
  }

  const emptyWhere = `${EMPTY_PAGE} 1440 (${theme})`;
  await load(page, origin + EMPTY_PAGE, emptyWhere, theme);
  if (!(await rect(page, '.empty-state'))?.visible) fail(emptyWhere, '.empty-state is not visible');
  if (!(await rect(page, '.topics'))?.visible) fail(emptyWhere, '.topics is not visible');
  const emptyItems = await page.$$('.post-item');
  if (emptyItems.length > 0) fail(emptyWhere, `${emptyItems.length} .post-item(s) render`);

  await page.setViewport(PHONE);
  for (const path of [...LIST_PAGES, EMPTY_PAGE]) {
    const where = `${path} 390 (${theme})`;
    await load(page, origin + path, where, theme);
    await noSidewaysScroll(page, where);
  }

  await page.close();
}

const ARTICLES = ['/blog/istio-ambient-mesh/', '/blog/kubernetes-gateway-api/'];
const MAX_MEASURE = 720;
const MIN_TOC_GAP = 40;
const LONG_TOC_ARTICLE = '/blog/kubernetes-gateway-api/';
const SHORT_DESKTOP = { width: 1440, height: 600 };

/** Prose images and tables that extend past the article column without a scrollable ancestor inside it. */
function findOverflowingMedia(page) {
  return page.evaluate(() => {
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
    return [...article.querySelectorAll('.prose img, .prose table')]
      .filter((el) => el.getBoundingClientRect().right > limit + 0.5 && !contained(el))
      .map((el) => el.tagName.toLowerCase());
  });
}

async function checkArticles(browser, origin, theme) {
  const page = await openPage(browser, theme);

  for (const path of ARTICLES) {
    await page.setViewport(DESKTOP);
    let where = `${path} 1440 (${theme})`;
    await load(page, origin + path, where, theme);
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
    if (fontSize !== '17px') fail(where, `first .prose p is ${fontSize}, expected 17px`);
    await checkLandmarks(page, where);
    const metas = await page.$$eval('.post-meta', (els) =>
      els.map((el) => !!el.closest('.post-header')),
    );
    if (metas.length !== 1 || !metas[0])
      fail(where, 'expected exactly one .post-meta, inside .post-header');
    const ratio = await contrast(page, '.post-header .post-meta');
    if (ratio < 4.5)
      fail(where, `.post-header .post-meta contrast is ${ratio.toFixed(2)}, expected >= 4.5`);
    const overflowing = await findOverflowingMedia(page);
    if (overflowing.length > 0)
      fail(where, `${overflowing.join(', ')} extend past the article column`);

    await page.setViewport(NARROW_DESKTOP);
    where = `${path} 1150 (${theme})`;
    await load(page, origin + path, where, theme);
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

    await page.setViewport(TABLET);
    where = `${path} 1000 (${theme})`;
    await load(page, origin + path, where, theme);
    if ((await rect(page, '.post-toc'))?.visible) fail(where, '.post-toc should be hidden');
    await noSidewaysScroll(page, where);

    await page.setViewport(PHONE);
    where = `${path} 390 (${theme})`;
    await load(page, origin + path, where, theme);
    await noSidewaysScroll(page, where);
    await fillWithLongWord(page, ['.post-title', '.post-header .post-meta a', '.prose p']);
    await noSidewaysScroll(page, `${where} long words`);
  }

  await page.setViewport(SHORT_DESKTOP);
  const where = `${LONG_TOC_ARTICLE} 1440x600 (${theme})`;
  await load(page, origin + LONG_TOC_ARTICLE, where, theme);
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
    await checkLanding(browser, `${server.origin}/`, theme);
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
