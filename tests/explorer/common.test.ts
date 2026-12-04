import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STS_HOST,
  TRUNC,
  basicAuth,
  formBody,
  lineRange,
  sortedQuery,
  tokenRequest,
} from '../../src/explorer/chapters/common.ts';
import { joeSignIn } from '../../src/explorer/chapters/joe.ts';
import { joeMayAct, saToken, scopeClaim, stsRequest } from '../../src/explorer/chapters/sts.ts';

test('sortedQuery escapes like Go url.Values.Encode: keys sorted, ~ kept, * and space encoded', () => {
  assert.equal(
    sortedQuery({ state: `a~b*c d!'()${TRUNC}`, client_id: 'x' }),
    `client_id=x&state=a~b%2Ac+d%21%27%28%29${TRUNC}`,
  );
});

test('formBody escapes like Rust form_urlencoded: order kept, * kept, ~ and space encoded', () => {
  assert.equal(
    formBody([
      ['state', `a~b*c d!'()${TRUNC}`],
      ['client_id', 'x'],
    ]),
    `state=a%7Eb*c+d%21%27%28%29${TRUNC}\n&client_id=x`,
  );
});

test('tokenRequest sends the form headers, and HTTP Basic only for a Basic client', () => {
  const endpoint = { host: 'idp.acme.example', path: '/token' };
  const basic = tokenRequest(endpoint, [['grant_type', 'client_credentials']], 'agentgateway');
  assert.equal(basic.start, 'POST /token HTTP/1.1');
  assert.deepEqual(basic.headers, [
    ['Host', 'idp.acme.example'],
    ['Content-Type', 'application/x-www-form-urlencoded'],
    ['Accept', 'application/json'],
    ['Authorization', basicAuth('agentgateway')],
  ]);
  assert.equal(basic.body, 'grant_type=client_credentials');
  assert.deepEqual(
    tokenRequest(endpoint, [['grant_type', 'client_credentials']]).headers,
    basic.headers?.slice(0, 3),
  );
});

test('the STS exchange uses the token request headers, without client authentication', () => {
  const request = stsRequest({
    id: 'minted',
    name: 'minted',
    subject: joeMayAct('okta'),
    actor: saToken('agent-a'),
    audience: 'https://metrics.acme.example/mcp',
    scope: 'mcp.tools',
    at: 0,
  });
  assert.deepEqual(
    request.headers,
    tokenRequest({ host: STS_HOST, path: '/oauth2/token' }, []).headers,
  );
});

test('scopeClaim names the claim that holds the scopes, and throws when the token has neither', () => {
  assert.equal(scopeClaim(joeSignIn('okta')), 'scp');
  assert.equal(scopeClaim(joeSignIn('entra')), 'scp');
  assert.equal(scopeClaim(joeSignIn('keycloak')), 'scope');
  assert.equal(scopeClaim(joeSignIn('ping')), 'scope');
  const si = joeSignIn('keycloak');
  const claims = si.accessToken.claims.filter((c) => c.key !== 'scope');
  assert.throws(() => scopeClaim({ ...si, accessToken: { ...si.accessToken, claims } }), /scope/);
});

test('lineRange starts after an anchor line when earlier lines match too', () => {
  const yaml = ['a:', '  x: 1', '---', 'name: b', 'a:', '  x: 2'].join('\n');
  assert.deepEqual(lineRange(yaml, 'a:', 'x:'), [1, 2]);
  assert.deepEqual(lineRange(yaml, 'a:', 'x:', 'name: b'), [5, 6]);
  assert.throws(() => lineRange(yaml, 'a:', 'x:', 'name: c'), /no YAML line with name: c/);
});
