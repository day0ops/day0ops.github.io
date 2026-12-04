import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  advance,
  clampView,
  formatLocation,
  keyToAction,
  parseLocation,
} from '../../src/explorer/state.ts';
import type { ViewState } from '../../src/explorer/types.ts';

const SLUGS = [
  'sign-in',
  'spiffe',
  'brokered',
  'delegation',
  'multi-hop',
  'wimse',
  'xaa',
  'stored-token',
  'connectors',
  'models',
];
const pick = (v: ViewState) => ({ chapter: v.chapter, variant: v.variant, step: v.step });
const base: ViewState = {
  stack: { idp: 'okta', cloud: 'aws' },
  chapter: 'overview',
  variant: null,
  step: 0,
};

test('query wins over stored, stored over default', () => {
  assert.deepEqual(parseLocation('?idp=entra', '', { idp: 'ping', cloud: 'gcp' }, SLUGS).stack, {
    idp: 'entra',
    cloud: 'gcp',
  });
  assert.deepEqual(
    parseLocation('', '', JSON.stringify({ idp: 'ping', cloud: 'gcp' }), SLUGS).stack,
    { idp: 'ping', cloud: 'gcp' },
  );
  assert.deepEqual(parseLocation('', '', null, SLUGS).stack, { idp: 'okta', cloud: 'aws' });
});

test('bad input falls back', () => {
  const v = parseLocation('?idp=auth0&cloud=ibm', '#nope/9', 'garbage', SLUGS);
  assert.deepEqual(v, {
    stack: { idp: 'okta', cloud: 'aws' },
    chapter: 'overview',
    variant: null,
    step: 0,
  });
  assert.deepEqual(parseLocation('', '', { idp: 5, cloud: 'nope' }, SLUGS).stack, base.stack);
  assert.deepEqual(parseLocation('', '', '[1]', SLUGS).stack, base.stack);
});

test('hash forms', () => {
  assert.deepEqual(pick(parseLocation('', '#xaa/3', null, SLUGS)), {
    chapter: 'xaa',
    variant: null,
    step: 2,
  });
  assert.deepEqual(pick(parseLocation('', '#stored-token/revoked/4', null, SLUGS)), {
    chapter: 'stored-token',
    variant: 'revoked',
    step: 3,
  });
  assert.deepEqual(pick(parseLocation('', '#xaa', null, SLUGS)), {
    chapter: 'xaa',
    variant: null,
    step: 0,
  });
  assert.deepEqual(pick(parseLocation('', '#xaa/0', null, SLUGS)), {
    chapter: 'xaa',
    variant: null,
    step: 0,
  });
  assert.equal(parseLocation('', '', null, SLUGS).chapter, 'overview');
});

test('format round-trips', () => {
  const v = {
    stack: { idp: 'ping', cloud: 'azure' },
    chapter: 'xaa',
    variant: 'main',
    step: 2,
  } as const;
  assert.deepEqual(formatLocation(v, 'main'), { search: '?idp=ping&cloud=azure', hash: '#xaa/3' });
  assert.equal(formatLocation({ ...v, variant: 'obo' }, 'main').hash, '#xaa/obo/3');
  assert.equal(formatLocation({ ...v, chapter: 'overview' }, null).hash, '');
});

test('clampView', () => {
  const vs = [
    { id: 'main', steps: 5 },
    { id: 'alt', steps: 2 },
  ];
  assert.deepEqual(pick(clampView({ ...base, chapter: 'xaa', variant: 'gone', step: 9 }, vs)), {
    chapter: 'xaa',
    variant: 'main',
    step: 4,
  });
  assert.equal(clampView({ ...base, chapter: 'xaa', variant: 'alt', step: 4 }, vs).step, 1);
  assert.deepEqual(pick(clampView({ ...base, variant: 'x', step: 3 }, [])), {
    chapter: 'overview',
    variant: null,
    step: 0,
  });
});

test('advance stops at the end', () => {
  assert.deepEqual(advance({ ...base, step: 1 }, 3), { view: { ...base, step: 2 }, done: false });
  assert.equal(advance({ ...base, step: 2 }, 3).done, true);
  assert.deepEqual(advance({ ...base, step: 2 }, 3).view, { ...base, step: 2 });
});

test('keys', () => {
  const none = { ctrl: false, meta: false, alt: false };
  assert.equal(keyToAction('ArrowRight', none, 'page'), 'next');
  assert.equal(keyToAction('[', { ...none, meta: true }, 'page'), null);
  assert.equal(keyToAction('r', { ...none, ctrl: true }, 'page'), null);
  assert.equal(keyToAction(' ', none, 'field'), null);
  assert.equal(keyToAction('?', none, 'page'), 'help');
  assert.equal(keyToAction('P', none, 'page'), 'toggle-present');
  assert.equal(keyToAction('x', none, 'page'), null);
  assert.equal(keyToAction('ArrowLeft', none, 'sideways-scroll'), null);
  assert.equal(keyToAction('ArrowRight', none, 'sideways-scroll'), null);
  assert.equal(keyToAction(']', none, 'sideways-scroll'), 'next-chapter');
});
