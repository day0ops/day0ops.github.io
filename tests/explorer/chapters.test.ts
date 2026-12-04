import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHAPTERS } from '../../src/explorer/chapters/index.ts';
import { xaa } from '../../src/explorer/chapters/06-xaa.ts';
import { basicAuth, onWire } from '../../src/explorer/chapters/common.ts';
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
import type { ChapterContent, Stack } from '../../src/explorer/types.ts';

const allText = (c: ChapterContent) => JSON.stringify(c);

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

test('chapters are ordered by n', () => {
  const ns = CHAPTERS.map((c) => c.n);
  assert.deepEqual(
    ns,
    [...ns].sort((a, b) => a - b),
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
