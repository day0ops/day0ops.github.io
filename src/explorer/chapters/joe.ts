import { CAST, ENTRA, IDPS } from '../stack.ts';
import type { Claim, IdpId, Source, Token } from '../types.ts';

const { T0 } = CAST;

/** How Joe signs in to Acme Assist at one identity provider, and the tokens he gets back. */
export interface JoeSignIn {
  /** The issuer of Joe's tokens. */
  issuer: string;
  authorizeUrl: string;
  tokenUrl: string;
  jwksUrl: string;
  /** Acme Assist's client id. */
  clientId: string;
  /** The aud of Joe's access token: the gateway's API at the identity provider. */
  audience: string;
  /** The scopes Acme Assist asks for at sign-in. */
  scope: string;
  /** The scope that grants the MCP tools, which the gateway advertises. */
  toolScope: string;
  /** The scope the token response reports. */
  grantedScope: string;
  /** The access token lifetime in seconds. */
  expiresIn: number;
  idToken: Token;
  accessToken: Token;
  /** What the identity provider needs before it issues such an access token. */
  prereq: string;
  /** How the identity provider treats the RFC 8707 resource parameter. */
  resource: string;
  /** Vendor pages that back the claims and the prerequisite. */
  sources: Source[];
}

/** The values of one sign-in. The PKCE verifier and challenge are the example of RFC 7636. */
export const FLOW = {
  state: 'af0ifjsldkj',
  nonce: 'n-0S6_WzA2Mj',
  verifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
  challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  code: 'SplxlOBeZQQYbYS6WxSbIA',
};

const CLIENT = 'acme-assist';

/** The key id of Entra ID's signing key, which signs v1.0 and v2.0 tokens alike. */
export const ENTRA_KID = 'Hk7vQ2mXn9LcT4rWb8yZa1sDf3G';

const KINDS = {
  id: { id: 'id-token', name: "Joe's ID token", type: 'id_token' },
  access: { id: 'joe-access', name: "Joe's access token", type: 'access_token' },
};

function token(
  idp: IdpId,
  kind: keyof typeof KINDS,
  header: Record<string, unknown>,
  claims: Claim[],
): Token {
  return {
    ...KINDS[kind],
    issuer: 'idp',
    issuerLabel: IDPS[idp].name,
    format: 'jwt',
    header,
    claims,
  };
}

function okta(): JoeSignIn {
  // A custom authorization server: Okta's org server issues access tokens only for Okta's APIs.
  const issuer = 'https://acme.okta.com/oauth2/default';
  const header = { kid: 'q8Xn2LkR0vTj5WmYc3bH', alg: 'RS256' };
  const scope = 'openid profile mcp.tools';
  return {
    issuer,
    authorizeUrl: `${issuer}/v1/authorize`,
    tokenUrl: `${issuer}/v1/token`,
    jwksUrl: `${issuer}/v1/keys`,
    clientId: CLIENT,
    audience: 'api://agentgateway',
    scope,
    toolScope: 'mcp.tools',
    grantedScope: scope,
    expiresIn: 3600,
    idToken: token('okta', 'id', header, [
      { key: 'iss', value: issuer },
      { key: 'sub', value: IDPS.okta.joeSub },
      { key: 'aud', value: CLIENT },
      { key: 'jti', value: 'ID.7kR2mQx9VtL4cW8nYb3e' },
      { key: 'amr', value: ['pwd', 'mfa'] },
      { key: 'nonce', value: FLOW.nonce },
      { key: 'auth_time', value: T0 - 120 },
      { key: 'iat', value: T0 },
      { key: 'exp', value: T0 + 3600 },
    ]),
    accessToken: token('okta', 'access', header, [
      { key: 'iss', value: issuer },
      { key: 'sub', value: IDPS.okta.joeSub },
      { key: 'aud', value: 'api://agentgateway' },
      { key: 'cid', value: CLIENT },
      { key: 'uid', value: IDPS.okta.joeSub },
      { key: 'scp', value: scope.split(' ') },
      { key: 'jti', value: 'AT.Xc4vN8kQ2mRt7LwB0yHs5dJf9GaZ3e' },
      { key: 'auth_time', value: T0 - 120 },
      { key: 'iat', value: T0 },
      { key: 'exp', value: T0 + 3600 },
    ]),
    prereq:
      'Use an Okta custom authorization server, such as default, with its audience set to api://agentgateway and an mcp.tools scope. Access tokens from the Okta org authorization server are meant only for Okta APIs, not for your own resource servers.',
    resource:
      "Okta custom authorization servers use resource to pick one of their audiences when Okta's multiple audiences feature is on.",
    sources: [
      {
        label: 'Okta: Authorization servers',
        url: 'https://developer.okta.com/docs/concepts/auth-servers/',
      },
      {
        label: 'Okta: OpenID Connect & OAuth 2.0',
        url: 'https://developer.okta.com/docs/api/openapi/okta-oauth/guides/overview/',
      },
      {
        label: 'Okta: Customize tokens returned from Okta with custom claims',
        url: 'https://developer.okta.com/docs/guides/customize-tokens-returned-from-okta/main/',
      },
      {
        label: 'Okta: Implement XAA token exchange for your requesting app',
        url: 'https://developer.okta.com/docs/guides/xaa-request-token-ex/openidconnect/main/',
      },
      {
        label: 'Okta: Identity Engine API release notes 2026',
        url: 'https://developer.okta.com/docs/release-notes/2026-okta-identity-engine/',
      },
    ],
  };
}

function entra(): JoeSignIn {
  const base = `https://login.microsoftonline.com/${ENTRA.tenant}`;
  const issuer = `${base}/v2.0`;
  const header = { typ: 'JWT', alg: 'RS256', kid: ENTRA_KID };
  const toolScope = `api://${ENTRA.gatewayApp}/access_as_user`;
  return {
    issuer,
    authorizeUrl: `${base}/oauth2/v2.0/authorize`,
    tokenUrl: `${base}/oauth2/v2.0/token`,
    jwksUrl: `${base}/discovery/v2.0/keys`,
    clientId: ENTRA.assistApp,
    audience: ENTRA.gatewayApp,
    scope: `openid profile ${toolScope}`,
    toolScope,
    grantedScope: toolScope,
    expiresIn: 3600,
    idToken: token('entra', 'id', header, [
      { key: 'iss', value: issuer },
      // sub is pairwise: Joe has a different one in every app.
      { key: 'sub', value: 'Hq2vJoeBloggAssistPairwiseSubject000000000' },
      { key: 'aud', value: ENTRA.assistApp },
      { key: 'oid', value: ENTRA.joeOid },
      { key: 'tid', value: ENTRA.tenant },
      { key: 'nonce', value: FLOW.nonce },
      { key: 'iat', value: T0 },
      { key: 'exp', value: T0 + 3600 },
    ]),
    accessToken: token('entra', 'access', header, [
      { key: 'iss', value: issuer },
      { key: 'sub', value: IDPS.entra.joeSub },
      { key: 'aud', value: ENTRA.gatewayApp },
      { key: 'azp', value: ENTRA.assistApp },
      { key: 'scp', value: 'access_as_user' },
      { key: 'oid', value: ENTRA.joeOid },
      { key: 'tid', value: ENTRA.tenant },
      { key: 'iat', value: T0 },
      { key: 'exp', value: T0 + 3600 },
    ]),
    prereq:
      "Register the gateway as an app in Entra ID, expose an access_as_user scope, and set requestedAccessTokenVersion to 2 in its manifest so it gets v2.0 access tokens. Their aud is the gateway's application ID.",
    resource:
      "Entra ID's v2.0 endpoints name the resource through scope instead, so confirm how your tenant treats a resource parameter.",
    sources: [
      {
        label: 'Microsoft: Access tokens in the Microsoft identity platform',
        url: 'https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens',
      },
      {
        label: 'Microsoft: Access token claims reference',
        url: 'https://learn.microsoft.com/en-us/entra/identity-platform/access-token-claims-reference',
      },
      {
        label: 'Microsoft: Scopes and permissions in the Microsoft identity platform',
        url: 'https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc',
      },
    ],
  };
}

function keycloak(): JoeSignIn {
  const issuer = IDPS.keycloak.issuer;
  const oidc = `${issuer}/protocol/openid-connect`;
  const header = { alg: 'RS256', typ: 'JWT', kid: 'Zr4pW8nKc2Tq6vLm0xYb' };
  return {
    issuer,
    authorizeUrl: `${oidc}/auth`,
    tokenUrl: `${oidc}/token`,
    jwksUrl: `${oidc}/certs`,
    clientId: CLIENT,
    audience: 'agentgateway',
    scope: 'openid profile mcp-tools',
    toolScope: 'mcp-tools',
    grantedScope: 'openid email profile mcp-tools',
    expiresIn: 300,
    idToken: token('keycloak', 'id', header, [
      { key: 'iss', value: issuer },
      { key: 'sub', value: IDPS.keycloak.joeSub },
      { key: 'aud', value: CLIENT },
      { key: 'typ', value: 'ID' },
      { key: 'azp', value: CLIENT },
      { key: 'nonce', value: FLOW.nonce },
      { key: 'auth_time', value: T0 - 120 },
      { key: 'iat', value: T0 },
      { key: 'exp', value: T0 + 300 },
    ]),
    accessToken: token('keycloak', 'access', header, [
      { key: 'iss', value: issuer },
      { key: 'sub', value: IDPS.keycloak.joeSub },
      { key: 'aud', value: 'agentgateway' },
      { key: 'typ', value: 'Bearer' },
      { key: 'azp', value: CLIENT },
      { key: 'scope', value: 'openid email profile mcp-tools' },
      { key: 'jti', value: '3d9a7c14-6b2e-4f80-9e51-0c8b2f4a7d63' },
      { key: 'iat', value: T0 },
      { key: 'exp', value: T0 + 300 },
    ]),
    prereq:
      'Add an audience mapper to the mcp-tools client scope that puts agentgateway in aud. Without it, aud does not name the gateway and the gateway rejects the token.',
    resource:
      'Keycloak does not recognize it unless its experimental resource-indicators feature is on.',
    sources: [
      {
        label: 'Keycloak: Server Administration Guide',
        url: 'https://www.keycloak.org/docs/latest/server_admin/index.html',
      },
      {
        label: 'Keycloak: Integrating with Model Context Protocol (MCP)',
        url: 'https://www.keycloak.org/securing-apps/mcp-authz-server',
      },
    ],
  };
}

function ping(): JoeSignIn {
  const issuer = IDPS.ping.issuer;
  const header = { alg: 'RS256', kid: 'p3fk8z1q7w' };
  const scope = 'openid profile mcp.tools';
  return {
    issuer,
    authorizeUrl: `${issuer}/as/authorization.oauth2`,
    tokenUrl: IDPS.ping.tokenEndpoint,
    jwksUrl: `${issuer}/pf/JWKS`,
    clientId: CLIENT,
    audience: 'agentgateway',
    scope,
    toolScope: 'mcp.tools',
    grantedScope: scope,
    expiresIn: 7200,
    idToken: token('ping', 'id', header, [
      { key: 'iss', value: issuer },
      { key: 'sub', value: IDPS.ping.joeSub },
      { key: 'aud', value: CLIENT },
      { key: 'nonce', value: FLOW.nonce },
      { key: 'auth_time', value: T0 - 120 },
      { key: 'iat', value: T0 },
      { key: 'exp', value: T0 + 300 },
    ]),
    accessToken: token('ping', 'access', header, [
      { key: 'iss', value: issuer },
      { key: 'sub', value: IDPS.ping.joeSub },
      { key: 'aud', value: 'agentgateway' },
      { key: 'client_id', value: CLIENT },
      { key: 'scope', value: scope.split(' ') },
      { key: 'jti', value: 'Qm7xT2kW9rLc4vNb8yHs1d' },
      { key: 'iat', value: T0 },
      { key: 'exp', value: T0 + 7200 },
    ]),
    prereq:
      'Issue access tokens from a JSON Web Token access token manager with the issuer and audience claim values set and Use Centralized Signing Key selected, so the gateway can fetch its keys from /pf/JWKS.',
    resource:
      'PingFederate uses it to choose an access token manager by its resource URIs, and aborts the request if none matches.',
    sources: [
      {
        label: 'PingFederate: Configuring an access token management instance',
        url: 'https://docs.pingidentity.com/pingfederate/latest/administrators_reference_guide/pf_configuring_access_token_management_instance.html',
      },
      {
        label: 'PingFederate: Access token management',
        url: 'https://docs.pingidentity.com/pingfederate/latest/administrators_reference_guide/pf_access_token_management.html',
      },
    ],
  };
}

const SIGN_IN: Record<IdpId, () => JoeSignIn> = { okta, entra, keycloak, ping };

/** Joe's sign-in at the stack's identity provider, shared by every chapter that needs his tokens. */
export function joeSignIn(idp: IdpId): JoeSignIn {
  return SIGN_IN[idp]();
}
