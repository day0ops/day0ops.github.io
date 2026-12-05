import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitYamlLine } from '../../src/explorer/client/drawer.ts';

test('a mapping key is split from its value and comment', () => {
  assert.deepEqual(splitYamlLine('  issuer: https://acme.okta.com # the IdP'), {
    lead: '  ',
    key: 'issuer',
    rest: ': https://acme.okta.com',
    comment: ' # the IdP',
  });
});

test('a key with nothing after the colon is still a key', () => {
  assert.deepEqual(splitYamlLine('spec:'), { lead: '', key: 'spec', rest: ':', comment: null });
  assert.equal(splitYamlLine('- name: wiki').key, 'name');
});

test('a list item that is a URL has no key', () => {
  assert.deepEqual(splitYamlLine('  - https://mcp.wiki.example/mcp'), {
    lead: '',
    key: null,
    rest: '  - https://mcp.wiki.example/mcp',
    comment: null,
  });
});
