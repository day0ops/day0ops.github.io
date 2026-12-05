import { h, selectOnPlainClick, svg } from './dom.ts';

export interface RailItem {
  slug: string;
  n: number;
  title: string;
  flow: string;
  /** The chapter shows a banner for the current stack. */
  warn: boolean;
  href: string;
}

function overviewLink(slug: string, href: string): HTMLAnchorElement {
  return h(
    'a',
    { href, 'data-slug': slug },
    h(
      'span',
      { class: 'rail-num' },
      svg(
        'svg',
        { class: 'icon', viewBox: '0 0 16 16', 'aria-hidden': 'true' },
        svg('circle', { cx: 3.5, cy: 8, r: 2 }),
        svg('circle', { cx: 12.5, cy: 3.5, r: 2 }),
        svg('circle', { cx: 12.5, cy: 12.5, r: 2 }),
        svg('path', { d: 'M5.3 7.1l5.4-2.7M5.3 8.9l5.4 2.7' }),
      ),
    ),
    h(
      'span',
      { class: 'rail-text' },
      h('span', { class: 'rail-title' }, 'Overview'),
      h('span', { class: 'rail-flow' }, 'Cast and flow guide'),
    ),
  );
}

/**
 * Renders the Overview entry and the chapter list. Modified clicks keep browser behaviour (new
 * tab, copy link).
 * @param el the rail container.
 * @param overview the landing view's slug and link, listed first.
 * @param items chapters in display order.
 * @param onSelect called with the overview or chapter slug on a plain click.
 */
export function renderRail(
  el: HTMLElement,
  overview: { slug: string; href: string },
  items: RailItem[],
  onSelect: (slug: string) => void,
): void {
  const home = overviewLink(overview.slug, overview.href);
  selectOnPlainClick(home, () => onSelect(overview.slug));
  const links = items.map((item) => {
    const link = h(
      'a',
      { href: item.href, 'data-slug': item.slug },
      h('span', { class: 'rail-num' }, String(item.n)),
      h(
        'span',
        { class: 'rail-text' },
        h(
          'span',
          { class: 'rail-title' },
          item.title,
          item.warn && h('span', { class: 'rail-warn', 'aria-hidden': 'true' }),
          item.warn && h('span', { class: 'sr-only' }, ' (differs for this stack)'),
        ),
        h('span', { class: 'rail-flow' }, item.flow),
      ),
    );
    selectOnPlainClick(link, () => onSelect(item.slug));
    return h('li', {}, link);
  });
  el.replaceChildren(
    h('h2', { class: 'rail-heading', id: 'rail-heading' }, 'Chapters'),
    h('ol', {}, h('li', {}, home), ...links),
  );
  el.setAttribute('aria-labelledby', 'rail-heading');
}

/**
 * Marks the active entry and, when the rail scrolls sideways, brings it into view.
 * @param el the rail container.
 * @param slug the active chapter slug, or the overview's.
 */
export function setRailActive(el: HTMLElement, slug: string): void {
  let active: HTMLElement | null = null;
  for (const link of el.querySelectorAll<HTMLAnchorElement>('a[data-slug]')) {
    const on = link.dataset.slug === slug;
    if (on) {
      link.setAttribute('aria-current', 'page');
      active = link;
    } else {
      link.removeAttribute('aria-current');
    }
  }
  const list = el.querySelector('ol');
  if (!active || !list || list.scrollWidth <= list.clientWidth) return;
  // Scroll only the rail; scrollIntoView would also move the page. The list is the offset parent.
  const left = active.offsetLeft;
  const right = left + active.offsetWidth;
  if (left < list.scrollLeft) list.scrollLeft = left;
  else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth;
}
