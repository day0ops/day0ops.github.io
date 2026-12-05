import { labelAt, rounded } from '../cast-geometry.ts';
import {
  CAST_GROUPS,
  CAST_LAYOUTS,
  WHICH_FLOW_WHEN,
  boxOf,
  castNodes,
  guideRefs,
  routeEdges,
} from '../overview.ts';
import type { CastLayoutName, CastNode, ChapterRef } from '../overview.ts';
import type { Box } from '../cast-geometry.ts';
import { IDPS } from '../stack.ts';
import { GATEWAY_LANE } from '../types.ts';
import type { Issuer, Stack } from '../types.ts';
import { h, selectOnPlainClick, setChildren, svg } from './dom.ts';

/** A chapter the overview can link to, with a link to each of its variants. */
export interface OverviewChapter {
  slug: string;
  n: number;
  title: string;
  href: string;
  variants: { id: string; href: string }[];
}

type Chapters = Map<string, OverviewChapter>;
type OnSelect = (slug: string, variant?: string) => void;

const LEGEND: [Issuer, string][] = [
  ['idp', 'Identity provider'],
  ['wl', 'Workload identity'],
  ['gw', 'agentgateway STS'],
  ['ext', 'SaaS or cloud'],
];
const NUM_R = 9;

/** The accessible name of a linked node, the same in the map and the list. */
function nodeName(node: CastNode, chapter: OverviewChapter): string {
  return `${node.label}${node.sub ? `, ${node.sub}` : ''}: chapter ${chapter.n}, ${chapter.title}`;
}

function nodeAttrs(node: CastNode, base: string) {
  return {
    class: node.id === GATEWAY_LANE ? `${base} is-gateway` : base,
    'data-node': node.id,
    'data-issuer': node.issuer,
  };
}

function marker(id: string, cls: string): SVGMarkerElement {
  return svg(
    'marker',
    {
      id,
      class: cls,
      viewBox: '0 0 10 10',
      refX: 9,
      refY: 5,
      markerWidth: 7,
      markerHeight: 7,
      orient: 'auto',
    },
    svg('path', { d: 'M0 0 L10 5 L0 10 z' }),
  );
}

function castNode(
  node: CastNode,
  box: Box,
  chapter: OverviewChapter | undefined,
  onSelect: OnSelect,
): SVGElement {
  const [left, top] = [box.x - box.w / 2, box.y - box.h / 2];
  const parts = [
    svg('rect', {
      class: 'node-ring',
      x: left - 4,
      y: top - 4,
      width: box.w + 8,
      height: box.h + 8,
      rx: 12,
    }),
    svg('rect', { class: 'node-box', x: left, y: top, width: box.w, height: box.h, rx: 9 }),
    svg(
      'text',
      {
        class: 'node-label',
        x: box.x,
        y: node.sub ? box.y - 3 : box.y + 4.5,
        'text-anchor': 'middle',
      },
      node.label,
    ),
    node.sub &&
      svg(
        'text',
        { class: 'node-sub', x: box.x, y: box.y + 12, 'text-anchor': 'middle' },
        node.sub,
      ),
  ];
  if (!chapter) return svg('g', nodeAttrs(node, 'node'), ...parts);

  const link = svg(
    'a',
    {
      ...nodeAttrs(node, 'node'),
      href: chapter.href,
      'data-chapter': chapter.slug,
      'aria-label': nodeName(node, chapter),
    },
    ...parts,
    svg(
      'g',
      { class: 'node-num' },
      svg('circle', { cx: left + box.w, cy: top, r: NUM_R }),
      svg('text', { x: left + box.w, y: top + 3.5, 'text-anchor': 'middle' }, String(chapter.n)),
    ),
  );
  selectOnPlainClick(link, () => onSelect(chapter.slug));
  return link;
}

/** Hovering or focusing a node lights up its edges, raised above the shared runs. */
function bindEdgeHighlight(map: SVGSVGElement, head: string, hot: string): void {
  const edges = map.querySelector<SVGGElement>('.edges')!;
  const light = (id: string | null) => {
    for (const path of edges.querySelectorAll<SVGPathElement>('path')) {
      const isHot = id !== null && (path.dataset.from === id || path.dataset.to === id);
      path.classList.toggle('is-hot', isHot);
      path.setAttribute('marker-end', `url(#${isHot ? hot : head})`);
      if (isHot) edges.append(path);
    }
  };
  for (const node of map.querySelectorAll<SVGElement>('[data-node]')) {
    const id = node.dataset.node ?? null;
    node.addEventListener('pointerenter', () => light(id));
    node.addEventListener('pointerleave', () => light(null));
    node.addEventListener('focus', () => light(id));
    node.addEventListener('blur', () => light(null));
  }
}

function castMap(
  name: CastLayoutName,
  nodes: CastNode[],
  chapters: Chapters,
  onSelect: OnSelect,
): SVGSVGElement {
  const layout = CAST_LAYOUTS[name];
  const [head, hot] = [`cast-head-${name}`, `cast-head-hot-${name}`];
  const routed = routeEdges(layout);
  const map = svg(
    'svg',
    {
      class: 'cast-map',
      'data-layout': name,
      viewBox: `0 0 ${layout.width} ${layout.height}`,
      style: `--cast-height: ${layout.height}`,
      role: 'group',
      'aria-labelledby': 'cast-title',
    },
    svg('defs', {}, marker(head, 'cast-head'), marker(hot, 'cast-head-hot')),
    svg(
      'g',
      { class: 'edges', 'aria-hidden': 'true' },
      ...routed.map(({ edge, points }) =>
        svg('path', {
          class: 'edge',
          d: rounded(points),
          'data-from': edge.from,
          'data-to': edge.to,
          'marker-end': `url(#${head})`,
        }),
      ),
      ...routed.flatMap(({ edge, points }) => {
        if (!edge.label) return [];
        const [x, y] = labelAt(points);
        return [
          svg('text', { class: 'edge-label', x, y: y - 6, 'text-anchor': 'middle' }, edge.label),
        ];
      }),
    ),
    ...layout.captions.map((caption) =>
      svg(
        'text',
        { class: 'cast-caption', x: caption.x, y: caption.y },
        CAST_GROUPS.find((group) => group.id === caption.group)!.name,
      ),
    ),
    ...nodes.map((node) =>
      castNode(node, boxOf(layout, node.id), chapters.get(node.chapter ?? ''), onSelect),
    ),
  );
  bindEdgeHighlight(map, head, hot);
  return map;
}

/** The cast for phones: its groups in calling order, callers first and resources last. */
function castList(nodes: CastNode[], chapters: Chapters, onSelect: OnSelect): HTMLDivElement {
  const item = (node: CastNode) => {
    const chapter = chapters.get(node.chapter ?? '');
    const parts = [
      h('span', { class: 'cast-name' }, node.label),
      node.sub && h('span', { class: 'cast-sub' }, node.sub),
    ];
    if (!chapter) return h('li', {}, h('div', nodeAttrs(node, 'cast-item'), ...parts));
    const link = h(
      'a',
      {
        ...nodeAttrs(node, 'cast-item'),
        href: chapter.href,
        'data-chapter': chapter.slug,
        'aria-label': nodeName(node, chapter),
      },
      ...parts,
      h('span', { class: 'cast-num' }, String(chapter.n)),
    );
    selectOnPlainClick(link, () => onSelect(chapter.slug));
    return h('li', {}, link);
  };
  return h(
    'div',
    { class: 'cast-list' },
    ...CAST_GROUPS.map((group) =>
      h(
        'section',
        { class: 'cast-group', 'data-group': group.id },
        h('h4', {}, group.name),
        h('ul', {}, ...nodes.filter((node) => node.group === group.id).map(item)),
      ),
    ),
  );
}

function legend(): HTMLDivElement {
  return h(
    'div',
    { class: 'legend' },
    h('span', { class: 'legend-item' }, h('span', { class: 'swatch is-gateway' }), 'Policy point'),
    // The label and its swatches wrap as one unit, so the label never trails another entry's line.
    h(
      'div',
      { class: 'legend-group' },
      h('span', { class: 'legend-label', id: 'legend-label' }, 'Token issuer'),
      h(
        'ul',
        { 'aria-labelledby': 'legend-label' },
        ...LEGEND.map(([issuer, label]) =>
          h('li', {}, h('span', { class: 'swatch', 'data-issuer': issuer }), label),
        ),
      ),
    ),
  );
}

function chapterRef(ref: ChapterRef, chapters: Chapters, onSelect: OnSelect): HTMLElement {
  const chapter = chapters.get(ref.slug);
  if (!chapter) throw new Error(`the flow guide links unknown chapter ${ref.slug}`);
  const note = ref.note && h('span', { class: 'chap-note' }, `(${ref.note})`);
  const variant = chapter.variants.find((v) => v.id === ref.variant);
  const link = h(
    'a',
    {
      href: variant?.href ?? chapter.href,
      'data-chapter': ref.slug,
      'data-variant': variant?.id,
    },
    h('span', { class: 'chap-num' }, String(chapter.n)),
    chapter.title,
  );
  selectOnPlainClick(link, () => onSelect(ref.slug, variant?.id));
  return h('span', { class: 'chap' }, link, note);
}

function flowGuide(stack: Stack, chapters: Chapters, onSelect: OnSelect): HTMLTableElement {
  const rows = WHICH_FLOW_WHEN.map((row) => {
    const refs = guideRefs(row, stack);
    return h(
      'tr',
      {},
      h('th', { scope: 'row' }, row.situation),
      h('td', { 'data-label': 'Use' }, row.use),
      h(
        'td',
        { 'data-label': 'Chapter' },
        refs.length > 0
          ? h('span', { class: 'chaps' }, ...refs.map((ref) => chapterRef(ref, chapters, onSelect)))
          : `Not available with ${IDPS[stack.idp].name}`,
      ),
    );
  });
  return h(
    'table',
    { class: 'flow-guide', 'aria-labelledby': 'guide-title' },
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        h('th', { scope: 'col' }, 'Situation'),
        h('th', { scope: 'col' }, 'Use'),
        h('th', { scope: 'col' }, 'Chapter'),
      ),
    ),
    h('tbody', {}, ...rows),
  );
}

/**
 * Renders the landing shown before the first chapter: the scenario, a start button, the cast map
 * and the "which flow when" guide. Throws if the guide links a chapter missing from `chapters`.
 * @param el the `#overview` container; its content is replaced.
 * @param stack the picked stack, which names the IdP and model in the map and picks the guide's
 *   links.
 * @param chapters every chapter, in display order, with its links.
 * @param onSelect called with a chapter slug, and a variant id when a guide link names one, on a
 *   plain click of any chapter link.
 */
export function renderOverview(
  el: HTMLElement,
  stack: Stack,
  chapters: OverviewChapter[],
  onSelect: OnSelect,
): void {
  const bySlug: Chapters = new Map(chapters.map((chapter) => [chapter.slug, chapter]));
  const nodes = castNodes(stack);
  const first = chapters[0];
  let start: HTMLAnchorElement | null = null;
  if (first) {
    start = h(
      'a',
      { class: 'btn primary start', href: first.href, 'data-chapter': first.slug },
      `Start with chapter ${first.n}`,
      svg(
        'svg',
        { class: 'icon', viewBox: '0 0 16 16', 'aria-hidden': 'true' },
        svg('path', { d: 'M3 8h9.5M8.5 4l4 4-4 4' }),
      ),
    );
    selectOnPlainClick(start, () => onSelect(first.slug));
  }

  setChildren(
    el,
    h(
      'div',
      { class: 'overview-head' },
      h(
        'div',
        { class: 'overview-title' },
        h('p', { class: 'kicker' }, 'Overview'),
        h('h2', {}, 'One incident, hop by hop'),
      ),
      start,
      h(
        'p',
        { class: 'overview-text' },
        'Joe Blogg, an SRE at Acme, asks Acme Assist to “investigate the checkout latency spike, ticket it, open a fix PR, and brief leadership.” Every call an agent makes, to a tool, another agent or a model, runs through agentgateway.',
      ),
    ),
    h(
      'section',
      { class: 'card cast', 'aria-labelledby': 'cast-title' },
      h('div', { class: 'card-head' }, h('h3', { id: 'cast-title' }, 'The cast'), legend()),
      h(
        'div',
        { class: 'cast-body' },
        castMap('wide', nodes, bySlug, onSelect),
        castMap('compact', nodes, bySlug, onSelect),
        castList(nodes, bySlug, onSelect),
      ),
      h(
        'p',
        { class: 'cast-hint' },
        'Hover a box to trace its connections. Select a numbered box to open its chapter.',
      ),
    ),
    h(
      'section',
      { class: 'card guide', 'aria-labelledby': 'guide-title' },
      h('div', { class: 'card-head' }, h('h3', { id: 'guide-title' }, 'Which flow when')),
      flowGuide(stack, bySlug, onSelect),
    ),
  );
}
