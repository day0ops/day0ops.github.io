/** One page of a paginated list. */
export interface Page<T> {
  items: T[];
  /** 1-based number of this page. */
  current: number;
  /** Number of the last page. */
  last: number;
  /** Item count across all pages. */
  total: number;
}

/** An entry in the page number row: a page number, or a gap standing in for hidden pages. */
export type PageWindowEntry = number | 'gap';

const PAGE_SUFFIX = /page\/\d+\/$/;

/**
 * Splits a list into pages.
 * @param items Items in display order.
 * @param pageSize Maximum items per page, a positive integer.
 * @returns At least one page, so an empty list still gets a page to render.
 */
export function paginate<T>(items: readonly T[], pageSize: number): Page<T>[] {
  if (!Number.isInteger(pageSize) || pageSize < 1) {
    throw new RangeError(`pageSize must be a positive integer, got ${pageSize}`);
  }
  const last = Math.max(1, Math.ceil(items.length / pageSize));
  return Array.from({ length: last }, (_, i) => ({
    items: items.slice(i * pageSize, (i + 1) * pageSize),
    current: i + 1,
    last,
    total: items.length,
  }));
}

/**
 * Builds the URL path of a page in a list.
 * @param basePath Path of the list's first page, with a trailing slash.
 * @param page 1-based page number.
 * @returns `basePath` for page one, `basePath` plus `page/N/` for later pages.
 */
export function pagePath(basePath: string, page: number): string {
  return page === 1 ? basePath : `${basePath}page/${page}/`;
}

/**
 * Builds the `[...page]` route param matching `pagePath`.
 * @param page 1-based page number.
 * @returns `undefined` for page one, `page/N` for later pages.
 */
export function pageParam(page: number): string | undefined {
  return page === 1 ? undefined : `page/${page}`;
}

/**
 * Maps any page of a list back to the list's first page.
 * @param pathname URL pathname with a trailing slash.
 * @returns The pathname without a trailing `page/N/`, unchanged when there is none.
 */
export function firstPagePath(pathname: string): string {
  return pathname.replace(PAGE_SUFFIX, '');
}

/**
 * Labels a list title with its page number.
 * @param title Title of the list.
 * @param page 1-based page number.
 * @returns `title` for page one, `title (page N)` for later pages.
 */
export function pageTitle(title: string, page: number): string {
  return page === 1 ? title : `${title} (page ${page})`;
}

/**
 * Picks the page numbers to show: the first, the last, and the current page with its neighbours.
 * @param current 1-based current page.
 * @param last Number of the last page.
 * @returns Page numbers in ascending order, with `'gap'` wherever two or more pages are hidden.
 */
export function pageWindow(current: number, last: number): PageWindowEntry[] {
  const shown = [1, current - 1, current, current + 1, last].filter((p) => p >= 1 && p <= last);
  const pages = [...new Set(shown)].sort((a, b) => a - b);

  const entries: PageWindowEntry[] = [];
  for (const [i, page] of pages.entries()) {
    const hidden = i === 0 ? 0 : page - pages[i - 1] - 1;
    if (hidden === 1) entries.push(page - 1);
    else if (hidden > 1) entries.push('gap');
    entries.push(page);
  }
  return entries;
}
