import { CAST, ENTRA, IDPS } from '../stack.ts';
import type { HttpMessage, Source, Token } from '../types.ts';
import { TRUNC, onWire, soloDocs, splitUrl, tokenRequest, wire } from './common.ts';
import type { JoeSignIn } from './joe.ts';
import { CALL_AT, SRC_KEYCLOAK_EXCHANGE } from './sts.ts';

const { T0 } = CAST;

/** The Observability MCP server that Query metrics calls. */
export const METRICS = 'https://metrics.acme.example/mcp';

const ACCESS_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:access_token';

const SRC_OKTA_EXCHANGE: Source = {
  label: 'Okta: Set up OAuth 2.0 On-Behalf-Of Token Exchange',
  url: 'https://developer.okta.com/docs/guides/set-up-token-exchange/main/',
};
const SRC_DOCS_OKTA = soloDocs(
  'Okta',
  'documentation/security/backend-authn/token-exchange/idps/okta',
);
export const SRC_MS_OBO: Source = {
  label: 'Microsoft: OAuth 2.0 on-behalf-of flow',
  url: 'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-on-behalf-of-flow',
};
export const SRC_RFC7523: Source = {
  label: 'RFC 7523: JWT Profile for OAuth 2.0 Authorization Grants',
  url: 'https://www.rfc-editor.org/rfc/rfc7523',
};
const SRC_MS_ACCESS_TOKENS: Source = {
  label: 'Microsoft: Access tokens in the Microsoft identity platform',
  url: 'https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens',
};
export const SRC_DOCS_ENTRA = soloDocs(
  'Microsoft Entra ID',
  'documentation/security/backend-authn/token-exchange/idps/entra',
);
const SRC_PING_EXCHANGE: Source = {
  label: 'PingFederate 13.1: Token exchange grant',
  url: 'https://docs.pingidentity.com/pingfederate/13.1/introduction_to_pingfederate/pf_token_exchange_grant.html',
};

/** How the Resource trusts your IdP variant exchanges Joe's token at one identity provider. */
export interface IdpExchange {
  token: Token;
  yaml: { title: string; text: string };
  request: HttpMessage;
  /** Only where the vendor documents its response. */
  response?: HttpMessage;
  narration: string;
  gatewayDoes: string;
  callout: string;
  sources: Source[];
}

/**
 * An EnterpriseAgentgatewayPolicy or AgentgatewayPolicy on the Observability MCP backend.
 * @param enterprise whether the policy is the Enterprise kind.
 * @param name the policy name.
 * @param body the lines under `backend:`.
 * @returns the YAML document.
 */
export function backendPolicy(enterprise: boolean, name: string, body: string[]): string {
  return wire(
    enterprise
      ? 'apiVersion: enterpriseagentgateway.solo.io/v1alpha1'
      : 'apiVersion: agentgateway.dev/v1alpha1',
    enterprise ? 'kind: EnterpriseAgentgatewayPolicy' : 'kind: AgentgatewayPolicy',
    `metadata: {name: ${name}, namespace: tools}`,
    'spec:',
    '  targetRefs:',
    '  - {group: agentgateway.dev, kind: AgentgatewayBackend, name: observability-mcp}',
    '  backend:',
    ...body,
    '',
  );
}

/**
 * The entTokenExchange.entra preset under a policy's `backend:`, with the gateway's app
 * registration as the client.
 * @param scope the scope the gateway asks Entra ID for.
 * @returns the YAML lines.
 */
export function entraPreset(scope: string): string[] {
  return [
    '    entTokenExchange:',
    '      entra:',
    '        backendRef: {group: agentgateway.dev, kind: AgentgatewayBackend, name: entra}',
    `        tenantId: ${ENTRA.tenant}`,
    '        clientAuth:',
    `          clientId: ${ENTRA.gatewayApp}`,
    '          clientSecretRef: {name: entra-client}',
    `        scopes: [${scope}]`,
  ];
}

/**
 * The on-behalf-of request that the entTokenExchange.entra preset sends: a JWT bearer grant with
 * Joe's access token as the assertion, authenticated with ClientSecretPost.
 * @param si Joe's sign-in at Entra ID.
 * @param scope the scope the gateway asks for.
 * @returns the request.
 */
export function entraOboRequest(si: JoeSignIn, scope: string): HttpMessage {
  return tokenRequest(splitUrl(si.tokenUrl), [
    ['grant_type', 'urn:ietf:params:oauth:grant-type:jwt-bearer'],
    ['assertion', onWire(si.accessToken)],
    ['scope', scope],
    ['requested_token_use', 'on_behalf_of'],
    ['client_id', ENTRA.gatewayApp],
    ['client_secret', `Qv8nK2xR5mLt9WcB${TRUNC}`],
  ]);
}

function okta(si: JoeSignIn): IdpExchange {
  const server = 'aus7obs2metrics9x4h8';
  const app = '0oa7gwX2obo9Kq4Lm8c5';
  const issuer = `https://acme.okta.com/oauth2/${server}`;
  const joe = IDPS.okta.joeSub;
  const token: Token = {
    id: 'idp-token',
    name: "Okta's token for the Observability MCP server",
    issuer: 'idp',
    issuerLabel: 'Okta',
    type: 'access_token',
    act: true,
    format: 'jwt',
    header: { kid: 'Wm4tQ9xZ1vKc7RnLb2yH', alg: 'RS256' },
    derivedFrom: 'joe-access',
    claims: [
      { key: 'iss', value: issuer },
      { key: 'sub', value: joe },
      { key: 'aud', value: 'api://observability-mcp' },
      { key: 'cid', value: app },
      { key: 'uid', value: joe },
      { key: 'scp', value: ['metrics.read'] },
      { key: 'act', value: { sub: app, sub_profile: 'service' } },
      { key: 'jti', value: 'AT.Pq8wN3kV6mXt1LzB9yRc4dHf7GsJ2e' },
      { key: 'auth_time', value: T0 - 120 },
      { key: 'iat', value: CALL_AT },
      { key: 'exp', value: CALL_AT + 3600 },
    ],
    note: "Illustrative: its act follows Okta's guide, and the other claims depend on the access policy of the authorization server.",
  };
  return {
    token,
    yaml: {
      title: 'EnterpriseAgentgatewayPolicy: entTokenExchange.okta',
      text: backendPolicy(true, 'observability-obo', [
        '    entTokenExchange:',
        '      okta:',
        '        backendRef: {group: agentgateway.dev, kind: AgentgatewayBackend, name: okta}',
        `        authServerId: ${server}`,
        '        audience: api://observability-mcp',
        '        scopes: [metrics.read]',
        `        clientAuth: {clientId: ${app}, secretRef: {name: okta-client}}`,
      ]),
    },
    request: tokenRequest(
      splitUrl(`${issuer}/v1/token`),
      [
        ['grant_type', 'urn:ietf:params:oauth:grant-type:token-exchange'],
        ['subject_token', onWire(si.accessToken)],
        ['subject_token_type', ACCESS_TOKEN_TYPE],
        ['audience', 'api://observability-mcp'],
        ['scope', 'metrics.read'],
      ],
      app,
    ),
    response: {
      start: 'HTTP/1.1 200 OK',
      headers: [['Content-Type', 'application/json']],
      body: wire(
        '{',
        '  "token_type": "Bearer",',
        '  "expires_in": 3600,',
        `  "access_token": "${onWire(token)}",`,
        '  "scope": "metrics.read",',
        `  "issued_token_type": "${ACCESS_TOKEN_TYPE}"`,
        '}',
      ),
    },
    narration:
      "When it has no cached token, agentgateway sends Joe's access token to a second Okta custom authorization server, which lists the one that signed Joe in as a trusted server. Okta's new token is for the Observability MCP server, and its act names the gateway's service app, because the preset sends no actor token.",
    gatewayDoes:
      "Authenticates as its Okta service app with HTTP Basic and sends Joe's access token as subject_token, with no actor token.",
    callout: `In the IdP exchange variant, the gateway's Okta app ${app} is an API Services app with the Token Exchange grant. As in Okta's guide, it exchanges at a second custom authorization server, whose access policy lets the app request metrics.read and which lists default as a trusted server.`,
    sources: [SRC_OKTA_EXCHANGE, SRC_DOCS_OKTA],
  };
}

function entra(si: JoeSignIn): IdpExchange {
  const scope = `api://${ENTRA.metricsApp}/.default`;
  const token: Token = {
    id: 'idp-token',
    name: "Entra ID's token for the Observability MCP server",
    issuer: 'idp',
    issuerLabel: IDPS.entra.name,
    type: 'access_token',
    format: 'jwt',
    header: si.accessToken.header,
    derivedFrom: 'joe-access',
    claims: [
      { key: 'iss', value: si.issuer },
      // sub is pairwise, so Joe's differs in every app.
      { key: 'sub', value: 'Mt4kJoeBloggMetricsPairwiseSubject000000000' },
      { key: 'aud', value: ENTRA.metricsApp },
      { key: 'azp', value: ENTRA.gatewayApp },
      { key: 'scp', value: 'metrics.read' },
      { key: 'oid', value: ENTRA.joeOid },
      { key: 'tid', value: ENTRA.tenant },
      { key: 'iat', value: CALL_AT },
      { key: 'exp', value: CALL_AT + 3599 },
    ],
  };
  return {
    token,
    yaml: {
      title: 'EnterpriseAgentgatewayPolicy: entTokenExchange.entra',
      text: backendPolicy(true, 'observability-obo', entraPreset(scope)),
    },
    request: entraOboRequest(si, scope),
    response: {
      start: 'HTTP/1.1 200 OK',
      headers: [['Content-Type', 'application/json']],
      body: wire(
        '{',
        '  "token_type": "Bearer",',
        '  "expires_in": 3599,',
        `  "access_token": "${onWire(token)}"`,
        '}',
      ),
    },
    narration:
      "When it has no cached token, agentgateway sends Joe's access token to Entra ID with the JWT bearer grant and asks for an on-behalf-of token for the Observability MCP server's app registration. Entra ID issues it for Joe with the permissions an admin consented to, and azp names the gateway's app, not Agent A.",
    gatewayDoes:
      "Authenticates as the gateway's app registration and sends Joe's token as the assertion with requested_token_use set to on_behalf_of.",
    callout:
      "In the IdP exchange variant, register the Observability MCP server as an app in Entra ID, expose a metrics.read scope, and set requestedAccessTokenVersion to 2 in its manifest. An admin must consent to that scope for the gateway's app, which then receives it through the .default scope.",
    sources: [SRC_MS_OBO, SRC_RFC7523, SRC_MS_ACCESS_TOKENS, SRC_DOCS_ENTRA],
  };
}

function keycloak(si: JoeSignIn): IdpExchange {
  const token: Token = {
    id: 'idp-token',
    name: "Keycloak's token for the Observability MCP server",
    issuer: 'idp',
    issuerLabel: 'Keycloak',
    type: 'access_token',
    format: 'jwt',
    header: si.accessToken.header,
    derivedFrom: 'joe-access',
    claims: [
      { key: 'iss', value: si.issuer },
      { key: 'sub', value: IDPS.keycloak.joeSub },
      { key: 'aud', value: 'observability-mcp' },
      { key: 'typ', value: 'Bearer' },
      { key: 'azp', value: 'agentgateway' },
      { key: 'scope', value: 'metrics-read' },
      { key: 'jti', value: '7b2e9c41-5d8a-4f36-b0e7-3a1c6f9d2e58' },
      { key: 'iat', value: CALL_AT },
      { key: 'exp', value: CALL_AT + 300 },
    ],
    note: "Illustrative: its aud and scope come from the client scopes of Keycloak's agentgateway client.",
  };
  const endpoint = splitUrl(si.tokenUrl);
  return {
    token,
    yaml: {
      title: 'AgentgatewayPolicy: oauthTokenExchange with Keycloak',
      text: backendPolicy(false, 'observability-idp-exchange', [
        '    auth:',
        '      oauthTokenExchange:',
        '        backendRef: {group: agentgateway.dev, kind: AgentgatewayBackend, name: keycloak}',
        `        path: ${endpoint.path}`,
        '        grantType: TokenExchange',
        '        audiences: [observability-mcp]',
        '        clientAuth: {clientId: agentgateway, secretRef: {name: keycloak-client}}',
      ]),
    },
    request: tokenRequest(
      endpoint,
      [
        ['grant_type', 'urn:ietf:params:oauth:grant-type:token-exchange'],
        ['subject_token', onWire(si.accessToken)],
        ['subject_token_type', ACCESS_TOKEN_TYPE],
        ['audience', 'observability-mcp'],
      ],
      'agentgateway',
    ),
    narration:
      "When it has no cached token, agentgateway sends Joe's access token to Keycloak's standard token exchange and asks for the observability-mcp client as the audience. Keycloak accepts it because Joe's token names the agentgateway client in aud, and the new token names that client in azp, not Agent A.",
    gatewayDoes:
      "Authenticates as Keycloak's agentgateway client with HTTP Basic and sends Joe's access token as subject_token, with no actor token.",
    callout:
      "In the IdP exchange variant, Keycloak's agentgateway client must be confidential, with Standard token exchange turned on. The audience parameter only filters the audiences that client scopes add, so a client scope of agentgateway must add observability-mcp to aud. A standard token exchange rejects a subject token that carries may_act or act, so this variant starts from Joe's token without may_act.",
    sources: [SRC_KEYCLOAK_EXCHANGE],
  };
}

function ping(si: JoeSignIn): IdpExchange {
  const token: Token = {
    id: 'idp-token',
    name: "PingFederate's token for the Observability MCP server",
    issuer: 'idp',
    issuerLabel: IDPS.ping.name,
    type: 'access_token',
    format: 'jwt',
    header: si.accessToken.header,
    derivedFrom: 'joe-access',
    claims: [
      { key: 'iss', value: si.issuer },
      { key: 'sub', value: IDPS.ping.joeSub },
      { key: 'aud', value: METRICS },
      { key: 'client_id', value: 'agentgateway' },
      { key: 'scope', value: 'metrics.read' },
      { key: 'jti', value: 'Wn4kR8xT2vLc6mQb9yJs3d' },
      { key: 'iat', value: CALL_AT },
      { key: 'exp', value: CALL_AT + 7200 },
    ],
    note: 'Illustrative: PingFederate fills its claims from the access token manager that the resource selects.',
  };
  const endpoint = splitUrl(si.tokenUrl);
  return {
    token,
    yaml: {
      title: 'AgentgatewayPolicy: oauthTokenExchange with PingFederate',
      text: backendPolicy(false, 'observability-idp-exchange', [
        '    auth:',
        '      oauthTokenExchange:',
        '        backendRef: {group: agentgateway.dev, kind: AgentgatewayBackend, name: ping}',
        `        path: ${endpoint.path}`,
        '        grantType: TokenExchange',
        `        resources: [${METRICS}]`,
        '        clientAuth: {clientId: agentgateway, secretRef: {name: ping-client}}',
      ]),
    },
    request: tokenRequest(
      endpoint,
      [
        ['grant_type', 'urn:ietf:params:oauth:grant-type:token-exchange'],
        ['subject_token', onWire(si.accessToken)],
        ['subject_token_type', ACCESS_TOKEN_TYPE],
        ['resource', METRICS],
      ],
      'agentgateway',
    ),
    narration:
      "When it has no cached token, agentgateway sends Joe's access token to PingFederate's token exchange grant with the Observability MCP server's URL as the resource. PingFederate validates it with the processor its policy maps to that token type, mints a token from the access token manager for that resource, and client_id names the gateway, not Agent A.",
    gatewayDoes:
      "Authenticates as PingFederate's agentgateway client with HTTP Basic and sends Joe's access token as subject_token, with no actor token.",
    callout: `In the IdP exchange variant, PingFederate needs a token exchange processor policy that maps the access token type to a token processor for Joe's token, and an access token manager that the resource ${METRICS} identifies.`,
    sources: [SRC_PING_EXCHANGE],
  };
}

/** The IdP exchange of Query metrics at each identity provider, from Joe's sign-in there. */
export const IDP_EXCHANGE = { okta, entra, keycloak, ping };
