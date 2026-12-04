import { IDPS } from '../stack.ts';
import type { Callout, ChapterContent, ChapterDef, Source, Stack } from '../types.ts';
import {
  GATEWAY_HOST,
  MCP_PROTOCOL_VERSION,
  PRM_PROTOCOL_VERSION,
  TRUNC,
  basicAuth,
  lineRange,
  onWire,
  soloDocs,
  splitUrl,
  wire,
} from './common.ts';
import { FLOW, joeSignIn } from './joe.ts';

const CALLBACK = 'https://assist.acme.example/callback';
const MCP_URL = `https://${GATEWAY_HOST}/mcp`;
const PRM_PATH = '/.well-known/oauth-protected-resource/mcp';

const SOURCES: Source[] = [
  {
    label: 'OpenID Connect Core 1.0',
    url: 'https://openid.net/specs/openid-connect-core-1_0.html',
  },
  {
    label: 'RFC 7636: Proof Key for Code Exchange by OAuth Public Clients',
    url: 'https://www.rfc-editor.org/rfc/rfc7636',
  },
  {
    label: 'RFC 9728: OAuth 2.0 Protected Resource Metadata',
    url: 'https://www.rfc-editor.org/rfc/rfc9728',
  },
  {
    label: 'MCP specification: Authorization',
    url: 'https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization',
  },
  soloDocs('Set up MCP auth', 'documentation/mcp/auth/setup'),
  soloDocs('Authorization code', 'documentation/security/extauth/oauth/authorization-code'),
];

/** An MCP initialize request from the named client. */
function initialize(client: string): string {
  return wire(
    '{"jsonrpc":"2.0","id":1,"method":"initialize",',
    ` "params":{"protocolVersion":"${MCP_PROTOCOL_VERSION}",`,
    '  "capabilities":{},',
    `  "clientInfo":{"name":"${client}","version":"1.4.0"}}}`,
  );
}

function build(stack: Stack): ChapterContent {
  const idp = IDPS[stack.idp];
  const si = joeSignIn(stack.idp);
  const authorize = splitUrl(si.authorizeUrl);
  const tokenEndpoint = splitUrl(si.tokenUrl);
  const at = si.accessToken;

  const yaml = wire(
    'apiVersion: gateway.networking.k8s.io/v1',
    'kind: HTTPRoute',
    'metadata: {name: mcp, namespace: tools}',
    'spec:',
    '  parentRefs:',
    '  - {name: agentgateway, namespace: agentgateway-system}',
    '  rules:',
    '  - matches:',
    '    - path: {type: PathPrefix, value: /mcp}',
    `    - path: {type: PathPrefix, value: ${PRM_PATH}}`,
    '    backendRefs:',
    '    - {group: agentgateway.dev, kind: AgentgatewayBackend, name: observability-mcp}',
    '---',
    'apiVersion: enterpriseagentgateway.solo.io/v1alpha1',
    'kind: EnterpriseAgentgatewayPolicy',
    'metadata: {name: mcp-authn, namespace: tools}',
    'spec:',
    '  targetRefs:',
    '  - {group: gateway.networking.k8s.io, kind: HTTPRoute, name: mcp}',
    '  traffic:',
    '    jwtAuthentication:',
    '      mode: Strict',
    '      providers:',
    `      - issuer: ${si.issuer}`,
    `        audiences: [${si.audience}]`,
    '        jwks:',
    '          remote:',
    `            url: ${si.jwksUrl}`,
    '      mcp:',
    '        resourceMetadata:',
    `          scopesSupported: [${si.toolScope}]`,
    '          bearerMethodsSupported: [header]',
    '',
  );
  const validation = lineRange(yaml, 'jwtAuthentication:', 'url:');
  const metadata = lineRange(yaml, '      mcp:', 'bearerMethodsSupported:');

  const query = [
    'response_type=code',
    `client_id=${si.clientId}`,
    `redirect_uri=${encodeURIComponent(CALLBACK)}`,
    `scope=${encodeURIComponent(si.scope)}`,
    `state=${FLOW.state}`,
    `nonce=${FLOW.nonce}`,
    `code_challenge=${FLOW.challenge}`,
    'code_challenge_method=S256',
  ].join('&');

  const callouts: Callout[] = [
    {
      kind: 'note',
      text: 'For browser apps, the ext auth server in agentgateway Enterprise can run this OIDC login at the edge instead. It sends the browser to the identity provider, redeems the code, keeps the session behind a cookie and can pass the ID token to the app in a header.',
    },
    { kind: 'prereq', text: si.prereq },
    {
      kind: 'note',
      text: `The MCP authorization spec requires MCP clients to send a resource parameter (RFC 8707) naming the gateway's MCP URL. Identity providers differ on it, so this chapter leaves it out and sets aud through the gateway's registration at the identity provider. ${si.resource}`,
    },
  ];
  if (stack.idp === 'okta') {
    callouts.push({
      kind: 'note',
      text: `For Cross App Access, in Read runbook, Okta's guide sends the token exchange to the Okta org authorization server, ${IDPS.okta.issuer}, and that chapter shows an ID token from it. This chapter's ID token comes from a custom authorization server, so confirm with Okta which authorization server's ID token it accepts for your app.`,
    });
    callouts.push({
      kind: 'note',
      text: "Okta access tokens carry Joe's user id in uid. Okta's own examples show an access token's sub as either the user id or the username, so check a real token and write policies against the claim that holds the id.",
    });
  }
  if (stack.idp === 'entra') {
    callouts.push({
      kind: 'note',
      text: 'Entra ID gives Joe a different sub in every app, so his ID token and access token carry different sub values. His oid is the same in every app of the tenant.',
    });
  }

  return {
    flow: 'OIDC sign-in and JWT validation',
    whenToUse:
      'Every flow starts here. Joe signs in at the identity provider, and agentgateway validates his token on every call, so decisions about the user, the agent and the tool all happen in one place.',
    status: [{ kind: 'supported', label: 'JWT validation · supported' }],
    lanes: [
      { id: 'joe', label: 'Joe Blogg', sub: 'browser' },
      { id: 'assist', label: 'Acme Assist', sub: 'chat app, MCP client' },
      { id: 'idp', label: idp.name, sub: 'identity provider', issuer: 'idp' },
      { id: 'agent-a', label: 'Agent A', sub: 'triage agent', issuer: 'wl' },
      { id: 'gateway', label: 'agentgateway', sub: 'MCP route' },
    ],
    tokens: [si.idToken, at],
    variants: [
      {
        id: 'main',
        label: 'Sign in',
        steps: [
          {
            from: 'joe',
            to: 'idp',
            kind: 'request',
            title: 'Joe signs in',
            narration: `Acme Assist sends Joe's browser to ${idp.name} with an OpenID Connect authorization request. It keeps a random code_verifier and sends only its SHA-256 hash, the code_challenge (PKCE). After Joe signs in, ${idp.name} redirects the browser back to Acme Assist with a one-time code.`,
            http: {
              request: {
                start: `GET ${authorize.path}?${query} HTTP/1.1`,
                headers: [['Host', authorize.host]],
              },
              response: {
                start: 'HTTP/1.1 302 Found',
                headers: [['Location', `${CALLBACK}?code=${FLOW.code}&state=${FLOW.state}`]],
              },
            },
            inPlay: [],
          },
          {
            from: 'assist',
            to: 'idp',
            kind: 'request',
            title: 'Acme Assist redeems the code',
            narration: `Acme Assist sends the code and the code_verifier to ${idp.name}, authenticating as itself. ${idp.name} checks that the verifier hashes to the challenge from the first step, then returns an ID token for Acme Assist and an access token for the gateway.`,
            http: {
              request: {
                start: `POST ${tokenEndpoint.path} HTTP/1.1`,
                headers: [
                  ['Host', tokenEndpoint.host],
                  ['Authorization', basicAuth(si.clientId)],
                  ['Content-Type', 'application/x-www-form-urlencoded'],
                ],
                body: wire(
                  'grant_type=authorization_code',
                  `&code=${FLOW.code}`,
                  `&redirect_uri=${encodeURIComponent(CALLBACK)}`,
                  `&code_verifier=${FLOW.verifier}`,
                ),
              },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'application/json']],
                body: wire(
                  '{',
                  '  "token_type": "Bearer",',
                  `  "expires_in": ${si.expiresIn},`,
                  `  "scope": "${si.grantedScope}",`,
                  `  "access_token": "${onWire(at)}",`,
                  `  "id_token": "${onWire(si.idToken)}"`,
                  '}',
                ),
              },
            },
            inspect: { token: 'id-token' },
            inPlay: ['id-token', 'joe-access'],
          },
          {
            from: 'assist',
            to: 'agent-a',
            kind: 'request',
            title: 'Acme Assist hands the task to Agent A',
            narration:
              "Joe asks Acme Assist to investigate the checkout latency spike, and Acme Assist passes the task to Agent A with Joe's access token. The ID token stays with Acme Assist: it tells Acme Assist who signed in, and its aud is Acme Assist, not the gateway.",
            inspect: { token: 'joe-access' },
            inPlay: ['joe-access'],
          },
          {
            from: 'agent-a',
            to: 'gateway',
            kind: 'request',
            title: 'Agent A connects to the MCP server',
            narration:
              "Agent A opens an MCP session with initialize and sends Joe's access token as a bearer token. The MCP server Agent A talks to is agentgateway.",
            gatewayDoes:
              'Accepts the call on the MCP route and reads the bearer token from the Authorization header.',
            http: {
              request: {
                start: 'POST /mcp HTTP/1.1',
                headers: [
                  ['Host', GATEWAY_HOST],
                  ['Authorization', `Bearer ${onWire(at)}`],
                  ['Content-Type', 'application/json'],
                  ['Accept', 'application/json, text/event-stream'],
                ],
                body: initialize('agent-a'),
              },
            },
            inspect: { token: 'joe-access' },
            inPlay: ['joe-access'],
          },
          {
            from: 'gateway',
            to: 'gateway',
            kind: 'internal',
            title: "The gateway validates Joe's token",
            narration: `agentgateway takes the key named by the token's kid from ${idp.name}'s published keys and checks the signature, then checks iss, aud and exp against its policy. From here on, every decision about Joe, the agent and the tool is made in this one place.`,
            gatewayDoes:
              'Runs jwtAuthentication with the cached JWKS, then removes the token so it is not forwarded to the MCP servers behind the gateway.',
            inspect: { token: 'joe-access' },
            inPlay: ['joe-access'],
            yamlLines: validation,
          },
          {
            from: 'gateway',
            to: 'agent-a',
            kind: 'response',
            title: 'The MCP session is open',
            narration:
              "The initialize succeeds, and agentgateway returns a session id that Agent A sends on every later call. Each call carries Joe's token again and is validated again.",
            gatewayDoes:
              'Answers initialize as the MCP server, combining what the MCP servers behind it offer, and starts a session.',
            http: {
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [
                  ['Content-Type', 'text/event-stream'],
                  ['Mcp-Session-Id', `7c2f9e14-0b5a-4d83-${TRUNC}`],
                ],
                body: wire(
                  'event: message',
                  `data: {"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"${MCP_PROTOCOL_VERSION}","capabilities":{${TRUNC}},"serverInfo":{${TRUNC}}}}`,
                ),
              },
            },
            inPlay: ['joe-access'],
          },
        ],
      },
      {
        id: 'no-token',
        label: 'No token',
        steps: [
          {
            from: 'assist',
            to: 'gateway',
            kind: 'request',
            title: 'Acme Assist connects without a token',
            narration:
              'Before Joe has signed in, Acme Assist tries the MCP server with initialize and no Authorization header. An MCP client learns how to sign in from the answer.',
            gatewayDoes: 'Finds no bearer token on a route whose jwtAuthentication mode is Strict.',
            http: {
              request: {
                start: 'POST /mcp HTTP/1.1',
                headers: [
                  ['Host', GATEWAY_HOST],
                  ['Content-Type', 'application/json'],
                  ['Accept', 'application/json, text/event-stream'],
                ],
                body: initialize('acme-assist'),
              },
            },
            inPlay: [],
            yamlLines: lineRange(yaml, 'mode: Strict'),
          },
          {
            from: 'gateway',
            to: 'assist',
            kind: 'response',
            title: 'The gateway answers 401 and names its metadata',
            narration:
              "agentgateway rejects the call with 401 Unauthorized. The WWW-Authenticate header points at the gateway's protected resource metadata (RFC 9728), where MCP authorization starts.",
            gatewayDoes:
              'Returns the 401 with a resource_metadata challenge, because the policy has an mcp section.',
            http: {
              response: {
                start: 'HTTP/1.1 401 Unauthorized',
                headers: [
                  [
                    'WWW-Authenticate',
                    `Bearer resource_metadata="https://${GATEWAY_HOST}${PRM_PATH}"`,
                  ],
                  ['Content-Type', 'application/json'],
                ],
                body: '{"error":"unauthorized","error_description":"JWT token required"}',
              },
            },
            inPlay: [],
            yamlLines: metadata,
          },
          {
            from: 'assist',
            to: 'gateway',
            kind: 'request',
            title: 'Acme Assist reads the resource metadata',
            narration: `The metadata names the resource, ${idp.name} as the authorization server and the scope to ask for. Acme Assist now knows where to send Joe to sign in, which is the Sign in variant.`,
            gatewayDoes:
              'Serves the metadata itself, from the policy, without calling any MCP server.',
            http: {
              request: {
                start: `GET ${PRM_PATH} HTTP/1.1`,
                headers: [['Host', GATEWAY_HOST]],
              },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'application/json']],
                body: wire(
                  '{',
                  `  "resource": "${MCP_URL}",`,
                  `  "authorization_servers": ["${si.issuer}"],`,
                  `  "mcp_protocol_version": "${PRM_PROTOCOL_VERSION}",`,
                  '  "resource_type": "mcp-server",',
                  '  "bearer_methods_supported": ["header"],',
                  `  "scopes_supported": ["${si.toolScope}"]`,
                  '}',
                ),
              },
            },
            inPlay: [],
            yamlLines: metadata,
          },
        ],
      },
    ],
    callouts,
    yaml: { title: 'HTTPRoute and EnterpriseAgentgatewayPolicy: jwtAuthentication', text: yaml },
    sources: [...SOURCES.slice(0, 4), ...si.sources, ...SOURCES.slice(4)],
  };
}

/** Chapter 0: Joe signs in, and agentgateway validates his token on every call. */
export const signIn: ChapterDef = {
  slug: 'sign-in',
  n: 0,
  title: 'Sign in',
  build,
};
