export const SITE = {
  name: 'day0ops',
  url: 'https://day0ops.github.io',
  description: 'Cloud networking, AI, Linux, and the things that go wrong.',
  author: 'day0ops',
  ga4Id: 'G-XXXXXXXXXX', // Replace once Google Analytics account is set up
  adsId: 'AW-XXXXXXXXXX', // Replace once Google Ads account is set up
} as const;

/** Maximum posts shown on one page of the landing, tag and category lists. */
export const POSTS_PER_PAGE = 10;

/** Paths served normally but kept out of the sitemap and marked noindex for search engines. */
const UNLISTED_PATHS: readonly string[] = ['/mcp-tool-modes/', '/agent-identity/'];

const withTrailingSlash = (path: string) => (path.endsWith('/') ? path : `${path}/`);

/**
 * Whether a page is listed in UNLISTED_PATHS. Entries match with or without a trailing slash.
 * @param pathname URL pathname of the page, such as `/mcp-tool-modes/`.
 * @returns True when the page should be noindex and left out of the sitemap.
 */
export function isUnlisted(pathname: string): boolean {
  const path = withTrailingSlash(pathname);
  return UNLISTED_PATHS.some((entry) => withTrailingSlash(entry) === path);
}
