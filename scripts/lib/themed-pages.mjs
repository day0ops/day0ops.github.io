/**
 * Page helpers shared by the puppeteer smoke tests.
 * @param fail Records a failure as `(where, message)`; receives console and page errors too.
 * @param options.viewport Viewport set on every new page; puppeteer's default when omitted.
 * @returns `openPage(browser, theme)`, which opens a page in the theme from a browser or browser
 *   context, and `load(page, url, where, theme)`, which navigates and fails unless the theme applied.
 */
export function themedPages(fail, { viewport } = {}) {
  async function openPage(browser, theme) {
    const page = await browser.newPage();
    if (viewport) await page.setViewport(viewport);
    await page.evaluateOnNewDocument((value) => {
      localStorage.setItem('day0ops-theme', value);
      localStorage.setItem('day0ops-analytics-consent', 'denied');
    }, theme);
    // Answer third-party requests (fonts, analytics, comments) locally so the run is offline and
    // deterministic. Giscus loads its client with `crossorigin`, so the stub needs a CORS header or
    // the browser logs a console error.
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      if (new URL(req.url()).hostname === '127.0.0.1') req.continue();
      else req.respond({ status: 204, headers: { 'access-control-allow-origin': '*' }, body: '' });
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') fail(`console ${page.url()} (${theme})`, msg.text());
    });
    page.on('pageerror', (err) => fail(`pageerror ${page.url()} (${theme})`, err.message));
    return page;
  }

  async function load(page, url, where, theme) {
    await page.goto(url, { waitUntil: 'load' });
    const shown = await page.evaluate(() => document.documentElement.dataset.theme);
    if (shown !== theme) fail(where, `data-theme is "${shown}", expected "${theme}"`);
  }

  return { openPage, load };
}
