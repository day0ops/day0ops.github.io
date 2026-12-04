import { CAST, IDPS } from '../stack.ts';
import type {
  Callout,
  ChapterContent,
  ChapterDef,
  PolicyCard,
  Source,
  Stack,
  StatusChip,
  Token,
} from '../types.ts';

const { T0 } = CAST;
const WIKI_AS = 'https://auth.wiki.example';
const WIKI_MCP = 'https://mcp.wiki.example/mcp';
const GATEWAY_HOST = 'gateway.acme.example';
const TRUNC = '…';
const MCP_PROTOCOL_VERSION = '2025-11-25';
const TENANT_ID = '0b7d3c1a-6e52-4a98-b1f4-2c9a8d5e7f03';
// Agent A's MCP session with the gateway on the wiki route, and the gateway's own with the wiki.
const SESSION_AGENT = `f3a8c1d7-2e94-4b60-${TRUNC}`;
const SESSION_UPSTREAM = `5b9e2f7a-c831-4d06-${TRUNC}`;

const STATUS: Record<Stack['idp'], StatusChip> = {
  okta: { kind: 'supported', label: 'Okta · supported' },
  ping: { kind: 'supported', label: 'PingFederate 13.1+ · supported' },
  keycloak: { kind: 'unavailable', label: 'Keycloak · ID-JAG not available' },
  entra: { kind: 'unavailable', label: 'Entra ID · ID-JAG not available' },
};

/**
 * The agentgateway Enterprise docs. docs.solo.io versions only LTS releases, so these links follow
 * latest, which was 2026.12.0 when this explorer was verified. Re-verify every link when latest
 * moves past 2026.12.0.
 */
const SOLO_DOCS_ROOT = 'https://docs.solo.io/agentgateway/kubernetes/latest';

/**
 * A page of the agentgateway Enterprise docs that this explorer is verified against.
 * @param page the page title.
 * @param path the path under the docs version, such as `documentation/mcp/auth/setup` or
 *   `reference/cel`, without slashes at either end.
 * @returns the source, labelled with the docs site's name.
 */
function soloDocs(page: string, path: string): Source {
  return {
    label: `Solo Enterprise for agentgateway docs: ${page}`,
    url: `${SOLO_DOCS_ROOT}/${path}/`,
  };
}

const SRC_DRAFT: Source = {
  label: 'IETF draft: Identity Assertion JWT Authorization Grant',
  url: 'https://datatracker.ietf.org/doc/draft-ietf-oauth-identity-assertion-authz-grant/',
};
const SRC_MCP: Source = {
  label: 'MCP extension: Enterprise-Managed Authorization',
  url: 'https://modelcontextprotocol.io/extensions/auth/enterprise-managed-authorization',
};
const SRC_RFC8693: Source = {
  label: 'RFC 8693: OAuth 2.0 Token Exchange',
  url: 'https://www.rfc-editor.org/rfc/rfc8693',
};
const SRC_RFC7523: Source = {
  label: 'RFC 7523: JWT Profile for OAuth 2.0 Authorization Grants',
  url: 'https://www.rfc-editor.org/rfc/rfc7523',
};
const SRC_DOCS_XAA = soloDocs(
  'Cross App Access (ID-JAG)',
  'documentation/security/backend-authn/token-exchange/cross-app-access',
);
const SRC_DOCS_ENTRA = soloDocs(
  'Microsoft Entra ID',
  'documentation/security/backend-authn/token-exchange/idps/entra',
);
const SRC_OKTA: Source = {
  label: 'Okta: Configure Cross App Access',
  url: 'https://help.okta.com/oie/en-us/content/topics/apps/apps-cross-app-access.htm',
};
const SRC_OKTA_XAA: Source = {
  label: 'Okta: Implement XAA token exchange for your requesting app',
  url: 'https://developer.okta.com/docs/guides/xaa-request-token-ex/openidconnect/main/',
};
const SRC_PING: Source = {
  label: 'PingFederate 13.1 release notes',
  url: 'https://docs.pingidentity.com/pingfederate/13.1/release_notes/pf_release_notes_131.html',
};
const SRC_KEYCLOAK: Source = {
  label: 'Keycloak: Identity Assertion JWT Authorization Grant',
  url: 'https://www.keycloak.org/securing-apps/identity-assertion-jwt-authorization-grant',
};
const SRC_MS_OBO: Source = {
  label: 'Microsoft: OAuth 2.0 on-behalf-of flow',
  url: 'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-on-behalf-of-flow',
};

const SOURCES: Source[] = [SRC_DRAFT, SRC_MCP, SRC_RFC8693, SRC_RFC7523, SRC_DOCS_XAA];
/** Each identity provider's own pages, shown only on its stack. */
const IDP_SOURCES: Partial<Record<Stack['idp'], Source[]>> = {
  okta: [SRC_OKTA, SRC_OKTA_XAA],
  ping: [SRC_PING],
  keycloak: [SRC_KEYCLOAK],
};
const ENTRA_SOURCES: Source[] = [SRC_MS_OBO, SRC_RFC7523, SRC_DOCS_ENTRA];

/** Splits `https://host/path` into host and path without percent-encoding placeholders. */
function splitUrl(url: string): { host: string; path: string } {
  const m = /^https:\/\/([^/]+)(\/.*)$/.exec(url);
  if (!m) throw new Error(`unexpected url ${url}`);
  return { host: m[1], path: m[2] };
}

const wire = (...lines: string[]) => lines.join('\n');

/**
 * A token endpoint form body as agentgateway sends it: one parameter per line in the order given,
 * encoded as application/x-www-form-urlencoded. `TRUNC` stays readable.
 */
function formBody(params: [string, string][]): string {
  const encode = (value: string) =>
    encodeURIComponent(value)
      .replace(/[!'()~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
      .replaceAll('%20', '+')
      .replaceAll(encodeURIComponent(TRUNC), TRUNC);
  return wire(...params.map(([key, value], i) => `${i ? '&' : ''}${key}=${encode(value)}`));
}

function policyCard(
  joeSub: string,
  expression: string,
  bindings: [string, string][],
  reason: string,
): PolicyCard {
  return {
    expression,
    bindings: [['jwt.sub', joeSub], ['source.spiffeId', CAST.agentA.spiffe], ...bindings],
    decision: 'allow',
    reason,
  };
}

function buildMain(stack: Stack): ChapterContent {
  const idp = IDPS[stack.idp];
  const { host, path } = splitUrl(idp.tokenEndpoint);
  const joe = idp.joeSub;

  const tokens: Token[] = [
    {
      id: 'id-token',
      name: "Joe's ID token",
      issuer: 'idp',
      issuerLabel: idp.name,
      type: 'id_token',
      format: 'jwt',
      header: { typ: 'JWT', alg: 'RS256' },
      claims: [
        { key: 'iss', value: idp.issuer },
        { key: 'sub', value: joe },
        { key: 'aud', value: 'acme-assist' },
        { key: 'auth_time', value: T0 - 120 },
        { key: 'amr', value: ['pwd', 'mfa'] },
        { key: 'iat', value: T0 },
        { key: 'exp', value: T0 + 3600 },
      ],
    },
    {
      id: 'id-jag',
      name: 'ID-JAG for the wiki',
      issuer: 'idp',
      issuerLabel: idp.name,
      type: 'id-jag',
      format: 'jwt',
      header: { typ: 'oauth-id-jag+jwt', alg: 'RS256' },
      derivedFrom: 'id-token',
      claims: [
        { key: 'iss', value: idp.issuer },
        { key: 'sub', value: joe },
        { key: 'aud', value: WIKI_AS },
        { key: 'client_id', value: 'agentgateway-at-wiki' },
        { key: 'resource', value: WIKI_MCP },
        { key: 'scope', value: 'runbooks.read' },
        { key: 'jti', value: '9f2c61e0-4b7a-4d3e-9a51-6c0e2f8d1b37' },
        { key: 'iat', value: T0 },
        { key: 'exp', value: T0 + 300 },
      ],
    },
    {
      id: 'wiki-token',
      name: 'Wiki access token',
      issuer: 'ext',
      issuerLabel: 'Wiki AS',
      type: 'access_token',
      format: 'jwt',
      header: { typ: 'at+jwt', alg: 'ES256' },
      derivedFrom: 'id-jag',
      claims: [
        { key: 'iss', value: WIKI_AS },
        { key: 'sub', value: 'joe.blogg@acme.example' },
        { key: 'aud', value: WIKI_MCP },
        { key: 'client_id', value: 'agentgateway-at-wiki' },
        { key: 'scope', value: 'runbooks.read' },
        { key: 'jti', value: 'c41d7e2a-8f03-4b6c-a9d5-1e7f20b3c864' },
        { key: 'iat', value: T0 },
        { key: 'exp', value: T0 + 3600 },
      ],
    },
  ];

  const toolCall = wire(
    '{"jsonrpc":"2.0","id":7,"method":"tools/call",',
    ' "params":{"name":"read_runbook","arguments":{"service":"checkout"}}}',
  );

  const yaml = wire(
    'apiVersion: enterpriseagentgateway.solo.io/v1alpha1',
    'kind: EnterpriseAgentgatewayPolicy',
    'metadata: {name: wiki-xaa, namespace: tools}',
    'spec:',
    '  targetRefs:',
    '  - {group: agentgateway.dev, kind: AgentgatewayBackend, name: wiki-mcp}',
    '  backend:',
    '    entCrossAppAccess:',
    '      identityProvider:',
    `        backendRef: {group: agentgateway.dev, kind: AgentgatewayBackend, name: ${stack.idp}}`,
    `        path: ${path}`,
    '        clientAuth: {clientId: acme-assist, method: ClientSecretBasic, secretRef: {name: idp-client}}',
    `      audience: ${WIKI_AS}`,
    `      resources: [${WIKI_MCP}]`,
    '      scopes: [runbooks.read]',
    '      resourceAuthorizationServer:',
    '        backendRef: {group: agentgateway.dev, kind: AgentgatewayBackend, name: wiki-as}',
    '        path: /token',
    '        clientAuth: {clientId: agentgateway-at-wiki, method: ClientSecretPost, secretRef: {name: wiki-client}}',
    '',
  );

  const okta = stack.idp === 'okta';
  const orgServer = okta
    ? ` Okta's guide sends this exchange to the Okta org authorization server, ${idp.issuer}, so confirm with Okta which authorization server's ID token it accepts for your app.`
    : '';
  const exchangeChips: StatusChip[] = okta
    ? [{ kind: 'confirm', label: 'ID token issuer · confirm' }]
    : [];
  const callouts: Callout[] = [
    {
      kind: 'today',
      text: "Joe's ID token does leave the client in this flow. It is the subject token of leg 1: Agent A presents it to the gateway, and the gateway presents it to the identity provider. Diagrams that keep the ID token inside the client do not apply here.",
    },
    {
      kind: 'prereq',
      text: `Your identity provider and the wiki's authorization server must both support ID-JAG, the wiki's authorization server must trust ${idp.name}, and the gateway needs a client registration at each of them. ${idp.name} rejects the exchange unless the ID token's aud is the requesting client.${orgServer}`,
    },
    {
      kind: 'prereq',
      text: "Set preserveToken: true on the route's jwtAuthentication policy. Without it the gateway removes Joe's ID token once it has validated it, and leg 1 has no subject token left to send.",
    },
    {
      kind: 'note',
      text: 'The gateway treats the ID-JAG as opaque and caches only the final access token. Scopes are a ceiling set when the ID-JAG is issued. They are not re-checked on every tool call.',
    },
    {
      kind: 'note',
      text: 'agentgateway Enterprise can also start from a SAML 2.0 assertion instead of an OIDC ID token, by setting subjectToken.tokenType to Saml2. The gateway first trades the assertion for a refresh token, using bootstrapScopes, and that token becomes the subject of leg 1.',
    },
  ];
  if (stack.idp === 'ping') {
    callouts.push({
      kind: 'note',
      text: 'PingFederate 13.1 issues ID-JAGs through token exchange and accepts them through the JWT bearer grant, according to its release notes.',
    });
  }
  if (stack.idp === 'keycloak') {
    callouts.push({
      kind: 'note',
      text: 'Keycloak does not issue ID-JAGs in a released version; 26.7 and later can accept them behind the experimental identity-assertion-jwt feature.',
    });
  }

  return {
    flow: 'Cross App Access (ID-JAG)',
    whenToUse:
      'The SaaS has its own authorization server, and both your identity provider and that server support ID-JAG. Joe sees no consent screen, and an admin governs and revokes access in one place.',
    status: [STATUS[stack.idp]],
    ...(stack.idp === 'keycloak'
      ? {
          banner:
            'No released Keycloak issues ID-JAGs, so Cross App Access is not available with Keycloak yet. The steps show the flow as it would run once Keycloak issues them. Today, for a SaaS with its own authorization server, use Connect Jira, chapter 2: Joe approves the SaaS when he connects it, and agentgateway keeps the SaaS token.',
        }
      : {}),
    lanes: [
      { id: 'agent-a', label: 'Agent A', sub: 'triage agent', issuer: 'wl' },
      { id: 'gateway', label: 'agentgateway', sub: 'MCP route' },
      { id: 'idp', label: idp.name, sub: 'token endpoint', issuer: 'idp' },
      { id: 'wiki-as', label: 'Wiki AS', sub: 'authorization server', issuer: 'ext' },
      { id: 'wiki-mcp', label: 'Wiki MCP', sub: 'SaaS', issuer: 'ext' },
    ],
    tokens,
    variants: [
      {
        id: 'main',
        label: 'Cross App Access',
        steps: [
          {
            from: 'agent-a',
            to: 'gateway',
            kind: 'request',
            title: 'Agent A asks for the runbook',
            narration:
              "Agent A calls read_runbook on the wiki's MCP server through agentgateway, carrying Joe's ID token. In this flow the ID token leaves the client: it is the proof of Joe's sign-in that the identity provider will trade for an ID-JAG.",
            gatewayDoes:
              'Accepts the call on the MCP route and reads the ID token from the Authorization header.',
            http: {
              request: {
                start: 'POST /mcp/wiki HTTP/1.1',
                headers: [
                  ['Host', GATEWAY_HOST],
                  ['Authorization', `Bearer eyJ0eXAiOiJKV1QiLCJhbGci${TRUNC}`],
                  ['Content-Type', 'application/json'],
                  ['Accept', 'application/json, text/event-stream'],
                  ['Mcp-Session-Id', SESSION_AGENT],
                  ['MCP-Protocol-Version', MCP_PROTOCOL_VERSION],
                ],
                body: toolCall,
              },
            },
            inspect: { token: 'id-token' },
            inPlay: ['id-token'],
          },
          {
            from: 'gateway',
            to: 'gateway',
            kind: 'internal',
            title: 'The gateway checks Joe, the agent and the tool',
            narration: `agentgateway validates the ID token against ${idp.name}'s published keys and evaluates one policy across all three identities. If Agent A were not allowed to read runbooks for Joe, the call would stop here with a JSON-RPC unknown resource error (HTTP 400) and would not be forwarded, so it would start no exchange with ${idp.name}. Joe's ID token may already have been exchanged once, when the gateway opened its MCP session with the wiki.`,
            gatewayDoes:
              "Runs jwtAuthentication, then the backend.mcp.authorization rule in CEL over the user, the agent's SPIFFE ID and the MCP tool.",
            inspect: {
              policy: policyCard(
                joe,
                `jwt.sub == "${joe}" && source.spiffeId == "${CAST.agentA.spiffe}" && mcp.tool.name == "read_runbook"`,
                [['mcp.tool.name', 'read_runbook']],
                'Joe, Agent A and the tool all match, so the call may continue.',
              ),
            },
            inPlay: ['id-token'],
          },
          {
            from: 'gateway',
            to: 'idp',
            kind: 'request',
            title: `The gateway asks ${idp.name} for an ID-JAG`,
            chips: exchangeChips,
            narration: `agentgateway trades Joe's ID token for an Identity Assertion JWT Authorization Grant aimed at the wiki's authorization server (RFC 8693 token exchange). ${idp.name} checks its own policy: may this app reach the wiki for Joe? There is no consent screen. The admin decided ahead of time and can revoke it in one place.`,
            gatewayDoes: `Authenticates as the client the ID token was issued to and sends the ID token as subject_token to ${idp.name}, with no actor token, treating the returned ID-JAG as opaque.`,
            http: {
              request: {
                start: `POST ${path} HTTP/1.1`,
                headers: [
                  ['Host', host],
                  ['Content-Type', 'application/x-www-form-urlencoded'],
                  ['Accept', 'application/json'],
                  ['Authorization', `Basic YWNtZS1hc3Npc3Q6${TRUNC}`],
                ],
                body: formBody([
                  ['grant_type', 'urn:ietf:params:oauth:grant-type:token-exchange'],
                  ['subject_token', `eyJ0eXAiOiJKV1QiLCJhbGci${TRUNC}`],
                  ['subject_token_type', 'urn:ietf:params:oauth:token-type:id_token'],
                  ['requested_token_type', 'urn:ietf:params:oauth:token-type:id-jag'],
                  ['audience', WIKI_AS],
                  ['scope', 'runbooks.read'],
                  ['resource', WIKI_MCP],
                ]),
              },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'application/json']],
                body: wire(
                  '{',
                  `  "access_token": "eyJ0eXAiOiJvYXV0aC1pZC1qYWcrand0${TRUNC}",`,
                  '  "issued_token_type": "urn:ietf:params:oauth:token-type:id-jag",',
                  '  "token_type": "N_A",',
                  '  "expires_in": 300',
                  '}',
                ),
              },
            },
            inspect: { token: 'id-jag' },
            inPlay: ['id-token', 'id-jag'],
            yamlLines: [9, 15],
          },
          {
            from: 'gateway',
            to: 'wiki-as',
            kind: 'request',
            title: 'The wiki turns the ID-JAG into an access token',
            narration:
              "agentgateway presents the ID-JAG with the JWT bearer grant (RFC 7523). The wiki's authorization server trusts the identity provider, checks the ID-JAG was minted for it, and issues an ordinary access token. Joe never sees the wiki's login page. The wiki still decides what the token can do.",
            gatewayDoes:
              'Authenticates with a second client registration, at the wiki authorization server, and sends no resource or audience, because the ID-JAG already binds them.',
            http: {
              request: {
                start: 'POST /token HTTP/1.1',
                headers: [
                  ['Host', 'auth.wiki.example'],
                  ['Content-Type', 'application/x-www-form-urlencoded'],
                  ['Accept', 'application/json'],
                ],
                body: formBody([
                  ['grant_type', 'urn:ietf:params:oauth:grant-type:jwt-bearer'],
                  ['assertion', `eyJ0eXAiOiJvYXV0aC1pZC1qYWcrand0${TRUNC}`],
                  ['scope', 'runbooks.read'],
                  ['client_id', 'agentgateway-at-wiki'],
                  ['client_secret', `Lm5tB9wQ3xKr7VzD${TRUNC}`],
                ]),
              },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'application/json']],
                body: wire(
                  '{',
                  `  "access_token": "eyJ0eXAiOiJhdCtqd3QiLCJhbGci${TRUNC}",`,
                  '  "token_type": "Bearer",',
                  '  "expires_in": 3600,',
                  '  "scope": "runbooks.read"',
                  '}',
                ),
              },
            },
            inspect: { token: 'wiki-token' },
            inPlay: ['id-jag', 'wiki-token'],
            yamlLines: [16, 19],
          },
          {
            from: 'gateway',
            to: 'wiki-mcp',
            kind: 'request',
            title: 'The wiki MCP server sees Joe, narrowly',
            narration:
              "agentgateway replaces Joe's ID token with the wiki access token and forwards the call on its own MCP session with the wiki. The wiki sees Joe as the user, with read access to runbooks and nothing else. Only this final token is cached, until it or Joe's ID token expires, so the next call skips both exchanges.",
            gatewayDoes:
              'Replaces the Authorization header with the wiki access token and forwards the call on its own session with the wiki MCP server.',
            http: {
              request: {
                start: 'POST /mcp HTTP/1.1',
                headers: [
                  ['Host', 'mcp.wiki.example'],
                  ['Authorization', `Bearer eyJ0eXAiOiJhdCtqd3QiLCJhbGci${TRUNC}`],
                  ['Content-Type', 'application/json'],
                  ['Accept', 'text/event-stream, application/json'],
                  ['Mcp-Session-Id', SESSION_UPSTREAM],
                  ['MCP-Protocol-Version', MCP_PROTOCOL_VERSION],
                  ['Mcp-Method', 'tools/call'],
                  ['Mcp-Name', 'read_runbook'],
                ],
                body: toolCall,
              },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'application/json']],
                body: wire(
                  '{"jsonrpc":"2.0","id":7,"result":{"content":[{"type":"text",',
                  `  "text":"Checkout latency runbook: 1. Check p99 on the payments call${TRUNC}"}]}}`,
                ),
              },
            },
            inspect: { token: 'wiki-token' },
            inPlay: ['wiki-token'],
          },
        ],
      },
    ],
    callouts,
    yaml: { title: 'EnterpriseAgentgatewayPolicy: entCrossAppAccess', text: yaml },
    sources: [...SOURCES, ...(IDP_SOURCES[stack.idp] ?? [])],
  };
}

function buildEntra(): ChapterContent {
  const idp = {
    ...IDPS.entra,
    issuer: IDPS.entra.issuer.replace('{tenant}', TENANT_ID),
    tokenEndpoint: IDPS.entra.tokenEndpoint.replace('{tenant}', TENANT_ID),
  };
  const { host, path } = splitUrl(idp.tokenEndpoint);
  const joe = idp.joeSub;
  const gatewayAppId = '5c1e7a90-2b4d-4f6a-8e13-9d0c7b3a2e41';
  const entraBackend = 'entra';

  const tokens: Token[] = [
    {
      id: 'joe-access',
      name: "Joe's access token",
      issuer: 'idp',
      issuerLabel: idp.name,
      type: 'access_token',
      format: 'jwt',
      header: { typ: 'JWT', alg: 'RS256' },
      claims: [
        { key: 'iss', value: idp.issuer },
        { key: 'sub', value: joe },
        { key: 'aud', value: gatewayAppId },
        { key: 'scp', value: 'access_as_user' },
        { key: 'tid', value: TENANT_ID },
        { key: 'iat', value: T0 },
        { key: 'exp', value: T0 + 3600 },
      ],
    },
    {
      id: 'graph-token',
      name: 'Microsoft Graph access token',
      issuer: 'idp',
      issuerLabel: idp.name,
      type: 'access_token',
      format: 'jwt',
      header: { typ: 'JWT', alg: 'RS256', nonce: 'illustrative-nonce' },
      derivedFrom: 'joe-access',
      claims: [
        { key: 'iss', value: `https://sts.windows.net/${TENANT_ID}/` },
        { key: 'sub', value: 'Qz7mJoeBloggGraphPairwiseSubject0000000000' },
        { key: 'oid', value: 'e8a41b6d-3c07-4f95-8d2a-5b1c9e7f0a36' },
        { key: 'aud', value: 'https://graph.microsoft.com' },
        { key: 'scp', value: 'Sites.Read.All' },
        { key: 'tid', value: TENANT_ID },
        { key: 'iat', value: T0 },
        { key: 'exp', value: T0 + 3599 },
      ],
    },
  ];

  const yaml = wire(
    'apiVersion: enterpriseagentgateway.solo.io/v1alpha1',
    'kind: EnterpriseAgentgatewayPolicy',
    'metadata: {name: graph-obo, namespace: tools}',
    'spec:',
    '  targetRefs:',
    '  - {group: agentgateway.dev, kind: AgentgatewayBackend, name: graph}',
    '  backend:',
    '    entTokenExchange:',
    '      entra:',
    `        backendRef: {group: agentgateway.dev, kind: AgentgatewayBackend, name: ${entraBackend}}`,
    `        tenantId: ${TENANT_ID}`,
    '        clientAuth:',
    `          clientId: ${gatewayAppId}`,
    '          clientSecretRef: {name: entra-client}',
    '        scopes: [https://graph.microsoft.com/.default]',
    '',
  );

  return {
    flow: 'Entra OBO → Graph',
    whenToUse:
      "The resource trusts Entra ID directly, as Microsoft Graph does. Entra exchanges Joe's token for one that Graph accepts, so no ID-JAG is needed.",
    status: [STATUS.entra],
    banner:
      'Entra ID does not issue ID-JAGs, so Cross App Access is not available with Entra ID. This chapter shows the Entra path instead: an on-behalf-of exchange for Microsoft Graph. Joe sees no consent screen at call time, as long as an admin has granted consent ahead of time.',
    lanes: [
      { id: 'agent-a', label: 'Agent A', sub: 'triage agent', issuer: 'wl' },
      { id: 'gateway', label: 'agentgateway', sub: 'Graph route' },
      { id: 'idp', label: idp.name, sub: 'token endpoint', issuer: 'idp' },
      { id: 'graph', label: 'Microsoft Graph', sub: 'SharePoint runbook', issuer: 'ext' },
    ],
    tokens,
    variants: [
      {
        id: 'obo',
        label: 'Entra OBO',
        steps: [
          {
            from: 'agent-a',
            to: 'gateway',
            kind: 'request',
            title: 'Agent A asks for the runbook',
            narration:
              "Agent A reads the checkout runbook from SharePoint through agentgateway, carrying Joe's access token. The token was issued to the gateway's own app registration, because Entra's on-behalf-of flow only accepts a token meant for the service doing the exchange.",
            gatewayDoes:
              'Accepts the call on the Graph route and reads the token from the Authorization header.',
            http: {
              request: {
                start:
                  'GET /graph/v1.0/sites/{site-id}/drive/root:/runbooks/checkout.md:/content HTTP/1.1',
                headers: [
                  ['Host', GATEWAY_HOST],
                  ['Authorization', `Bearer eyJ0eXAiOiJKV1QiLCJhbGci${TRUNC}`],
                ],
              },
            },
            inspect: { token: 'joe-access' },
            inPlay: ['joe-access'],
          },
          {
            from: 'gateway',
            to: 'gateway',
            kind: 'internal',
            title: 'The gateway checks Joe and the agent',
            narration: `Before any token leaves the building, agentgateway validates the access token against ${idp.name}'s published keys and checks that Agent A may act for Joe. If it may not, the call stops here with a 403 and nothing reaches ${idp.name}.`,
            gatewayDoes:
              "Runs jwtAuthentication, then CEL authorization over the user and the agent's SPIFFE ID.",
            inspect: {
              policy: policyCard(
                joe,
                `jwt.sub == "${joe}" && source.spiffeId == "${CAST.agentA.spiffe}"`,
                [],
                'Joe and Agent A both match, so the call may continue.',
              ),
            },
            inPlay: ['joe-access'],
          },
          {
            from: 'gateway',
            to: 'idp',
            kind: 'request',
            title: `The gateway asks ${idp.name} for a Graph token`,
            narration: `agentgateway sends Joe's access token to ${idp.name} with the JWT bearer grant and asks for an on-behalf-of token for Microsoft Graph. ${idp.name} issues a Graph token for Joe, limited to the permissions that were consented ahead of time.`,
            gatewayDoes:
              "Authenticates as the gateway's app registration and sends Joe's token as the assertion with requested_token_use set to on_behalf_of.",
            http: {
              request: {
                start: `POST ${path} HTTP/1.1`,
                headers: [
                  ['Host', host],
                  ['Content-Type', 'application/x-www-form-urlencoded'],
                  ['Accept', 'application/json'],
                ],
                body: formBody([
                  ['grant_type', 'urn:ietf:params:oauth:grant-type:jwt-bearer'],
                  ['assertion', `eyJ0eXAiOiJKV1QiLCJhbGci${TRUNC}`],
                  ['scope', 'https://graph.microsoft.com/.default'],
                  ['requested_token_use', 'on_behalf_of'],
                  ['client_id', gatewayAppId],
                  ['client_secret', `Qv8nK2xR5mLt9WcB${TRUNC}`],
                ]),
              },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'application/json']],
                body: wire(
                  '{',
                  '  "token_type": "Bearer",',
                  '  "expires_in": 3599,',
                  `  "access_token": "eyJ0eXAiOiJKV1QiLCJub25jZSI6${TRUNC}"`,
                  '}',
                ),
              },
            },
            inspect: { token: 'graph-token' },
            inPlay: ['joe-access', 'graph-token'],
            yamlLines: [8, 15],
          },
          {
            from: 'gateway',
            to: 'graph',
            kind: 'request',
            title: 'Graph sees Joe, not the gateway',
            narration:
              "agentgateway replaces Joe's access token with the Graph token and forwards the call. Graph evaluates the request as Joe, so he can read only what he already has access to in SharePoint.",
            gatewayDoes:
              'Replaces the Authorization header with the Graph token and forwards the call.',
            http: {
              request: {
                start:
                  'GET /v1.0/sites/{site-id}/drive/root:/runbooks/checkout.md:/content HTTP/1.1',
                headers: [
                  ['Host', 'graph.microsoft.com'],
                  ['Authorization', `Bearer eyJ0eXAiOiJKV1QiLCJub25jZSI6${TRUNC}`],
                ],
              },
              response: {
                start: 'HTTP/1.1 302 Found',
                headers: [
                  ['Location', `https://acme.sharepoint.com/_layouts/15/download.aspx${TRUNC}`],
                ],
              },
            },
            inspect: { token: 'graph-token' },
            inPlay: ['graph-token'],
          },
        ],
      },
    ],
    callouts: [
      {
        kind: 'today',
        text: "Joe's access token leaves the client in this flow. It is the assertion of the exchange: Agent A presents it to the gateway, and the gateway presents it to Entra ID.",
      },
      {
        kind: 'prereq',
        text: "The gateway's app registration needs delegated Microsoft Graph permissions that an admin has consented to for Joe's tenant. With the .default scope the Graph token carries the permissions already consented.",
      },
      {
        kind: 'prereq',
        text: "Set preserveToken: true on the route's jwtAuthentication policy. Without it the gateway removes Joe's access token once it has validated it, and has no assertion left to exchange.",
      },
      {
        kind: 'note',
        text: 'Only Microsoft Graph validates the Graph token, and its contents are shown for illustration. Callers must not rely on them, because Microsoft can change the token format without notice.',
      },
      {
        kind: 'note',
        text: 'Entra ID does not issue ID-JAGs, so it cannot start the Cross App Access flow used with the other identity providers. Confirm with Microsoft whether that has changed for your tenant.',
      },
    ],
    yaml: { title: 'EnterpriseAgentgatewayPolicy: entTokenExchange.entra', text: yaml },
    sources: ENTRA_SOURCES,
  };
}

/** Chapter 6: Cross App Access (ID-JAG), with an Entra OBO to Microsoft Graph swap. */
export const xaa: ChapterDef = {
  slug: 'xaa',
  n: 6,
  title: 'Read runbook',
  build: (stack) => (stack.idp === 'entra' ? buildEntra() : buildMain(stack)),
};
