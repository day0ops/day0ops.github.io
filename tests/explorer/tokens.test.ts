import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffClaims, encodeJwt } from '../../src/explorer/tokens.ts';
import type { Token } from '../../src/explorer/types.ts';

function token(claims: Token['claims'], extra: Partial<Token> = {}): Token {
  return {
    id: 't',
    name: 't',
    issuer: 'idp',
    issuerLabel: 'idp',
    type: 'access',
    format: 'jwt',
    claims,
    ...extra,
  };
}

test('narrows scope to a strict subset', () => {
  const parent = token([{ key: 'scope', value: 'runbooks.read runbooks.write' }]);
  const child = token([{ key: 'scope', value: 'runbooks.read' }]);
  assert.equal(diffClaims(parent, child).get('scope'), 'narrowed');
});

test('narrows scp given as arrays, but not a widened set', () => {
  const parent = token([{ key: 'scp', value: ['a', 'b'] }]);
  assert.equal(diffClaims(parent, token([{ key: 'scp', value: ['a'] }])).get('scp'), 'narrowed');
  assert.equal(
    diffClaims(parent, token([{ key: 'scp', value: ['a', 'c'] }])).get('scp'),
    'changed',
  );
});

test('narrows a lower exp', () => {
  const parent = token([{ key: 'exp', value: 200 }]);
  assert.equal(diffClaims(parent, token([{ key: 'exp', value: 100 }])).get('exp'), 'narrowed');
  assert.equal(diffClaims(parent, token([{ key: 'exp', value: 300 }])).get('exp'), 'changed');
});

test('marks a changed aud', () => {
  const parent = token([{ key: 'aud', value: 'a' }]);
  assert.equal(diffClaims(parent, token([{ key: 'aud', value: 'b' }])).get('aud'), 'changed');
});

test('marks a claim absent in the parent as new', () => {
  const parent = token([{ key: 'iss', value: 'x' }]);
  const child = token([
    { key: 'iss', value: 'x' },
    { key: 'act', value: { sub: 'agent' } },
  ]);
  assert.equal(diffClaims(parent, child).get('act'), 'new');
});

test('marks equal claims same, including deep-equal objects', () => {
  const parent = token([
    { key: 'iss', value: 'x' },
    { key: 'act', value: { sub: 'a', n: [1] } },
  ]);
  const child = token([
    { key: 'iss', value: 'x' },
    { key: 'act', value: { n: [1], sub: 'a' } },
  ]);
  const diff = diffClaims(parent, child);
  assert.equal(diff.get('iss'), 'same');
  assert.equal(diff.get('act'), 'same');
});

test('without a parent every key is same', () => {
  const diff = diffClaims(undefined, token([{ key: 'iss', value: 'x' }]));
  assert.equal(diff.get('iss'), 'same');
});

test('encodeJwt yields three base64url segments with the claims as payload', () => {
  const t = token([
    { key: 'iss', value: 'https://acme.example' },
    { key: 'scope', value: 'a b' },
  ]);
  const segments = encodeJwt(t).split('.');
  assert.equal(segments.length, 3);
  for (const s of segments) assert.match(s, /^[A-Za-z0-9_-]+$/);
  const b64 = (s: string) =>
    s
      .replaceAll('-', '+')
      .replaceAll('_', '/')
      .padEnd(Math.ceil(s.length / 4) * 4, '=');
  assert.deepEqual(JSON.parse(atob(b64(segments[1]!))), {
    iss: 'https://acme.example',
    scope: 'a b',
  });
  assert.deepEqual(JSON.parse(atob(b64(segments[0]!))), { alg: 'RS256', typ: 'JWT' });
});

test('encodeJwt rejects non-jwt tokens', () => {
  assert.throws(() => encodeJwt(token([], { format: 'opaque' })), /opaque/);
});
