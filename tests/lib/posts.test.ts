import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countTags } from '../../src/lib/posts.ts';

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
