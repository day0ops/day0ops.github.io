export type Point = [number, number];
export type Side = 'top' | 'right' | 'bottom' | 'left';

/** A box by its centre and size, in map units. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * How an edge runs. By default it leaves the side of its source that faces the target and enters
 * the target's side facing back. `start` and `end` pin where it leaves and arrives, as a map
 * coordinate along that side; `lane` places the middle run of a two-bend edge.
 */
export interface Route {
  exit?: Side;
  enter?: Side;
  start?: number;
  end?: number;
  lane?: number;
}

/** Arrows stop this short of the box they point at, so the tip meets the outline. */
export const GAP = 2;
/** Corner radius of a bend. */
export const CORNER = 8;

const across = (side: Side) => side === 'left' || side === 'right';

function extent(b: Box) {
  return { left: b.x - b.w / 2, right: b.x + b.w / 2, top: b.y - b.h / 2, bottom: b.y + b.h / 2 };
}

/** The side of `from` facing `to`: left or right when apart sideways, else top or bottom. */
function facing(from: Box, to: Box): Side {
  const a = extent(from);
  const b = extent(to);
  if (b.left >= a.right) return 'right';
  if (b.right <= a.left) return 'left';
  return to.y > from.y ? 'bottom' : 'top';
}

/** Where `side` of `b` sits on its own axis, pushed `out` units away from the box. */
function sideAt(b: Box, side: Side, out = 0): number {
  const e = extent(b);
  return { left: e.left - out, right: e.right + out, top: e.top - out, bottom: e.bottom + out }[
    side
  ];
}

/**
 * Corner points of an orthogonal edge between two boxes: straight when the source lines up with
 * the target's side, one bend when it turns from a side to a top or bottom, else two bends.
 * @param from the source box.
 * @param to the target box.
 * @param hint optional sides, pinned ends and lane.
 * @returns the points, ending `GAP` short of the target.
 */
export function route(from: Box, to: Box, hint: Route = {}): Point[] {
  const exit = hint.exit ?? facing(from, to);
  const enter = hint.enter ?? facing(to, from);
  const along = (b: Box, side: Side) => (across(side) ? b.y : b.x);
  const s = hint.start ?? along(from, exit);
  const t = extent(to);
  let e = hint.end ?? along(to, enter);
  if (hint.end === undefined && across(exit) === across(enter)) {
    // Facing sides: keep the run straight while the source lines up with the target.
    const [lo, hi] = across(enter) ? [t.top, t.bottom] : [t.left, t.right];
    if (s > lo && s < hi) e = s;
  }
  const point = (side: Side, pos: number, at: number): Point =>
    across(side) ? [at, pos] : [pos, at];
  const start = point(exit, s, sideAt(from, exit));
  const end = point(enter, e, sideAt(to, enter, GAP));
  if (across(exit) !== across(enter)) {
    return across(exit) ? [start, [end[0], start[1]], end] : [start, [start[0], end[1]], end];
  }
  if (s === e) return [start, end];
  const lane = hint.lane ?? (sideAt(from, exit) + sideAt(to, enter)) / 2;
  return across(exit)
    ? [start, [lane, start[1]], [lane, end[1]], end]
    : [start, [start[0], lane], [end[0], lane], end];
}

/**
 * SVG path data for an orthogonal polyline with rounded corners.
 * @param points corner points, as from `route`.
 * @returns the path's `d` attribute.
 */
export function rounded(points: Point[]): string {
  const [first, ...rest] = points;
  let d = `M${first![0]} ${first![1]}`;
  rest.forEach(([x, y], i) => {
    const next = rest[i + 1];
    if (!next) {
      d += `L${x} ${y}`;
      return;
    }
    const [px, py] = points[i]!;
    const [nx, ny] = next;
    const r = Math.min(CORNER, Math.hypot(x - px, y - py) / 2, Math.hypot(nx - x, ny - y) / 2);
    const inX = x - Math.sign(x - px) * r;
    const inY = y - Math.sign(y - py) * r;
    const outX = x + Math.sign(nx - x) * r;
    const outY = y + Math.sign(ny - y) * r;
    d += `L${inX} ${inY}Q${x} ${y} ${outX} ${outY}`;
  });
  return d;
}

/**
 * Where to put an edge's label: the middle of its longest run.
 * @param points corner points, as from `route`.
 * @returns the label anchor.
 */
export function labelAt(points: Point[]): Point {
  let best: Point = points[0]!;
  let length = -1;
  for (const [i, [x, y]] of points.slice(1).entries()) {
    const [px, py] = points[i]!;
    const run = Math.hypot(x - px, y - py);
    if (run > length) {
      length = run;
      best = [(x + px) / 2, (y + py) / 2];
    }
  }
  return best;
}
