type Attrs = Record<string, string | number | boolean | undefined>;
/** Content accepted by `h`, `svg` and `setChildren`; `null`, `undefined` and `false` are skipped. */
export type Child = Node | string | null | undefined | false;

const SVG_NS = 'http://www.w3.org/2000/svg';

function fill<T extends Element>(el: T, attrs: Attrs, children: Child[]): T {
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    el.setAttribute(name, value === true ? '' : String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child);
  }
  return el;
}

/**
 * Creates an HTML element. Strings become text nodes, so content is never parsed as markup.
 * @param tag element name.
 * @param attrs attributes; `undefined` and `false` are skipped, `true` sets an empty value.
 * @param children nodes or strings; `null`, `undefined` and `false` are skipped.
 * @returns the new element.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  return fill(document.createElement(tag), attrs, children);
}

/**
 * Creates an SVG element, with the same rules as `h`.
 * @param tag SVG element name.
 * @param attrs attributes.
 * @param children nodes or strings.
 * @returns the new element.
 */
export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): SVGElementTagNameMap[K] {
  return fill(document.createElementNS(SVG_NS, tag), attrs, children);
}

/**
 * Replaces an element's children, skipping `null`, `undefined` and `false` like `h`.
 * @param el the parent element.
 * @param children the new nodes or strings.
 */
export function setChildren(el: Element, ...children: Child[]): void {
  el.replaceChildren();
  fill(el, {}, children);
}

/**
 * Looks up an element the page shell must contain.
 * @param id element id.
 * @returns the element.
 * @throws if the shell has no such element.
 */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing from the page`);
  return el as T;
}

/**
 * Tells a plain primary click from one that should keep browser behaviour (new tab, copy link).
 * @param e the click event.
 * @returns true for an unmodified primary-button click.
 */
export function isPlainClick(e: MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/**
 * Intercepts plain clicks on a link to select in place instead of navigating; modified clicks
 * keep browser behaviour (new tab, copy link).
 * @param el the link, HTML or SVG.
 * @param select called on a plain click.
 */
export function selectOnPlainClick(el: Element, select: () => void): void {
  el.addEventListener('click', (e) => {
    if (!(e instanceof MouseEvent) || !isPlainClick(e)) return;
    e.preventDefault();
    select();
  });
}
