import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GAP, labelAt, rounded, route } from '../../src/explorer/cast-geometry.ts';
import type { Box, Point } from '../../src/explorer/cast-geometry.ts';
import {
  CAST_EDGES,
  CAST_LAYOUTS,
  CAST_NODES,
  boxOf,
  edgeKey,
  routeEdges,
} from '../../src/explorer/overview.ts';

const box = (x: number, y: number, w = 20, h = 10): Box => ({ x, y, w, h });

test('route joins facing sides in a straight line, stopping short of the target', () => {
  assert.deepEqual(route(box(0, 0), box(100, 0)), [
    [10, 0],
    [100 - 10 - GAP, 0],
  ]);
  assert.deepEqual(route(box(0, 0), box(0, 100)), [
    [0, 5],
    [0, 100 - 5 - GAP],
  ]);
});

test('route stays straight while the source lines up with the target side', () => {
  assert.deepEqual(route(box(0, 0), box(100, 5, 20, 40)), [
    [10, 0],
    [88, 0],
  ]);
  assert.deepEqual(route(box(0, 0, 20, 40), box(100, 0), { start: 3 }), [
    [10, 3],
    [88, 3],
  ]);
});

test('route bends through the midpoint lane, or the lane it is given', () => {
  assert.deepEqual(route(box(0, 0), box(100, 40)), [
    [10, 0],
    [50, 0],
    [50, 40],
    [88, 40],
  ]);
  assert.deepEqual(route(box(0, 0), box(100, 40), { lane: 30 }), [
    [10, 0],
    [30, 0],
    [30, 40],
    [88, 40],
  ]);
});

test('route leaves or enters the side it is told to with one bend', () => {
  assert.deepEqual(route(box(0, 50), box(100, 0), { exit: 'top' }), [
    [0, 45],
    [0, 0],
    [88, 0],
  ]);
  assert.deepEqual(route(box(0, 0), box(100, 100), { enter: 'top' }), [
    [10, 0],
    [100, 0],
    [100, 93],
  ]);
});

test('rounded draws straight runs as lines and rounds each corner', () => {
  assert.equal(
    rounded([
      [10, 0],
      [88, 0],
    ]),
    'M10 0L88 0',
  );
  assert.equal(
    rounded([
      [0, 0],
      [20, 0],
      [20, 20],
    ]),
    'M0 0L12 0Q20 0 20 8L20 20',
  );
  // A short run shrinks the corner so the curve never overshoots it.
  assert.equal(
    rounded([
      [0, 0],
      [6, 0],
      [6, 20],
    ]),
    'M0 0L3 0Q6 0 6 3L6 20',
  );
});

test('labelAt marks the middle of the longest run', () => {
  assert.deepEqual(
    labelAt([
      [0, 0],
      [10, 0],
      [10, 60],
      [20, 60],
    ]),
    [10, 30],
  );
});

/** True when an axis-aligned segment passes through the inside of a box. */
function crosses([x1, y1]: Point, [x2, y2]: Point, b: Box): boolean {
  const [left, right, top, bottom] = [b.x - b.w / 2, b.x + b.w / 2, b.y - b.h / 2, b.y + b.h / 2];
  const overlaps = (a1: number, a2: number, lo: number, hi: number) =>
    Math.max(Math.min(a1, a2), lo) < Math.min(Math.max(a1, a2), hi);
  if (y1 === y2) return y1 > top && y1 < bottom && overlaps(x1, x2, left, right);
  return x1 > left && x1 < right && overlaps(y1, y2, top, bottom);
}

for (const [name, layout] of Object.entries(CAST_LAYOUTS)) {
  test(`${name} layout places every node inside the map without overlaps`, () => {
    const boxes = CAST_NODES.map((node) => boxOf(layout, node.id));
    for (const [i, b] of boxes.entries()) {
      const id = CAST_NODES[i]!.id;
      assert.ok(b.x - b.w / 2 >= 0 && b.x + b.w / 2 <= layout.width, `${id} leaves the map`);
      assert.ok(b.y - b.h / 2 >= 0 && b.y + b.h / 2 <= layout.height, `${id} leaves the map`);
      for (const [j, other] of boxes.entries()) {
        if (j <= i) continue;
        const apart =
          Math.abs(b.x - other.x) >= (b.w + other.w) / 2 ||
          Math.abs(b.y - other.y) >= (b.h + other.h) / 2;
        assert.ok(apart, `${id} overlaps ${CAST_NODES[j]!.id}`);
      }
    }
    const keys = CAST_EDGES.map(edgeKey);
    for (const key of Object.keys(layout.routes))
      assert.ok(keys.includes(key), `${key} is no edge`);
  });

  test(`${name} layout routes every edge cleanly`, () => {
    const ends = new Map<string, string>();
    for (const { edge, points } of routeEdges(layout)) {
      const key = edgeKey(edge);
      const from = boxOf(layout, edge.from);
      const to = boxOf(layout, edge.to);
      for (const [i, p] of points.slice(1).entries()) {
        const q = points[i]!;
        assert.ok(p[0] === q[0] || p[1] === q[1], `${key} has a slanted run`);
        for (const node of CAST_NODES) {
          const b = boxOf(layout, node.id);
          assert.ok(!crosses(q, p, b), `${key} runs through ${node.id}`);
        }
      }
      const [sx, sy] = points[0]!;
      const onSide =
        ((sx === from.x - from.w / 2 || sx === from.x + from.w / 2) &&
          Math.abs(sy - from.y) <= from.h / 2) ||
        ((sy === from.y - from.h / 2 || sy === from.y + from.h / 2) &&
          Math.abs(sx - from.x) <= from.w / 2);
      assert.ok(onSide, `${key} does not start on a side of ${edge.from}`);
      const [ex, ey] = points.at(-1)!;
      const short =
        ((ex === to.x - to.w / 2 - GAP || ex === to.x + to.w / 2 + GAP) &&
          Math.abs(ey - to.y) < to.h / 2) ||
        ((ey === to.y - to.h / 2 - GAP || ey === to.y + to.h / 2 + GAP) &&
          Math.abs(ex - to.x) < to.w / 2);
      assert.ok(short, `${key} does not stop ${GAP} short of a side of ${edge.to}`);
      // Two callers must not land on the same spot, or their arrows read as one.
      const end = `${ex},${ey}`;
      const other = ends.get(end);
      assert.ok(other === undefined || other === edge.from, `${key} ends where ${other} does`);
      ends.set(end, edge.from);
    }
  });
}
