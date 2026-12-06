import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byPopularity, countTags, formatPostDate } from '../../src/lib/posts.ts';

const post = (...tags: string[]) => ({ data: { tags } });

test('countTags counts each tag across posts, sorted by name', () => {
  assert.deepEqual(countTags([post('kubernetes', 'istio'), post('kubernetes'), post()]), [
    { tag: 'istio', count: 1 },
    { tag: 'kubernetes', count: 2 },
  ]);
});

test('countTags counts tags named like object prototype keys', () => {
  assert.deepEqual(countTags([post('constructor', '__proto__', 'toString')]), [
    { tag: '__proto__', count: 1 },
    { tag: 'constructor', count: 1 },
    { tag: 'toString', count: 1 },
  ]);
});

test('countTags returns an empty list for no posts', () => {
  assert.deepEqual(countTags([]), []);
});

test('byPopularity sorts by count, then name, without mutating', () => {
  const tags = [
    { tag: 'istio', count: 1 },
    { tag: 'networking', count: 2 },
    { tag: 'gateway-api', count: 1 },
    { tag: 'kubernetes', count: 2 },
  ];
  assert.deepEqual(
    byPopularity(tags).map((t) => t.tag),
    ['kubernetes', 'networking', 'gateway-api', 'istio'],
  );
  assert.equal(tags[0].tag, 'istio');
});

test('formatPostDate is day, short month, year in UTC', () => {
  assert.equal(formatPostDate(new Date('2026-03-25')), '25 Mar 2026');
  assert.equal(formatPostDate(new Date('2026-01-01T00:00:00Z')), '1 Jan 2026');
});

test('formatPostDate always uses a three-letter month', () => {
  assert.equal(formatPostDate(new Date('2026-09-05')), '5 Sep 2026');
});
