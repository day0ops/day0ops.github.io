import { h, svg } from './dom.ts';
import type { Child } from './dom.ts';

export interface DrawerYaml {
  title: string;
  text: string;
}

const BODY_ID = 'yaml-body';
const CAPTION = 'Names and hosts are illustrative.';
// Space kept clear above and below revealed lines.
const MARGIN = 16;

/** A YAML line in reading order: indent and list dash, mapping key, the rest, trailing comment. */
export interface YamlLineParts {
  lead: string;
  key: string | null;
  rest: string;
  comment: string | null;
}

/**
 * Splits a YAML line for highlighting. A key needs a colon followed by a space or the line end,
 * so a list item such as `- https://host` stays a plain value.
 * @param line one line of YAML.
 * @returns its parts; `key` and `comment` are null when the line has none.
 */
export function splitYamlLine(line: string): YamlLineParts {
  const hash = line.search(/(^|\s)#/);
  const code = hash < 0 ? line : line.slice(0, hash);
  const comment = hash < 0 ? null : line.slice(hash);
  const m = /^(\s*(?:- )?)([\w.-]+)(:(?:\s.*)?)$/.exec(code);
  if (!m) return { lead: '', key: null, rest: code, comment };
  return { lead: m[1]!, key: m[2]!, rest: m[3]!, comment };
}

function highlight(line: string): Child[] {
  const { lead, key, rest, comment } = splitYamlLine(line);
  return [
    lead,
    key !== null && h('span', { class: 'key' }, key),
    rest,
    comment !== null && h('span', { class: 'comment' }, comment),
  ];
}

function parts(el: HTMLElement) {
  return {
    toggle: el.querySelector<HTMLButtonElement>('.drawer-toggle'),
    body: el.querySelector<HTMLElement>(`#${BODY_ID}`),
    code: el.querySelector<HTMLElement>('pre.yaml'),
    chip: el.querySelector<HTMLElement>('.drawer-chips'),
  };
}

/** Scrolls the page just enough to show the highlighted lines, or the drawer when none are. */
function reveal(el: HTMLElement): void {
  const lines = [...el.querySelectorAll<HTMLElement>('.l.is-hl')];
  const top = (lines[0] ?? el).getBoundingClientRect().top;
  const bottom = (lines.at(-1) ?? el).getBoundingClientRect().bottom;
  // The sticky site bar covers the top of the viewport, except in presentation mode.
  const bar = document.getElementById('topbar')?.getBoundingClientRect().bottom ?? 0;
  const min = Math.max(bar, 0) + MARGIN;
  const max = window.innerHeight - MARGIN;
  if (top >= min && bottom <= max) return;
  const delta = bottom - top <= max - min ? (top + bottom - min - max) / 2 : top - min;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollBy({ top: delta, behavior: reduce ? 'auto' : 'smooth' });
}

/**
 * Renders the "Configure it" drawer for one YAML document, keeping its open state.
 * @param el the `#yaml-drawer` card.
 * @param yaml the effective YAML: title and text, lines numbered from 1.
 * @param onToggle called when the header button is pressed.
 */
export function renderDrawer(el: HTMLElement, yaml: DrawerYaml, onToggle: () => void): void {
  const open = isDrawerOpen(el);
  const lines = yaml.text.replace(/\n$/, '').split('\n');
  const toggle = h(
    'button',
    {
      type: 'button',
      class: 'drawer-toggle',
      'aria-expanded': String(open),
      'aria-controls': BODY_ID,
    },
    svg(
      'svg',
      { class: 'icon chev', viewBox: '0 0 16 16', 'aria-hidden': 'true' },
      svg('path', { d: 'M6 3.5 10.5 8 6 12.5' }),
    ),
    h('span', { class: 'drawer-title' }, 'Configure it'),
    h('span', { class: 'drawer-meta' }, yaml.title),
    h('span', { class: 'drawer-chips', hidden: true }),
  );
  toggle.addEventListener('click', onToggle);
  el.hidden = false;
  el.replaceChildren(
    h('h3', { class: 'drawer-head' }, toggle),
    h(
      'div',
      { id: BODY_ID, class: 'drawer-body', hidden: !open },
      h(
        'pre',
        { class: 'yaml', tabindex: 0, 'aria-label': yaml.title },
        h(
          'code',
          {},
          ...lines.map((line, i) => h('span', { class: 'l', 'data-n': i + 1 }, ...highlight(line))),
        ),
      ),
      h('p', { class: 'caption' }, CAPTION),
    ),
  );
}

/**
 * Highlights the step's lines and names them in a chip on the drawer header.
 * @param el the `#yaml-drawer` card.
 * @param range 1-based inclusive line range, or undefined when the step has none.
 * @param index the 0-based step index, for the chip label.
 */
export function setDrawerStep(
  el: HTMLElement,
  range: [number, number] | undefined,
  index: number,
): void {
  const [start, end] = range ?? [0, -1];
  for (const line of el.querySelectorAll<HTMLElement>('.l')) {
    const n = Number(line.dataset.n);
    line.classList.toggle('is-hl', n >= start && n <= end);
  }
  const { chip } = parts(el);
  if (!chip) return;
  chip.hidden = range === undefined;
  chip.replaceChildren(
    range ? h('span', { class: 'chip' }, `Step ${index + 1} · lines ${start}-${end}`) : '',
  );
}

/**
 * Opens or closes the drawer.
 * @param el the `#yaml-drawer` card.
 * @param open the new state.
 * @param options `reveal` scrolls the highlighted lines into view; `focus` moves focus to the
 *   YAML so keyboard users land on it.
 */
export function setDrawerOpen(
  el: HTMLElement,
  open: boolean,
  options: { reveal?: boolean; focus?: boolean } = {},
): void {
  el.dataset.open = String(open);
  const { toggle, body, code } = parts(el);
  toggle?.setAttribute('aria-expanded', String(open));
  if (body) body.hidden = !open;
  if (!open) return;
  if (options.focus) code?.focus({ preventScroll: true });
  if (options.reveal) reveal(el);
}

/**
 * Brings a new step's highlighted lines into view when the drawer is open, without moving focus.
 * A step with no lines leaves the page where it is.
 * @param el the `#yaml-drawer` card.
 */
export function revealDrawerStep(el: HTMLElement): void {
  if (isDrawerOpen(el) && el.querySelector('.l.is-hl')) reveal(el);
}

/**
 * @param el the `#yaml-drawer` card.
 * @returns true when the drawer is open.
 */
export function isDrawerOpen(el: HTMLElement): boolean {
  return el.dataset.open === 'true';
}
