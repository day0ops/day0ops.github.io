import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { signIn } from '../../src/explorer/chapters/00-sign-in.ts';
import { spiffe } from '../../src/explorer/chapters/01-spiffe.ts';
import { brokered } from '../../src/explorer/chapters/02-brokered.ts';
import { CHAPTERS } from '../../src/explorer/chapters/index.ts';
import { xaa } from '../../src/explorer/chapters/06-xaa.ts';
import { storedToken } from '../../src/explorer/chapters/07-stored-token.ts';
import {
  GATEWAY_HOST,
  MCP_PROTOCOL_VERSION,
  PRM_PROTOCOL_VERSION,
  basicAuth,
  onWire,
  splitUrl,
} from '../../src/explorer/chapters/common.ts';
import { ATLASSIAN_TOKENS, JIRA, STS_HOST } from '../../src/explorer/chapters/jira.ts';
import { joeSignIn } from '../../src/explorer/chapters/joe.ts';
import { GLOSSARY } from '../../src/explorer/glossary.ts';
import {
  CAST_EDGES,
  CAST_NODES,
  WHICH_FLOW_WHEN,
  castNodes,
  guideRefs,
} from '../../src/explorer/overview.ts';
import type { ChapterRef } from '../../src/explorer/overview.ts';
import { ALL_STACKS, CLOUDS, IDPS } from '../../src/explorer/stack.ts';
import { validateChapters } from '../../src/explorer/validate.ts';
import type {
  ChapterContent,
  HttpMessage,
  PolicyCard,
  Stack,
  Variant,
} from '../../src/explorer/types.ts';

const allText = (c: ChapterContent) => JSON.stringify(c);

const variant = (c: ChapterContent, id: string): Variant => {
  const found = c.variants.find((v) => v.id === id);
  assert.ok(found, `no variant ${id}`);
  return found;
};

const policies = (v: Variant): PolicyCard[] =>
  v.steps.flatMap((s) => (s.inspect && 'policy' in s.inspect ? [s.inspect.policy] : []));

const claim = (c: ChapterContent, token: string, key: string): unknown =>
  c.tokens.find((t) => t.id === token)?.claims.find((cl) => cl.key === key)?.value;

const header = (message: HttpMessage | undefined, name: string): string | undefined =>
  message?.headers?.find(([n]) => n === name)?.[1];

test('all chapters validate for all stacks', () => {
  assert.deepEqual(validateChapters(CHAPTERS, GLOSSARY), []);
});

// docs.solo.io versions only LTS releases, so agentgateway docs links follow latest, which was
// 2026.12.0 when the explorer was verified.
test('every agentgateway docs link follows latest', () => {
  for (const def of CHAPTERS) {
    for (const stack of ALL_STACKS) {
      for (const source of def.build(stack).sources) {
        if (!source.url.startsWith('https://docs.solo.io/')) continue;
        assert.ok(
          source.url.startsWith('https://docs.solo.io/agentgateway/kubernetes/latest/'),
          source.url,
        );
        assert.ok(source.label.startsWith('Solo Enterprise for agentgateway docs: '), source.label);
      }
    }
  }
});

// Hosts whose pages are about one identity provider or cloud, and the stacks that use it.
const VENDOR_HOSTS: [RegExp, (stack: Stack) => boolean][] = [
  [/(^|\.)okta\.com$/, (s) => s.idp === 'okta'],
  [/^docs\.pingidentity\.com$/, (s) => s.idp === 'ping'],
  [/^www\.keycloak\.org$/, (s) => s.idp === 'keycloak'],
  [/^learn\.microsoft\.com$/, (s) => s.idp === 'entra' || s.cloud === 'azure'],
  [/^docs\.aws\.amazon\.com$/, (s) => s.cloud === 'aws'],
  [/^docs\.cloud\.google\.com$/, (s) => s.cloud === 'gcp'],
];

test('sources about one identity provider or cloud show only on the stacks that use it', () => {
  for (const def of CHAPTERS) {
    for (const stack of ALL_STACKS) {
      for (const source of def.build(stack).sources) {
        const host = new URL(source.url).hostname;
        const vendor = VENDOR_HOSTS.find(([pattern]) => pattern.test(host));
        if (vendor) assert.ok(vendor[1](stack), `${def.slug} ${stack.idp}/${stack.cloud} ${host}`);
      }
    }
  }
});

test('every MCP message and resource metadata use the shared protocol versions', () => {
  assert.equal(PRM_PROTOCOL_VERSION, '2025-06-18');
  let metadata = 0;
  for (const def of CHAPTERS) {
    for (const stack of ALL_STACKS) {
      const messages = def
        .build(stack)
        .variants.flatMap((v) => v.steps)
        .flatMap((s) => [s.http?.request, s.http?.response]);
      for (const message of messages) {
        const version = header(message, 'MCP-Protocol-Version');
        if (version) assert.equal(version, MCP_PROTOCOL_VERSION, `${def.slug} ${message?.start}`);
        for (const [, body] of (message?.body ?? '').matchAll(/"protocolVersion":\s*"([^"]*)"/g)) {
          assert.equal(body, MCP_PROTOCOL_VERSION, `${def.slug} ${message?.start}`);
        }
        const prm = (message?.body ?? '').matchAll(/"mcp_protocol_version":\s*"([^"]*)"/g);
        for (const [, version] of prm) {
          assert.equal(version, PRM_PROTOCOL_VERSION, `${def.slug} ${message?.start}`);
          metadata++;
        }
      }
    }
  }
  assert.ok(metadata > 0);
});

test('chapters are ordered by n', () => {
  const ns = CHAPTERS.map((c) => c.n);
  assert.deepEqual(
    ns,
    [...ns].sort((a, b) => a - b),
  );
});

test('sign-in without a token gets a 401 that points at the resource metadata', () => {
  for (const stack of ALL_STACKS) {
    const headers = variant(signIn.build(stack), 'no-token').steps.flatMap(
      (s) => s.http?.response?.headers ?? [],
    );
    assert.ok(
      headers.some(
        ([name, value]) =>
          name === 'WWW-Authenticate' && value.startsWith('Bearer resource_metadata='),
      ),
      `${stack.idp}/${stack.cloud}`,
    );
  }
});

test("sign-in validates the issuer and audience of Joe's access token", () => {
  for (const stack of ALL_STACKS) {
    const c = signIn.build(stack);
    assert.ok(c.yaml.text.includes(`- issuer: ${claim(c, 'joe-access', 'iss')}\n`));
    assert.ok(c.yaml.text.includes(`audiences: [${claim(c, 'joe-access', 'aud')}]`));
  }
});

test('sign-in notes the ext auth server for browser apps', () => {
  for (const stack of ALL_STACKS) {
    assert.ok(
      signIn
        .build(stack)
        .callouts.some(
          (c) => c.kind === 'note' && /ext auth server/.test(c.text) && /browser apps/.test(c.text),
        ),
    );
  }
});

test('sign-in says MCP clients must send resource, and how each IdP treats it', () => {
  const treats = {
    okta: 'multiple audiences',
    entra: 'name the resource through scope',
    keycloak: 'resource-indicators',
    ping: 'resource URI',
  };
  for (const stack of ALL_STACKS) {
    const note = signIn.build(stack).callouts.find((c) => c.text.includes('RFC 8707'))?.text;
    assert.ok(note, stack.idp);
    assert.ok(note.includes('requires MCP clients to send'), stack.idp);
    assert.ok(note.includes(treats[stack.idp]), stack.idp);
    assert.ok(!note.includes('AADSTS'), stack.idp);
  }
});

test('sign-in asks only Okta to confirm which ID token Cross App Access accepts', () => {
  for (const stack of ALL_STACKS) {
    const c = signIn.build(stack);
    const okta = stack.idp === 'okta';
    const note = c.callouts.find((n) => n.text.includes('Cross App Access'))?.text;
    if (okta) {
      assert.ok(note);
      assert.ok(note.includes(IDPS.okta.issuer));
      assert.ok(note.includes('confirm with Okta which authorization server'));
      assert.ok(!note.includes('cannot') && !note.includes('separate authorization request'));
    } else {
      assert.equal(note, undefined, stack.idp);
    }
    assert.equal(
      c.sources.some((s) => s.url.includes('developer.okta.com/docs/guides/xaa-request-token-ex/')),
      okta,
      stack.idp,
    );
  }
  const idTokenName = (c: ChapterContent) => c.tokens.find((t) => t.id === 'id-token')?.name;
  const okta = { idp: 'okta', cloud: 'aws' } as const;
  assert.equal(idTokenName(signIn.build(okta)), "Joe's ID token");
  assert.equal(idTokenName(xaa.build(okta)), "Joe's ID token");
});

test('every chapter says what the gateway does in one sentence', () => {
  for (const stack of ALL_STACKS) {
    for (const def of CHAPTERS) {
      const c = def.build(stack);
      for (const s of c.variants.flatMap((v) => v.steps)) {
        // A full stop followed by more text starts a second sentence, whatever its case.
        const text = (s.gatewayDoes ?? '').replace(/\b(?:e\.g|i\.e|etc)\./g, '');
        assert.ok(!/[.!?]\s+\S/.test(text), s.gatewayDoes);
      }
    }
  }
});

test('spiffe allows Joe, Agent A and query_metrics', () => {
  for (const stack of ALL_STACKS) {
    const c = spiffe.build(stack);
    const joe = IDPS[stack.idp].joeSub;
    const expression = `jwt.sub == "${joe}" && source.spiffeId == "spiffe://acme.corp/ns/agents/sa/agent-a" && mcp.tool.name == "query_metrics"`;
    const [allow] = policies(variant(c, 'main'));
    assert.equal(allow?.expression, expression);
    assert.equal(allow?.decision, 'allow');
    assert.equal(claim(c, 'joe-access', 'sub'), joe);
    const folded = /- >-\n((?: {12}.+\n)+)/.exec(c.yaml.text)?.[1];
    assert.equal(
      folded
        ?.trim()
        .split(/\s*\n\s*/)
        .join(' '),
      expression,
    );
  }
});

test('spiffe denies Agent B', () => {
  for (const stack of ALL_STACKS) {
    const steps = variant(spiffe.build(stack), 'agent-b').steps;
    const last = steps[steps.length - 1]?.inspect;
    assert.ok(last && 'policy' in last);
    assert.equal(last.policy.decision, 'deny');
    const narration = steps[steps.length - 1]?.narration;
    assert.ok(narration?.includes('generic unknown resource error'));
    assert.ok(!narration.includes('probe'));
  }
});

test('spiffe opens separate MCP sessions for Agent B and for the upstream call', () => {
  for (const stack of ALL_STACKS) {
    const c = spiffe.build(stack);
    const call = (id: string) =>
      variant(c, id).steps.find((s) => s.to === 'gateway' && s.http?.request)?.http?.request;
    const a = call('main');
    const b = call('agent-b');
    const upstream = variant(c, 'main').steps.find((s) => s.to === 'obs-mcp')?.http?.request;
    const sessions = [a, b, upstream].map((m) => header(m, 'Mcp-Session-Id'));
    assert.equal(new Set(sessions).size, 3, sessions.join(' '));
    assert.ok(sessions.every(Boolean));
    assert.equal(header(upstream, 'MCP-Protocol-Version'), header(a, 'MCP-Protocol-Version'));
    assert.equal(header(upstream, 'Accept'), 'text/event-stream, application/json');
    assert.equal(header(upstream, 'Mcp-Method'), 'tools/call');
    assert.equal(header(upstream, 'Mcp-Name'), 'query_metrics');
    assert.equal(header(upstream, 'Authorization'), undefined);
  }
});

test('spiffe states the X.509-SVID limit', () => {
  assert.ok(
    spiffe
      .build({ idp: 'okta', cloud: 'aws' })
      .callouts.some(
        (c) =>
          c.kind === 'today' &&
          c.text.includes('X.509') &&
          c.text.includes('does not fetch JWT-SVIDs'),
      ),
  );
});

test('spiffe mentions roles next to the rule you write', () => {
  const today = spiffe
    .build({ idp: 'okta', cloud: 'aws' })
    .callouts.filter((c) => c.kind === 'today')
    .map((c) => c.text);
  assert.ok(
    today.some(
      (t) =>
        t.includes('EnterpriseAgentgatewayRoleBinding') &&
        t.includes('roles.anyOf') &&
        t.includes('no built-in agent type'),
    ),
  );
});

test('xaa leg 1 requests an ID-JAG', () => {
  const c = xaa.build({ idp: 'okta', cloud: 'aws' });
  assert.ok(
    allText(c).includes('requested_token_type=urn%3Aietf%3Aparams%3Aoauth%3Atoken-type%3Aid-jag'),
  );
  assert.equal(c.tokens.find((t) => t.type === 'id-jag')?.header?.typ, 'oauth-id-jag+jwt');
});

test('xaa swaps for Entra', () => {
  const c = xaa.build({ idp: 'entra', cloud: 'aws' });
  assert.ok(c.banner);
  assert.deepEqual(
    c.variants.map((v) => v.id),
    ['obo'],
  );
  assert.ok(allText(c).includes('requested_token_use=on_behalf_of'));
  assert.ok(allText(c).includes('https://graph.microsoft.com/.default'));
});

test('xaa sends its token requests as the gateway writes them, with client secrets cut short', () => {
  const forms = (c: ChapterContent) =>
    c.variants
      .flatMap((v) => v.steps)
      .flatMap((s) => {
        const request = s.http?.request;
        const type = request?.headers?.find(([name]) => name === 'Content-Type')?.[1];
        return request && type === 'application/x-www-form-urlencoded' ? [request] : [];
      });
  const params = (body = '') => new URLSearchParams(body.replaceAll('\n', ''));
  const okta = forms(xaa.build({ idp: 'okta', cloud: 'aws' }));
  const entra = forms(xaa.build({ idp: 'entra', cloud: 'aws' }));
  assert.deepEqual(
    okta.map((r) => [...params(r.body).keys()]),
    [
      [
        'grant_type',
        'subject_token',
        'subject_token_type',
        'requested_token_type',
        'audience',
        'scope',
        'resource',
      ],
      ['grant_type', 'assertion', 'scope', 'client_id', 'client_secret'],
    ],
  );
  assert.deepEqual(
    entra.map((r) => [...params(r.body).keys()]),
    [['grant_type', 'assertion', 'scope', 'requested_token_use', 'client_id', 'client_secret']],
  );
  for (const r of [...okta, ...entra]) {
    assert.deepEqual(
      r.headers?.slice(0, 3).map(([name]) => name),
      ['Host', 'Content-Type', 'Accept'],
    );
    assert.ok(!/[:/]/.test(r.body ?? ''), r.body);
    const secret = params(r.body).get('client_secret');
    if (secret !== null) assert.ok(secret.endsWith('…'), secret);
  }
});

test('xaa keeps the inbound token for the exchange in both variants', () => {
  for (const idp of ['okta', 'entra'] as const) {
    const prereqs = xaa
      .build({ idp, cloud: 'aws' })
      .callouts.filter((n) => n.kind === 'prereq')
      .map((n) => n.text);
    assert.ok(
      prereqs.some((t) => t.includes('preserveToken: true')),
      idp,
    );
  }
});

test('xaa denies a tool with the unknown resource error, and Entra at the route with 403', () => {
  for (const idp of ['okta', 'ping', 'keycloak'] as const) {
    const check = xaa
      .build({ idp, cloud: 'aws' })
      .variants[0]?.steps.find((s) => s.kind === 'internal');
    assert.ok(check, idp);
    assert.ok(check.narration.includes('unknown resource error (HTTP 400)'), idp);
    assert.ok(!check.narration.includes('403'), idp);
    assert.ok(check.gatewayDoes?.includes('backend.mcp.authorization'), idp);
  }
  const entra = xaa
    .build({ idp: 'entra', cloud: 'aws' })
    .variants[0]?.steps.find((s) => s.kind === 'internal');
  assert.ok(entra?.narration.includes('403'));
});

test('xaa asks only Okta to confirm which ID token its org server exchanges', () => {
  for (const idp of ['okta', 'ping', 'keycloak'] as const) {
    const c = xaa.build({ idp, cloud: 'aws' });
    const prereq = c.callouts.find((n) => n.kind === 'prereq')?.text;
    const confirm = prereq?.includes('confirm with Okta which authorization server');
    assert.equal(confirm, idp === 'okta', idp);
    assert.ok(!prereq?.includes('cannot be exchanged'), idp);
    const chips = c.variants[0]?.steps.flatMap((s) => s.chips ?? []);
    assert.deepEqual(
      chips?.map((chip) => chip.kind),
      idp === 'okta' ? ['confirm'] : [],
      idp,
    );
  }
});

test('xaa marks Keycloak unavailable, says it only accepts ID-JAGs, and cites Keycloak for it', () => {
  const c = xaa.build({ idp: 'keycloak', cloud: 'aws' });
  assert.deepEqual(c.status, [{ kind: 'unavailable', label: 'Keycloak · ID-JAG not available' }]);
  assert.ok(c.banner);
  assert.ok(c.banner.startsWith('No released Keycloak issues ID-JAGs'), c.banner);
  assert.ok(c.banner.includes('once Keycloak issues them'), c.banner);
  assert.ok(c.banner.includes('Connect Jira, chapter 2'), c.banner);
  const note = c.callouts.find((n) => n.text.includes('identity-assertion-jwt'))?.text;
  assert.ok(note);
  assert.ok(note.startsWith('Keycloak does not issue ID-JAGs in a released version'), note);
  assert.ok(note.includes('26.7 and later can accept them'), note);
  assert.ok(
    c.sources.some(
      (s) =>
        s.url ===
        'https://www.keycloak.org/securing-apps/identity-assertion-jwt-authorization-grant',
    ),
  );
});

test("xaa's Entra swap starts from Joe's access token from Sign in", () => {
  const c = xaa.build({ idp: 'entra', cloud: 'aws' });
  assert.deepEqual(
    c.tokens.find((t) => t.id === 'joe-access'),
    joeSignIn('entra').accessToken,
  );
});

test("xaa starts from Joe's ID token from Sign in, issued by the org server on Okta", () => {
  for (const idp of ['okta', 'ping', 'keycloak'] as const) {
    const signIn = joeSignIn(idp).idToken;
    const idToken = xaa.build({ idp, cloud: 'aws' }).tokens.find((t) => t.id === 'id-token');
    assert.deepEqual(
      idToken,
      {
        ...signIn,
        header: idp === 'okta' ? idToken?.header : signIn.header,
        claims: signIn.claims.map((cl) =>
          cl.key === 'iss' ? { ...cl, value: IDPS[idp].issuer } : cl,
        ),
      },
      idp,
    );
  }
});

test("xaa's Okta ID token carries the org server's key id, not the custom server's", () => {
  const custom = joeSignIn('okta').idToken.header?.kid;
  const header = xaa
    .build({ idp: 'okta', cloud: 'aws' })
    .tokens.find((t) => t.id === 'id-token')?.header;
  assert.ok(header?.kid);
  assert.notEqual(header.kid, custom);
  assert.deepEqual({ ...header, kid: custom }, joeSignIn('okta').idToken.header);
});

test('xaa highlights the YAML of each exchange it shows', () => {
  const highlighted = (c: ChapterContent) =>
    c.variants[0]!.steps.flatMap((s) => {
      if (!s.yamlLines) return [];
      const lines = c.yaml.text.split('\n');
      return [[lines[s.yamlLines[0] - 1]!.trim(), lines[s.yamlLines[1] - 1]!.trim()]];
    });
  assert.deepEqual(
    highlighted(xaa.build({ idp: 'okta', cloud: 'aws' })).map(([first, last]) => [
      first,
      last.split(' ')[0],
    ]),
    [
      ['identityProvider:', 'scopes:'],
      ['resourceAuthorizationServer:', 'clientAuth:'],
    ],
  );
  assert.deepEqual(
    highlighted(xaa.build({ idp: 'entra', cloud: 'aws' })).map(([first, last]) => [
      first,
      last.split(' ')[0],
    ]),
    [['entTokenExchange:', 'scopes:']],
  );
});

test('xaa status per IdP', () => {
  assert.equal(xaa.build({ idp: 'ping', cloud: 'aws' }).status[0].kind, 'supported');
  assert.equal(xaa.build({ idp: 'keycloak', cloud: 'aws' }).status[0].kind, 'unavailable');
  assert.equal(xaa.build({ idp: 'okta', cloud: 'aws' }).status[0].kind, 'supported');
  assert.equal(xaa.build({ idp: 'entra', cloud: 'aws' }).status[0].kind, 'unavailable');
});

test('xaa leg 1 authenticates as the client the ID token was issued to', () => {
  for (const idp of ['okta', 'ping', 'keycloak'] as const) {
    const c = xaa.build({ idp, cloud: 'aws' });
    const aud = c.tokens.find((t) => t.id === 'id-token')?.claims.find((cl) => cl.key === 'aud');
    const clientId = /identityProvider:[\s\S]*?clientId: ([\w-]+)/.exec(c.yaml.text)?.[1];
    assert.ok(clientId);
    assert.equal(aud?.value, clientId);
  }
});

test('xaa sends the start of the tokens it shows, and Basic credentials for its client', () => {
  for (const idp of ['okta', 'entra'] as const) {
    const c = xaa.build({ idp, cloud: 'aws' });
    const shown = new Set(c.tokens.map(onWire));
    const sent = allText(c).match(/eyJ[\w-]*…/g) ?? [];
    assert.ok(sent.length > 0, idp);
    for (const value of sent) assert.ok(shown.has(value), `${idp}: ${value}`);
  }
  assert.ok(allText(xaa.build({ idp: 'okta', cloud: 'aws' })).includes(basicAuth('acme-assist')));
});

test('brokered never puts the Atlassian token in a step to or from Acme Assist', () => {
  for (const stack of ALL_STACKS) {
    const c = brokered.build(stack);
    assert.equal(c.lanes.find((l) => l.id === 'assist')?.label, 'Acme Assist');
    const atlassian = c.tokens.find((t) => t.id === 'atlassian-token');
    assert.equal(atlassian?.issuer, 'ext');
    for (const s of c.variants.flatMap((v) => v.steps)) {
      if (s.to !== 'assist' && s.from !== 'assist') continue;
      assert.ok(!s.inPlay.includes('atlassian-token'), s.title);
      assert.ok(!JSON.stringify(s.http ?? {}).includes(JIRA.bearer), s.title);
    }
  }
});

test('brokered configures brokered elicitation and the elicitation token exchange', () => {
  for (const stack of ALL_STACKS) {
    const yaml = brokered.build(stack).yaml.text;
    assert.ok(yaml.includes('brokered:'), stack.idp);
    assert.ok(yaml.includes('elicitation: {}'), stack.idp);
  }
});

test('brokered starts with the same 401 as sign-in, for its own MCP path', () => {
  for (const stack of ALL_STACKS) {
    // Sign in shows the call and the 401 as two steps, so find each on its own.
    const first = (c: ChapterContent, id: string) => {
      const http = variant(c, id).steps.flatMap((s) => (s.http ? [s.http] : []));
      return {
        request: http.find((h) => h.request?.body?.includes('"method":"initialize"'))?.request,
        response: http.find((h) => h.response?.start.startsWith('HTTP/1.1 401'))?.response,
      };
    };
    const ours = first(brokered.build(stack), 'main');
    const theirs = first(signIn.build(stack), 'no-token');
    assert.ok(ours.request?.headers && ours.response && theirs.request?.headers && theirs.response);
    assert.equal(ours.response.body, theirs.response.body);
    assert.equal(ours.request.body, theirs.request.body);
    assert.deepEqual(
      ours.request.headers.filter(([name]) => name !== 'Host'),
      theirs.request.headers.filter(([name]) => name !== 'Host'),
    );
    assert.equal(
      header(ours.response, 'WWW-Authenticate'),
      `Bearer resource_metadata="https://gateway.acme.example/.well-known/oauth-protected-resource/mcp/jira"`,
    );
  }
});

test('brokered points EMA tenants to chapter 6', () => {
  for (const stack of ALL_STACKS) {
    const note = brokered
      .build(stack)
      .callouts.find(
        (c) => c.kind === 'note' && c.text.includes('Enterprise-Managed Authorization'),
      );
    assert.ok(note, stack.idp);
    assert.ok(note.text.includes('Read runbook, chapter 6'), stack.idp);
    assert.ok(note.text.includes('baseUrl: https://mcp.atlassian.com'), stack.idp);
  }
});

test('brokered draws the OAuth issuer in its own lane, and the calls the controller makes come from it', () => {
  for (const stack of ALL_STACKS) {
    const c = brokered.build(stack);
    assert.deepEqual(
      c.lanes.find((l) => l.id === 'issuer'),
      { id: 'issuer', label: 'OAuth issuer', sub: 'part of the STS', issuer: 'gw' },
    );
    assert.ok(!/issuer/i.test(c.lanes.find((l) => l.id === 'gateway')?.sub ?? ''));
    const steps = c.variants.flatMap((v) => v.steps);
    for (const s of steps) {
      const request = s.http?.request;
      if (request?.start.includes(' /oauth-issuer/')) {
        assert.equal(s.to, 'issuer', s.title);
        assert.equal(header(request, 'Host'), GATEWAY_HOST, s.title);
      }
      if (s.from === 'issuer' || s.to === 'issuer') assert.equal(s.gatewayDoes, undefined, s.title);
    }
    const metadata = steps.find((s) =>
      s.http?.request?.start.includes('/.well-known/oauth-authorization-server'),
    );
    assert.equal(metadata?.to, 'gateway');
    assert.ok(metadata.gatewayDoes);
    const calls = steps
      .filter((s) => s.from === 'issuer')
      .map((s) => header(s.http?.request, 'Host'));
    assert.deepEqual(
      new Set(calls),
      new Set([
        splitUrl(joeSignIn(stack.idp).tokenUrl).host,
        'auth.atlassian.com',
        'assist.acme.example',
      ]),
    );
    assert.ok(
      c.callouts.some((n) => n.text.includes('controller') && n.text.includes('network access')),
      stack.idp,
    );
  }
});

test("brokered's issuer redeems the code with the verifier of its own PKCE challenge", () => {
  for (const stack of ALL_STACKS) {
    const c = brokered.build(stack);
    const steps = variant(c, 'main').steps;
    const authorize = steps.find((s) => s.http?.request?.start.includes('/oauth-issuer/authorize'));
    const location = new URL(header(authorize?.http?.response, 'Location') ?? '');
    const redeem = steps.find((s) => s.from === 'issuer' && s.to === 'idp')?.http?.request;
    const form = new URLSearchParams((redeem?.body ?? '').replaceAll('\n', ''));
    const verifier = form.get('code_verifier') ?? '';
    const s256 = createHash('sha256').update(verifier).digest('base64url');
    assert.equal(s256, location.searchParams.get('code_challenge'), stack.idp);
    assert.equal(form.get('client_id'), claim(c, 'id-token', 'aud'));
    assert.equal(form.get('redirect_uri'), `${JIRA.issuer}/callback/downstream`);
  }
});

test('the controller calls Atlassian with a sorted form body and no PKCE', () => {
  for (const stack of ALL_STACKS) {
    const calls = [brokered.build(stack), storedToken.build(stack)]
      .flatMap((c) => c.variants.flatMap((v) => v.steps))
      .flatMap((s) => (s.http?.request?.start === 'POST /oauth/token HTTP/1.1' ? [s] : []));
    const grants = new Set<string | null>();
    for (const s of calls) {
      const request = s.http?.request;
      assert.equal(header(request, 'Host'), 'auth.atlassian.com');
      assert.equal(header(request, 'Accept'), 'application/json');
      assert.equal(header(request, 'Content-Type'), 'application/x-www-form-urlencoded');
      const form = new URLSearchParams((request?.body ?? '').replaceAll('\n', ''));
      assert.deepEqual([...form.keys()], [...form.keys()].sort(), s.title);
      assert.equal(form.get('client_id'), JIRA.clientId);
      assert.ok(form.get('client_secret'));
      assert.ok(!form.has('code_verifier'));
      if (form.get('grant_type') === 'refresh_token') assert.ok(form.get('refresh_token'));
      grants.add(form.get('grant_type'));
    }
    assert.deepEqual(grants, new Set(['authorization_code', 'refresh_token']));
  }
});

test('brokered and stored-token name concrete hosts, with the STS inside the cluster', () => {
  for (const stack of ALL_STACKS) {
    for (const c of [brokered.build(stack), storedToken.build(stack)]) {
      assert.ok(!/<[^>]*>/.test(allText(c)), stack.idp);
      for (const s of c.variants.flatMap((v) => v.steps)) {
        const host = header(s.http?.request, 'Host');
        if (host) assert.match(host, /^[a-z0-9-]+(\.[a-z0-9-]+)+$/, s.title);
      }
      assert.ok(c.yaml.text.includes(`issuer-proxy: http://${STS_HOST}/oauth-issuer\n`));
      assert.ok(c.callouts.some((n) => n.kind === 'prereq' && n.text.includes(STS_HOST)));
    }
    const exchange = variant(storedToken.build(stack), 'main').steps.find((s) => s.to === 'sts');
    assert.equal(header(exchange?.http?.request, 'Host'), STS_HOST);
  }
});

test('brokered and stored-token say the gateway caches the Jira token, not that it asks the STS each call', () => {
  for (const stack of ALL_STACKS) {
    for (const c of [brokered.build(stack), storedToken.build(stack)]) {
      assert.ok(!/\b(?:every|each) (?:call|request)\b/i.test(allText(c)), stack.idp);
    }
    assert.match(storedToken.build(stack).whenToUse, /caches/);
  }
});

test('brokered says a CIMD client goes through Atlassian again, and how a registered client avoids it', () => {
  for (const stack of ALL_STACKS) {
    const c = brokered.build(stack);
    assert.ok(!/\bonce\b/.test(c.whenToUse), c.whenToUse);
    const today = c.callouts.find(
      (n) => n.kind === 'today' && n.text.includes('client ID metadata document'),
    )?.text;
    assert.ok(today, stack.idp);
    assert.ok(today.includes('every new authorization goes to Atlassian'), stack.idp);
    assert.ok(today.includes('prompt=consent'));
    assert.ok(today.includes('replaces the stored Jira token'));
    assert.ok(today.includes("refreshes at the issuer's token endpoint"));
    assert.equal(
      today.includes('allows the Refresh Token grant type'),
      ['okta', 'ping'].includes(stack.idp),
      stack.idp,
    );
    assert.ok(!allText(storedToken.build(stack)).includes('Jira once'));
  }
});

test("brokered cites the identity provider's own page for when it returns a refresh token", () => {
  const pages = {
    okta: 'https://developer.okta.com/docs/guides/refresh-tokens/main/',
    entra: 'https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc',
    keycloak: 'https://www.keycloak.org/docs/latest/server_admin/index.html',
    ping: 'https://docs.pingidentity.com/pingfederate/latest/administrators_reference_guide/pf_configuring_oauth_clients.html',
  };
  for (const stack of ALL_STACKS) {
    const urls = brokered.build(stack).sources.map((s) => s.url);
    assert.ok(urls.includes(pages[stack.idp]), stack.idp);
  }
});

test('Atlassian tokens never ride on a browser step, and their notes name who sees them', () => {
  for (const stack of ALL_STACKS) {
    for (const c of [brokered.build(stack), storedToken.build(stack)]) {
      for (const s of c.variants.flatMap((v) => v.steps)) {
        if (s.from !== 'joe' && s.to !== 'joe') continue;
        assert.ok(!s.inPlay.some((id) => id.startsWith('atlassian-')), s.title);
        assert.ok(!(s.inspect && 'token' in s.inspect && s.inspect.token.startsWith('atlassian-')));
      }
    }
  }
  const note = (id: string) => ATLASSIAN_TOKENS.find((t) => t.id === id)?.note ?? '';
  assert.match(
    note('atlassian-token'),
    /Outside agentgateway, only the Jira MCP server and Atlassian/,
  );
  assert.match(note('atlassian-refresh'), /sends it only to Atlassian/);
});

test('stored-token says which clients get URL-mode elicitation from connectors', () => {
  for (const stack of ALL_STACKS) {
    const text = storedToken.build(stack).callouts.find((n) => n.text.includes('Connectors'))?.text;
    assert.ok(text, stack.idp);
    assert.ok(text.includes('for clients that support it'), stack.idp);
    assert.ok(text.includes('-32603'));
  }
});

test('brokered keys the stored token by oid on Entra ID, and says the setting is experimental', () => {
  for (const stack of ALL_STACKS) {
    const c = brokered.build(stack);
    const entra = stack.idp === 'entra';
    const prereq = c.callouts.filter((n) => n.kind === 'prereq').map((n) => n.text);
    assert.equal(
      prereq.some((t) => t.includes('AGW_ELICITATION_USER_ID_CLAIM to oid')),
      entra,
      stack.idp,
    );
    const chips = c.variants.flatMap((v) => v.steps.flatMap((s) => s.chips ?? []));
    assert.equal(
      chips.some((chip) => chip.kind === 'experimental'),
      entra,
      stack.idp,
    );
  }
});

test('brokered hands Acme Assist the identity provider tokens of its own client', () => {
  for (const stack of ALL_STACKS) {
    const c = brokered.build(stack);
    const si = joeSignIn(stack.idp);
    assert.equal(claim(c, 'joe-access', 'iss'), si.issuer);
    assert.equal(claim(c, 'joe-access', 'aud'), si.audience);
    assert.equal(claim(c, 'id-token', 'nonce'), undefined);
    const client = claim(c, 'id-token', 'aud');
    assert.notEqual(client, si.clientId);
    assert.ok(c.yaml.text.includes(`audiences: [${si.audience}]`));
    assert.ok(allText(c).includes(`client_id=${encodeURIComponent(String(client))}`), stack.idp);
  }
});

test('stored-token has a main path and a revoked branch', () => {
  for (const stack of ALL_STACKS) {
    const ids = storedToken.build(stack).variants.map((v) => v.id);
    assert.ok(ids.includes('main') && ids.includes('revoked'), stack.idp);
  }
});

test('revoked hands Agent A a 400 whose JSON body has the url to open', () => {
  for (const stack of ALL_STACKS) {
    const steps = variant(storedToken.build(stack), 'revoked').steps;
    const challenge = steps.find(
      (s) => s.to === 'agent-a' && s.http?.response?.start.startsWith('HTTP/1.1 400'),
    )?.http?.response;
    assert.ok(challenge?.body, stack.idp);
    const url = (JSON.parse(challenge.body) as { url?: unknown }).url;
    assert.equal(typeof url, 'string');
    assert.ok(String(url).startsWith('https://gateway.acme.example/oauth-issuer/consent?state='));
    assert.equal(header(challenge, 'Content-Type'), 'application/json');
  }
});

test("stored-token starts from Joe's access token from Sign in", () => {
  for (const stack of ALL_STACKS) {
    assert.deepEqual(
      storedToken.build(stack).tokens.find((t) => t.id === 'joe-access'),
      joeSignIn(stack.idp).accessToken,
    );
  }
});

test('brokered and stored-token send the start of the tokens they show', () => {
  for (const stack of ALL_STACKS) {
    for (const c of [brokered.build(stack), storedToken.build(stack)]) {
      const shown = new Set(c.tokens.filter((t) => t.format === 'jwt').map(onWire));
      const sent = allText(c).match(/eyJ[\w-]*…/g) ?? [];
      assert.ok(sent.length > 0, stack.idp);
      for (const value of sent) assert.ok(shown.has(value), `${stack.idp}: ${value}`);
    }
  }
});

// A sentence starts with a capital, or with agentgateway, which the narration never capitalizes.
const sentences = (narration: string) => narration.split(/(?<=[.!?])\s+(?=[A-Z]|agentgateway\b)/);

test('brokered and stored-token keep to 8 steps and 3 sentences of narration a step', () => {
  for (const stack of ALL_STACKS) {
    for (const c of [brokered.build(stack), storedToken.build(stack)]) {
      for (const v of c.variants) {
        assert.ok(v.steps.length <= 8, `${v.id} has ${v.steps.length} steps`);
        for (const s of v.steps) assert.ok(sentences(s.narration).length <= 3, s.narration);
      }
    }
  }
});

// The ten chapters of the plan, in order. Until all exist, overview links to the rest stay text.
const PLANNED = [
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
const overviewSlugs = [
  ...WHICH_FLOW_WHEN.flatMap((row) => row.chapters.map((ref) => ref.slug)),
  ...CAST_NODES.flatMap((node) => (node.chapter ? [node.chapter] : [])),
];

test('the overview links every chapter that exists', () => {
  assert.equal(WHICH_FLOW_WHEN.length, 8);
  for (const { slug } of CHAPTERS) assert.ok(overviewSlugs.includes(slug), `${slug} is not linked`);
});

test('the overview names only planned chapters', () => {
  for (const slug of [...overviewSlugs, ...CHAPTERS.map((c) => c.slug)]) {
    assert.ok(PLANNED.includes(slug), `${slug} is not a planned chapter`);
  }
});

test('the guide sends IdP-trusting APIs to the IdP exchange variant, and Entra also to its swap', () => {
  for (const stack of ALL_STACKS) {
    const expected: ChapterRef[] = [
      { slug: 'delegation', variant: 'idp-trust', note: 'IdP exchange variant' },
    ];
    if (stack.idp === 'entra') expected.push({ slug: 'xaa', note: 'Entra ID', idps: ['entra'] });
    assert.deepEqual(
      guideRefs(WHICH_FLOW_WHEN[1]!, stack),
      expected,
      `${stack.idp}/${stack.cloud}`,
    );
  }
});

test('every stack a guide variant shows for has that variant, once its chapter exists', () => {
  for (const row of WHICH_FLOW_WHEN) {
    for (const stack of ALL_STACKS) {
      for (const ref of guideRefs(row, stack)) {
        const def = CHAPTERS.find((c) => c.slug === ref.slug);
        // Like every link to a chapter not written yet, this waits until the chapter exists.
        if (!ref.variant || !def) continue;
        const found = def.build(stack).variants.some((v) => v.id === ref.variant);
        assert.ok(
          found,
          `${ref.slug} has no variant ${ref.variant} for ${stack.idp}/${stack.cloud}`,
        );
      }
    }
  }
});

test('cast edges join its nodes, and Acme Assist calls agentgateway itself', () => {
  const ids = CAST_NODES.map((node) => node.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const edge of CAST_EDGES) {
    assert.ok(ids.includes(edge.from) && ids.includes(edge.to), `${edge.from} -> ${edge.to}`);
  }
  assert.ok(CAST_EDGES.some((edge) => edge.from === 'assist' && edge.to === 'gateway'));
});

test('the cast names the IdP and model of the stack', () => {
  const nodes = castNodes({ idp: 'ping', cloud: 'gcp' });
  assert.equal(nodes.find((node) => node.id === 'idp')?.label, IDPS.ping.name);
  assert.equal(nodes.find((node) => node.id === 'model')?.label, CLOUDS.gcp.name);
});
