import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signIn } from '../../src/explorer/chapters/00-sign-in.ts';
import { spiffe } from '../../src/explorer/chapters/01-spiffe.ts';
import { CHAPTERS } from '../../src/explorer/chapters/index.ts';
import { xaa } from '../../src/explorer/chapters/06-xaa.ts';
import {
  MCP_PROTOCOL_VERSION,
  PRM_PROTOCOL_VERSION,
  basicAuth,
  onWire,
} from '../../src/explorer/chapters/common.ts';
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
