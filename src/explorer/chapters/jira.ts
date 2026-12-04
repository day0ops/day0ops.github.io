import type { IdpId, Source, StatusChip, Token } from '../types.ts';
import { GATEWAY_HOST, TRUNC, soloDocs, sortedQuery, wire } from './common.ts';
import type { JoeSignIn } from './joe.ts';

/** Stands for the STS's address inside the cluster. The STS also serves the OAuth issuer. */
export const STS_HOST = 'sts.internal.acme.example';

/** Joe's Jira connection through brokered elicitation, shared by Connect Jira and File ticket. */
export const JIRA = {
  /** The MCP path the gateway protects; clients name its full URL as the resource. */
  path: '/mcp/jira',
  url: `https://${GATEWAY_HOST}/mcp/jira`,
  /** The public base URL of the OAuth issuer of agentgateway Enterprise. */
  issuer: `https://${GATEWAY_HOST}/oauth-issuer`,
  /** The key the STS stores Joe's Jira token under: the backend's namespace and name. */
  resource: 'tools/jira-mcp',
  /** Acme's Jira MCP server behind the gateway. */
  host: 'jira-mcp.acme.example',
  /** The client id of Acme's OAuth 2.0 (3LO) app at Atlassian. */
  clientId: 'Kq7Zt2Vx9LmR4wNb8cYh1sJd6FgP3aEu',
  scopes: ['read:jira-work', 'write:jira-work', 'offline_access'],
  /** The start of the app's client secret, which the STS sends to Atlassian's token endpoint. */
  secret: `Wd3pX8rT5kQz2NvL${TRUNC}`,
  /** The start of Joe's Atlassian access token as the gateway sends it. */
  bearer: `q7Hk2Vx9LmR4wNb8${TRUNC}`,
  /** The start of Joe's Atlassian refresh token as the STS sends it. */
  refresh: `Rt6yB3nW9xKc4LqZ${TRUNC}`,
} as const;

/** Joe's Atlassian tokens. The STS holds both and sends the refresh token only to Atlassian. */
export const ATLASSIAN_TOKENS: Token[] = [
  {
    id: 'atlassian-token',
    name: "Joe's Jira access token",
    issuer: 'ext',
    issuerLabel: 'Atlassian',
    type: 'access_token',
    format: 'opaque',
    claims: [{ key: 'scope', value: JIRA.scopes.join(' ') }],
    note: 'Opaque and stored encrypted in the STS. Outside agentgateway, only the Jira MCP server and Atlassian see it.',
  },
  {
    id: 'atlassian-refresh',
    name: "Joe's Jira refresh token",
    issuer: 'ext',
    issuerLabel: 'Atlassian',
    type: 'refresh_token',
    format: 'opaque',
    claims: [],
    note: 'Opaque and stored encrypted in the STS, which sends it only to Atlassian. Atlassian issues a new one on every refresh.',
  },
];

/**
 * Atlassian's authorize URL as the OAuth issuer sends Joe there.
 * @param state the issuer's state for this authorization.
 * @returns the URL, with the audience and prompt from the policy's authorizeUrl.
 */
export function atlassianAuthorize(state: string): string {
  return `https://auth.atlassian.com/authorize?${sortedQuery({
    audience: 'api.atlassian.com',
    client_id: JIRA.clientId,
    prompt: 'consent',
    redirect_uri: `${JIRA.issuer}/callback/upstream`,
    response_type: 'code',
    scope: JIRA.scopes.join(' '),
    state,
  })}`;
}

/** How the STS matches Joe's stored Jira token to the token that comes with a call. */
export interface OwnerClaim {
  /** The claim both tokens must carry with the same value. */
  claim: 'sub' | 'oid';
  /** What to set or check at the identity provider. */
  prereq: string;
  chip?: StatusChip;
}

const SAME_SUB =
  "The issuer stores Joe's Jira token under the sub claim of his ID token, and the STS finds it with the sub claim of the access token that the gateway exchanges, so the two must hold the same value.";
const OTHER_CLAIM =
  'If they differ, put a claim with the same value in both tokens and set the experimental AGW_ELICITATION_USER_ID_CLAIM to its name.';

/**
 * The owner claim for an identity provider.
 * @param idp the identity provider of the stack.
 * @returns the claim, its prerequisite and, when it needs checking, a status chip.
 */
export function ownerClaim(idp: IdpId): OwnerClaim {
  switch (idp) {
    case 'entra':
      return {
        claim: 'oid',
        prereq:
          "Entra ID gives Joe a different sub in different apps, so set AGW_ELICITATION_USER_ID_CLAIM to oid in the controller.extraEnv Helm value. The issuer and the STS then key Joe's Jira token by his oid, which is the same in every app of the tenant. The setting is experimental.",
        chip: { kind: 'experimental', label: 'oid owner claim · experimental' },
      };
    case 'okta':
      return {
        claim: 'sub',
        prereq: `${SAME_SUB} Okta's examples show an access token's sub as either the user id or the username, so compare real tokens. ${OTHER_CLAIM}`,
        chip: { kind: 'confirm', label: 'Same sub in both tokens · confirm' },
      };
    case 'ping':
      return {
        claim: 'sub',
        prereq: `${SAME_SUB} Compare a real PingFederate ID token and access token. ${OTHER_CLAIM}`,
        chip: { kind: 'confirm', label: 'Same sub in both tokens · confirm' },
      };
    case 'keycloak':
      return { claim: 'sub', prereq: SAME_SUB };
  }
}

/**
 * The route and policy that connect Jira through brokered elicitation.
 * @param si Joe's sign-in at the stack's identity provider, whose tokens the policy accepts.
 * @returns the YAML document.
 */
export function brokeredYaml(si: JoeSignIn): string {
  return wire(
    'apiVersion: gateway.networking.k8s.io/v1',
    'kind: HTTPRoute',
    'metadata: {name: jira-mcp, namespace: tools}',
    'spec:',
    '  parentRefs:',
    '  - {name: agentgateway, namespace: agentgateway-system}',
    '  rules:',
    '  - matches:',
    `    - path: {type: PathPrefix, value: ${JIRA.path}}`,
    `    - path: {type: PathPrefix, value: /.well-known/oauth-protected-resource${JIRA.path}}`,
    `    - path: {type: PathPrefix, value: /.well-known/oauth-authorization-server${JIRA.path}}`,
    '    backendRefs:',
    '    - {group: agentgateway.dev, kind: AgentgatewayBackend, name: jira-mcp}',
    '---',
    'apiVersion: enterpriseagentgateway.solo.io/v1alpha1',
    'kind: EnterpriseAgentgatewayPolicy',
    'metadata: {name: jira-brokered, namespace: tools}',
    'spec:',
    '  targetRefs:',
    '  - {group: agentgateway.dev, kind: AgentgatewayBackend, name: jira-mcp}',
    '  backend:',
    '    mcp:',
    '      authentication:',
    '        mode: Strict',
    `        issuer: ${si.issuer}`,
    `        audiences: [${si.audience}]`,
    `        jwks: {url: ${si.jwksUrl}}`,
    '        resourceMetadata:',
    `          agentgateway.dev/issuer-proxy: http://${STS_HOST}/oauth-issuer`,
    `          resource: ${JIRA.url}`,
    `          authorizationServers: [${JIRA.url}]`,
    '    entElicitation:',
    '      brokered:',
    `        mcpResourcePath: ${JIRA.path}`,
    '        chainedAuth:',
    '          oauth:',
    `            clientId: ${JIRA.clientId}`,
    '            clientSecretRef: {name: atlassian-oauth}',
    '            authorizeUrl: https://auth.atlassian.com/authorize?audience=api.atlassian.com&prompt=consent',
    '            accessTokenUrl: https://auth.atlassian.com/oauth/token',
    `            scopes: [${JIRA.scopes.join(', ')}]`,
    '            clientName: Jira',
    '    entTokenExchange:',
    '      solo:',
    '        elicitation: {}',
    '',
  );
}

export const SRC_ABOUT = soloDocs(
  'About brokered elicitation',
  'documentation/mcp/elicitation/brokered/about',
);
export const SRC_SETUP = soloDocs(
  'Set up brokered elicitation',
  'documentation/mcp/elicitation/brokered/setup',
);
export const SRC_ISSUER_SETTINGS = soloDocs(
  'OAuth issuer settings',
  'documentation/mcp/elicitation/brokered/issuer-settings',
);
export const SRC_ELICITATIONS = soloDocs(
  'About elicitations',
  'documentation/mcp/elicitation/overview',
);
export const SRC_ATLASSIAN_3LO: Source = {
  label: 'Atlassian: OAuth 2.0 (3LO) apps',
  url: 'https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/',
};
export const SRC_MS_CLAIMS: Source = {
  label: 'Microsoft: Access token claims reference',
  url: 'https://learn.microsoft.com/en-us/entra/identity-platform/access-token-claims-reference',
};
