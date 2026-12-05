import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { signIn } from '../../src/explorer/chapters/00-sign-in.ts';
import { spiffe } from '../../src/explorer/chapters/01-spiffe.ts';
import { brokered } from '../../src/explorer/chapters/02-brokered.ts';
import { delegation } from '../../src/explorer/chapters/03-delegation.ts';
import { multiHop } from '../../src/explorer/chapters/04-multi-hop.ts';
import { wimse } from '../../src/explorer/chapters/05-wimse.ts';
import { CHAPTERS } from '../../src/explorer/chapters/index.ts';
import { xaa } from '../../src/explorer/chapters/06-xaa.ts';
import { storedToken } from '../../src/explorer/chapters/07-stored-token.ts';
import { connectors } from '../../src/explorer/chapters/08-connectors.ts';
import { models } from '../../src/explorer/chapters/09-models.ts';
import {
  GATEWAY_HOST,
  MCP_PROTOCOL_VERSION,
  PRM_PROTOCOL_VERSION,
  STS_HOST,
  TRUNC,
  basicAuth,
  formBody,
  onWire,
  splitUrl,
} from '../../src/explorer/chapters/common.ts';
import { entraOboRequest } from '../../src/explorer/chapters/idp-exchange.ts';
import { ATLASSIAN_TOKENS, JIRA } from '../../src/explorer/chapters/jira.ts';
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
import { ALL_STACKS, CAST, CLOUDS, ENTRA, IDPS } from '../../src/explorer/stack.ts';
import { diffClaims, encodeJwt } from '../../src/explorer/tokens.ts';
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
// 2026.12.0 when the explorer was verified. Istio docs, Solo's and upstream, stay versioned.
test('agentgateway docs links follow latest and Istio docs links name a version', () => {
  for (const def of CHAPTERS) {
    for (const stack of ALL_STACKS) {
      for (const source of def.build(stack).sources) {
        if (source.url.startsWith('https://istio.io/')) {
          assert.ok(!source.url.includes('/latest/'), source.url);
        }
        if (!source.url.startsWith('https://docs.solo.io/')) continue;
        if (!source.url.startsWith('https://docs.solo.io/agentgateway/')) {
          assert.ok(!source.url.includes('/latest/'), source.url);
          continue;
        }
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

const AGENT_A_ACT = {
  sub: 'system:serviceaccount:agents:agent-a',
  iss: 'https://k8s.acme.example',
};
const MAY_ACT = {
  sub: ['system:serviceaccount:agents:agent-a', 'system:serviceaccount:agents:agent-b'],
};
const token = (c: ChapterContent, id: string) => {
  const found = c.tokens.find((t) => t.id === id);
  assert.ok(found, `no token ${id}`);
  return found;
};
const stepsText = (v: Variant) => JSON.stringify(v.steps);

test('delegation mints a token for Joe that names Agent A in act', () => {
  for (const stack of ALL_STACKS) {
    const c = delegation.build(stack);
    assert.equal(claim(c, 'delegated', 'sub'), IDPS[stack.idp].joeSub);
    assert.deepEqual(claim(c, 'delegated', 'act'), AGENT_A_ACT);
    assert.deepEqual(claim(c, 'joe-may-act', 'may_act'), MAY_ACT);
    const first = variant(c, 'delegation').steps[0]?.http?.request;
    assert.ok(header(first, 'X-Actor-Token'), stack.idp);
    assert.ok(c.yaml.text.includes('actorToken:'));
    assert.ok(!c.yaml.text.includes('entTokenExchange'));
  }
});

test('delegation has delegation, impersonation, IdP exchange and no-may-act variants', () => {
  for (const stack of ALL_STACKS) {
    assert.deepEqual(
      delegation.build(stack).variants.map((v) => v.id),
      ['delegation', 'impersonation', 'idp-trust', 'no-may-act'],
    );
  }
});

test('impersonation sends no actor token and mints a token without act', () => {
  for (const stack of ALL_STACKS) {
    const c = delegation.build(stack);
    const v = variant(c, 'impersonation');
    assert.equal(
      token(c, 'impersonated').claims.find((cl) => cl.key === 'act'),
      undefined,
    );
    assert.equal(header(v.steps[0]?.http?.request, 'X-Actor-Token'), undefined);
    assert.ok(!v.yaml?.text.includes('actorToken:'));
    assert.ok(!stepsText(v).includes('actor_token='));
    assert.ok(
      v.steps.some((s) => s.inspect && 'token' in s.inspect && s.inspect.token === 'impersonated'),
    );
  }
});

test('the IdP exchange variant goes to the IdP, with its preset or generic RFC 8693', () => {
  const idpTrust = (idp: (typeof ALL_STACKS)[number]['idp']) =>
    variant(delegation.build({ idp, cloud: 'aws' }), 'idp-trust');
  assert.ok(stepsText(idpTrust('entra')).includes('requested_token_use=on_behalf_of'));
  assert.ok(idpTrust('okta').yaml?.text.includes('okta:'));
  assert.ok(idpTrust('entra').yaml?.text.includes('entra:'));
  for (const idp of ['keycloak', 'ping'] as const) {
    assert.ok(idpTrust(idp).yaml?.text.includes('oauthTokenExchange:'), idp);
    assert.ok(!idpTrust(idp).yaml?.text.includes('entTokenExchange'), idp);
  }
  for (const idp of ['okta', 'entra', 'keycloak', 'ping'] as const) {
    const v = idpTrust(idp);
    assert.ok(
      v.steps.some((s) => s.to === 'idp'),
      idp,
    );
    assert.ok(
      v.steps.every((s) => s.from !== 'sts' && s.to !== 'sts'),
      idp,
    );
    assert.ok(!stepsText(v).includes('actor_token='), idp);
  }
});

test('the IdP exchange sends its form in the order the gateway writes it', () => {
  const expected = {
    okta: ['grant_type', 'subject_token', 'subject_token_type', 'audience', 'scope'],
    entra: [
      'grant_type',
      'assertion',
      'scope',
      'requested_token_use',
      'client_id',
      'client_secret',
    ],
    keycloak: ['grant_type', 'subject_token', 'subject_token_type', 'audience'],
    ping: ['grant_type', 'subject_token', 'subject_token_type', 'resource'],
  };
  for (const [idp, keys] of Object.entries(expected) as [keyof typeof expected, string[]][]) {
    const request = variant(delegation.build({ idp, cloud: 'aws' }), 'idp-trust').steps.find(
      (s) => s.to === 'idp',
    )?.http?.request;
    const form = new URLSearchParams((request?.body ?? '').replaceAll('\n', ''));
    assert.deepEqual([...form.keys()], keys, idp);
    // Entra ID's preset posts the client secret; the others authenticate with HTTP Basic.
    const basic = idp !== 'entra';
    assert.deepEqual(
      request?.headers?.map(([name]) => name),
      ['Host', 'Content-Type', 'Accept', ...(basic ? ['Authorization'] : [])],
      idp,
    );
    if (basic) assert.match(header(request, 'Authorization') ?? '', /^Basic /, idp);
  }
});

test("xaa's Entra swap and the IdP exchange share Entra ID's on-behalf-of request", () => {
  const si = joeSignIn('entra');
  const toIdp = (v: Variant) => v.steps.find((s) => s.to === 'idp')?.http?.request;
  assert.deepEqual(
    toIdp(xaa.build({ idp: 'entra', cloud: 'aws' }).variants[0]!),
    entraOboRequest(si, 'https://graph.microsoft.com/.default'),
  );
  assert.deepEqual(
    toIdp(variant(delegation.build({ idp: 'entra', cloud: 'aws' }), 'idp-trust')),
    entraOboRequest(si, `api://${ENTRA.metricsApp}/.default`),
  );
});

test('the IdP exchange marks its token illustrative where the IdP policy fills the claims', () => {
  for (const idp of ['okta', 'keycloak', 'ping'] as const) {
    const c = delegation.build({ idp, cloud: 'aws' });
    assert.match(token(c, 'idp-token').note ?? '', /^Illustrative: /, idp);
  }
});

test("the IdP exchange starts from Joe's access token from Sign in, without may_act", () => {
  for (const stack of ALL_STACKS) {
    const c = delegation.build(stack);
    assert.deepEqual(token(c, 'joe-access'), joeSignIn(stack.idp).accessToken);
    assert.equal(token(c, 'idp-token').derivedFrom, 'joe-access');
  }
});

test('only the may_act step carries a chip: preview for Keycloak, confirm for the others', () => {
  for (const stack of ALL_STACKS) {
    for (const c of [delegation.build(stack), multiHop.build(stack)]) {
      const steps = c.variants[0]!.steps.filter((s) => s.chips?.length);
      assert.equal(steps.length, 1, stack.idp);
      assert.deepEqual(
        steps[0]!.chips!.map((chip) => chip.kind),
        [stack.idp === 'keycloak' ? 'preview' : 'confirm'],
      );
      assert.ok(steps[0]!.narration.includes('may_act'), steps[0]!.title);
    }
  }
});

test('no-may-act skips the check at the STS, keeps act and leans on the CEL rule', () => {
  for (const stack of ALL_STACKS) {
    const c = delegation.build(stack);
    const v = variant(c, 'no-may-act');
    const note = c.callouts.find((n) => n.text.includes('trusted environments'))?.text ?? '';
    assert.ok(note.includes('mutual TLS peer') && note.includes('X-Actor-Token'), stack.idp);
    assert.ok(note.includes('each pod holds its own projected token'), stack.idp);
    assert.ok(v.yaml?.text.includes('  skipMayActClaimValidation: true\n'));
    assert.ok(v.yaml?.text.includes(`source.spiffeId == "${CAST.agentA.spiffe}"`));
    const minted = token(c, 'delegated-no-may-act');
    assert.deepEqual(claim(c, minted.id, 'act'), AGENT_A_ACT);
    assert.equal(claim(c, minted.id, 'may_act'), undefined);
    assert.equal(minted.derivedFrom, 'joe-access');
  }
});

test('delegation chapters exchange at the STS inside the cluster, in the order the gateway sends', () => {
  for (const stack of ALL_STACKS) {
    for (const c of [delegation.build(stack), multiHop.build(stack)]) {
      const exchanges = c.variants
        .flatMap((v) => v.steps)
        .filter((s) => s.to === 'sts' && s.http?.request);
      assert.ok(exchanges.length > 0);
      for (const s of exchanges) {
        const request = s.http!.request!;
        assert.equal(request.start, 'POST /oauth2/token HTTP/1.1');
        assert.equal(header(request, 'Host'), STS_HOST);
        const keys = request.body!.split('\n').map((line) => /^&?([a-z_]+)=/.exec(line)?.[1]);
        const order = ['grant_type', 'subject_token', 'subject_token_type'];
        if (keys.includes('actor_token')) order.push('actor_token', 'actor_token_type');
        assert.deepEqual(keys, [...order, 'audience', 'scope'], s.title);
        assert.ok(
          request.body!.includes('urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Atoken-exchange'),
        );
      }
      assert.ok(c.callouts.some((n) => n.kind === 'prereq' && n.text.includes(STS_HOST)));
      assert.ok(!/\b(?:every|each) (?:call|request)\b/i.test(allText(c)), stack.idp);
    }
  }
});

test('stored-token asks the STS elicitation endpoint with the form the gateway writes', () => {
  for (const stack of ALL_STACKS) {
    const requests = storedToken
      .build(stack)
      .variants.flatMap((v) => v.steps)
      .flatMap((s) =>
        s.from === 'gateway' && s.to === 'sts' && s.http?.request ? [s.http.request] : [],
      );
    assert.ok(requests.length > 0, stack.idp);
    for (const request of requests) {
      assert.equal(request.start, 'POST /elicitations/oauth2/token HTTP/1.1');
      assert.deepEqual(
        request.headers?.map(([name]) => name),
        ['Host', 'Content-Type', 'Accept'],
      );
      const form = new URLSearchParams((request.body ?? '').replaceAll('\n', ''));
      assert.deepEqual(
        [...form.keys()],
        ['grant_type', 'subject_token', 'subject_token_type', 'resource'],
      );
      const lines = (request.body ?? '').split('\n');
      assert.equal(
        lines[0],
        'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Atoken-exchange',
      );
      assert.equal(lines[2], '&subject_token_type=urn%3Aietf%3Aparams%3Aoauth%3Atoken-type%3Ajwt');
      assert.equal(lines[3], '&resource=tools%2Fjira-mcp');
    }
  }
});

test('a refused delegation is a 401 unauthorized_client at the STS and a 500 for the agent', () => {
  for (const stack of ALL_STACKS) {
    for (const c of [delegation.build(stack), multiHop.build(stack)]) {
      const text = allText(c);
      assert.ok(text.includes('401 unauthorized_client'), stack.idp);
      assert.ok(text.includes('HTTP 500'), stack.idp);
      assert.ok(!text.includes('invalid_grant'), stack.idp);
    }
  }
});

test('delegation chapters send the start of the tokens they show, and mask client secrets', () => {
  for (const stack of ALL_STACKS) {
    for (const c of [delegation.build(stack), multiHop.build(stack)]) {
      const shown = new Set(c.tokens.filter((t) => t.format === 'jwt').map(onWire));
      const sent = allText(c).match(/eyJ[\w-]*…/g) ?? [];
      assert.ok(sent.length > 0, stack.idp);
      for (const value of sent) assert.ok(shown.has(value), `${stack.idp}: ${value}`);
      for (const secret of allText(c).match(/client_secret=[^\\&\n"]*/g) ?? []) {
        assert.ok(secret.endsWith('…'), secret);
      }
    }
  }
});

test('multi-hop nests act and carries may_act forward', () => {
  for (const stack of ALL_STACKS) {
    const c = multiHop.build(stack);
    const final = token(c, 'logs-token');
    assert.deepEqual(claim(c, 'logs-token', 'act'), {
      sub: 'system:serviceaccount:agents:agent-b',
      iss: 'https://k8s.acme.example',
      act: AGENT_A_ACT,
    });
    assert.deepEqual(claim(c, 'logs-token', 'may_act'), MAY_ACT);
    assert.deepEqual(claim(c, 'agent-b-token', 'may_act'), MAY_ACT);
    assert.equal(claim(c, 'logs-token', 'sub'), IDPS[stack.idp].joeSub);
    const parent = c.tokens.find((t) => t.id === final.derivedFrom);
    assert.ok(parent);
    assert.ok(['narrowed', 'same'].includes(diffClaims(parent, final).get('scope') ?? ''));
  }
});

// Checked against the CEL engine of agentgateway Enterprise 2026.12.
const CHAIN_RULE =
  'has(jwt.act) && jwt.act.recurse("act").all(a, a.sub in' +
  ' ["system:serviceaccount:agents:agent-a", "system:serviceaccount:agents:agent-b"])';

test('multi-hop checks every actor in the act chain with recurse()', () => {
  for (const stack of ALL_STACKS) {
    const c = multiHop.build(stack);
    assert.deepEqual(
      c.variants.flatMap(policies).map((p) => p.expression),
      [CHAIN_RULE],
    );
    assert.ok(!allText(c).includes('adds recurse()'), stack.idp);
    const check = stepsText(c.variants[0]!);
    assert.ok(
      check.includes('with an act that is not an object, which recurse() rejects as an error'),
    );
    assert.ok(check.includes('would get HTTP 403 here'));
  }
});

test('multi-hop highlights the YAML of each exchange it shows', () => {
  for (const stack of ALL_STACKS) {
    const c = multiHop.build(stack);
    const lines = c.yaml.text.split('\n');
    const ranges = c.variants[0]!.steps.filter((s) => s.to === 'sts').map((s) => s.yamlLines!);
    assert.equal(ranges.length, 2);
    for (const [start, end] of ranges) {
      assert.match(lines[start - 1]!, /^ *oauthTokenExchange:$/);
      assert.match(lines[end - 1]!, /^ *scopes: /);
    }
    const [first, second] = ranges as [[number, number], [number, number]];
    assert.ok(first[1] < second[0]);
    assert.ok(lines.slice(first[1], second[0]).some((l) => l.includes('name: logs-delegation')));
  }
});

test('delegation chapters say the STS issues the scope the policy asks for, and cannot widen it', () => {
  for (const stack of ALL_STACKS) {
    const d = delegation.build(stack);
    const claim = { okta: 'scp', entra: 'scp', keycloak: 'scope', ping: 'scope' }[stack.idp];
    const steps = stepsText(variant(d, 'delegation'));
    assert.ok(steps.includes('the scope the policy asks for'));
    assert.ok(steps.includes(`the ${claim} claim of Joe's token holds`), stack.idp);
    assert.ok(steps.includes('400 invalid_scope'));
    assert.ok(!allText(d).includes('keeps only'), stack.idp);
    const note = multiHop.build(stack).callouts.find((n) => n.text.includes('cannot widen'))?.text;
    assert.ok(note, stack.idp);
    assert.ok(note.includes(`the ${claim} claim of Joe's token at the first hop`), stack.idp);
    assert.ok(note.includes('400 invalid_scope'));
  }
});

test('delegation chapters say the STS checks actor tokens with TokenReview, and that agents can call the STS', () => {
  for (const stack of ALL_STACKS) {
    for (const c of [delegation.build(stack), multiHop.build(stack)]) {
      assert.ok(
        c.callouts.some((n) => n.kind === 'prereq' && n.text.includes('Kubernetes TokenReview')),
        stack.idp,
      );
    }
    assert.ok(
      delegation.build(stack).callouts.some((n) => n.text.includes('call the STS directly')),
      stack.idp,
    );
    assert.ok(
      delegation
        .build(stack)
        .callouts.some(
          (n) =>
            n.kind === 'prereq' &&
            n.text.includes('a Kubernetes TokenReview, which k8sConfig.audiences turns on'),
        ),
      stack.idp,
    );
  }
});

// A backend policy sets at most one of auth, workloadIdentity, tokenExchange, entTokenExchange,
// entCrossAppAccess, entAws and entConnector.
test('delegation and WIMSE chapters say a backend cannot both exchange a token and mint a proof', () => {
  for (const stack of ALL_STACKS) {
    for (const c of [delegation.build(stack), multiHop.build(stack), wimse.build(stack)]) {
      const today = c.callouts.find(
        (n) => n.kind === 'today' && n.text.startsWith('A backend has one auth mechanism'),
      )?.text;
      assert.ok(today, c.flow);
      assert.ok(today.includes('cannot exchange or inject a token'), c.flow);
      assert.ok(/mint a (WIMSE )?proof/.test(today), today);
      assert.ok(today.includes('A bearer token the caller already sends can still be bound'));
      assert.ok(today.includes('bindAccessToken'));
      assert.ok(!today.includes('not both'), today);
    }
  }
});

test('multi-hop checks the chain with the same CEL in the policy card and the YAML', () => {
  for (const stack of ALL_STACKS) {
    const c = multiHop.build(stack);
    const [card] = c.variants.flatMap(policies);
    const folded = /- >-\n((?: {10}.+\n)+)/.exec(c.yaml.text)?.[1];
    assert.equal(
      folded
        ?.trim()
        .split(/\s*\n\s*/)
        .join(' '),
      card?.expression,
    );
  }
});

test('delegation chapters keep to 8 steps and 3 sentences of narration a step', () => {
  for (const stack of ALL_STACKS) {
    for (const c of [delegation.build(stack), multiHop.build(stack)]) {
      for (const v of c.variants) {
        assert.ok(v.steps.length <= 8, `${v.id} has ${v.steps.length} steps`);
        for (const s of v.steps) assert.ok(sentences(s.narration).length <= 3, s.narration);
      }
    }
  }
});

const sha256 = (text: string) => createHash('sha256').update(text).digest('base64url');

test('wimse shows WITs typed wit+jwt with a cnf key, and an ES256 WPT that lives 60 seconds', () => {
  for (const stack of ALL_STACKS) {
    const c = wimse.build(stack);
    for (const id of ['agent-b-wit', 'gateway-wit']) {
      assert.equal(token(c, id).header?.typ, 'wit+jwt', id);
      assert.ok(claim(c, id, 'cnf'), id);
    }
    assert.equal(token(c, 'wpt').header?.typ, 'application/wpt+jwt');
    assert.equal(token(c, 'wpt').header?.alg, 'ES256');
    assert.equal(Number(claim(c, 'wpt', 'exp')) - Number(claim(c, 'wpt', 'iat')), 60);
    assert.ok(claim(c, 'wpt', 'wth'));
  }
});

test('wimse enforces PeerBound at the gateway and RequireProof at the waypoint, and emits proofs', () => {
  for (const stack of ALL_STACKS) {
    const { text } = wimse.build(stack).yaml;
    for (const line of [
      'mode: PeerBound',
      'mode: RequireProof',
      'mode: SourceDelegation',
      'emitProof: true',
    ]) {
      assert.ok(text.includes(line), line);
    }
  }
});

test('wimse authorizes the original workload with the same CEL in the policy card and the YAML', () => {
  for (const stack of ALL_STACKS) {
    const c = wimse.build(stack);
    const cards = c.variants.flatMap(policies);
    assert.ok(cards.length > 0);
    for (const card of cards) {
      assert.ok(card.expression.includes('workloadIdentity.original.identity'), card.expression);
    }
    const folded = /- >-\n((?: {10}.+\n)+)/.exec(c.yaml.text)?.[1];
    assert.equal(
      folded
        ?.trim()
        .split(/\s*\n\s*/)
        .join(' '),
      cards[0]?.expression,
    );
  }
});

test('wimse answers a call that skips the gateway with 401, and a replayed proof with 403', () => {
  for (const stack of ALL_STACKS) {
    const c = wimse.build(stack);
    const skip = variant(c, 'skip-gateway').steps.at(-1);
    assert.equal(skip?.from, 'waypoint');
    assert.match(skip?.http?.response?.start ?? '', /^HTTP\/1\.1 401/);
    assert.match(variant(c, 'replay').steps.at(-1)?.http?.response?.start ?? '', /^HTTP\/1\.1 403/);
  }
});

test('wimse points a direct call at the use-waypoint label alone', () => {
  for (const stack of ALL_STACKS) {
    const c = wimse.build(stack);
    const [from, to] = variant(c, 'skip-gateway').steps[0]?.yamlLines ?? [0, -1];
    assert.equal(from, to);
    assert.match(c.yaml.text.split('\n')[from - 1] ?? '', /^ +istio\.io\/use-waypoint: /);
  }
});

test('wimse requires Solo Enterprise for Istio, leaving supported versions to Solo', () => {
  for (const stack of ALL_STACKS) {
    const c = wimse.build(stack);
    const prereq = c.callouts.find(
      (n) => n.kind === 'prereq' && n.text.includes('Solo can confirm supported versions'),
    );
    assert.ok(prereq);
    assert.ok(prereq.text.includes('Solo Enterprise for Istio'), prereq.text);
    assert.ok(!/\d/.test(prereq.text), prereq.text);
    assert.ok(!/Istio\s+v?\d/.test(allText(c)));
  }
});

test('wimse asks for HBONE to the gateway pods and workload claims in ztunnel, naming no Istio internals', () => {
  for (const stack of ALL_STACKS) {
    const c = wimse.build(stack);
    const prereqs = c.callouts.filter((n) => n.kind === 'prereq').map((n) => n.text);
    assert.ok(prereqs.some((t) => t.includes("send HBONE straight to the gateway's pods")));
    const claims = prereqs.find((t) => t.includes('ENABLE_WORKLOAD_CLAIMS'));
    assert.ok(claims);
    assert.ok(claims.includes('ENABLE_WORKLOAD_CLAIMS environment variable to true on ztunnel'));
    assert.ok(!claims.includes('Helm'), claims);
    assert.ok(!allText(c).includes('networking.istio.io/tunnel'));
  }
});

test('wimse YAML defines every resource its policies, routes and waypoint labels name', () => {
  for (const stack of ALL_STACKS) {
    const { text } = wimse.build(stack).yaml;
    const defined = new Set(
      text.split('\n---\n').map((doc) => {
        const kind = /^kind: (\S+)$/m.exec(doc)?.[1];
        const name =
          /^metadata: \{name: ([\w-]+)/m.exec(doc)?.[1] ?? /^ {2}name: ([\w-]+)$/m.exec(doc)?.[1];
        return `${kind}/${name}`;
      }),
    );
    const refs = (re: RegExp, kind?: string) =>
      [...text.matchAll(re)].map((m) => (kind ? `${kind}/${m[1]}` : `${m[1]}/${m[2]}`));
    const named = [
      ...refs(
        /kind: (EnterpriseAgentgatewayParameters|Gateway|HTTPRoute|Service), name: ([\w-]+)/g,
      ),
      ...refs(/parentRefs:\n {2}- \{name: ([\w-]+)/g, 'Gateway'),
      ...refs(/backendRefs:\n {4}- \{name: ([\w-]+)/g, 'Service'),
      ...refs(/istio\.io\/use-waypoint: ([\w-]+)/g, 'Gateway'),
    ];
    assert.equal(named.length, 7, named.join(', '));
    for (const ref of named) assert.ok(defined.has(ref), ref);
  }
});

test("wimse forwards its own WIT, Agent B's WIT and the chain under a proof that hashes them", () => {
  for (const stack of ALL_STACKS) {
    const c = wimse.build(stack);
    const steps = variant(c, 'main').steps;
    const hop = steps.find((s) => s.from === 'gateway' && s.to === 'waypoint')?.http?.request;
    assert.equal(header(hop, 'Workload-Identity-Token'), onWire(token(c, 'gateway-wit')));
    assert.equal(
      header(hop, 'X-Original-Workload-Identity-Token'),
      onWire(token(c, 'agent-b-wit')),
    );
    assert.equal(header(hop, 'Workload-Proof-Token'), onWire(token(c, 'wpt')));
    const chain = header(hop, 'X-Forwarded-Workload-Identity') ?? '';
    assert.equal(chain, `${CAST.agentB.spiffe}, ${CAST.gateway.spiffe}`);
    assert.equal(claim(c, 'wpt', 'iss'), claim(c, 'gateway-wit', 'sub'));
    assert.match(String(claim(c, 'wpt', 'aud')), /^https:\/\/[^/]+$/);
    assert.equal(claim(c, 'wpt', 'wth'), sha256(encodeJwt(token(c, 'gateway-wit'))));
    assert.deepEqual(claim(c, 'wpt', 'oth'), {
      'x-forwarded-workload-identity': sha256(chain),
      'x-original-workload-identity-token': sha256(encodeJwt(token(c, 'agent-b-wit'))),
    });

    const delivered = steps.find((s) => s.to === 'log-archive')?.http?.request;
    assert.equal(header(delivered, 'Workload-Proof-Token'), undefined);
    assert.equal(header(delivered, 'Workload-Identity-Token'), undefined);
    assert.equal(header(delivered, 'X-Forwarded-Workload-Identity'), chain);
  }
});

test('wimse keeps to 8 steps and 3 sentences of narration a step', () => {
  for (const stack of ALL_STACKS) {
    for (const v of wimse.build(stack).variants) {
      assert.ok(v.steps.length <= 8, `${v.id} has ${v.steps.length} steps`);
      for (const s of v.steps) assert.ok(sentences(s.narration).length <= 3, s.narration);
    }
  }
});

const CONNECTORS_UI = 'https://agentgateway-ui.acme.example';
const allSteps = (c: ChapterContent) => c.variants.flatMap((v) => v.steps);
// Objects cut to `{…}` parse as empty.
const sseData = (body: string | undefined) =>
  JSON.parse((body ?? '').replace(/^[\s\S]*?data: /, '').replaceAll(`{${TRUNC}}`, '{}'));

test('connectors names the challenge, both URL elicitation shapes, revoke and the 5 minute cache', () => {
  for (const stack of ALL_STACKS) {
    const c = connectors.build(stack);
    const text = allText(c);
    for (const s of ['solo_connector_authorization_required', 'input_required', '-32042']) {
      assert.ok(text.includes(s), `${stack.idp}: ${s}`);
    }
    assert.match(text, /5 minutes/);
    assert.ok(c.variants.some((v) => v.id === 'revoke'));
    assert.ok(
      c.callouts.some(
        (n) => n.kind === 'note' && /brokered/i.test(n.text) && /connectors/i.test(n.text),
      ),
    );
    assert.ok(c.callouts.some((n) => n.kind === 'prereq' && n.text.includes('Postgres')));
  }
});

test("connectors exchanges Joe's access token at the identity service in the order the gateway sends", () => {
  for (const stack of ALL_STACKS) {
    const c = connectors.build(stack);
    const at = c.tokens.find((t) => t.id === 'joe-access');
    assert.ok(at);
    const exchanges = allSteps(c).filter((s) => s.from === 'gateway' && s.to === 'identity');
    assert.ok(exchanges.length >= 3);
    for (const s of exchanges) {
      assert.equal(
        s.http?.request?.body,
        formBody([
          ['grant_type', 'urn:ietf:params:oauth:grant-type:token-exchange'],
          ['subject_token', onWire(at)],
          ['subject_token_type', 'urn:ietf:params:oauth:token-type:jwt'],
          ['requested_token_type', 'urn:ietf:params:oauth:token-type:access_token'],
          ['audience', TRUNC],
        ]),
      );
      assert.equal(header(s.http?.request, 'Authorization'), undefined);
      assert.equal(header(s.http?.response, 'Cache-Control'), 'no-store');
    }
    const challenge = variant(c, 'main').steps.find((s) => s.to === 'identity')?.http?.response;
    assert.equal(challenge?.start, 'HTTP/1.1 400 Bad Request');
    const body = JSON.parse(challenge?.body ?? '{}');
    assert.equal(body.error, 'solo_connector_authorization_required');
    assert.equal(body.solo_connector.status, 'unauthorized');
    assert.equal(body.solo_connector.grant_url, `${CONNECTORS_UI}/connectors?audience=${TRUNC}`);
  }
});

test('connectors answers Agent A by its declared capability: instructions, then error -32042', () => {
  const steps = variant(connectors.build(ALL_STACKS[0]!), 'main').steps;
  const init = steps[0]?.http?.request?.body ?? '';
  assert.match(init, /"protocolVersion":"2025-11-25"/);
  assert.match(init, /"capabilities":\{"elicitation":\{"url":\{\}\}\}/);
  const opened = steps.find((s) => s.from === 'gateway' && s.to === 'agent-a')?.http?.response;
  assert.ok(
    sseData(opened?.body).result.instructions.endsWith(
      `\n\nGitHub requires authorization: ${CONNECTORS_UI}/connectors?audience=${TRUNC}`,
    ),
  );
  const call = steps.find(
    (s) => s.from === 'agent-a' && s.http?.response?.body?.includes('-32042'),
  );
  const { error } = sseData(call?.http?.response?.body);
  assert.equal(error.code, -32042);
  assert.equal(error.message, 'Authorize GitHub to continue');
  assert.deepEqual(Object.keys(error.data.elicitations[0]), [
    'mode',
    'message',
    'url',
    'elicitationId',
  ]);
  assert.equal(error.data.elicitations[0].mode, 'url');
});

test("connectors hands off with Joe's UI token, which names the same user as his access token", () => {
  for (const stack of ALL_STACKS) {
    const c = connectors.build(stack);
    const ui = c.tokens.find((t) => t.id === 'joe-ui');
    assert.ok(ui);
    const handOff = variant(c, 'main').steps.find((s) => s.from === 'joe' && s.to === 'identity');
    assert.equal(header(handOff?.http?.request, 'Authorization'), `Bearer ${onWire(ui)}`);
    assert.match(
      header(handOff?.http?.response, 'Set-Cookie') ?? '',
      /^__Host-agw_connector_flow_[\w-]{16}=…; Path=\/; Max-Age=600; HttpOnly; Secure; SameSite=Lax$/,
    );
    assert.equal(claim(c, 'joe-ui', 'iss'), claim(c, 'joe-access', 'iss'));
    const subject = stack.idp === 'entra' ? 'oid' : 'sub';
    assert.equal(claim(c, 'joe-ui', subject), claim(c, 'joe-access', subject));
    assert.equal(c.yaml.text.includes('subjectClaim: oid'), stack.idp === 'entra');
    const trusted = /trust:[\s\S]*?audiences: \[([^\]]*)\]/.exec(c.yaml.text)?.[1].split(', ');
    for (const t of ['joe-ui', 'joe-access'])
      assert.ok(trusted?.includes(String(claim(c, t, 'aud'))));
    assert.ok(c.yaml.text.includes(`admins:\n    - issuer: ${claim(c, 'joe-access', 'iss')}`));
    const adminClaim = /admins:[\s\S]*?claim: (\w+)/.exec(c.yaml.text)?.[1];
    const readsClaim = new RegExp(`trust\\.admins rule reads (a|the) ${adminClaim} claim`);
    assert.ok(
      c.callouts.some((n) => n.kind === 'prereq' && readsClaim.test(n.text)),
      stack.idp,
    );
  }
});

test('connectors sends Joe to GitHub with PKCE and redeems the code with the verifier', () => {
  const c = connectors.build(ALL_STACKS[0]!);
  const steps = variant(c, 'main').steps;
  const consent = steps.find((s) => s.from === 'joe' && s.to === 'github')?.http?.request;
  const query = new URLSearchParams(consent?.start.split(' ')[1]?.split('?')[1]);
  assert.equal(query.get('code_challenge_method'), 'S256');
  assert.equal(query.get('redirect_uri'), `${CONNECTORS_UI}/api/connectors/v1/callback`);
  assert.equal(query.get('response_type'), 'code');
  const redeem = steps.find((s) => s.from === 'identity' && s.to === 'github')?.http?.request;
  const form = new URLSearchParams((redeem?.body ?? '').replaceAll('\n', ''));
  assert.deepEqual(
    [...form.keys()],
    ['client_id', 'client_secret', 'code', 'code_verifier', 'grant_type', 'redirect_uri'],
  );
  assert.equal(form.get('grant_type'), 'authorization_code');
  assert.ok(form.get('client_secret')?.endsWith(TRUNC));
  assert.equal(form.get('client_id'), query.get('client_id'));
  assert.equal(form.get('redirect_uri'), query.get('redirect_uri'));
  assert.ok(c.yaml.text.includes(`clientId: ${query.get('client_id')}`));
});

test("connectors sends the GitHub token, not Joe's, to GitHub MCP and caches it up to 5 minutes", () => {
  for (const stack of ALL_STACKS) {
    const c = connectors.build(stack);
    const forwards = allSteps(c).filter((s) => s.to === 'github-mcp');
    assert.ok(forwards.length >= 2);
    for (const s of forwards) {
      assert.match(header(s.http?.request, 'Authorization') ?? '', /^Bearer gho_/);
      assert.equal(header(s.http?.request, 'Host'), 'api.githubcopilot.com');
    }
    const issued = variant(c, 'revoke').steps.find(
      (s) => s.to === 'identity' && s.http?.response?.start === 'HTTP/1.1 200 OK',
    );
    assert.equal(JSON.parse(issued?.http?.response?.body ?? '{}').expires_in, 300);
    assert.match(issued?.gatewayDoes ?? '', /5 minutes/);
  }
});

test('connectors revoke answers 204, serves cached calls, then sends the open session to Joe again', () => {
  const steps = variant(connectors.build(ALL_STACKS[0]!), 'revoke').steps;
  const at = (pred: (s: (typeof steps)[number]) => boolean) => steps.findIndex(pred);
  const revoke = at((s) => s.http?.request?.start.startsWith('DELETE ') ?? false);
  assert.match(
    steps[revoke]?.http?.request?.start ?? '',
    /^DELETE \/api\/connectors\/v1\/grants\/[0-9a-f-]{36} HTTP\/1\.1$/,
  );
  assert.equal(steps[revoke]?.http?.response?.start, 'HTTP/1.1 204 No Content');
  const cached = at((s) => s.to === 'github-mcp');
  const challenged = at((s) => s.http?.response?.body?.includes('"status": "revoked"') ?? false);
  const answered = at((s) => s.from === 'gateway' && s.to === 'agent-a');
  const reopened = at((s) => s.http?.request?.body?.includes('"method":"initialize"') ?? false);
  assert.ok(
    revoke < cached && cached < challenged && challenged < answered && answered < reopened,
    `${steps.length}`,
  );
  // A Streamable HTTP target keeps the open session and answers it like an unauthorized call.
  const { error } = sseData(steps[answered]?.http?.response?.body);
  assert.equal(error.code, -32042);
  assert.equal(error.data.elicitations[0].url, `${CONNECTORS_UI}/connectors?audience=${TRUNC}`);
  assert.ok(steps.every((s) => !s.http?.response?.start.startsWith('HTTP/1.1 5')));
  // Only an SSE target stops on the failed send; a stdio target cannot carry a connector.
  assert.match(steps[answered]?.narration ?? '', /On an SSE target/);
  assert.doesNotMatch(allText(connectors.build(ALL_STACKS[0]!)), /stdio/);
  assert.ok(
    sseData(steps[reopened]?.http?.response?.body).result.instructions.endsWith(
      `GitHub requires authorization: ${CONNECTORS_UI}/connectors?audience=${TRUNC}`,
    ),
  );
});

test('connectors keeps to 8 steps and 3 sentences a step, and shows no internal endpoint', () => {
  for (const stack of ALL_STACKS) {
    const c = connectors.build(stack);
    for (const v of c.variants) {
      assert.ok(v.steps.length <= 8, `${v.id} has ${v.steps.length} steps`);
      for (const s of v.steps) {
        assert.ok(sentences(s.narration).length <= 3, s.narration);
        assert.equal(s.gatewayDoes !== undefined, s.from === 'gateway' || s.to === 'gateway');
      }
    }
    assert.ok(!allText(c).includes('oauth2/token'));
  }
});

const GATEWAY_SA = 'system:serviceaccount:agentgateway-system:agentgateway';
const tokenRequestTo = (c: ChapterContent, id: string) =>
  variant(c, id).steps.find((s) => s.to === 'token-service')?.http?.request;
const form = (message: HttpMessage | undefined) =>
  new URLSearchParams((message?.body ?? '').replaceAll('\n', ''));

test('models names the keyless mechanism of each cloud and the variants of every stack', () => {
  for (const stack of ALL_STACKS) {
    const c = models.build(stack);
    const text = allText(c);
    if (stack.cloud === 'aws') {
      assert.ok(text.includes('AssumeRoleWithWebIdentity'));
      assert.ok(text.includes('SigV4'));
    }
    if (stack.cloud === 'gcp') assert.ok(text.includes('sts.googleapis.com'));
    if (stack.cloud === 'azure') {
      assert.ok(text.includes('client_assertion'));
      // Every Azure stack sends a service account token as an RFC 7523 client assertion.
      const urls = c.sources.map((s) => s.url);
      assert.ok(urls.includes('https://www.rfc-editor.org/rfc/rfc7523'), stack.idp);
      assert.ok(
        urls.includes(
          'https://kubernetes.io/docs/tasks/configure-pod-container/configure-service-account/',
        ),
        stack.idp,
      );
    }
    assert.equal(c.flow, `Keyless · ${CLOUDS[stack.cloud].mechanism}`);
    assert.deepEqual(
      c.variants.map((v) => v.id),
      ['main', 'per-user'],
    );
    assert.ok(
      c.callouts.some((n) => n.kind === 'today' && n.text.includes('SVID-based federation')),
    );
  }
});

test('models marks per-user calls by what the cloud and the IdP allow', () => {
  const chip = (stack: (typeof ALL_STACKS)[number]) =>
    variant(models.build(stack), 'per-user').steps[0]?.chips?.[0];
  const perUser = (stack: (typeof ALL_STACKS)[number]) => chip(stack)?.kind;
  assert.deepEqual(chip({ idp: 'okta', cloud: 'azure' }), {
    kind: 'unavailable',
    label: 'Per-user token · not available',
  });
  assert.deepEqual(chip({ idp: 'entra', cloud: 'azure' }), {
    kind: 'supported',
    label: 'Per-user token · supported with Entra ID',
  });
  for (const stack of ALL_STACKS) {
    const c = models.build(stack);
    const where = `${stack.idp}/${stack.cloud}`;
    assert.deepEqual(c.status[1], chip(stack), where);
    if (stack.cloud === 'gcp') {
      assert.deepEqual(
        chip(stack),
        { kind: 'confirm', label: 'Per-user token · confirm with Google' },
        where,
      );
    }
    if (stack.cloud === 'aws') {
      assert.deepEqual(
        chip(stack),
        { kind: 'supported', label: 'Per-user attribution · supported' },
        where,
      );
      assert.ok(JSON.stringify(variant(c, 'per-user')).includes('attribution'), where);
    }
    const unavailable = perUser(stack) === 'unavailable';
    assert.equal(unavailable, stack.cloud === 'azure' && stack.idp !== 'entra', where);
    assert.equal(c.banner !== undefined, unavailable, where);
  }
});

test("models shows each cloud's audience on the gateway's projected token", () => {
  const sa = (cloud: 'aws' | 'gcp' | 'azure') =>
    models.build({ idp: 'okta', cloud }).tokens.find((t) => t.id === 'gateway-sa');
  const aud = (cloud: 'aws' | 'azure') => sa(cloud)?.claims.find((cl) => cl.key === 'aud')?.value;
  assert.deepEqual(aud('aws'), ['sts.amazonaws.com']);
  assert.deepEqual(aud('azure'), ['api://AzureADTokenExchange']);
  for (const cloud of ['aws', 'azure'] as const) {
    assert.equal(sa(cloud)?.claims.find((cl) => cl.key === 'sub')?.value, GATEWAY_SA);
  }
  // The GKE metadata server requests the gateway's token itself, with an audience Google does not document.
  assert.equal(sa('gcp'), undefined);
});

test('models signs Bedrock calls with SigV4, and per user with a session named after Joe', () => {
  for (const stack of ALL_STACKS.filter((s) => s.cloud === 'aws')) {
    const c = models.build(stack);
    const sub = IDPS[stack.idp].joeSub;
    // On a miss of Joe's session cache, the AWS SDK signs AssumeRole with fresh IRSA credentials.
    const sourceKey = String(claim(c, 'source-creds', 'AccessKeyId'));
    assert.notEqual(sourceKey, claim(c, 'gateway-creds', 'AccessKeyId'));
    assert.equal(token(c, 'source-creds').derivedFrom, 'gateway-sa');
    assert.equal(token(c, 'joe-creds').derivedFrom, 'source-creds');
    for (const v of c.variants) {
      const call = v.steps.find((s) => s.to === 'model')?.http?.request;
      const key = claim(c, v.id === 'main' ? 'gateway-creds' : 'joe-creds', 'AccessKeyId');
      assert.equal(call?.start, 'POST /model/amazon.nova-pro-v1:0/converse HTTP/1.1');
      assert.equal(header(call, 'Host'), 'bedrock-runtime.us-east-1.amazonaws.com');
      assert.ok(
        header(call, 'Authorization')?.startsWith(
          `AWS4-HMAC-SHA256 Credential=${key}/20261204/us-east-1/bedrock/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-security-token, Signature=`,
        ),
        v.id,
      );
      assert.ok(header(call, 'X-Amz-Security-Token')?.endsWith(TRUNC));
    }

    const web = tokenRequestTo(c, 'main');
    assert.equal(header(web, 'Host'), 'sts.us-east-1.amazonaws.com');
    assert.equal(header(web, 'Authorization'), undefined);
    assert.deepEqual(
      [...form(web).keys()],
      ['Action', 'Version', 'RoleArn', 'RoleSessionName', 'WebIdentityToken'],
    );
    assert.equal(form(web).get('Action'), 'AssumeRoleWithWebIdentity');
    assert.equal(form(web).get('WebIdentityToken'), onWire(token(c, 'gateway-sa')));

    const assume = tokenRequestTo(c, 'per-user');
    assert.deepEqual(
      [...form(assume).keys()],
      [
        'Action',
        'Version',
        'RoleArn',
        'RoleSessionName',
        'Tags.member.1.Key',
        'Tags.member.1.Value',
      ],
    );
    assert.equal(form(assume).get('Action'), 'AssumeRole');
    assert.match(sub, /^[\w+=,.@-]{2,64}$/);
    assert.equal(form(assume).get('RoleSessionName'), sub);
    assert.equal(form(assume).get('Tags.member.1.Value'), sub);
    // The AWS SDK signs AssumeRole itself: Content-Length and X-Amz-User-Agent are set before signing.
    assert.ok(
      header(assume, 'Authorization')?.startsWith(
        `AWS4-HMAC-SHA256 Credential=${sourceKey}/20261204/us-east-1/sts/aws4_request, SignedHeaders=content-length;content-type;host;x-amz-date;x-amz-security-token;x-amz-user-agent, Signature=`,
      ),
    );
    assert.equal(
      header(assume, 'Content-Length'),
      String(new TextEncoder().encode((assume?.body ?? '').replaceAll('\n', '')).length),
    );
    assert.ok(header(assume, 'X-Amz-User-Agent')?.startsWith('aws-sdk-rust/1.7.0 ua/2.1 api/sts/'));
    assert.deepEqual(variant(c, 'per-user').steps.find((s) => s.to === 'token-service')?.inPlay, [
      'source-creds',
      'joe-creds',
    ]);
    assert.ok(String(claim(c, 'joe-creds', 'AssumedRoleUser')).endsWith(`/${sub}`));
    for (const v of c.variants) {
      const body = v.steps.find((s) => s.to === 'token-service')?.http?.response?.body ?? '';
      for (const field of ['SecretAccessKey', 'SessionToken']) {
        assert.match(body, new RegExp(`<${field}>[^<]*${TRUNC}</${field}>`), `${v.id} ${field}`);
      }
      assert.match(
        body,
        /<\/\w+Result>\n {2}<ResponseMetadata>\n {4}<RequestId>[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}<\/RequestId>\n {2}<\/ResponseMetadata>\n<\/\w+Response>$/,
        v.id,
      );
    }
    // STS names the IAM OIDC provider by its ARN: the issuer without https://.
    const webBody = variant(c, 'main').steps.find((s) => s.to === 'token-service')?.http?.response
      ?.body;
    const issuerHost = String(claim(c, 'gateway-sa', 'iss')).replace(/^https:\/\//, '');
    assert.ok(
      webBody?.includes(
        `<Provider>arn:aws:iam::111122223333:oidc-provider/${issuerHost}</Provider>`,
      ),
    );
  }
});

test('models sends token requests in the order the cloud SDKs and presets write them', () => {
  for (const stack of ALL_STACKS) {
    const c = models.build(stack);
    const si = joeSignIn(stack.idp);
    if (stack.cloud === 'azure') {
      const wi = tokenRequestTo(c, 'main');
      assert.equal(wi?.start, `POST /${ENTRA.tenant}/oauth2/v2.0/token HTTP/1.1`);
      assert.equal(header(wi, 'Host'), 'login.microsoftonline.com');
      assert.equal(
        wi?.body,
        formBody([
          ['client_assertion', onWire(token(c, 'gateway-sa'))],
          ['client_assertion_type', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'],
          ['client_id', String(claim(c, 'gateway-entra', 'appid'))],
          ['grant_type', 'client_credentials'],
          ['scope', 'https://cognitiveservices.azure.com/.default'],
        ]),
      );
      const obo = tokenRequestTo(c, 'per-user');
      if (stack.idp === 'entra') {
        assert.deepEqual(
          obo,
          entraOboRequest(si, 'https://cognitiveservices.azure.com/user_impersonation'),
        );
      } else {
        assert.equal(obo, undefined);
      }
    }
    if (stack.cloud === 'gcp') {
      const metadata = tokenRequestTo(c, 'main');
      assert.equal(
        metadata?.start,
        'GET /computeMetadata/v1/instance/service-accounts/default/token HTTP/1.1',
      );
      assert.equal(header(metadata, 'Host'), 'metadata.google.internal');
      assert.equal(header(metadata, 'Metadata-Flavor'), 'Google');
      const yaml = variant(c, 'per-user').yaml?.text ?? '';
      const audience = /audience: (\S+)/.exec(yaml)?.[1] ?? '';
      assert.match(
        audience,
        /^\/\/iam\.googleapis\.com\/projects\/\d+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/,
      );
      const sts = tokenRequestTo(c, 'per-user');
      assert.equal(header(sts, 'Host'), 'sts.googleapis.com');
      assert.equal(header(sts, 'Authorization'), undefined);
      assert.equal(
        sts?.body,
        formBody([
          ['grant_type', 'urn:ietf:params:oauth:grant-type:token-exchange'],
          ['subject_token', onWire(si.accessToken)],
          ['subject_token_type', 'urn:ietf:params:oauth:token-type:jwt'],
          ['requested_token_type', 'urn:ietf:params:oauth:token-type:access_token'],
          ['audience', audience],
          ['scope', 'https://www.googleapis.com/auth/cloud-platform'],
        ]),
      );
    }
  }
});

test('models masks Google access tokens and the Entra ID client secret', () => {
  for (const stack of ALL_STACKS.filter((s) => s.cloud === 'gcp')) {
    const http = models.build(stack).variants.flatMap((v) => v.steps.map((s) => s.http));
    const issued = http.flatMap((h) =>
      [...(h?.response?.body ?? '').matchAll(/"access_token":"([^"]*)"/g)].map((m) => m[1]),
    );
    const sent = http.flatMap((h) => header(h?.request, 'Authorization') ?? []);
    const google = [...issued, ...sent.map((v) => v.replace(/^Bearer /, ''))].filter((t) =>
      t?.startsWith('ya29.'),
    );
    // The gateway's token and Joe's, each issued once and sent to Vertex AI once.
    assert.equal(google.length, 4, stack.idp);
    for (const t of google) assert.ok(t?.endsWith(TRUNC), `${stack.idp} ${t}`);
  }
  const c = models.build({ idp: 'entra', cloud: 'azure' });
  assert.ok(form(tokenRequestTo(c, 'per-user')).get('client_secret')?.endsWith(TRUNC));
  // The limit is the preset's, not Entra ID's, which also accepts federated credentials.
  const obo = c.callouts.find((n) => n.text.includes('not keyless'))?.text ?? '';
  assert.ok(obo.startsWith('The entTokenExchange.entra preset authenticates'), obo);
  assert.ok(obo.includes('certificateKeyPairRef'), obo);
  // Entra ID signs v1.0 and v2.0 tokens with the same keys.
  assert.equal(token(c, 'gateway-entra').header?.kid, joeSignIn('entra').accessToken.header?.kid);
});

test('models calls Vertex AI and Azure OpenAI at the paths agentgateway builds', () => {
  const call = (cloud: 'gcp' | 'azure') =>
    variant(models.build({ idp: 'entra', cloud }), 'main').steps.find((s) => s.to === 'model')?.http
      ?.request;
  assert.equal(
    call('gcp')?.start,
    'POST /v1/projects/acme-ai-prod/locations/us-central1/publishers/google/models/gemini-2.5-pro:generateContent HTTP/1.1',
  );
  assert.equal(header(call('gcp'), 'Host'), 'us-central1-aiplatform.googleapis.com');
  assert.equal(call('azure')?.start, 'POST /openai/v1/chat/completions HTTP/1.1');
  assert.equal(header(call('azure'), 'Host'), 'acme-openai.openai.azure.com');
});

test('models keeps to 8 steps and 3 sentences a step, with one gatewayDoes sentence where the gateway acts', () => {
  for (const stack of ALL_STACKS) {
    const c = models.build(stack);
    for (const v of c.variants) {
      assert.ok(v.steps.length <= 8, `${v.id} has ${v.steps.length} steps`);
      for (const s of v.steps) {
        assert.ok(sentences(s.narration).length <= 3, s.narration);
        assert.equal(s.gatewayDoes !== undefined, s.from === 'gateway' || s.to === 'gateway');
        const text = (s.gatewayDoes ?? '').replace(/\b(?:e\.g|i\.e|etc)\./g, '');
        assert.ok(!/[.!?]\s+\S/.test(text), s.gatewayDoes);
      }
    }
  }
});

const overviewSlugs = [
  ...WHICH_FLOW_WHEN.flatMap((row) => row.chapters.map((ref) => ref.slug)),
  ...CAST_NODES.flatMap((node) => (node.chapter ? [node.chapter] : [])),
];

test('the overview links every chapter', () => {
  assert.equal(WHICH_FLOW_WHEN.length, 8);
  for (const { slug } of CHAPTERS) assert.ok(overviewSlugs.includes(slug), `${slug} is not linked`);
});

test('the overview links only chapters', () => {
  for (const slug of overviewSlugs) {
    assert.ok(
      CHAPTERS.some((c) => c.slug === slug),
      `${slug} is not a chapter`,
    );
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

test('the guide links Cross App Access where the IdP issues ID-JAGs, and marks it on Keycloak', () => {
  const row = WHICH_FLOW_WHEN.find((r) => r.use === 'Cross App Access');
  assert.ok(row);
  const expected: Record<Stack['idp'], string[]> = {
    okta: ['xaa'],
    ping: ['xaa'],
    keycloak: ['xaa (not available with Keycloak yet)'],
    // On Entra the chapter shows the on-behalf-of path, which the IdP-trust row links.
    entra: [],
  };
  for (const stack of ALL_STACKS) {
    assert.deepEqual(
      guideRefs(row, stack).map((ref) => (ref.note ? `${ref.slug} (${ref.note})` : ref.slug)),
      expected[stack.idp],
      `${stack.idp}/${stack.cloud}`,
    );
  }
});

test('every stack a guide variant shows for has that variant', () => {
  for (const row of WHICH_FLOW_WHEN) {
    for (const stack of ALL_STACKS) {
      for (const ref of guideRefs(row, stack)) {
        if (!ref.variant) continue;
        const def = CHAPTERS.find((c) => c.slug === ref.slug);
        assert.ok(def, `${ref.slug} is not a chapter`);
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
