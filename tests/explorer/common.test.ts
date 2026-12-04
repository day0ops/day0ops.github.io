import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TRUNC, sortedQuery } from '../../src/explorer/chapters/common.ts';

test('sortedQuery escapes like Go url.Values.Encode: keys sorted, ~ kept, * and space encoded', () => {
  assert.equal(
    sortedQuery({ state: `a~b*c d!'()${TRUNC}`, client_id: 'x' }),
    `client_id=x&state=a~b%2Ac+d%21%27%28%29${TRUNC}`,
  );
});
