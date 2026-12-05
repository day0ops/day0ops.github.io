import { GATEWAY_LANE } from '../types.ts';
import type { Lane, Step } from '../types.ts';
import { h, svg } from './dom.ts';

// Geometry in viewBox units. Each lane is as wide as its own label and subtitle need, so the
// diagram is no wider than its lanes; CSS keeps its rendered scale legible.
const MIN_WIDTH = 400;
const WIDEN_STEP = 8;
const BOX_Y = 8;
const BOX_H = 46;
const BOX_MIN_W = 96;
const BOX_PAD = 8;
const BOX_GUTTER = 14;
const FIRST_ROW = 92;
const ROW_H = 50;
const BOTTOM = 26;
const EDGE = 8;
const NUM_R = 9;
const LOOP_W = 46;
const LOOP_H = 22;
const LOOP_GAP = 10;
// The reveal mask runs this far past a path's end so it does not clip the arrowhead tip.
const TIP = 4;
// Clearance between an arrow's step number and a label that starts beside it.
const LABEL_GAP = NUM_R + 6;
// Approximate advances of Geist: arrow labels at 12px weight 600, lane labels at 13px weight
// 600, lane subtitles at 11px. Text is placed without measuring, so layout does not depend on
// when the web font finishes loading.
const CHAR_W = 6.9;
const LANE_CHAR_W = 7.4;
const SUB_CHAR_W = 5.8;
const HEAD = 'diagram-head';
const HEAD_ACTIVE = 'diagram-head-active';

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function marker(id: string): SVGMarkerElement {
  return svg(
    'marker',
    {
      id,
      class: id,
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

/** Width of a lane's box: its label and subtitle with padding, and no narrower than the minimum. */
function laneBoxW(lane: Lane): number {
  const text = Math.max(lane.label.length * LANE_CHAR_W, (lane.sub?.length ?? 0) * SUB_CHAR_W);
  return Math.max(BOX_MIN_W, text + 2 * BOX_PAD);
}

function laneHeader(lane: Lane, x: number, boxW: number, height: number): SVGGElement {
  const sub = lane.sub ?? '';
  return svg(
    'g',
    {
      class: lane.id === GATEWAY_LANE ? 'lane is-gateway' : 'lane',
      'data-lane': lane.id,
      'data-issuer': lane.issuer,
    },
    svg('line', { class: 'lifeline', x1: x, y1: BOX_Y + BOX_H, x2: x, y2: height - 6 }),
    svg('rect', {
      class: 'lane-box',
      x: x - boxW / 2,
      y: BOX_Y,
      width: boxW,
      height: BOX_H,
      rx: 9,
    }),
    svg(
      'text',
      { class: 'lane-label', x, y: sub ? BOX_Y + 20 : BOX_Y + 28, 'text-anchor': 'middle' },
      lane.label,
    ),
    sub && svg('text', { class: 'lane-sub', x, y: BOX_Y + 36, 'text-anchor': 'middle' }, sub),
  );
}

function stepNumber(x: number, y: number, index: number): SVGElement[] {
  return [
    svg('circle', { class: 'num', cx: x, cy: y, r: NUM_R }),
    svg('text', { class: 'num-text', x, y: y + 3.5, 'text-anchor': 'middle' }, String(index + 1)),
  ];
}

/**
 * An arrow path drawn in through a mask, so dashed strokes keep their dashes while revealed.
 * `reveal` is the same path run `TIP` units further, and `len` is its length.
 */
function drawnPath(index: number, cls: string, d: string, reveal: string, len: number, y: number) {
  const maskId = `diagram-reveal-${index}`;
  return [
    svg(
      'mask',
      {
        id: maskId,
        maskUnits: 'userSpaceOnUse',
        x: 0,
        y: y - ROW_H,
        width: '100%',
        height: 2 * ROW_H,
      },
      svg('path', {
        class: 'reveal',
        d: reveal,
        fill: 'none',
        stroke: '#fff',
        'stroke-width': 20,
        style: `--len: ${len}px`,
      }),
    ),
    svg('path', { class: cls, d, 'marker-end': `url(#${HEAD})`, mask: `url(#${maskId})` }),
  ];
}

/** A solid (request) or dashed (response) arrow between two lanes. */
function arrow(index: number, step: Step, x1: number, x2: number, y: number, width: number) {
  const dir = Math.sign(x2 - x1);
  const end = x2 - dir * 2;
  // Centre the label over the arrow; when it is wider than the arrow, start it past the number.
  const labelW = step.title.length * CHAR_W;
  const fits = labelW <= Math.abs(x2 - x1) - 2 * LABEL_GAP;
  const centre = fits ? (x1 + x2) / 2 : x1 + dir * (LABEL_GAP + labelW / 2);
  const labelX = clamp(centre, EDGE + labelW / 2, width - EDGE - labelW / 2);
  return [
    ...drawnPath(
      index,
      step.kind === 'response' ? 'arrow is-return' : 'arrow',
      `M${x1} ${y}H${end}`,
      `M${x1} ${y}H${end + dir * TIP}`,
      Math.abs(end - x1) + TIP,
      y,
    ),
    ...stepNumber(x1, y, index),
    svg('text', { class: 'label', x: labelX, y: y - 10, 'text-anchor': 'middle' }, step.title),
  ];
}

/**
 * Work a lane does itself: a loop out of its lifeline and back, centred on the row, with the
 * title beside it. The loop opens right, or left when the title would run past the frame.
 */
function loop(index: number, step: Step, x: number, y: number, width: number) {
  const labelW = step.title.length * CHAR_W;
  const dir = x + LOOP_W + LOOP_GAP + labelW <= width - EDGE ? 1 : -1;
  const top = y - LOOP_H / 2;
  const back = LOOP_W - 2;
  const out = `M${x} ${top}h${dir * LOOP_W}v${LOOP_H}`;
  return [
    ...drawnPath(
      index,
      'arrow',
      `${out}h${-dir * back}`,
      `${out}h${-dir * (back + TIP)}`,
      LOOP_W + LOOP_H + back + TIP,
      y,
    ),
    ...stepNumber(x, top, index),
    svg(
      'text',
      {
        class: 'label',
        x: x + dir * (LOOP_W + LOOP_GAP),
        y: y + 4,
        'text-anchor': dir > 0 ? 'start' : 'end',
      },
      step.title,
    ),
  ];
}

/**
 * Draws the sequence diagram: lanes as columns sized to their boxes, one row per step, and a
 * visually hidden ordered list of step titles as its text alternative. The SVG carries its
 * viewBox width as `--diagram-w`, which CSS uses to bound its rendered scale.
 * @param el the container; its content is replaced.
 * @param lanes the chapter's lanes, left to right.
 * @param steps the variant's steps; every `from` and `to` names a lane.
 * @param label accessible name of the diagram.
 * @param onSelect called with the 0-based step index when a row is clicked.
 */
export function renderDiagram(
  el: HTMLElement,
  lanes: Lane[],
  steps: Step[],
  label: string,
  onSelect: (index: number) => void,
): void {
  const boxW = lanes.map(laneBoxW);
  const natural = boxW.reduce((sum, w) => sum + w + BOX_GUTTER, 0);
  // Lane centres for a frame of the given width; columns share any width past their own evenly.
  const place = (frame: number) => {
    const slack = (frame - natural) / lanes.length;
    let left = 0;
    return new Map(
      lanes.map((lane, i) => {
        const col = boxW[i]! + BOX_GUTTER + slack;
        left += col;
        return [lane.id, left - col / 2];
      }),
    );
  };
  // Every label must sit inside the frame, where a container that scrolls sideways can reach it.
  const fits = (frame: number, xs: Map<string, number>) =>
    steps.every((step) => {
      const labelW = step.title.length * CHAR_W;
      if (step.kind !== 'internal') return labelW + 2 * EDGE <= frame;
      const x = xs.get(step.from)!;
      const reach = LOOP_W + LOOP_GAP + labelW;
      return x + reach <= frame - EDGE || x - reach >= EDGE;
    });
  let width = Math.max(MIN_WIDTH, natural);
  let laneX = place(width);
  while (!fits(width, laneX)) {
    width += WIDEN_STEP;
    laneX = place(width);
  }
  const height = FIRST_ROW + (steps.length - 1) * ROW_H + BOTTOM;

  const rows = steps.map((step, i) => {
    const y = FIRST_ROW + i * ROW_H;
    const x1 = laneX.get(step.from)!;
    const x2 = laneX.get(step.to)!;
    const row = svg(
      'g',
      { class: 'row', 'data-step-index': i, 'data-from': step.from, 'data-to': step.to },
      svg('rect', { class: 'hit', x: 0, y: y - ROW_H / 2, width, height: ROW_H }),
      ...(step.kind === 'internal'
        ? loop(i, step, x1, y, width)
        : arrow(i, step, x1, x2, y, width)),
    );
    row.addEventListener('click', () => onSelect(i));
    return row;
  });

  el.replaceChildren(
    svg(
      'svg',
      {
        class: 'diagram',
        viewBox: `0 0 ${width} ${height}`,
        style: `--diagram-w: ${width}`,
        role: 'img',
        'aria-label': label,
      },
      svg('defs', {}, marker(HEAD), marker(HEAD_ACTIVE)),
      svg(
        'g',
        {},
        ...lanes.map((lane, i) => laneHeader(lane, laneX.get(lane.id)!, boxW[i]!, height)),
      ),
      ...rows,
    ),
    h('ol', { class: 'sr-only' }, ...steps.map((step) => h('li', {}, step.title))),
  );
}

/**
 * Marks rows as done, active or future, and highlights the lanes of the active step.
 * @param el the container passed to `renderDiagram`.
 * @param index the active 0-based step.
 */
export function setDiagramStep(el: HTMLElement, index: number): void {
  const involved = new Set<string>();
  for (const row of el.querySelectorAll<SVGGElement>('g[data-step-index]')) {
    const i = Number(row.dataset.stepIndex);
    row.classList.toggle('is-active', i === index);
    row.classList.toggle('is-done', i < index);
    row.classList.toggle('is-future', i > index);
    row
      .querySelector('.arrow')
      ?.setAttribute('marker-end', `url(#${i === index ? HEAD_ACTIVE : HEAD})`);
    if (i === index) {
      involved.add(row.dataset.from ?? '');
      involved.add(row.dataset.to ?? '');
    }
  }
  for (const lane of el.querySelectorAll<SVGGElement>('g[data-lane]')) {
    lane.classList.toggle('is-involved', involved.has(lane.dataset.lane ?? ''));
  }
  el.querySelectorAll('ol > li').forEach((li, i) => {
    if (i === index) li.setAttribute('aria-current', 'step');
    else li.removeAttribute('aria-current');
  });
}

/**
 * Scrolls a diagram that is wider than its container to the active step: its lanes, title and
 * number when they fit, else its title and number, else its title. They are centred when they
 * fit, and a step already in view stays put.
 * @param el the container passed to `renderDiagram`.
 * @param smooth animate the scroll.
 */
export function revealDiagramStep(el: HTMLElement, smooth: boolean): void {
  if (el.scrollWidth <= el.clientWidth) return;
  const row = el.querySelector<SVGGElement>('g.row.is-active');
  if (!row) return;
  const rect = (root: ParentNode, selector: string) =>
    root.querySelector(selector)!.getBoundingClientRect();
  const label = rect(row, '.label');
  const num = rect(row, '.num');
  const lanes = [row.dataset.from, row.dataset.to].map((id) =>
    rect(el, `g[data-lane="${id}"] .lane-box`),
  );
  const box = el.getBoundingClientRect();
  const spans = [[...lanes, label, num], [label, num], [label]].map((rects): [number, number] => [
    Math.min(...rects.map((r) => r.left)) - box.left + el.scrollLeft,
    Math.max(...rects.map((r) => r.right)) - box.left + el.scrollLeft,
  ]);
  const [start, end] = spans.find(([s, e]) => e - s <= el.clientWidth) ?? spans.at(-1)!;
  if (start >= el.scrollLeft && end <= el.scrollLeft + el.clientWidth) return;
  const left = end - start <= el.clientWidth ? (start + end - el.clientWidth) / 2 : start;
  el.scrollTo({ left, behavior: smooth ? 'smooth' : 'instant' });
}
