import type { CloudId, IdpId, Stack } from './types.ts';

export const IDPS: Record<
  IdpId,
  { name: string; issuer: string; tokenEndpoint: string; joeSub: string }
> = {
  okta: {
    name: 'Okta',
    issuer: 'https://acme.okta.com',
    tokenEndpoint: 'https://acme.okta.com/oauth2/v1/token',
    joeSub: '00u1joeblogg',
  },
  entra: {
    name: 'Entra ID',
    issuer: 'https://login.microsoftonline.com/{tenant}/v2.0',
    tokenEndpoint: 'https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token',
    joeSub: 'x3Lq9JoeBloggPairwiseSubjectId0000000000000',
  },
  keycloak: {
    name: 'Keycloak',
    issuer: 'https://id.acme.example/realms/acme',
    tokenEndpoint: 'https://id.acme.example/realms/acme/protocol/openid-connect/token',
    joeSub: '6f1c2a4e-3b7d-4e0a-9c55-2d8e1a0b4c7f',
  },
  ping: {
    name: 'PingFederate',
    issuer: 'https://sso.acme.example',
    tokenEndpoint: 'https://sso.acme.example/as/token.oauth2',
    joeSub: 'joe.blogg',
  },
};

/** The illustrative Microsoft Entra ID tenant and the scenario's app registrations in it. */
export const ENTRA = {
  tenant: '0b7d3c1a-6e52-4a98-b1f4-2c9a8d5e7f03',
  // The gateway's app registration, which Joe's access token is issued to.
  gatewayApp: '5c1e7a90-2b4d-4f6a-8e13-9d0c7b3a2e41',
  // Acme Assist's app registration, which Joe signs in to.
  assistApp: '9a3f6c12-7d48-4e0b-a5c1-3e8b2d6f4a90',
  // The Observability MCP server's app registration, the audience of its on-behalf-of tokens.
  metricsApp: '3e9b1d47-8a2c-4f60-b5d3-7c1a0e6f2b84',
  // The agentgateway Enterprise UI's app registration, which Joe signs in to for the Connectors page.
  uiApp: 'd4b8e2f1-6a3c-4e97-b0d5-8c1f7a2e9b36',
  // The object id of the group whose members administer connectors.
  adminsGroup: 'b5f8d2a3-4e61-4c9b-8a07-1d3e6f9c2b54',
  // Joe's object id, the same in every app of the tenant.
  joeOid: 'e8a41b6d-3c07-4f95-8d2a-5b1c9e7f0a36',
} as const;

export const CLOUDS: Record<CloudId, { name: string; mechanism: string }> = {
  aws: { name: 'AWS Bedrock', mechanism: 'EKS IRSA' },
  gcp: { name: 'Google Vertex AI', mechanism: 'GKE Workload Identity' },
  azure: { name: 'Azure OpenAI', mechanism: 'AKS Workload Identity' },
};

export const DEFAULT_STACK: Stack = { idp: 'okta', cloud: 'aws' };

export const ALL_STACKS: Stack[] = (Object.keys(IDPS) as IdpId[]).flatMap((idp) =>
  (Object.keys(CLOUDS) as CloudId[]).map((cloud) => ({ idp, cloud })),
);

export const STACK_STORAGE_KEY = 'day0ops-agent-identity-stack';

/** Fixed identities of the scenario, shared by every chapter. */
export const CAST = {
  agentA: {
    spiffe: 'spiffe://acme.corp/ns/agents/sa/agent-a',
    k8s: 'system:serviceaccount:agents:agent-a',
  },
  agentB: {
    spiffe: 'spiffe://acme.corp/ns/agents/sa/agent-b',
    k8s: 'system:serviceaccount:agents:agent-b',
  },
  gateway: {
    spiffe: 'spiffe://acme.corp/ns/agentgateway-system/sa/agentgateway',
  },
  // The cluster's service-account issuer, copied by the STS into act.iss.
  k8sIssuer: 'https://k8s.acme.example',
  // iat base for every token (2026-12-04T00:00:00Z).
  T0: 1796342400,
} as const;
