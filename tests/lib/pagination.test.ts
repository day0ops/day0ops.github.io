import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  firstPagePath,
  pageParam,
  pagePath,
  pageTitle,
  pageWindow,
  paginate,
} from '../../src/lib/pagination.ts';

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

test('paginate splits items into pages of the given size', () => {
  const pages = paginate(range(7), 3);
  assert.deepEqual(
    pages.map((p) => p.items),
    [[1, 2, 3], [4, 5, 6], [7]],
  );
  assert.deepEqual(
    pages.map((p) => [p.current, p.last, p.total]),
    [
      [1, 3, 7],
      [2, 3, 7],
      [3, 3, 7],
    ],
  );
});

test('paginate keeps a full last page on one page', () => {
  assert.equal(paginate(range(15), 15).length, 1);
  assert.equal(paginate(range(16), 15).length, 2);
});

test('paginate returns one empty page for no items', () => {
  assert.deepEqual(paginate([], 15), [{ items: [], current: 1, last: 1, total: 0 }]);
});

test('paginate rejects a page size below one', () => {
  assert.throws(() => paginate(range(3), 0), RangeError);
  assert.throws(() => paginate(range(3), 1.5), RangeError);
});

test('pagePath keeps the base path for page one and nests later pages', () => {
  assert.equal(pagePath('/', 1), '/');
  assert.equal(pagePath('/', 2), '/page/2/');
  assert.equal(pagePath('/tags/istio/', 1), '/tags/istio/');
  assert.equal(pagePath('/tags/istio/', 3), '/tags/istio/page/3/');
});

test('pageParam is undefined for page one', () => {
  assert.equal(pageParam(1), undefined);
  assert.equal(pageParam(2), 'page/2');
});

test('firstPagePath strips the page suffix and leaves other paths alone', () => {
  assert.equal(firstPagePath('/page/2/'), '/');
  assert.equal(firstPagePath('/tags/istio/page/12/'), '/tags/istio/');
  assert.equal(firstPagePath('/tags/istio/'), '/tags/istio/');
  assert.equal(firstPagePath('/blog/hello-world/'), '/blog/hello-world/');
});

test('pageTitle adds the page number after page one', () => {
  assert.equal(pageTitle('#istio', 1), '#istio');
  assert.equal(pageTitle('#istio', 2), '#istio (page 2)');
});

test('pageWindow lists every page when there are few', () => {
  assert.deepEqual(pageWindow(1, 1), [1]);
  assert.deepEqual(pageWindow(2, 5), [1, 2, 3, 4, 5]);
});

test('pageWindow collapses distant pages into gaps', () => {
  assert.deepEqual(pageWindow(1, 10), [1, 2, 'gap', 10]);
  assert.deepEqual(pageWindow(5, 10), [1, 'gap', 4, 5, 6, 'gap', 10]);
  assert.deepEqual(pageWindow(10, 10), [1, 'gap', 9, 10]);
});

test('pageWindow shows a lone hidden page instead of a gap', () => {
  assert.deepEqual(pageWindow(3, 10), [1, 2, 3, 4, 'gap', 10]);
  assert.deepEqual(pageWindow(8, 10), [1, 'gap', 7, 8, 9, 10]);
  assert.deepEqual(pageWindow(4, 7), [1, 2, 3, 4, 5, 6, 7]);
});
