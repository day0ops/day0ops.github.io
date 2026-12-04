import { CAST } from '../stack.ts';
import type {
  ChapterContent,
  ChapterDef,
  HttpMessage,
  PolicyCard,
  Source,
  Step,
  Token,
} from '../types.ts';
import { TRUNC, lineRange, onWire, wire } from './common.ts';
import { SRC_CEL } from './sts.ts';

const { T0 } = CAST;
const AGENT_B = CAST.agentB.spiffe;
const GATEWAY = CAST.gateway.spiffe;
// Stand for the gateway's and the log-archive Service's addresses inside the cluster.
const MESH_GATEWAY_HOST = 'gateway.internal.acme.example';
const ARCHIVE_HOST = 'log-archive.internal.acme.example';
const ARCHIVE_PATH = '/archive/checkout?window=24h';
const SENT_AT = T0 + 300;
const CHAIN = `${AGENT_B}, ${GATEWAY}`;

// SHA-256 (base64url) of the gateway's WIT, of Agent B's WIT and of CHAIN, as the gateway
// binds them into its WPT. The chapter tests recompute them from the tokens below.
const GATEWAY_WIT_HASH = 'QOUHNPJSkz1XE2wzC8X0UN05jeVbJqX4iXyaHEyDUHs';
const AGENT_B_WIT_HASH = '_vwGr53R0yhSbUDuBoG6TSu_7xDgev031gHQob_BztY';
const CHAIN_HASH = 'U6kaB7JQiqB9788eIFjdPJKkIlEHWAcsRGyzy211Cb4';

// The Istio release whose docs describe the mesh side of this chapter.
const ISTIO_DOCS_VERSION = '1.32';

const SOURCES: Source[] = [
  {
    label: 'IETF draft: Workload Identity in a Multi System Environment (WIMSE) Architecture',
    url: 'https://datatracker.ietf.org/doc/draft-ietf-wimse-arch/',
  },
  {
    label: 'IETF draft: WIMSE Workload Credentials',
    url: 'https://datatracker.ietf.org/doc/draft-ietf-wimse-workload-creds/',
  },
  {
    label: 'IETF draft: WIMSE Workload Proof Token, revision 01',
    url: 'https://www.ietf.org/archive/id/draft-ietf-wimse-wpt-01.html',
  },
  {
    label: 'IETF draft: WIMSE Workload Proof Token, latest revision',
    url: 'https://datatracker.ietf.org/doc/draft-ietf-wimse-wpt/',
  },
  {
    label: 'RFC 9449: OAuth 2.0 Demonstrating Proof of Possession (DPoP)',
    url: 'https://www.rfc-editor.org/rfc/rfc9449',
  },
  {
    label: 'Solo Enterprise for Istio docs: Workload identity tokens (WIMSE)',
    url: `https://docs.solo.io/istio/${ISTIO_DOCS_VERSION}.x/security/workload-identity/wimse/`,
  },
  {
    label: 'Istio docs: Configure waypoint proxies',
    url: `https://istio.io/v${ISTIO_DOCS_VERSION}/docs/ambient/usage/waypoint/`,
  },
  SRC_CEL,
];

interface WitOptions {
  id: string;
  name: string;
  spiffe: string;
  serviceAccount: string;
  namespace: string;
  pod: string;
  iat: number;
  jti: string;
  /** The workload's public P-256 key, for cnf.jwk. */
  key: { x: string; y: string };
  note: string;
}

/**
 * A Workload Identity Token as istiod mints it with a workload certificate: signed with the
 * mesh CA key, with the CA chain in x5c, and bound to the workload's key in cnf.jwk.
 * @param o the token id and name, the workload, its issue time, jti, key and inspector note.
 * @returns the WIT, valid for 24 hours from `iat`.
 */
function wit(o: WitOptions): Token {
  return {
    id: o.id,
    name: o.name,
    issuer: 'wl',
    issuerLabel: 'istiod',
    type: 'wit',
    format: 'jwt',
    header: {
      alg: 'ES256',
      typ: 'wit+jwt',
      x5c: [`MIIB9TCCAZugAwIBAgIRAJ${TRUNC}`, `MIIBxTCCAWugAwIBAgIQb${TRUNC}`],
    },
    claims: [
      { key: 'iss', value: 'https://istiod.istio-system.svc.acme.corp' },
      { key: 'sub', value: o.spiffe },
      { key: 'exp', value: o.iat + 86400 },
      { key: 'iat', value: o.iat },
      {
        key: 'istio.io',
        value: {
          trust_domain: 'acme.corp',
          workload: { name: o.serviceAccount, namespace: o.namespace, pod: o.pod },
        },
      },
      { key: 'jti', value: o.jti },
      { key: 'cnf', value: { jwk: { kty: 'EC', crv: 'P-256', ...o.key } } },
    ],
    note: `${o.note} Its alg follows the mesh CA's key type: ES256 here, as for a P-256 CA key.`,
  };
}

const agentBWit = wit({
  id: 'agent-b-wit',
  name: "Agent B's Workload Identity Token",
  spiffe: AGENT_B,
  serviceAccount: 'agent-b',
  namespace: 'agents',
  pod: 'agent-b-58d4c9f7b-m7v3n',
  iat: T0 - 7200,
  jti: '9b1e4f7a2c6d40e8a35f1b7c9d2e6a04',
  key: {
    x: 'Wj3n0Fh8kQ2vT6yR1pL9sX4cA7mE5uB0dN3gK8iZ2oH',
    y: 'rP6tY1wL4qS9eC2nV7xM0aJ5hD8fU3kG6bT1zR4yQ0s',
  },
  note: "ztunnel on Agent B's node holds it, with the private key for cnf.jwk, and sends it on the CONNECT request of each of Agent B's connections.",
});

const gatewayWit = wit({
  id: 'gateway-wit',
  name: "agentgateway's Workload Identity Token",
  spiffe: GATEWAY,
  serviceAccount: 'agentgateway',
  namespace: 'agentgateway-system',
  pod: 'agentgateway-6d8f9c7b5-tx4lp',
  iat: T0 - 10800,
  jti: 'c47a0e93f15b4d6280e9a7c3b1d5f268',
  key: {
    x: 'hT5mK2xQ9cW4rB7nJ1vL6pZ3sF8aE0yD5gU2iO7kN4e',
    y: 'Lq8wR3tY6uI1oP4aS7dF0gH9jK2lZ5xC8vB1nM3qW6e',
  },
  note: 'The gateway requests it from istiod with its own mesh certificate and signs its proofs with the key that cnf.jwk names.',
});

const wpt: Token = {
  id: 'wpt',
  name: "agentgateway's Workload Proof Token",
  issuer: 'gw',
  issuerLabel: 'agentgateway',
  type: 'wpt',
  format: 'jwt',
  header: { typ: 'application/wpt+jwt', alg: 'ES256' },
  claims: [
    { key: 'iss', value: GATEWAY },
    { key: 'aud', value: `https://${ARCHIVE_HOST}` },
    { key: 'exp', value: SENT_AT + 60 },
    { key: 'iat', value: SENT_AT },
    { key: 'jti', value: '3f9c2b71-8d4e-4a06-b5c3-7e1f0a9d2c48' },
    { key: 'wth', value: GATEWAY_WIT_HASH },
    {
      key: 'oth',
      value: {
        'x-forwarded-workload-identity': CHAIN_HASH,
        'x-original-workload-identity-token': AGENT_B_WIT_HASH,
      },
    },
  ],
  note: 'Signed for one hop with the private key of the WIT that wth binds. A new WPT, with a new jti, goes with every request.',
};

const accept: [string, string] = ['Accept', 'application/x-ndjson'];

const archiveCall = (host: string): HttpMessage => ({
  start: `GET ${ARCHIVE_PATH} HTTP/1.1`,
  headers: [['Host', host], accept],
});

// agentgateway keeps the Host of the incoming request when it forwards.
const forwarded: HttpMessage = {
  start: `GET ${ARCHIVE_PATH} HTTP/1.1`,
  headers: [
    ['Host', MESH_GATEWAY_HOST],
    accept,
    ['Workload-Identity-Token', onWire(gatewayWit)],
    ['X-Original-Workload-Identity-Token', onWire(agentBWit)],
    ['X-Forwarded-Workload-Identity', CHAIN],
    ['Workload-Proof-Token', onWire(wpt)],
  ],
};

const refusal = (status: string, message: string): HttpMessage => ({
  start: `HTTP/1.1 ${status}`,
  headers: [['Content-Type', 'text/plain']],
  body: message,
});

function build(): ChapterContent {
  const clauses = [
    `workloadIdentity.original.identity == "${AGENT_B}"`,
    `workloadIdentity.sender.identity == "${GATEWAY}"`,
  ];
  const expression = clauses.join(' && ');

  const yaml = wire(
    'apiVersion: enterpriseagentgateway.solo.io/v1alpha1',
    'kind: EnterpriseAgentgatewayParameters',
    'metadata: {name: wimse, namespace: agentgateway-system}',
    'spec:',
    '  workloadClaims:',
    '    enabled: true',
    '---',
    'apiVersion: gateway.networking.k8s.io/v1',
    'kind: Gateway',
    'metadata: {name: agentgateway, namespace: agentgateway-system}',
    'spec:',
    '  gatewayClassName: enterprise-agentgateway',
    '  infrastructure:',
    '    parametersRef: {group: enterpriseagentgateway.solo.io, kind: EnterpriseAgentgatewayParameters, name: wimse}',
    '  listeners:',
    '  - name: hbone',
    '    protocol: HBONE',
    '    port: 15008',
    '  - name: agents',
    '    protocol: HTTP',
    '    port: 80',
    '    allowedRoutes:',
    '      namespaces: {from: All}',
    '---',
    'apiVersion: enterpriseagentgateway.solo.io/v1alpha1',
    'kind: EnterpriseAgentgatewayPolicy',
    'metadata: {name: agents-peer-bound, namespace: agentgateway-system}',
    'spec:',
    '  targetRefs:',
    '  - {group: gateway.networking.k8s.io, kind: Gateway, name: agentgateway, sectionName: agents}',
    '  traffic:',
    '    entWptEnforcement:',
    '      mode: PeerBound',
    '---',
    'apiVersion: gateway.networking.k8s.io/v1',
    'kind: HTTPRoute',
    'metadata: {name: log-archive, namespace: logs}',
    'spec:',
    '  parentRefs:',
    '  - {name: agentgateway, namespace: agentgateway-system, sectionName: agents}',
    '  rules:',
    '  - matches:',
    '    - path: {type: PathPrefix, value: /archive}',
    '    backendRefs:',
    '    - {name: log-archive, port: 80}',
    '---',
    'apiVersion: enterpriseagentgateway.solo.io/v1alpha1',
    'kind: EnterpriseAgentgatewayPolicy',
    'metadata: {name: archive-proof, namespace: logs}',
    'spec:',
    '  targetRefs:',
    '  - {group: gateway.networking.k8s.io, kind: HTTPRoute, name: log-archive}',
    '  backend:',
    '    workloadIdentity:',
    '      mode: SourceDelegation',
    '      emitProof: true',
    '      proofLifetime: 60s',
    '---',
    'apiVersion: gateway.networking.k8s.io/v1',
    'kind: Gateway',
    'metadata: {name: archive-waypoint, namespace: logs}',
    'spec:',
    '  gatewayClassName: enterprise-agentgateway-waypoint',
    '  listeners:',
    '  - name: mesh',
    '    protocol: HBONE',
    '    port: 15008',
    '---',
    'apiVersion: v1',
    'kind: Service',
    'metadata:',
    '  name: log-archive',
    '  namespace: logs',
    '  labels:',
    '    istio.io/use-waypoint: archive-waypoint',
    '    istio.io/ingress-use-waypoint: "true"',
    'spec:',
    '  selector: {app: log-archive}',
    '  ports:',
    '  - {name: http, port: 80, targetPort: 8080}',
    '---',
    'apiVersion: enterpriseagentgateway.solo.io/v1alpha1',
    'kind: EnterpriseAgentgatewayPolicy',
    'metadata: {name: archive-access, namespace: logs}',
    'spec:',
    '  targetRefs:',
    "  - {group: '', kind: Service, name: log-archive}",
    '  traffic:',
    '    entWptEnforcement:',
    '      mode: RequireProof',
    '    authorization:',
    '      action: Require',
    '      policy:',
    '        matchExpressions:',
    // A folded scalar joins these lines with a space, giving exactly the card's expression.
    '        - >-',
    `          ${clauses[0]}`,
    `          && ${clauses[1]}`,
    '',
  );
  const parameters = lineRange(yaml, 'kind: EnterpriseAgentgatewayParameters', 'enabled: true');
  const listeners = lineRange(yaml, '  listeners:', 'namespaces: {from: All}');
  const peerBound = lineRange(yaml, 'name: agents-peer-bound', 'mode: PeerBound');
  const emit = lineRange(yaml, 'name: archive-proof', 'proofLifetime: 60s');
  const useWaypoint = lineRange(yaml, 'istio.io/use-waypoint');
  const requireProof = lineRange(yaml, 'name: archive-access', 'mode: RequireProof');
  const rule = lineRange(yaml, 'authorization:', clauses[1], 'name: archive-access');

  const card: PolicyCard = {
    expression,
    bindings: [
      ['workloadIdentity.original.identity', AGENT_B],
      ['workloadIdentity.sender.identity', GATEWAY],
    ],
    decision: 'allow',
    reason:
      'The request started at Agent B and reached the waypoint from the gateway, so it may continue.',
  };

  const sendToWaypoint = (): Pick<
    Step,
    'from' | 'to' | 'kind' | 'http' | 'inspect' | 'inPlay'
  > => ({
    from: 'gateway',
    to: 'waypoint',
    kind: 'request',
    http: { request: forwarded },
    inspect: { token: 'wpt' },
    inPlay: ['gateway-wit', 'agent-b-wit', 'wpt'],
  });

  return {
    flow: 'WIMSE workload identity and proof tokens',
    whenToUse:
      'Prove which workload a request started from and which gateways it passed through, at the HTTP layer and across mesh hops. Each workload carries a Workload Identity Token from the mesh, and each gateway adds a short-lived proof that the next hop checks before any rule runs.',
    status: [
      { kind: 'enterprise', label: 'WIMSE · Enterprise' },
      { kind: 'experimental', label: 'Proofs and gateway WIT checks · alpha' },
    ],
    lanes: [
      { id: 'agent-b', label: 'Agent B', sub: 'logs agent', issuer: 'wl' },
      { id: 'gateway', label: 'agentgateway', sub: 'mesh listener' },
      { id: 'waypoint', label: 'Archive waypoint', sub: 'agentgateway waypoint' },
      { id: 'log-archive', label: 'Log Archive', sub: 'in-mesh service' },
    ],
    tokens: [agentBWit, gatewayWit, wpt],
    variants: [
      {
        id: 'main',
        label: 'Through the gateway',
        steps: [
          {
            from: 'agent-b',
            to: 'agent-b',
            kind: 'internal',
            title: 'Agent B has a WIT',
            narration:
              "With workload claims on, istiod issues a Workload Identity Token along with each workload certificate. ztunnel on Agent B's node requests both for Agent B and keeps the private key that the WIT's cnf.jwk names, so Agent B's own code handles neither.",
            inspect: { token: 'agent-b-wit' },
            inPlay: ['agent-b-wit'],
          },
          {
            from: 'gateway',
            to: 'gateway',
            kind: 'internal',
            title: 'The gateway has its own WIT',
            narration:
              "workloadClaims in the gateway's parameters makes agentgateway ask istiod for a WIT along with its mesh certificate. It needs one to sign proofs, because a WPT is signed with the private key that the sender's WIT names in cnf.jwk.",
            gatewayDoes:
              'Requests a WIT for its own SPIFFE ID with each mesh certificate it gets from istiod.',
            inspect: { token: 'gateway-wit' },
            inPlay: ['gateway-wit'],
            yamlLines: parameters,
          },
          {
            from: 'agent-b',
            to: 'gateway',
            kind: 'request',
            title: 'Agent B calls the gateway',
            narration:
              "Agent B sends a plain HTTP request for the checkout log archive to the gateway's agents listener. ztunnel carries it to the gateway over HBONE: mutual TLS with Agent B's certificate, and Agent B's WIT in the Workload-Identity-Token header of the CONNECT request.",
            gatewayDoes:
              "Terminates the HBONE tunnel on its hbone listener and takes Agent B's WIT from the CONNECT request.",
            http: { request: archiveCall(MESH_GATEWAY_HOST) },
            inspect: { token: 'agent-b-wit' },
            inPlay: ['agent-b-wit'],
            yamlLines: listeners,
          },
          {
            from: 'gateway',
            to: 'gateway',
            kind: 'internal',
            title: 'PeerBound starts the chain',
            narration:
              "A first hop carries no proof, so PeerBound admits it only if the WIT is Agent B's own. The WIT must verify against the mesh CA chain in x5c and be unexpired, its sub must be a URI SAN of the peer certificate, and its cnf.jwk must be that certificate's public key.",
            gatewayDoes:
              "Verifies Agent B's WIT and binds it to the mutual TLS peer before it vouches for Agent B.",
            inspect: { token: 'agent-b-wit' },
            inPlay: ['agent-b-wit'],
            yamlLines: peerBound,
          },
          {
            ...sendToWaypoint(),
            title: 'The gateway forwards with a proof',
            narration:
              "The route's workloadIdentity policy uses SourceDelegation with emitProof, and the Service's ingress-use-waypoint label sends the call through the archive's waypoint. agentgateway presents its own WIT, moves Agent B's WIT to X-Original-Workload-Identity-Token and lists both workloads in X-Forwarded-Workload-Identity. Its WPT binds its own WIT in wth and the other two headers in oth, for the Service's audience and 60 seconds.",
            gatewayDoes:
              'Mints a WPT for this hop and sends it to the waypoint over HBONE with the three identity headers.',
            yamlLines: emit,
          },
          {
            from: 'waypoint',
            to: 'waypoint',
            kind: 'internal',
            title: 'The waypoint checks the proof',
            narration:
              "RequireProof refuses any request without a valid WPT. The waypoint checks the WPT's signature under the cnf.jwk of the gateway's WIT, its wth, aud, exp and unused jti, and that the WIT verifies against the mesh CA and belongs to its mutual TLS peer. It checks the oth hashes and Agent B's WIT too, and that the chain starts at Agent B and ends at the gateway.",
            gatewayDoes:
              'Verifies the WPT and both WITs under RequireProof before any authorization rule runs.',
            inspect: { token: 'wpt' },
            inPlay: ['gateway-wit', 'agent-b-wit', 'wpt'],
            yamlLines: requireProof,
          },
          {
            from: 'waypoint',
            to: 'waypoint',
            kind: 'internal',
            title: 'A rule on the verified workloads',
            narration:
              'Only verified identities reach CEL: workloadIdentity.original is Agent B, workloadIdentity.sender is the gateway, and workloadIdentity.chain.hops lists the gateway. The rule requires that origin and that sender, so the call may continue.',
            gatewayDoes: 'Evaluates the Require rule in CEL over workloadIdentity.',
            inspect: { policy: card },
            inPlay: ['agent-b-wit', 'gateway-wit'],
            yamlLines: rule,
          },
          {
            from: 'waypoint',
            to: 'log-archive',
            kind: 'request',
            title: 'Log Archive answers',
            narration:
              "The waypoint removes the WPT, which is valid for one hop, and the gateway's WIT, and passes Agent B's WIT and the chain on to Log Archive. Log Archive returns the checkout logs, which travel back the way the request came.",
            gatewayDoes:
              "Forwards the allowed request inside the mesh with Agent B's WIT and the chain, but without the proof or the gateway's WIT.",
            http: {
              request: {
                start: `GET ${ARCHIVE_PATH} HTTP/1.1`,
                headers: [
                  ['Host', MESH_GATEWAY_HOST],
                  accept,
                  ['X-Original-Workload-Identity-Token', onWire(agentBWit)],
                  ['X-Forwarded-Workload-Identity', CHAIN],
                ],
              },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'application/x-ndjson']],
                body: wire(
                  '{"ts":"2026-12-03T13:52:04Z","service":"checkout","level":"error","msg":"payment client timeout after 2000 ms"}',
                  '{"ts":"2026-12-03T13:52:05Z","service":"checkout","level":"warn","msg":"retry queue depth 418"}',
                ),
              },
            },
            inPlay: ['agent-b-wit'],
          },
        ],
      },
      {
        id: 'skip-gateway',
        label: 'Skips the gateway',
        steps: [
          {
            from: 'agent-b',
            to: 'waypoint',
            kind: 'request',
            title: 'Agent B calls the archive directly',
            narration:
              "Agent B calls the log-archive Service itself instead of the gateway. ztunnel sends the call to the Service's waypoint over HBONE with Agent B's WIT on the CONNECT request, but nothing has minted a proof.",
            http: { request: archiveCall(ARCHIVE_HOST) },
            inspect: { token: 'agent-b-wit' },
            inPlay: ['agent-b-wit'],
            yamlLines: useWaypoint,
          },
          {
            from: 'waypoint',
            to: 'agent-b',
            kind: 'response',
            title: 'No proof, no archive',
            narration:
              'Under PeerBound the waypoint would admit this first hop, but RequireProof needs a WPT, and a WIT alone is not one. The waypoint answers 401, as for a missing credential, and Log Archive never sees the request.',
            gatewayDoes: 'Rejects the request because it carries no Workload-Proof-Token.',
            http: {
              response: refusal(
                '401 Unauthorized',
                'a workload proof token is required but none was presented',
              ),
            },
            inspect: { token: 'agent-b-wit' },
            inPlay: ['agent-b-wit'],
            yamlLines: requireProof,
          },
        ],
      },
      {
        id: 'replay',
        label: 'Replayed proof',
        steps: [
          {
            ...sendToWaypoint(),
            title: 'A proof is accepted once',
            narration:
              'The gateway forwards the archive request with a fresh WPT, as in the main path. The waypoint accepts it and keeps its jti until the proof expires.',
            gatewayDoes: 'Mints a WPT with a new jti for this request.',
            yamlLines: emit,
          },
          {
            ...sendToWaypoint(),
            title: 'The same proof again',
            narration:
              "20 seconds later a copy of that request arrives again over the gateway's mutual TLS connection, with the same WPT and still inside its 60 seconds. The peer binding holds, but the gateway mints a new proof for every request it sends, so a repeated jti can only be a replay.",
          },
          {
            from: 'waypoint',
            to: 'gateway',
            kind: 'response',
            title: 'The waypoint refuses the replay',
            narration:
              "The jti is still in the waypoint's replay cache, so it refuses the request with 403. After exp, the same proof gets a 403 saying the WPT is expired, and a copy sent over another workload's connection fails the peer binding, also with 403.",
            gatewayDoes: 'Rejects a WPT whose jti it has already accepted.',
            http: {
              response: refusal(
                '403 Forbidden',
                'workload proof token verification failed: WPT jti was already presented (replay)',
              ),
            },
            inspect: { token: 'wpt' },
            inPlay: ['wpt'],
            yamlLines: requireProof,
          },
        ],
      },
    ],
    callouts: [
      {
        kind: 'today',
        text: 'A backend has one auth mechanism, so the gateway cannot exchange or inject a token and mint a proof for the same backend. A bearer token the caller already sends can still be bound to the proof with bindAccessToken.',
      },
      {
        kind: 'today',
        text: 'Each waypoint replica keeps its own cache of the jti values it has accepted, so a proof replayed to another replica within its lifetime passes the jti check. The short lifetime and the peer binding still apply.',
      },
      {
        kind: 'today',
        text: 'With more than one gateway on the path, only the origin and the last sender are proven to the receiver. The gateways in between appear in X-Forwarded-Workload-Identity on the word of the last sender.',
      },
      {
        kind: 'note',
        text: 'Mutual TLS, as in Agent identity, proves only the immediate peer: on its own the waypoint would see the gateway, not Agent B. WIMSE carries the origin and each hop at the HTTP layer, with a proof that the next hop checks.',
      },
      {
        kind: 'note',
        text: "If the request also carries a bearer access token, bindAccessToken: true makes the gateway hash it into the WPT's ath claim, as DPoP does in RFC 9449, so the proof is valid only with that token.",
      },
      {
        kind: 'note',
        text: "agentgateway follows revision 01 of the WPT draft, with the proof in Workload-Proof-Token and ath for an access token, and sets aud to the destination Service's https:// address without the path the draft suggests. Revision 02 sends the proof in Authorization with the WPT scheme and drops ath. X-Original-Workload-Identity-Token and X-Forwarded-Workload-Identity are agentgateway headers, not part of the drafts.",
      },
      {
        kind: 'note',
        text: "istiod's WITs leave alg out of cnf.jwk, although WIMSE Workload Credentials requires it there. agentgateway reads that P-256 key as ES256, the only algorithm it signs and checks proofs with.",
      },
      {
        kind: 'note',
        text: 'PeerBound refuses requests that arrive without HBONE or an authenticated mutual TLS peer, so it sits on the agents listener that mesh workloads call. Listeners that serve clients outside the mesh stay without it.',
      },
      {
        kind: 'note',
        text: 'The waypoint sees only calls addressed to the log-archive Service: a call to a pod IP skips it. An Istio AuthorizationPolicy on Log Archive that allows only the waypoint closes that path.',
      },
      {
        kind: 'prereq',
        text: 'Enterprise only. Requires Solo Enterprise for Istio, whose mesh issues Workload Identity Tokens, and workloadClaims enabled on the gateway; Solo can confirm supported versions.',
      },
      {
        kind: 'prereq',
        text: "The gateway terminates ztunnel's HBONE itself on its hbone listener, so the mesh must send HBONE straight to the gateway's pods instead of plain TCP; Solo can confirm how to set that up for your mesh. Set the ENABLE_WORKLOAD_CLAIMS environment variable to true on ztunnel as well; without it, ztunnel neither gets a WIT from istiod nor attaches one to its CONNECT requests.",
      },
      {
        kind: 'prereq',
        text: `Agent B and Log Archive run in Istio's ambient mode, and the log-archive Service's labels send calls from mesh workloads and from the gateway through the archive waypoint. ${MESH_GATEWAY_HOST} and ${ARCHIVE_HOST} stand for the gateway's and the Service's addresses inside the cluster.`,
      },
    ],
    yaml: {
      title:
        'EnterpriseAgentgatewayParameters, Gateways, HTTPRoute, Service and EnterpriseAgentgatewayPolicy: WIMSE',
      text: yaml,
    },
    sources: SOURCES,
  };
}

/** Chapter 5: Agent B pulls the log archive, and each mesh hop proves where the call came from. */
export const wimse: ChapterDef = {
  slug: 'wimse',
  n: 5,
  title: 'Pull the archive',
  build,
};
