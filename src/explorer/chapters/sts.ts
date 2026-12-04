import { CAST, IDPS } from '../stack.ts';
import type { Claim, HttpMessage, IdpId, Source, StatusChip, Token } from '../types.ts';
import { STS_HOST, onWire, soloDocs, tokenRequest, wire } from './common.ts';
import { joeSignIn } from './joe.ts';
import type { JoeSignIn } from './joe.ts';

const { T0 } = CAST;

/** The issuer the STS writes into the tokens it mints, set in its Helm values. */
export const STS_ISSUER = 'https://sts.acme.example';

const STS_TOKEN_PATH = '/oauth2/token';

export const STS_TOKEN_URL = `http://${STS_HOST}${STS_TOKEN_PATH}`;

export const STS_JWKS_URL = `http://${STS_HOST}/.well-known/jwks.json`;

/** The audience of the agents' service account tokens, which the STS's TokenReview requires. */
export const STS_AUDIENCE = 'agentgateway-sts';

/** When Agent A makes the call that Query metrics and Hand off logs follow. */
export const CALL_AT = T0 + 120;

/** The agents Joe allows to act for him, as may_act on his access token lists them. */
export const MAY_ACT = { sub: [CAST.agentA.k8s, CAST.agentB.k8s] };

// tokenExpiration in the Helm values below.
const LIFETIME = 300;
const JWT_TYPE = 'urn:ietf:params:oauth:token-type:jwt';
const STS_KID = 'R2vXc9Lm4qT7kN8wB3yHs1dJf6GaZ0eUp5oTi2rWb8y';
/** The key id of the cluster's service account issuer. */
export const K8S_KID = 'Vb5nK1qX8mR3tL6wC9yJh2sDf4GaE7uZp0oNi3cWx5k';

export const SRC_RFC8693: Source = {
  label: 'RFC 8693: OAuth 2.0 Token Exchange',
  url: 'https://www.rfc-editor.org/rfc/rfc8693',
};
export const SRC_TOKEN_EXCHANGE = soloDocs(
  'Token exchange',
  'documentation/security/backend-authn/token-exchange',
);
export const SRC_STS_ABOUT = soloDocs(
  'About Solo STS token exchange',
  'documentation/security/backend-authn/token-exchange/sts/about',
);
export const SRC_STS_DELEGATION = soloDocs(
  'Delegation',
  'documentation/security/backend-authn/token-exchange/sts/delegation',
);
export const SRC_CEL = soloDocs('CEL expressions', 'reference/cel');
export const SRC_K8S_SA: Source = {
  label: 'Kubernetes: Configure Service Accounts for Pods',
  url: 'https://kubernetes.io/docs/tasks/configure-pod-container/configure-service-account/',
};
export const SRC_KEYCLOAK_EXCHANGE: Source = {
  label: 'Keycloak: Configuring and using token exchange',
  url: 'https://www.keycloak.org/securing-apps/token-exchange',
};

/** The value of a claim on a token, or `undefined` when the token does not carry it. */
export const value = (token: Token, key: string): unknown =>
  token.claims.find((c) => c.key === key)?.value;

/** The tool scope as Joe's access token holds it: Entra ID's scp drops the application ID URI. */
export function heldScope(si: JoeSignIn): string {
  return si.toolScope.slice(si.toolScope.lastIndexOf('/') + 1);
}

/**
 * The claim of Joe's access token that the STS reads his scopes from: scope, or scp when the
 * token has no scope claim.
 * @param si Joe's sign-in with his identity provider.
 * @returns the claim's name.
 * @throws when the token carries neither claim.
 */
export function scopeClaim(si: JoeSignIn): 'scope' | 'scp' {
  if (value(si.accessToken, 'scope') !== undefined) return 'scope';
  if (value(si.accessToken, 'scp') !== undefined) return 'scp';
  throw new Error(`${si.accessToken.name} has neither a scope nor an scp claim`);
}

/** Joe's access token from Sign in, with the may_act claim his identity provider must add. */
export function joeMayAct(idp: IdpId): Token {
  const at = joeSignIn(idp).accessToken;
  const iat = at.claims.findIndex((c) => c.key === 'iat');
  return {
    ...at,
    id: 'joe-may-act',
    name: "Joe's access token with may_act",
    claims: [
      ...at.claims.slice(0, iat),
      { key: 'may_act', value: MAY_ACT },
      ...at.claims.slice(iat),
    ],
  };
}

const AGENTS = {
  'agent-a': {
    label: 'Agent A',
    k8s: CAST.agentA.k8s,
    pod: { name: 'agent-a-6f9c7d8b4-q2xk7', uid: '1c7e4a92-5b3d-4f08-a6e1-9d2b7c0f3e54' },
    sa: { name: 'agent-a', uid: '8b2d6f1a-4e9c-4a37-b5d0-3f7e1c9a2b68' },
    jti: '4f8a2c6e-1b9d-4e73-a5c0-7d2e9b1f3a86',
  },
  'agent-b': {
    label: 'Agent B',
    k8s: CAST.agentB.k8s,
    pod: { name: 'agent-b-58d4c9f7b-m7v3n', uid: '6e3b9d17-2a5c-4f81-9c4e-0b8d1f6a2e73' },
    sa: { name: 'agent-b', uid: 'd5a1e8c3-7f2b-4d96-8a0e-2c6b9f4d1a37' },
    jti: 'a9c3e7f1-5d2b-4b80-9e64-1f8a3c7d2b05',
  },
} as const;

/** An agent's projected service account token, which it sends as the actor token. */
export function saToken(agent: keyof typeof AGENTS): Token {
  const a = AGENTS[agent];
  return {
    id: `${agent}-sa`,
    name: `${a.label}'s service account token`,
    issuer: 'wl',
    issuerLabel: 'Kubernetes',
    type: 'sa-token',
    format: 'jwt',
    header: { alg: 'RS256', kid: K8S_KID },
    claims: [
      { key: 'iss', value: CAST.k8sIssuer },
      { key: 'sub', value: a.k8s },
      { key: 'aud', value: [STS_AUDIENCE] },
      {
        key: 'kubernetes.io',
        value: { namespace: 'agents', pod: a.pod, serviceaccount: a.sa },
      },
      { key: 'jti', value: a.jti },
      { key: 'iat', value: T0 - 600 },
      { key: 'nbf', value: T0 - 600 },
      { key: 'exp', value: T0 + 3000 },
    ],
    note: `The kubelet projects it into ${a.label}'s pod for the ${STS_AUDIENCE} audience and replaces it before it expires.`,
  };
}

/** One token exchange at the STS: what the gateway sends and when the STS answers. */
export interface Exchange {
  /** The id and name of the token the STS mints. */
  id: string;
  name: string;
  subject: Token;
  /** The actor token, for delegation. Without one the exchange is an impersonation. */
  actor?: Token;
  audience: string;
  scope: string;
  /** When the STS mints the token, in seconds since 1970. */
  at: number;
}

/**
 * The token the STS mints for an exchange. The subject stays sub; in a delegation the actor goes
 * into act, any earlier act nests inside it, and may_act carries over unchanged.
 * @param x the exchange.
 * @returns the token, which expires with the earliest of its lifetime and the tokens it came from.
 */
export function stsToken(x: Exchange): Token {
  const sources = x.actor ? [x.subject, x.actor] : [x.subject];
  const exp = Math.min(x.at + LIFETIME, ...sources.map((t) => Number(value(t, 'exp'))));
  const claims: Claim[] = [
    { key: 'iss', value: STS_ISSUER },
    { key: 'sub', value: value(x.subject, 'sub') },
    { key: 'aud', value: x.audience },
    { key: 'scope', value: x.scope },
  ];
  const clientId = value(x.subject, 'client_id');
  if (clientId !== undefined) claims.push({ key: 'client_id', value: clientId });
  if (x.actor) {
    const earlier = value(x.subject, 'act');
    const act = { sub: value(x.actor, 'sub'), iss: value(x.actor, 'iss') };
    claims.push({ key: 'act', value: earlier ? { ...act, act: earlier } : act });
    const mayAct = value(x.subject, 'may_act');
    if (mayAct !== undefined) claims.push({ key: 'may_act', value: mayAct });
  }
  claims.push({ key: 'iat', value: x.at }, { key: 'nbf', value: x.at }, { key: 'exp', value: exp });
  return {
    id: x.id,
    name: x.name,
    issuer: 'gw',
    issuerLabel: 'agentgateway STS',
    type: 'access_token',
    ...(x.actor ? { act: true } : {}),
    format: 'jwt',
    header: { alg: 'RS256', kid: STS_KID, typ: 'JWT' },
    claims,
    derivedFrom: x.subject.id,
  };
}

/**
 * The token exchange request the gateway sends the STS, with the form in the order it writes it.
 * @param x the exchange.
 * @returns the request, without client authentication, which the STS does not ask for.
 */
export function stsRequest(x: Exchange): HttpMessage {
  const params: [string, string][] = [
    ['grant_type', 'urn:ietf:params:oauth:grant-type:token-exchange'],
    ['subject_token', onWire(x.subject)],
    ['subject_token_type', JWT_TYPE],
  ];
  if (x.actor) params.push(['actor_token', onWire(x.actor)], ['actor_token_type', JWT_TYPE]);
  params.push(['audience', x.audience], ['scope', x.scope]);
  return tokenRequest({ host: STS_HOST, path: STS_TOKEN_PATH }, params);
}

/** The STS's answer to an exchange, carrying the start of the token it minted. */
export function stsResponse(x: Exchange): HttpMessage {
  const minted = stsToken(x);
  return {
    start: 'HTTP/1.1 200 OK',
    headers: [
      ['Content-Type', 'application/json; charset=utf-8'],
      ['Cache-Control', 'no-cache, no-store'],
    ],
    body: wire(
      '{',
      `  "access_token": "${onWire(minted)}",`,
      `  "issued_token_type": "${JWT_TYPE}",`,
      '  "token_type": "Bearer",',
      `  "expires_in": ${Number(value(minted, 'exp')) - x.at},`,
      `  "scope": "${x.scope}"`,
      '}',
    ),
  };
}

/**
 * The Helm values that run the STS for delegation: subject tokens from the identity provider,
 * actor tokens checked by a Kubernetes TokenReview, and minted tokens that live five minutes.
 * @param si Joe's sign-in, whose issuer and keys the STS trusts.
 * @param skipMayAct whether to turn off the may_act check.
 * @returns the YAML lines.
 */
export function stsValues(si: JoeSignIn, skipMayAct = false): string[] {
  return [
    'tokenExchange:',
    '  enabled: true',
    `  issuer: ${STS_ISSUER}`,
    '  tokenExpiration: 5m',
    ...(skipMayAct ? ['  skipMayActClaimValidation: true'] : []),
    '  subjectValidators:',
    '  - validatorType: remote',
    `    issuer: ${si.issuer}`,
    `    remoteConfig: {url: ${si.jwksUrl}}`,
    '  actorValidators:',
    '  - validatorType: k8s',
    `    k8sConfig: {audiences: [${STS_AUDIENCE}]}`,
  ];
}

/**
 * An AgentgatewayPolicy that exchanges the incoming tokens at the STS before calling a backend.
 * @param metadata the policy's name and namespace; the backend it targets is in that namespace.
 * @param backend the name of the AgentgatewayBackend it targets.
 * @param audience the audience of the minted token.
 * @param scope the scope of the minted token.
 * @param actor whether to send the X-Actor-Token header as the actor token, for delegation.
 * @returns the YAML lines.
 */
export function exchangePolicy(
  metadata: { name: string; namespace: string },
  backend: string,
  audience: string,
  scope: string,
  actor = true,
): string[] {
  return [
    'apiVersion: agentgateway.dev/v1alpha1',
    'kind: AgentgatewayPolicy',
    `metadata: {name: ${metadata.name}, namespace: ${metadata.namespace}}`,
    'spec:',
    '  targetRefs:',
    `  - {group: agentgateway.dev, kind: AgentgatewayBackend, name: ${backend}}`,
    '  backend:',
    '    auth:',
    '      oauthTokenExchange:',
    `        url: ${STS_TOKEN_URL}`,
    '        grantType: TokenExchange',
    '        subjectToken: {tokenType: Jwt}',
    ...(actor
      ? [
          '        actorToken:',
          '          source:',
          '            header: {name: X-Actor-Token}',
          '          tokenType: Jwt',
        ]
      : []),
    `        audiences: [${audience}]`,
    `        scopes: [${scope}]`,
  ];
}

/** The status of may_act on Joe's token at an identity provider. */
export function mayActChip(idp: IdpId): StatusChip {
  return idp === 'keycloak'
    ? { kind: 'preview', label: 'may_act · Keycloak preview' }
    : { kind: 'confirm', label: 'may_act · confirm with your IdP' };
}

const MAY_ACT_HOW: Record<IdpId, string> = {
  okta: 'Confirm with Okta how your authorization server can add it.',
  entra: 'Confirm with Microsoft how Entra ID can add it.',
  keycloak:
    "Keycloak's token exchange delegation, a preview feature, adds may_act once Joe consents, but there it names a Keycloak client by its service account user. Confirm with Keycloak how to list the agents' Kubernetes identities instead.",
  ping: 'Confirm with Ping Identity how PingFederate can add it.',
};

/** What the identity provider must do so that the STS lets the agents act for Joe. */
export function mayActPrereq(idp: IdpId): string {
  return `${IDPS[idp].name} must put may_act on Joe's access token, listing the Kubernetes identities of the agents that may act for him, here Agent A and Agent B. ${MAY_ACT_HOW[idp]}`;
}
