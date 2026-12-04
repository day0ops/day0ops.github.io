import { ENTRA, IDPS } from '../stack.ts';
import type {
  Callout,
  ChapterContent,
  ChapterDef,
  Claim,
  HttpMessage,
  IdpId,
  Source,
  Stack,
  Step,
  Token,
} from '../types.ts';
import {
  GATEWAY_HOST,
  MCP_PROTOCOL_VERSION,
  TRUNC,
  initialize,
  lineRange,
  onWire,
  soloDocs,
  sortedQuery,
  splitUrl,
  tokenRequest,
  wire,
} from './common.ts';
import { SRC_MS_CLAIMS } from './jira.ts';
import { joeSignIn } from './joe.ts';
import type { JoeSignIn } from './joe.ts';
import { SRC_RFC8693 } from './sts.ts';

/** The URL Acme's users open the agentgateway Enterprise UI on. Its backend proxies the connectors API. */
const UI = 'https://agentgateway-ui.acme.example';
const UI_HOST = new URL(UI).host;
/** Stands for the identity service's token exchange endpoint inside the cluster. */
const IDENTITY = { host: 'identity.internal.acme.example', path: '/token' };
const GRANT_URL = `${UI}/connectors?audience=${TRUNC}`;
const STATUS_URL = `${UI}/api/connectors/v1/status?audience=${TRUNC}`;
const CALLBACK = `${UI}/api/connectors/v1/callback`;
const MCP_PATH = '/mcp/github';
const SESSION = `5b8e2d71-4c09-4a6f-${TRUNC}`;
const SESSION_NEW = `c3a9f046-7e12-4d5b-${TRUNC}`;
const SESSION_UPSTREAM = `9e4b7c2a-1f63-4d08-${TRUNC}`;
const PREAMBLE = `This server is a gateway to a set of mcp servers. ${TRUNC}`;

/** Acme's GitHub OAuth app and the token GitHub issues Joe through it. */
const GITHUB = {
  clientId: 'Ov23liR8kX2vQm7LtN4c',
  secret: `3f9c7a1e5b2d8046c1e7${TRUNC}`,
  bearer: `gho_Xk7Lm2QvR9tN4cW8${TRUNC}`,
  code: '7b2e9f4a1c6d3e8b0a5f',
  scopes: ['repo'],
};

/** One authorization of Joe's GitHub grant at the identity service. */
const AUTH = {
  state: `Hq3vT8kLx2Wn5RbY${TRUNC}`,
  challenge: `Jd5Rk8Lq2Wv7Xm3Nt9Bc${TRUNC}`,
  verifier: `kP9xR2mW7vL4tQ8nB3cY${TRUNC}`,
  cookie: '__Host-agw_connector_flow_Q2xv8RkT4mWn7LbZ',
  grantId: '0193f2a4-7c1e-7b5d-9a3f-2e6c8b1d4f07',
};

const PR_CALL = wire(
  '{"jsonrpc":"2.0","id":2,"method":"tools/call",',
  ' "params":{"name":"create_pull_request","arguments":{"owner":"acme","repo":"checkout",',
  '  "title":"Fix checkout p99 latency","head":"fix/checkout-latency","base":"main"}}}',
);
const COMMENT_CALL = wire(
  '{"jsonrpc":"2.0","id":3,"method":"tools/call",',
  ' "params":{"name":"add_issue_comment","arguments":{"owner":"acme","repo":"checkout",',
  '  "issue_number":482,"body":"p99 is back under 400 ms in staging."}}}',
);

/** How Joe signs in to the UI at each identity provider: its client, and the claims that differ. */
const UI_SIGN_IN: Record<IdpId, { client: string; claims: Record<string, unknown> }> = {
  okta: {
    client: 'agentgateway-ui',
    claims: { scp: ['openid', 'profile', 'email'], jti: 'AT.Qp8wE3rT6yU1iO4pA7sD0fG2hJ5kL9' },
  },
  // A token for the UI's own app: Entra ID gives Joe a pairwise sub there, but the same oid.
  entra: {
    client: ENTRA.uiApp,
    claims: {
      aud: ENTRA.uiApp,
      sub: 'Kd2UiJoeBloggPairwiseSubjectId0000000000000',
      scp: 'access_as_user',
    },
  },
  keycloak: {
    client: 'agentgateway-ui',
    claims: { scope: 'openid email profile', jti: '7e2b9d41-5c8a-4f36-b1e0-9a4d6c3f8b25' },
  },
  ping: {
    client: 'agentgateway-ui',
    claims: { scope: ['openid', 'profile', 'email'], jti: 'Lw4zR8nQ1vXc6tYb3mKs9d' },
  },
};

const CLIENT_CLAIMS = new Set(['azp', 'cid', 'client_id']);

/** Joe's access token from his sign-in to the UI, from the same issuer as his token in Acme Assist. */
function uiToken(idp: IdpId, si: JoeSignIn): Token {
  const ui = UI_SIGN_IN[idp];
  return {
    ...si.accessToken,
    id: 'joe-ui',
    name: "Joe's UI access token",
    claims: si.accessToken.claims.map((c): Claim => {
      if (CLIENT_CLAIMS.has(c.key)) return { ...c, value: ui.client };
      return c.key in ui.claims ? { ...c, value: ui.claims[c.key] } : c;
    }),
  };
}

const GITHUB_TOKEN: Token = {
  id: 'github-token',
  name: "Joe's GitHub token",
  issuer: 'ext',
  issuerLabel: 'GitHub',
  type: 'access_token',
  format: 'opaque',
  claims: [{ key: 'scope', value: GITHUB.scopes.join(' ') }],
  note: 'Opaque, and stored encrypted by the identity service. Outside agentgateway, only GitHub sees it.',
};

const SOURCES: Source[] = [
  SRC_RFC8693,
  {
    label: 'RFC 7636: Proof Key for Code Exchange by OAuth Public Clients',
    url: 'https://www.rfc-editor.org/rfc/rfc7636',
  },
  {
    label: 'MCP specification 2025-11-25: Elicitation',
    url: 'https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation',
  },
  {
    label: 'MCP specification 2026-07-28: Elicitation',
    url: 'https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation',
  },
  {
    label: 'MCP specification 2026-07-28: Multi Round-Trip Requests',
    url: 'https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr',
  },
  soloDocs('About connectors', 'documentation/mcp/connectors/about'),
  soloDocs('Add a connector to a backend', 'documentation/mcp/connectors/configure'),
  soloDocs('Authorize and use connectors', 'documentation/mcp/connectors/use'),
  soloDocs('About the identity service', 'documentation/install/identity-service/about'),
  soloDocs('Set up the identity service', 'documentation/install/identity-service/setup'),
  soloDocs('Operate the identity service', 'documentation/install/identity-service/operate'),
  {
    label: 'GitHub Docs: Authorizing OAuth apps',
    url: 'https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps',
  },
  { label: 'GitHub: GitHub MCP Server', url: 'https://github.com/github/github-mcp-server' },
];

/** Splits a form body written like a query string into one parameter per line, as panels show it. */
const formLines = (query: string): string =>
  wire(...query.split('&').map((pair, i) => (i ? `&${pair}` : pair)));

/** The identity service's challenge for a subject with no usable grant for the target. */
function challenge(status: 'unauthorized' | 'revoked'): HttpMessage {
  return {
    start: 'HTTP/1.1 400 Bad Request',
    headers: [
      ['Cache-Control', 'no-store'],
      ['Content-Type', 'application/json'],
    ],
    body: wire(
      '{',
      '  "error": "solo_connector_authorization_required",',
      '  "error_description": "the subject has no usable grant for this audience",',
      '  "solo_connector": {',
      `    "audience": "${TRUNC}",`,
      '    "display_name": "GitHub",',
      `    "grant_url": "${GRANT_URL}",`,
      `    "status_url": "${STATUS_URL}",`,
      `    "status": "${status}"`,
      '  }',
      '}',
    ),
  };
}

/** The initialize result when the github target needs authorization. */
function sessionWithoutGithub(session: string): HttpMessage {
  const instructions = `${PREAMBLE}\\n\\nGitHub requires authorization: ${GRANT_URL}`;
  return {
    start: 'HTTP/1.1 200 OK',
    headers: [
      ['Content-Type', 'text/event-stream'],
      ['Mcp-Session-Id', session],
    ],
    body: wire(
      'event: message',
      `data: {"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"${MCP_PROTOCOL_VERSION}","capabilities":{${TRUNC}},"serverInfo":{${TRUNC}},"instructions":"${instructions}"}}`,
    ),
  };
}

/**
 * The gateway's answer to a call to GitHub while Joe has no usable grant, for a client on MCP
 * 2025-11-25 that declared elicitation.url: error -32042 with a URL-mode elicitation.
 */
function elicitationRequired(id: number, elicitationId: string): HttpMessage {
  return {
    start: 'HTTP/1.1 200 OK',
    headers: [['Content-Type', 'text/event-stream']],
    body: wire(
      'event: message',
      `data: {"jsonrpc":"2.0","id":${id},"error":{"code":-32042,"message":"Authorize GitHub to continue","data":{"elicitations":[{"mode":"url","message":"Authorize GitHub to continue","url":"${GRANT_URL}","elicitationId":"${elicitationId}"}]}}}`,
    ),
  };
}

function connectorsYaml(stack: Stack, si: JoeSignIn): string {
  const entra = stack.idp === 'entra';
  const audiences = entra ? [si.audience, ENTRA.uiApp] : [si.audience];
  return wire(
    '# Helm values of agentgateway Enterprise',
    'identity:',
    '  enabled: true',
    'ui:',
    '  enabled: true',
    '  oidc:',
    `    issuer: ${si.issuer}`,
    `    clientId: ${UI_SIGN_IN[stack.idp].client}`,
    '  features:',
    '    connectors: true',
    '---',
    'apiVersion: enterpriseagentgateway.solo.io/v1alpha1',
    'kind: EnterpriseIdentityConfig',
    'metadata: {name: default, namespace: agentgateway-system}',
    'spec:',
    '  database:',
    '    postgres:',
    '      secretRef: {name: enterprise-agentgateway-identity-db, key: url}',
    '  crypto:',
    '    kek:',
    '      secretRef: {name: enterprise-agentgateway-identity-kek}',
    '  trust:',
    '    issuers:',
    `    - issuer: ${si.issuer}`,
    '      jwks:',
    '        remote:',
    `          url: ${si.jwksUrl}`,
    `      audiences: [${audiences.join(', ')}]`,
    ...(entra ? ['      subjectClaim: oid'] : []),
    '    admins:',
    `    - issuer: ${si.issuer}`,
    '      claim: groups',
    `      values: [${entra ? ENTRA.adminsGroup : 'agentgateway-admins'}]`,
    '  connectors:',
    `    publicBaseUrl: ${UI}/api`,
    '    ui:',
    `      baseUrl: ${UI}/connectors`,
    '---',
    'apiVersion: enterpriseagentgateway.solo.io/v1alpha1',
    'kind: EnterpriseAgentgatewayBackend',
    'metadata: {name: github-mcp, namespace: tools}',
    'spec:',
    '  entMcp:',
    '    targets:',
    '    - name: github',
    '      static:',
    '        host: api.githubcopilot.com',
    '        port: 443',
    '        path: /mcp/',
    '        policies:',
    '          tls:',
    '            sni: api.githubcopilot.com',
    '          entConnector:',
    '            displayName: GitHub',
    '            oauth:',
    '              authorizeUrl: https://github.com/login/oauth/authorize',
    '              tokenEndpoint:',
    '                url: https://github.com/login/oauth/access_token',
    '              client:',
    '                static:',
    `                  clientId: ${GITHUB.clientId}`,
    '                  auth:',
    '                    method: client_secret_post',
    '                    clientSecretRef: {name: github-oauth-client}',
    `              scopes: [${GITHUB.scopes.join(', ')}]`,
    '---',
    'apiVersion: gateway.networking.k8s.io/v1',
    'kind: HTTPRoute',
    'metadata: {name: github-mcp, namespace: tools}',
    'spec:',
    '  parentRefs:',
    '  - {name: agentgateway, namespace: agentgateway-system}',
    '  rules:',
    '  - matches:',
    `    - path: {type: PathPrefix, value: ${MCP_PATH}}`,
    '    backendRefs:',
    '    - {group: enterpriseagentgateway.solo.io, kind: EnterpriseAgentgatewayBackend, name: github-mcp}',
    '---',
    'apiVersion: enterpriseagentgateway.solo.io/v1alpha1',
    'kind: EnterpriseAgentgatewayPolicy',
    'metadata: {name: github-mcp-jwt, namespace: tools}',
    'spec:',
    '  targetRefs:',
    '  - {group: gateway.networking.k8s.io, kind: HTTPRoute, name: github-mcp}',
    '  traffic:',
    '    jwtAuthentication:',
    '      mode: Strict',
    '      providers:',
    `      - issuer: ${si.issuer}`,
    `        audiences: [${si.audience}]`,
    '        jwks:',
    '          remote:',
    `            url: ${si.jwksUrl}`,
    '',
  );
}

/** The prereq on trust: one user in both tokens, and the claim that trust.admins reads. */
function trustPrereq(stack: Stack): string {
  const both =
    "Joe connects with his UI access token, and Agent A calls with the access token Acme Assist got, so the identity service must see one user in both: the same issuer, an audience listed in trust.issuers, and the same subject claim value. List only the audiences of these clients' tokens, because the identity service hands a user's GitHub token to any caller with that user's token for a listed audience.";
  if (stack.idp === 'entra') {
    return `${both} Entra ID gives Joe a different sub in each app, so subjectClaim: oid keys his grant by his object id, and the UI's app registration must set requestedAccessTokenVersion to 2 so that its tokens come from the same v2.0 issuer. The trust.admins rule reads the groups claim, so the UI's app registration must also set groupMembershipClaims for admins' tokens to carry their group object ids.`;
  }
  return `${both} Here both tokens carry Joe's sub, ${IDPS[stack.idp].joeSub}. The trust.admins rule reads a groups claim, so ${IDPS[stack.idp].name} must add one to the admins' UI access tokens.`;
}

function build(stack: Stack): ChapterContent {
  const idp = IDPS[stack.idp];
  const si = joeSignIn(stack.idp);
  const at = si.accessToken;
  const ui = uiToken(stack.idp, si);
  const yaml = connectorsYaml(stack, si);
  const subjectClaim = stack.idp === 'entra' ? 'oid' : 'sub';
  const github = splitUrl(
    `https://github.com/login/oauth/authorize?${sortedQuery({
      client_id: GITHUB.clientId,
      code_challenge: AUTH.challenge,
      code_challenge_method: 'S256',
      redirect_uri: CALLBACK,
      response_type: 'code',
      scope: GITHUB.scopes.join(' '),
      state: AUTH.state,
    })}`,
  );

  const toGateway = (session?: string): [string, string][] => [
    ['Host', GATEWAY_HOST],
    ['Authorization', `Bearer ${onWire(at)}`],
    ['Content-Type', 'application/json'],
    ['Accept', 'application/json, text/event-stream'],
    ...(session
      ? ([
          ['Mcp-Session-Id', session],
          ['MCP-Protocol-Version', MCP_PROTOCOL_VERSION],
        ] as [string, string][])
      : []),
  ];
  const openSession: HttpMessage = {
    start: `POST ${MCP_PATH} HTTP/1.1`,
    headers: toGateway(),
    body: initialize('agent-a', '{"elicitation":{"url":{}}}'),
  };

  const exchange = (
    title: string,
    narration: string,
    gatewayDoes: string,
    response: HttpMessage,
  ): Step => {
    // A 200 carries Joe's GitHub token; a 400 is the challenge.
    const issued = response.start.startsWith('HTTP/1.1 200');
    return {
      from: 'gateway',
      to: 'identity',
      kind: 'request',
      title,
      narration,
      gatewayDoes,
      http: {
        request: tokenRequest(IDENTITY, [
          ['grant_type', 'urn:ietf:params:oauth:grant-type:token-exchange'],
          ['subject_token', onWire(at)],
          ['subject_token_type', 'urn:ietf:params:oauth:token-type:jwt'],
          ['requested_token_type', 'urn:ietf:params:oauth:token-type:access_token'],
          ['audience', TRUNC],
        ]),
        response,
      },
      inspect: { token: issued ? 'github-token' : 'joe-access' },
      inPlay: issued ? ['joe-access', 'github-token'] : ['joe-access'],
    };
  };

  const forward = (
    title: string,
    narration: string,
    gatewayDoes: string,
    tool: string,
    body: string,
  ): Step => ({
    from: 'gateway',
    to: 'github-mcp',
    kind: 'request',
    title,
    narration,
    gatewayDoes,
    http: {
      request: {
        start: 'POST /mcp/ HTTP/1.1',
        headers: [
          ['Host', 'api.githubcopilot.com'],
          ['Authorization', `Bearer ${GITHUB.bearer}`],
          ['Content-Type', 'application/json'],
          ['Accept', 'text/event-stream, application/json'],
          ['Mcp-Session-Id', SESSION_UPSTREAM],
          ['MCP-Protocol-Version', MCP_PROTOCOL_VERSION],
          ['Mcp-Method', 'tools/call'],
          ['Mcp-Name', tool],
        ],
        body,
      },
    },
    inspect: { token: 'github-token' },
    inPlay: ['joe-access', 'github-token'],
    yamlLines: lineRange(yaml, 'host: api.githubcopilot.com', 'sni:'),
  });

  const connectorUrls = lineRange(
    yaml,
    '  connectors:',
    'baseUrl:',
    'kind: EnterpriseIdentityConfig',
  );
  const trust = lineRange(
    yaml,
    '  trust:',
    subjectClaim === 'oid' ? 'subjectClaim:' : 'audiences:',
  );

  const callouts: Callout[] = [
    {
      kind: 'note',
      text: "Brokered elicitation, in Connect Jira, chapter 2, folds Joe's consent into the MCP client's sign-in through the gateway's OAuth issuer, and the STS keeps one token per user per backend. Connectors keep one grant per user per MCP target in the identity service. Users connect targets on the Connectors page at any time and see their grants there, and admins, the callers that a trust.admins rule matches, list every user's grants and read the audit log through the admin endpoints of the connectors API.",
    },
    {
      kind: 'note',
      text: 'Each client gets the grant URL in the shape its MCP version defines. With elicitation.url, a 2025-11-25 client gets error -32042, and a 2026-07-28 client gets a result with resultType input_required whose inputRequests hold the same URL-mode elicitation. Without it, tools/call gets a tool result with isError true and the text Authorize GitHub to continue with the grant URL, and prompts/get and resources/read get error -32603 with that text. A request the gateway cannot answer in one of these shapes gets HTTP 400 with the grant URL as the url field of a JSON body.',
    },
    {
      kind: 'today',
      text: 'The Connectors page has no revoke action, so users and admins revoke grants through the connectors API. Revoking deletes the stored credential but does not revoke the token at GitHub; Joe revokes the app in his GitHub settings for that. The gateway does not tell a client when a user connects or revokes.',
    },
    {
      kind: 'today',
      text: 'A stateful session cannot add a target that the user connects after it started, so the client starts a new session after the 404. On a backend with sessionRouting: Stateless, the gateway does not keep the capabilities that a 2025-11-25 client declares at initialize, so that client gets the isError answer even when it declared elicitation.url.',
    },
    {
      kind: 'prereq',
      text: 'The identity service stores grants in Postgres and encrypts every credential with a key encryption key (KEK). Put the database URL under url in the enterprise-agentgateway-identity-db Secret; if the KEK Secret is missing and the database holds no credentials yet, the identity service creates enterprise-agentgateway-identity-kek with a new Tink keyset. Back up the KEK with the database, because a backup is unreadable without it, and plan both up front, because database and crypto.kek cannot be changed once the EnterpriseIdentityConfig exists.',
    },
    {
      kind: 'prereq',
      text: `Install the EnterpriseIdentityConfig CRD with installIdentityConfigCRD: true in the CRDs chart, and keep it true in every upgrade, because setting it to false deletes the resource. The UI also needs its backend client in ui.backend.oidc, as the setup guide shows. The identity service runs as its own Deployment, enterprise-agentgateway-identity, and gives a user's GitHub token to any caller with that user's token, so allow only the gateway proxies and the UI backend to reach it with a NetworkPolicy. ${IDENTITY.host}${IDENTITY.path} stands for its token exchange endpoint inside the cluster, which the controller configures on the gateway from entConnector.`,
    },
    {
      kind: 'prereq',
      text: `Register a GitHub OAuth app with ${CALLBACK} as its callback URL, and put its client secret under client_secret in the github-oauth-client Secret in the tools namespace; connectors work only with a pre-registered client like this. ${UI_HOST} stands for the URL Acme's users open the UI on, and publicBaseUrl and ui.baseUrl must share its scheme and host, because the callback reads a cookie that the browser stores for that host.`,
    },
    { kind: 'prereq', text: trustPrereq(stack) },
  ];

  return {
    flow: 'Connectors',
    whenToUse:
      "An agent calls a SaaS MCP server, such as GitHub's, as the user, and each user grants each target once, ahead of time or when an agent first needs it. Users see their grants, users and admins can revoke them, and admins can audit them.",
    status: [{ kind: 'enterprise', label: 'Connectors · Enterprise' }],
    lanes: [
      { id: 'joe', label: 'Joe Blogg', sub: 'browser' },
      { id: 'agent-a', label: 'Agent A', sub: 'triage agent', issuer: 'wl' },
      { id: 'gateway', label: 'agentgateway', sub: 'MCP route' },
      { id: 'identity', label: 'Identity service', sub: 'grants, token exchange', issuer: 'gw' },
      { id: 'github', label: 'GitHub', sub: 'OAuth app', issuer: 'ext' },
      { id: 'github-mcp', label: 'GitHub MCP', sub: 'remote MCP server' },
    ],
    tokens: [at, ui, GITHUB_TOKEN],
    variants: [
      {
        id: 'main',
        label: 'Open PR',
        steps: [
          {
            from: 'agent-a',
            to: 'gateway',
            kind: 'request',
            title: 'Agent A opens an MCP session',
            narration:
              "Agent A opens a session on the GitHub MCP route with Joe's access token from Sign in, and declares the elicitation.url capability, so the gateway may send Joe to a page in his browser. The gateway validates the token, then opens an upstream session with each target of the backend, here only github.",
            gatewayDoes:
              "Validates Joe's access token, records that Agent A supports URL-mode elicitation and initializes each target of the backend.",
            http: { request: openSession },
            inspect: { token: 'joe-access' },
            inPlay: ['joe-access'],
            yamlLines: lineRange(yaml, 'jwtAuthentication:', 'url:'),
          },
          {
            ...exchange(
              "The gateway asks the identity service for Joe's GitHub token",
              `To reach the github target, the gateway needs Joe's GitHub token, so it sends his access token to the identity service as the subject token of a token exchange (RFC 8693), with one audience per connector target. The identity service validates the token against trust.issuers, finds no grant for Joe's ${subjectClaim} and that audience, and answers 400 with solo_connector_authorization_required and a grant URL.`,
              "Sends a token exchange with the github target's audience to the identity service, as the controller configured it from entConnector.",
              challenge('unauthorized'),
            ),
            yamlLines: lineRange(yaml, '- name: github', 'displayName: GitHub'),
          },
          {
            from: 'gateway',
            to: 'agent-a',
            kind: 'response',
            title: 'The session opens without GitHub',
            narration:
              "The initialize still succeeds, but the gateway leaves the github target out of the session and adds a line with the grant URL to instructions. GitHub's tools stay out of tools/list until Agent A starts a new session after Joe connects.",
            gatewayDoes:
              'Answers initialize without the github target, with a line in instructions that GitHub requires authorization at the grant URL.',
            http: { response: sessionWithoutGithub(SESSION) },
            inPlay: ['joe-access'],
            yamlLines: connectorUrls,
          },
          {
            from: 'agent-a',
            to: 'gateway',
            kind: 'request',
            title: 'Agent A calls create_pull_request',
            narration: `Agent A has the fix for the latency spike and calls GitHub's create_pull_request tool, and the gateway asks the identity service again, because it never caches a challenge. Agent A speaks MCP ${MCP_PROTOCOL_VERSION} and declared elicitation.url, so the gateway answers with error -32042, a URL-mode elicitation with the grant URL, and Agent A shows Joe the link. A client on MCP 2026-07-28 would get an input_required result instead, and a client without elicitation.url a tool result with isError true and the URL in its text.`,
            gatewayDoes:
              'Exchanges at the identity service again and answers with error -32042 and the grant URL, because Agent A declared elicitation.url.',
            http: {
              request: {
                start: `POST ${MCP_PATH} HTTP/1.1`,
                headers: toGateway(SESSION),
                body: PR_CALL,
              },
              response: elicitationRequired(2, '8f2c4a6e-1b3d-4f5a-9c7e-0d2b4f6a8c1e'),
            },
            inPlay: ['joe-access'],
            yamlLines: lineRange(yaml, 'entConnector:', 'displayName: GitHub'),
          },
          {
            from: 'joe',
            to: 'identity',
            kind: 'request',
            title: 'Joe connects GitHub on the Connectors page',
            narration: `Joe opens the link, signs in to the agentgateway Enterprise UI with ${idp.name} and selects Connect on the highlighted GitHub row, which starts an authorization for him. The UI backend forwards the hand-off with Joe's UI access token, and the identity service checks that it names the user who started the authorization, so nobody else can complete it. It then binds the authorization to Joe's browser with a cookie and returns GitHub's authorize URL.`,
            http: {
              request: {
                start: `GET /api/connectors/v1/authorize?state=${AUTH.state} HTTP/1.1`,
                headers: [
                  ['Host', UI_HOST],
                  ['Authorization', `Bearer ${onWire(ui)}`],
                  ['Accept', 'application/json'],
                ],
              },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [
                  ['Content-Type', 'application/json'],
                  [
                    'Set-Cookie',
                    `${AUTH.cookie}=${TRUNC}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
                  ],
                ],
                body: `{"provider_url":"https://github.com/login/oauth/authorize?${TRUNC}"}`,
              },
            },
            inspect: { token: 'joe-ui' },
            inPlay: ['joe-ui'],
            yamlLines: trust,
          },
          {
            from: 'joe',
            to: 'github',
            kind: 'request',
            title: 'Joe authorizes the app at GitHub',
            narration:
              "The page sends Joe's browser to GitHub's authorize URL for Acme's GitHub OAuth app, with the repo scope and a PKCE code challenge (RFC 7636). Joe signs in to GitHub if he needs to and authorizes the app, and GitHub redirects his browser to the identity service's callback on the UI host with a code.",
            http: {
              request: { start: `GET ${github.path} HTTP/1.1`, headers: [['Host', github.host]] },
            },
            inPlay: [],
            yamlLines: lineRange(yaml, 'oauth:', 'scopes:'),
          },
          {
            from: 'identity',
            to: 'github',
            kind: 'request',
            title: "The identity service stores Joe's GitHub token",
            narration:
              "The UI backend forwards the callback with the browser's cookie, and the identity service checks that the cookie belongs to this authorization before it redeems the code with the app's client secret and the PKCE verifier. It encrypts GitHub's token with the KEK and stores it in Postgres as Joe's authorized grant for the github target. Then it redirects Joe's browser to the Connectors page, which shows GitHub as Authorized.",
            http: {
              request: {
                start: 'POST /login/oauth/access_token HTTP/1.1',
                headers: [
                  ['Host', 'github.com'],
                  ['Accept', 'application/json'],
                  ['Content-Type', 'application/x-www-form-urlencoded'],
                ],
                body: formLines(
                  sortedQuery({
                    client_id: GITHUB.clientId,
                    client_secret: GITHUB.secret,
                    code: GITHUB.code,
                    code_verifier: AUTH.verifier,
                    grant_type: 'authorization_code',
                    redirect_uri: CALLBACK,
                  }),
                ),
              },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'application/json']],
                body: `{"access_token":"${GITHUB.bearer}","scope":"${GITHUB.scopes.join(',')}","token_type":"bearer"}`,
              },
            },
            inspect: { token: 'github-token' },
            inPlay: ['github-token'],
            yamlLines: lineRange(yaml, 'database:', 'enterprise-agentgateway-identity-kek'),
          },
          forward(
            'Agent A starts a new session, and the PR opens',
            "Agent A's retry on its old session gets HTTP 404, because the github target cannot join a session that started before Joe connected. Before answering, the gateway checked the target with the identity service, which now returned Joe's GitHub token, and the gateway cached it for up to 5 minutes and never past the expiry of Joe's access token. Agent A starts a new session and calls create_pull_request again, and the gateway sends the cached token to GitHub MCP in place of Joe's access token, so GitHub opens the pull request as Joe and Agent A never sees the token.",
            "Exchanges Joe's access token for his GitHub token while it checks the github target on the old session's retry, caches it for up to 5 minutes and sends it as the bearer token to GitHub MCP.",
            'create_pull_request',
            PR_CALL,
          ),
        ],
      },
      {
        id: 'revoke',
        label: 'Revoke',
        steps: [
          exchange(
            "The gateway caches Joe's GitHub token",
            "Joe connected GitHub in Open PR, and when the gateway has no cached GitHub token for Agent A's next call, it exchanges Joe's access token again. The identity service decrypts Joe's grant and returns the GitHub token with expires_in 300, the longest it allows, so that a revoke reaches the gateway within 5 minutes. The gateway keeps the token for up to 5 minutes, and never past the expiry of Joe's access token.",
            "Caches the GitHub token for up to 5 minutes, and never past the expiry of Joe's access token.",
            {
              start: 'HTTP/1.1 200 OK',
              headers: [
                ['Cache-Control', 'no-store'],
                ['Content-Type', 'application/json'],
              ],
              body: wire(
                '{',
                `  "access_token": "${GITHUB.bearer}",`,
                '  "issued_token_type": "urn:ietf:params:oauth:token-type:access_token",',
                '  "token_type": "Bearer",',
                '  "expires_in": 300',
                '}',
              ),
            },
          ),
          {
            from: 'joe',
            to: 'identity',
            kind: 'request',
            title: 'Joe revokes the grant',
            narration:
              "Joe revokes his GitHub grant through the connectors API on the UI host, with his UI access token. The identity service marks the grant revoked, deletes the stored credential and records the revoke in its audit log. GitHub's token stays valid at GitHub until Joe also revokes the app in his GitHub settings.",
            http: {
              request: {
                start: `DELETE /api/connectors/v1/grants/${AUTH.grantId} HTTP/1.1`,
                headers: [
                  ['Host', UI_HOST],
                  ['Authorization', `Bearer ${onWire(ui)}`],
                ],
              },
              response: { start: 'HTTP/1.1 204 No Content' },
            },
            inspect: { token: 'joe-ui' },
            inPlay: ['joe-ui'],
          },
          forward(
            'Calls still work from the cache',
            'A minute later Agent A comments on the pull request, and the gateway still has the GitHub token in its cache, so the call reaches GitHub MCP without asking the identity service. For up to 5 minutes after the revoke, calls keep working this way, also on a new session.',
            'Sends the cached GitHub token to GitHub MCP without asking the identity service.',
            'add_issue_comment',
            COMMENT_CALL,
          ),
          exchange(
            'The next exchange gets the challenge',
            "Once the cached token expires, the gateway exchanges Joe's access token again for Agent A's next call. The grant is revoked, so the identity service answers 400 with solo_connector_authorization_required and the status revoked.",
            "Exchanges Joe's access token again once the cached GitHub token expires, and gets the challenge.",
            challenge('revoked'),
          ),
          {
            from: 'gateway',
            to: 'agent-a',
            kind: 'response',
            title: 'The open session gets the grant URL',
            narration:
              "The gateway answers Agent A's call in its open session with error -32042 and the grant URL, as in Open PR, and Agent A shows Joe the link again. Once Joe connects GitHub again, Agent A's retry in the same session goes through, because GitHub stayed part of that session. On an SSE target the gateway's stream to GitHub ends instead, because a failed send stops that transport, so later calls to GitHub get HTTP 500 with error -32603 until Agent A starts a new session, as the connectors docs describe.",
            gatewayDoes:
              'Answers Agent A in the same session with error -32042 and the grant URL, because Agent A declared elicitation.url.',
            http: { response: elicitationRequired(4, '2d7b9e13-5c4a-4e8f-b1d6-7a3c0e9f5b28') },
            inPlay: ['joe-access'],
            yamlLines: lineRange(yaml, 'entConnector:', 'displayName: GitHub'),
          },
          {
            from: 'agent-a',
            to: 'gateway',
            kind: 'request',
            title: 'A new session needs Joe again',
            narration:
              'A session that Agent A starts now, for example after a restart, gets the same challenge at initialize, so the initialize result again says that GitHub requires authorization, with the grant URL. On the Connectors page, GitHub shows Not authorized and Connect, as if Joe had never connected it.',
            gatewayDoes:
              'Leaves the github target out of the new session and adds the grant URL to instructions again.',
            http: { request: openSession, response: sessionWithoutGithub(SESSION_NEW) },
            inPlay: ['joe-access'],
            yamlLines: connectorUrls,
          },
        ],
      },
    ],
    callouts,
    yaml: {
      title: 'Helm values, EnterpriseIdentityConfig, backend, route and policy: connectors',
      text: yaml,
    },
    sources: stack.idp === 'entra' ? [...SOURCES, SRC_MS_CLAIMS] : SOURCES,
  };
}

/** Chapter 8: Agent A opens a pull request with Joe's GitHub grant, which Joe connects and revokes. */
export const connectors: ChapterDef = {
  slug: 'connectors',
  n: 8,
  title: 'Open PR',
  build,
};
