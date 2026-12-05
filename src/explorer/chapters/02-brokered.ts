import { ENTRA, IDPS } from '../stack.ts';
import type {
  Callout,
  ChapterContent,
  ChapterDef,
  Claim,
  IdpId,
  Source,
  Stack,
  Token,
} from '../types.ts';
import {
  ASSIST_CALLBACK,
  GATEWAY_HOST,
  MCP_PROTOCOL_VERSION,
  PRM_PROTOCOL_VERSION,
  STS_HOST,
  TRUNC,
  initialize,
  lineRange,
  onWire,
  soloDocs,
  sortedQuery,
  splitUrl,
  unauthorized,
  wire,
} from './common.ts';
import {
  ATLASSIAN_TOKENS,
  JIRA,
  SRC_ABOUT,
  SRC_ATLASSIAN_3LO,
  SRC_ELICITATIONS,
  SRC_ISSUER_SETTINGS,
  SRC_MS_CLAIMS,
  SRC_SETUP,
  atlassianAuthorize,
  brokeredYaml,
  ownerClaim,
} from './jira.ts';
import { FLOW, joeSignIn } from './joe.ts';
import type { JoeSignIn } from './joe.ts';

const PRM_PATH = `/.well-known/oauth-protected-resource${JIRA.path}`;
const ASM_PATH = `/.well-known/oauth-authorization-server${JIRA.path}`;
const CIMD_URL = 'https://assist.acme.example/oauth/client-metadata.json';
const DOWNSTREAM_CALLBACK = `${JIRA.issuer}/callback/downstream`;
const UPSTREAM_CALLBACK = `${JIRA.issuer}/callback/upstream`;
/** The PKCE pair of the issuer's own login at the identity provider; the challenge is S256. */
const ISSUER_VERIFIER = 'Gq7mT2xV9kLc4rWn8yBz1sHd6JfP0aEuQiYtNo3XpRk';
const ISSUER_CHALLENGE = 'csnPgzzdOgIZthoElVCl-x2eXwKNnAuQixg8gG7xxio';
const ISSUER_SECRET = `Hq2vN7xR4kLt9WcM${TRUNC}`;
const STATE_DOWN = `k9Xq2LmT7vRw4ZbN${TRUNC}`;
const STATE_UP = `Pz3vH8cQ1nWx6LtY${TRUNC}`;
const IDP_CODE = `Yh8kQ2mVx7RtL4wN${TRUNC}`;
const ATLASSIAN_CODE = `Tn5bW8xK3qLr9vMc${TRUNC}`;
const ISSUER_CODE = `Lp4wX9qR2mTz7KcV${TRUNC}`;
const SESSION_UPSTREAM = `c7e2a9f4-5b1d-4e38-${TRUNC}`;

/** The client the OAuth issuer signs Joe in with; on Entra ID, the gateway's app registration. */
const ISSUER_CLIENT: Record<IdpId, string> = {
  okta: 'agentgateway-issuer',
  entra: ENTRA.gatewayApp,
  keycloak: 'agentgateway-issuer',
  ping: 'agentgateway-issuer',
};

/**
 * When the identity provider hands a refresh token to a client registered with the issuer, and the
 * identity provider's page that says so.
 */
const IDP_REFRESH: Record<IdpId, { text: string; source: Source }> = {
  okta: {
    text: "Okta's refresh token when the issuer's client at Okta allows the Refresh Token grant type and the issuer's scopes include offline_access",
    source: {
      label: 'Okta: Refresh access tokens and rotate refresh tokens',
      url: 'https://developer.okta.com/docs/guides/refresh-tokens/main/',
    },
  },
  entra: {
    text: "Entra ID's refresh token when the issuer's scopes include offline_access",
    source: {
      label: 'Microsoft: Scopes and permissions in the Microsoft identity platform',
      url: 'https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc',
    },
  },
  keycloak: {
    text: 'the refresh token that Keycloak returns at sign-in by default',
    source: {
      label: 'Keycloak: Server Administration Guide',
      url: 'https://www.keycloak.org/docs/latest/server_admin/index.html',
    },
  },
  ping: {
    text: "PingFederate's refresh token when the issuer's client at PingFederate allows the Refresh Token grant type, with offline_access in the issuer's scopes only when PingFederate is set to require it",
    source: {
      label: 'PingFederate: Configuring OAuth clients',
      url: 'https://docs.pingidentity.com/pingfederate/latest/administrators_reference_guide/pf_configuring_oauth_clients.html',
    },
  },
};

/** Fresh token ids for the issuer's tokens, where the identity provider sets jti. */
const JTI: Record<IdpId, { id?: string; access?: string }> = {
  okta: { id: 'ID.Qm4tR8vXc2Lw7NbK1yHs', access: 'AT.Lw9cT3xQm6Rk2VbN8yJd4sHf1GaZ7e' },
  entra: {},
  keycloak: { access: '8b2e4f71-3c9d-4a06-b5e8-1f7a3d0c9e52' },
  ping: { access: 'Hc5wN9qT2xLm7vRb4kYs8d' },
};

const CLIENT_CLAIMS = new Set(['azp', 'cid', 'client_id']);

/**
 * Joe's tokens from Sign in, as the identity provider issues them to the issuer's client.
 * The issuer's login sends no nonce, so the ID token has none.
 */
function issuerTokens(idp: IdpId, si: JoeSignIn): [Token, Token] {
  const client = ISSUER_CLIENT[idp];
  const reissue = (token: Token, kind: 'id' | 'access'): Token => ({
    ...token,
    claims: token.claims
      .filter((c) => c.key !== 'nonce')
      .map((c): Claim => {
        if (CLIENT_CLAIMS.has(c.key) || (kind === 'id' && c.key === 'aud')) {
          return { ...c, value: client };
        }
        if (c.key === 'jti') return { ...c, value: JTI[idp][kind] ?? c.value };
        // Entra ID's pairwise sub follows the app, and both tokens are now the gateway's.
        if (idp === 'entra' && c.key === 'sub') return { ...c, value: IDPS.entra.joeSub };
        return c;
      }),
  });
  return [reissue(si.idToken, 'id'), reissue(si.accessToken, 'access')];
}

function emaNote(idp: IdpId): string {
  const intro =
    'Atlassian has added Enterprise-Managed Authorization to its Rovo MCP server, in private beta: an identity provider that issues ID-JAGs brokers the access, and Joe sees no separate Atlassian consent screen. That is the Cross App Access flow in Read runbook, chapter 6. Atlassian offers it for its Rovo MCP server, which baseUrl: https://mcp.atlassian.com puts behind the gateway.';
  if (idp === 'entra') {
    return `${intro} Entra ID does not issue ID-JAGs, so with Entra ID use the brokered flow of this chapter for that server too.`;
  }
  return `${intro} If your Atlassian organization uses it, that flow applies to the Rovo MCP server instead of this one, so confirm availability with Atlassian.`;
}

const SOURCES: Source[] = [
  {
    label: 'RFC 9728: OAuth 2.0 Protected Resource Metadata',
    url: 'https://www.rfc-editor.org/rfc/rfc9728',
  },
  {
    label: 'RFC 8414: OAuth 2.0 Authorization Server Metadata',
    url: 'https://www.rfc-editor.org/rfc/rfc8414',
  },
  {
    label: 'IETF draft: OAuth Client ID Metadata Document',
    url: 'https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/',
  },
  {
    label: 'RFC 7591: OAuth 2.0 Dynamic Client Registration Protocol',
    url: 'https://www.rfc-editor.org/rfc/rfc7591',
  },
  {
    label: 'RFC 7636: Proof Key for Code Exchange by OAuth Public Clients',
    url: 'https://www.rfc-editor.org/rfc/rfc7636',
  },
  {
    label: 'RFC 8707: Resource Indicators for OAuth 2.0',
    url: 'https://www.rfc-editor.org/rfc/rfc8707',
  },
  {
    label: 'RFC 9207: OAuth 2.0 Authorization Server Issuer Identification',
    url: 'https://www.rfc-editor.org/rfc/rfc9207',
  },
  {
    label: 'MCP specification: Authorization',
    url: 'https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization',
  },
  SRC_ABOUT,
  SRC_SETUP,
  SRC_ISSUER_SETTINGS,
  soloDocs('MCP consent screen', 'documentation/mcp/elicitation/brokered/consent-screen'),
  SRC_ELICITATIONS,
  SRC_ATLASSIAN_3LO,
  {
    label: 'Atlassian: Jira scopes for OAuth 2.0 (3LO) and Forge apps',
    url: 'https://developer.atlassian.com/cloud/jira/platform/scopes-for-oauth-2-3LO-and-forge-apps/',
  },
  {
    label: 'Atlassian: Enterprise-Managed Authorization in Rovo MCP with XAA and ID-JAG',
    url: 'https://www.atlassian.com/blog/development/enterprise-managed-authorization-rovo-mcp-xaa-id-jag',
  },
];

function build(stack: Stack): ChapterContent {
  const idp = IDPS[stack.idp];
  const si = joeSignIn(stack.idp);
  const owner = ownerClaim(stack.idp);
  const client = ISSUER_CLIENT[stack.idp];
  const [idToken, accessToken] = issuerTokens(stack.idp, si);
  const authorize = splitUrl(si.authorizeUrl);
  const tokenEndpoint = splitUrl(si.tokenUrl);
  const issuerPath = (endpoint: string) => splitUrl(`${JIRA.issuer}${endpoint}`).path;
  const yaml = brokeredYaml(si);

  const idpQuery = sortedQuery({
    client_id: client,
    code_challenge: ISSUER_CHALLENGE,
    code_challenge_method: 'S256',
    redirect_uri: DOWNSTREAM_CALLBACK,
    response_type: 'code',
    scope: si.scope,
    state: STATE_DOWN,
  });
  const assistAuthorize = [
    'response_type=code',
    `client_id=${encodeURIComponent(CIMD_URL)}`,
    `redirect_uri=${encodeURIComponent(ASSIST_CALLBACK)}`,
    `state=${FLOW.state}`,
    `code_challenge=${FLOW.challenge}`,
    'code_challenge_method=S256',
    `resource=${encodeURIComponent(JIRA.url)}`,
  ].join('&');
  const atlassian = splitUrl(atlassianAuthorize(STATE_UP));
  const metadata = lineRange(yaml, 'resourceMetadata:', 'authorizationServers:');

  const callouts: Callout[] = [
    {
      kind: 'note',
      text: `The OAuth issuer runs in the controller as part of the STS, so this chapter draws it in a lane of its own. Browsers and clients reach it through the gateway, which routes /oauth-issuer to it. It mints no tokens: it relays ${idp.name}'s tokens to Acme Assist and keeps the Atlassian tokens in the STS. The controller, not the gateway proxy, calls the token endpoints of ${idp.name} and Atlassian and fetches client metadata documents, so it needs network access to them.`,
    },
    {
      kind: 'note',
      text: "To put Atlassian's own remote MCP server behind the gateway instead of your own Jira MCP server, set baseUrl: https://mcp.atlassian.com in place of clientId, clientSecretRef, authorizeUrl and accessTokenUrl. The issuer then reads Atlassian's metadata and registers its own client there.",
    },
    { kind: 'note', text: emaNote(stack.idp) },
    {
      kind: 'prereq',
      text: `The OAuth issuer signs Joe in at ${idp.name} as its own client, ${stack.idp === 'entra' ? `the gateway's app registration ${client}` : client}. Register that client with the redirect URI ${DOWNSTREAM_CALLBACK}, and issue its access tokens as in Sign in. ${si.prereq}`,
    },
    {
      kind: 'prereq',
      text: `In the Helm values, set tokenExchange.enabled and add ${idp.name} to tokenExchange.subjectValidators. In controller.extraEnv, set KGW_OAUTH_ISSUER_CONFIG with gateway_config.base_url ${JIRA.issuer}, that client as downstream_server, client_id_metadata.enabled with assist.acme.example in its trusted_domains, and consent.enabled. As the setup guide shows, publish /oauth-issuer through an HTTPRoute to the controller, and set the issuer-proxy entry to the issuer's address inside the cluster, which this chapter shows as http://${STS_HOST}/oauth-issuer.`,
    },
    {
      kind: 'prereq',
      text: `Create an OAuth 2.0 (3LO) app in the Atlassian developer console with the callback URL ${UPSTREAM_CALLBACK} and the read:jira-work and write:jira-work scopes. Put its secret under client_secret in the atlassian-oauth Secret.`,
    },
    { kind: 'prereq', text: owner.prereq },
    {
      kind: 'today',
      text: `Acme Assist gets no refresh token, because the issuer returns none to a client that identifies with a client ID metadata document. When Joe's access token expires, he goes through this flow again: every new authorization goes to Atlassian, which shows its consent screen again because of prompt=consent, and the issuer replaces the stored Jira token. A client registered with the issuer, which uses the issuer's own client id and secret, gets ${IDP_REFRESH[stack.idp].text}, and refreshes at the issuer's token endpoint without seeing Atlassian.`,
    },
    {
      kind: 'today',
      text: 'By default the STS keeps tokens in SQLite on an emptyDir volume, so they are lost when the controller pod is replaced and every user connects Jira again. Use PostgreSQL in production.',
    },
  ];

  return {
    flow: 'Brokered elicitation',
    whenToUse:
      'The SaaS has its own OAuth server and does not trust your identity provider. Joe approves the SaaS when he connects it, and agentgateway keeps the SaaS token, so no client or agent ever holds it.',
    status: [{ kind: 'enterprise', label: 'Brokered elicitation · Enterprise' }],
    lanes: [
      { id: 'joe', label: 'Joe Blogg', sub: 'browser' },
      { id: 'assist', label: 'Acme Assist', sub: 'chat app, MCP client' },
      { id: 'gateway', label: 'agentgateway', sub: 'MCP route' },
      { id: 'issuer', label: 'OAuth issuer', sub: 'part of the STS', issuer: 'gw' },
      { id: 'idp', label: idp.name, sub: 'identity provider', issuer: 'idp' },
      { id: 'atlassian', label: 'Atlassian', sub: 'authorization server', issuer: 'ext' },
      { id: 'jira-mcp', label: 'Jira MCP', sub: 'Acme MCP server' },
    ],
    tokens: [idToken, accessToken, ...ATLASSIAN_TOKENS],
    variants: [
      {
        id: 'main',
        label: 'Connect Jira',
        steps: [
          {
            from: 'assist',
            to: 'gateway',
            kind: 'request',
            title: 'Acme Assist connects to Jira without a token',
            narration:
              "Joe adds Jira to Acme Assist, and Acme Assist tries the gateway's Jira MCP path with initialize and no token. The gateway answers 401 and points at the protected resource metadata for /mcp/jira, the same answer as in Sign in.",
            gatewayDoes:
              'Finds no bearer token on a backend whose MCP authentication mode is Strict, so it returns 401 with the metadata URL of /mcp/jira.',
            http: {
              request: {
                start: `POST ${JIRA.path} HTTP/1.1`,
                headers: [
                  ['Host', GATEWAY_HOST],
                  ['Content-Type', 'application/json'],
                  ['Accept', 'application/json, text/event-stream'],
                ],
                body: initialize('acme-assist'),
              },
              response: unauthorized(PRM_PATH),
            },
            inPlay: [],
            yamlLines: lineRange(yaml, 'authentication:', 'authorizationServers:'),
          },
          {
            from: 'joe',
            to: 'issuer',
            kind: 'request',
            title: "Joe's browser goes to the OAuth issuer",
            narration: `After reading the metadata, shown in the Discovery variant, Acme Assist sends Joe's browser to the issuer's authorize endpoint, which the gateway routes to the controller at /oauth-issuer. Its client_id is the URL of its client metadata document, and it adds a PKCE challenge and the Jira MCP URL as resource (RFC 8707). The issuer checks the redirect_uri against that document, saves the request and sends Joe on to ${idp.name} as its own client, with its own PKCE challenge.`,
            http: {
              request: {
                start: `GET ${issuerPath('/authorize')}?${assistAuthorize} HTTP/1.1`,
                headers: [['Host', GATEWAY_HOST]],
              },
              response: {
                start: 'HTTP/1.1 302 Found',
                headers: [['Location', `${si.authorizeUrl}?${idpQuery}`]],
              },
            },
            inPlay: [],
            yamlLines: lineRange(yaml, 'brokered:', 'mcpResourcePath:'),
          },
          {
            from: 'joe',
            to: 'idp',
            kind: 'request',
            title: `Joe signs in at ${idp.name}`,
            narration: `${idp.name} sees the OAuth issuer as the client, not Acme Assist. After Joe signs in, ${idp.name} redirects his browser to the issuer's downstream callback with a one-time code.`,
            http: {
              request: {
                start: `GET ${authorize.path}?${idpQuery} HTTP/1.1`,
                headers: [['Host', authorize.host]],
              },
              response: {
                start: 'HTTP/1.1 302 Found',
                headers: [
                  ['Location', `${DOWNSTREAM_CALLBACK}?code=${IDP_CODE}&state=${STATE_DOWN}`],
                ],
              },
            },
            inPlay: [],
          },
          {
            from: 'issuer',
            to: 'idp',
            kind: 'request',
            title: `The issuer redeems Joe's code at ${idp.name}`,
            narration: `Joe's browser brings the code to the issuer's downstream callback, and the issuer redeems it at ${idp.name}'s token endpoint with its client secret and PKCE verifier. It reads Joe's ${owner.claim} from the ID token and, if you configure it, runs the pre-issuance check, an ext_authz call to your policy service that decides whether Joe may connect Jira. Then it redirects the browser to its consent page, where Joe confirms that the gateway may connect Jira for him.`,
            http: {
              request: {
                start: `POST ${tokenEndpoint.path} HTTP/1.1`,
                headers: [
                  ['Host', tokenEndpoint.host],
                  ['Accept', 'application/json'],
                  ['Content-Type', 'application/x-www-form-urlencoded'],
                ],
                body: wire(
                  `client_id=${encodeURIComponent(client)}`,
                  `&client_secret=${ISSUER_SECRET}`,
                  `&code=${IDP_CODE}`,
                  `&code_verifier=${ISSUER_VERIFIER}`,
                  '&grant_type=authorization_code',
                  `&redirect_uri=${encodeURIComponent(DOWNSTREAM_CALLBACK)}`,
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
                  `  "access_token": "${onWire(accessToken)}",`,
                  `  "id_token": "${onWire(idToken)}"`,
                  '}',
                ),
              },
            },
            inspect: { token: 'id-token' },
            inPlay: ['id-token', 'joe-access'],
            ...(owner.chip ? { chips: [owner.chip] } : {}),
          },
          {
            from: 'joe',
            to: 'atlassian',
            kind: 'request',
            title: 'Joe approves Jira access at Atlassian',
            narration:
              "Joe selects Continue on the consent page, and the issuer sends his browser to Atlassian's authorize endpoint as Acme's Atlassian app, with the audience and prompt from the policy. On Atlassian's own consent screen, Joe selects his Jira site and grants the scopes.",
            http: {
              request: {
                start: `GET ${atlassian.path} HTTP/1.1`,
                headers: [['Host', atlassian.host]],
              },
            },
            inPlay: [],
            yamlLines: lineRange(yaml, 'chainedAuth:', 'clientName:'),
          },
          {
            from: 'issuer',
            to: 'atlassian',
            kind: 'request',
            title: "The issuer stores Joe's Jira token",
            narration: `Atlassian redirects Joe's browser to the issuer's upstream callback with a code, and the issuer redeems it at Atlassian's token endpoint with the app's client secret. It stores the access token and refresh token encrypted in the STS, under Joe's ${owner.claim} and the Jira backend. Then it redirects the browser to Acme Assist with only a code of its own, iss and state.`,
            http: {
              request: {
                start: 'POST /oauth/token HTTP/1.1',
                headers: [
                  ['Host', 'auth.atlassian.com'],
                  ['Accept', 'application/json'],
                  ['Content-Type', 'application/x-www-form-urlencoded'],
                ],
                body: wire(
                  `client_id=${JIRA.clientId}`,
                  `&client_secret=${JIRA.secret}`,
                  `&code=${ATLASSIAN_CODE}`,
                  '&grant_type=authorization_code',
                  `&redirect_uri=${encodeURIComponent(UPSTREAM_CALLBACK)}`,
                ),
              },
            },
            inspect: { token: 'atlassian-token' },
            inPlay: ['atlassian-token', 'atlassian-refresh'],
            yamlLines: lineRange(yaml, `clientId: ${JIRA.clientId}`, 'accessTokenUrl:'),
          },
          {
            from: 'assist',
            to: 'issuer',
            kind: 'request',
            title: "Acme Assist gets Joe's tokens from the issuer",
            narration: `Acme Assist redeems the issuer's code at its token endpoint with the PKCE verifier and the same resource. The issuer checks the verifier and returns the ID token and access token that ${idp.name} issued to it, with no refresh token because Acme Assist identifies with a client metadata document. It mints no tokens of its own, and the Atlassian tokens stay in the STS.`,
            http: {
              request: {
                start: `POST ${issuerPath('/token')} HTTP/1.1`,
                headers: [
                  ['Host', GATEWAY_HOST],
                  ['Content-Type', 'application/x-www-form-urlencoded'],
                ],
                body: wire(
                  'grant_type=authorization_code',
                  `&code=${ISSUER_CODE}`,
                  `&redirect_uri=${encodeURIComponent(ASSIST_CALLBACK)}`,
                  `&client_id=${encodeURIComponent(CIMD_URL)}`,
                  `&code_verifier=${FLOW.verifier}`,
                  `&resource=${encodeURIComponent(JIRA.url)}`,
                ),
              },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [
                  ['Content-Type', 'application/json; charset=utf-8'],
                  ['Cache-Control', 'no-store'],
                  ['Pragma', 'no-cache'],
                ],
                body: wire(
                  '{',
                  `  "access_token": "${onWire(accessToken)}",`,
                  `  "expires_in": ${si.expiresIn},`,
                  `  "id_token": "${onWire(idToken)}",`,
                  `  "scope": "${si.grantedScope}",`,
                  '  "token_type": "Bearer"',
                  '}',
                ),
              },
            },
            inspect: { token: 'joe-access' },
            inPlay: ['id-token', 'joe-access'],
          },
          {
            from: 'gateway',
            to: 'jira-mcp',
            kind: 'request',
            title: "The gateway calls Jira MCP with Joe's Jira token",
            narration:
              "Acme Assist opens its MCP session again, now with Joe's access token, and lists the Jira tools. The gateway validates Joe's token, gets his Jira token from the STS and caches it, and sends the Jira token to the Jira MCP server instead. File ticket, chapter 7, shows that exchange step by step.",
            gatewayDoes:
              "Exchanges Joe's access token at the STS for his stored Jira token, unless it has that token cached, and sends it as the bearer token to the Jira MCP server.",
            http: {
              request: {
                start: 'POST /mcp HTTP/1.1',
                headers: [
                  ['Host', JIRA.host],
                  ['Authorization', `Bearer ${JIRA.bearer}`],
                  ['Content-Type', 'application/json'],
                  ['Accept', 'text/event-stream, application/json'],
                  ['Mcp-Session-Id', SESSION_UPSTREAM],
                  ['MCP-Protocol-Version', MCP_PROTOCOL_VERSION],
                  ['Mcp-Method', 'tools/list'],
                ],
                body: '{"jsonrpc":"2.0","id":2,"method":"tools/list"}',
              },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'text/event-stream']],
                body: wire(
                  'event: message',
                  `data: {"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"create_issue",${TRUNC}},{"name":"search_issues",${TRUNC}}]}}`,
                ),
              },
            },
            inspect: { token: 'atlassian-token' },
            inPlay: ['joe-access', 'atlassian-token'],
            yamlLines: lineRange(yaml, 'entTokenExchange:', 'elicitation: {}'),
          },
        ],
      },
      {
        id: 'discovery',
        label: 'Discovery',
        steps: [
          {
            from: 'assist',
            to: 'gateway',
            kind: 'request',
            title: 'Acme Assist reads the resource metadata',
            narration:
              'The 401 pointed Acme Assist at this metadata (RFC 9728). It names the Jira MCP URL as both the resource and its authorization server, so Acme Assist treats the gateway itself as the authorization server.',
            gatewayDoes:
              'Serves the metadata from the policy and leaves out the issuer-proxy entry, which only the gateway uses.',
            http: {
              request: { start: `GET ${PRM_PATH} HTTP/1.1`, headers: [['Host', GATEWAY_HOST]] },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'application/json']],
                body: wire(
                  '{',
                  `  "resource": "${JIRA.url}",`,
                  `  "authorization_servers": ["${JIRA.url}"],`,
                  `  "mcp_protocol_version": "${PRM_PROTOCOL_VERSION}",`,
                  '  "resource_type": "mcp-server"',
                  '}',
                ),
              },
            },
            inPlay: [],
            yamlLines: metadata,
          },
          {
            from: 'assist',
            to: 'gateway',
            kind: 'request',
            title: 'Acme Assist reads the authorization server metadata',
            narration:
              'Acme Assist asks for the authorization server metadata (RFC 8414) at the path built from that URL. The gateway fetches it from the OAuth issuer inside the cluster and sets issuer to the Jira MCP URL, the iss that the issuer puts on its authorization responses (RFC 9207). The document offers client ID metadata documents, registration at /register and S256 PKCE.',
            gatewayDoes:
              "Fetches the issuer's metadata at the issuer-proxy address and rewrites issuer to the resource URL.",
            http: {
              request: { start: `GET ${ASM_PATH} HTTP/1.1`, headers: [['Host', GATEWAY_HOST]] },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'application/json']],
                body: wire(
                  '{',
                  `  "authorization_endpoint": "${JIRA.issuer}/authorize",`,
                  '  "authorization_response_iss_parameter_supported": true,',
                  '  "client_id_metadata_document_supported": true,',
                  '  "code_challenge_methods_supported": ["S256"],',
                  '  "grant_types_supported": ["authorization_code", "refresh_token"],',
                  `  "issuer": "${JIRA.url}",`,
                  `  "pushed_authorization_request_endpoint": "${JIRA.issuer}/par",`,
                  `  "registration_endpoint": "${JIRA.issuer}/register",`,
                  '  "require_pushed_authorization_requests": false,',
                  '  "resource_indicators_supported": false,',
                  '  "response_types_supported": ["code"],',
                  `  "token_endpoint": "${JIRA.issuer}/token",`,
                  '  "token_endpoint_auth_methods_supported": ["client_secret_basic", "client_secret_post", "none"]',
                  '}',
                ),
              },
            },
            inPlay: [],
            yamlLines: lineRange(yaml, 'issuer-proxy'),
          },
          {
            from: 'issuer',
            to: 'assist',
            kind: 'request',
            title: "The issuer fetches Acme Assist's client metadata document",
            narration:
              "When Joe's browser brings a URL as client_id to /authorize, the issuer fetches the client ID metadata document at that URL from a trusted host, as the MCP authorization spec prefers for clients with no prior registration. Before the login starts, it checks that client_id matches the URL and lists the redirect_uri, and accepts only a public client that uses S256 PKCE. A client without such a document can register at /register instead (RFC 7591).",
            http: {
              request: {
                start: `GET ${splitUrl(CIMD_URL).path} HTTP/1.1`,
                headers: [
                  ['Host', splitUrl(CIMD_URL).host],
                  ['Accept', 'application/json'],
                ],
              },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'application/json']],
                body: wire(
                  '{',
                  `  "client_id": "${CIMD_URL}",`,
                  '  "client_name": "Acme Assist",',
                  `  "redirect_uris": ["${ASSIST_CALLBACK}"],`,
                  '  "grant_types": ["authorization_code"],',
                  '  "response_types": ["code"],',
                  '  "token_endpoint_auth_method": "none"',
                  '}',
                ),
              },
            },
            inPlay: [],
          },
        ],
      },
    ],
    callouts,
    yaml: { title: 'HTTPRoute and EnterpriseAgentgatewayPolicy: brokered elicitation', text: yaml },
    sources: [
      ...SOURCES,
      ...(stack.idp === 'entra' ? [SRC_MS_CLAIMS] : []),
      IDP_REFRESH[stack.idp].source,
    ],
  };
}

/** Chapter 2: Joe connects Jira, and agentgateway keeps his Atlassian token for him. */
export const brokered: ChapterDef = {
  slug: 'brokered',
  n: 2,
  title: 'Connect Jira',
  build,
};
