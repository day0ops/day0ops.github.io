import { h, isPlainClick } from './dom.ts';

export interface RailItem {
  slug: string;
  n: number;
  title: string;
  flow: string;
  /** The chapter shows a banner for the current stack. */
  warn: boolean;
  href: string;
}

/**
 * Renders the chapter list. Modified clicks keep browser behaviour (new tab, copy link).
 * @param el the rail container.
 * @param items chapters in display order.
 * @param onSelect called with the chapter slug on a plain click.
 */
export function renderRail(
  el: HTMLElement,
  items: RailItem[],
  onSelect: (slug: string) => void,
): void {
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
    link.addEventListener('click', (e) => {
      if (!isPlainClick(e)) return;
      e.preventDefault();
      onSelect(item.slug);
    });
    return h('li', {}, link);
  });
  el.replaceChildren(
    h('h2', { class: 'rail-heading', id: 'rail-heading' }, 'Chapters'),
    h('ol', {}, ...links),
  );
  el.setAttribute('aria-labelledby', 'rail-heading');
}

/**
 * Marks the active chapter and, when the rail scrolls sideways, brings it into view.
 * @param el the rail container.
 * @param slug the active chapter slug, or 'overview' for none.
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
