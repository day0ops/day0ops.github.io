import { CAST, IDPS } from '../stack.ts';
import type {
  ChapterContent,
  ChapterDef,
  HttpMessage,
  PolicyCard,
  Source,
  Stack,
  Step,
  Token,
} from '../types.ts';
import {
  GATEWAY_HOST,
  MCP_PROTOCOL_VERSION,
  TRUNC,
  lineRange,
  onWire,
  soloDocs,
  wire,
} from './common.ts';
import { joeSignIn } from './joe.ts';

const { T0 } = CAST;
const TOOL = 'query_metrics';
// Each agent has its own MCP session with the gateway, and the gateway its own with the server.
const SESSION_A = `7c2f9e14-0b5a-4d83-${TRUNC}`;
const SESSION_B = `b52e0d8a-41c7-4e96-${TRUNC}`;
const SESSION_UPSTREAM = `e9d4a1f6-2b83-47c0-${TRUNC}`;

const SOURCES: Source[] = [
  {
    label: 'SPIFFE: The SPIFFE Identity and Verifiable Identity Document',
    url: 'https://github.com/spiffe/spiffe/blob/main/standards/SPIFFE-ID.md',
  },
  {
    label: 'SPIFFE: The X.509 SPIFFE Verifiable Identity Document',
    url: 'https://github.com/spiffe/spiffe/blob/main/standards/X509-SVID.md',
  },
  {
    label: 'SPIFFE: The SPIFFE Workload API',
    url: 'https://github.com/spiffe/spiffe/blob/main/standards/SPIFFE_Workload_API.md',
  },
  {
    label: 'SPIRE concepts',
    url: 'https://spiffe.io/docs/latest/spire-about/spire-concepts/',
  },
  soloDocs('Agentgateway API', 'reference/api/api'),
  soloDocs('Control access to tools', 'documentation/mcp/tool-access'),
  soloDocs(
    'About role-based authorization',
    'documentation/security/authorization/role-based/about',
  ),
  soloDocs('CEL expressions', 'reference/cel'),
];

const iso = (seconds: number) => new Date(seconds * 1000).toISOString().replace('.000Z', 'Z');

/** An X.509-SVID as SPIRE issues it, with SPIRE's default one-hour lifetime. */
function svid(id: string, name: string, spiffeId: string): Token {
  return {
    id,
    name,
    issuer: 'wl',
    issuerLabel: 'SPIRE',
    type: 'x509-svid',
    format: 'x509',
    claims: [
      { key: 'URI SAN', term: 'uri_san', value: spiffeId },
      { key: 'Not before', term: 'not_before', value: iso(T0) },
      { key: 'Not after', term: 'not_after', value: iso(T0 + 3600) },
      { key: 'Extended key usage', term: 'ext_key_usage', value: 'serverAuth, clientAuth' },
    ],
    note: 'Not a bearer token: it proves identity only with its private key, during the TLS handshake.',
  };
}

/** A FetchX509SVID call on the SPIFFE Workload API, a gRPC stream over a local socket. */
function fetchSvid(spiffeId: string): Step['http'] {
  return {
    request: {
      start: 'POST /SpiffeWorkloadAPI/FetchX509SVID HTTP/2',
      headers: [
        ['content-type', 'application/grpc'],
        ['workload.spiffe.io', 'true'],
      ],
      body: 'X509SVIDRequest {}',
    },
    response: {
      start: 'HTTP/2 200',
      headers: [['content-type', 'application/grpc']],
      body: wire(
        'X509SVIDResponse {',
        '  svids {',
        `    spiffe_id: "${spiffeId}"`,
        '    x509_svid: <certificate chain, DER>',
        '    x509_svid_key: <private key, PKCS #8 DER>',
        '    bundle: <acme.corp CA certificates, DER>',
        '  }',
        '}',
      ),
    },
  };
}

function build(stack: Stack): ChapterContent {
  const joe = IDPS[stack.idp].joeSub;
  const at = joeSignIn(stack.idp).accessToken;
  const clauses = [
    `jwt.sub == "${joe}"`,
    `source.spiffeId == "${CAST.agentA.spiffe}"`,
    `mcp.tool.name == "${TOOL}"`,
  ];
  const expression = clauses.join(' && ');

  const yaml = wire(
    'apiVersion: agentgateway.dev/v1alpha1',
    'kind: AgentgatewayParameters',
    'metadata: {name: spiffe, namespace: agentgateway-system}',
    'spec:',
    '  spiffe: {}',
    '---',
    'apiVersion: gateway.networking.k8s.io/v1',
    'kind: Gateway',
    'metadata: {name: agentgateway, namespace: agentgateway-system}',
    'spec:',
    '  gatewayClassName: enterprise-agentgateway',
    '  infrastructure:',
    '    parametersRef: {group: agentgateway.dev, kind: AgentgatewayParameters, name: spiffe}',
    '  listeners:',
    '  - name: mcp',
    '    protocol: HTTPS',
    '    port: 443',
    '    tls:',
    '      mode: Terminate',
    '      options:',
    '        agentgateway.dev/tls-certificate-source: SPIFFE',
    '    allowedRoutes:',
    '      namespaces: {from: All}',
    '---',
    'apiVersion: enterpriseagentgateway.solo.io/v1alpha1',
    'kind: EnterpriseAgentgatewayPolicy',
    'metadata: {name: observability-tools, namespace: tools}',
    'spec:',
    '  targetRefs:',
    '  - {group: agentgateway.dev, kind: AgentgatewayBackend, name: observability-mcp}',
    '  backend:',
    '    mcp:',
    '      authorization:',
    '        action: Allow',
    '        policy:',
    '          matchExpressions:',
    // A folded scalar joins these lines with spaces, giving exactly `expression`.
    '          - >-',
    `            ${clauses[0]}`,
    `            && ${clauses[1]}`,
    `            && ${clauses[2]}`,
    '',
  );
  const parameters = lineRange(yaml, 'apiVersion: agentgateway.dev', 'spiffe: {}');
  const listener = lineRange(yaml, '- name: mcp', 'tls-certificate-source');
  const rule = lineRange(yaml, '    mcp:', clauses[2]);

  const card = (
    spiffeId: string,
    decision: PolicyCard['decision'],
    reason: string,
  ): { policy: PolicyCard } => ({
    policy: {
      expression,
      bindings: [
        ['jwt.sub', joe],
        ['source.spiffeId', spiffeId],
        ['mcp.tool.name', TOOL],
      ],
      decision,
      reason,
    },
  });

  const toolCall = wire(
    '{"jsonrpc":"2.0","id":2,"method":"tools/call",',
    ` "params":{"name":"${TOOL}","arguments":`,
    '  {"service":"checkout","metric":"latency_p99",',
    '   "window":"1h"}}}',
  );
  const callRequest = (session: string): HttpMessage => ({
    start: 'POST /mcp HTTP/1.1',
    headers: [
      ['Host', GATEWAY_HOST],
      ['Authorization', `Bearer ${onWire(at)}`],
      ['Content-Type', 'application/json'],
      ['Accept', 'application/json, text/event-stream'],
      ['Mcp-Session-Id', session],
      ['MCP-Protocol-Version', MCP_PROTOCOL_VERSION],
    ],
    body: toolCall,
  });

  return {
    flow: 'SPIFFE SVIDs and mutual TLS',
    whenToUse:
      'Prove which workload is calling, at the connection. Each agent gets a short-lived certificate for its SPIFFE ID, and the gateway combines that ID with the user and the tool in one rule.',
    status: [{ kind: 'supported', label: 'SPIFFE · supported' }],
    lanes: [
      { id: 'spire', label: 'SPIRE', sub: 'Workload API', issuer: 'wl' },
      { id: 'agent-a', label: 'Agent A', sub: 'triage agent', issuer: 'wl' },
      { id: 'agent-b', label: 'Agent B', sub: 'logs agent', issuer: 'wl' },
      { id: 'gateway', label: 'agentgateway', sub: 'SPIFFE listener' },
      { id: 'obs-mcp', label: 'Observability MCP', sub: 'metrics' },
    ],
    tokens: [
      svid('agent-a-svid', "Agent A's X.509-SVID", CAST.agentA.spiffe),
      svid('gateway-svid', "agentgateway's X.509-SVID", CAST.gateway.spiffe),
      svid('agent-b-svid', "Agent B's X.509-SVID", CAST.agentB.spiffe),
      at,
    ],
    variants: [
      {
        id: 'main',
        label: 'Agent A',
        steps: [
          {
            from: 'agent-a',
            to: 'spire',
            kind: 'request',
            title: 'Agent A gets its SVID',
            narration: `Agent A asks the SPIFFE Workload API on its node for an identity. The SPIRE agent identifies the pod from the kernel and Kubernetes, not from anything the pod sends, and returns an X.509-SVID for ${CAST.agentA.spiffe} with its private key. The stream stays open, and SPIRE pushes a new SVID before this one expires.`,
            http: fetchSvid(CAST.agentA.spiffe),
            inspect: { token: 'agent-a-svid' },
            inPlay: ['agent-a-svid'],
          },
          {
            from: 'gateway',
            to: 'spire',
            kind: 'request',
            title: 'The gateway gets its own SVID',
            narration:
              'agentgateway fetches an SVID for its own SPIFFE ID the same way, together with the acme.corp trust bundle it uses to check client certificates.',
            gatewayDoes:
              'Reads its X.509-SVID and trust bundle from the Workload API socket that the SPIFFE CSI driver mounts into its pod.',
            http: fetchSvid(CAST.gateway.spiffe),
            inspect: { token: 'gateway-svid' },
            inPlay: ['gateway-svid'],
            yamlLines: parameters,
          },
          {
            from: 'agent-a',
            to: 'gateway',
            kind: 'request',
            title: 'Mutual TLS on the SPIFFE listener',
            narration:
              "Agent A connects to the gateway's SPIFFE listener, and each side presents its SVID. The gateway accepts only client certificates that chain to the acme.corp bundle, and records Agent A's SPIFFE ID from the URI SAN.",
            gatewayDoes:
              "Terminates TLS with its own SVID, requires a client SVID from the acme.corp trust domain, and exposes the client's ID as source.spiffeId.",
            inspect: { token: 'agent-a-svid' },
            inPlay: ['agent-a-svid', 'gateway-svid'],
            yamlLines: listener,
          },
          {
            from: 'agent-a',
            to: 'gateway',
            kind: 'request',
            title: `Agent A calls ${TOOL}`,
            narration: `Inside that connection, Agent A calls ${TOOL} for the checkout service with Joe's access token. The gateway now knows the user from the token and the workload from the connection.`,
            gatewayDoes:
              "Validates Joe's token as in Sign in and reads the tool name from the MCP request.",
            http: { request: callRequest(SESSION_A) },
            inspect: { token: 'joe-access' },
            inPlay: ['agent-a-svid', 'joe-access'],
          },
          {
            from: 'gateway',
            to: 'gateway',
            kind: 'internal',
            title: 'One rule over user, agent and tool',
            narration: `agentgateway evaluates the backend's authorization rule with all three identities: Joe from the token, Agent A from the certificate and ${TOOL} from the request. All three match, so the call is allowed.`,
            gatewayDoes:
              'Evaluates the mcp.authorization rule in CEL and denies any call that this Allow rule does not match.',
            inspect: card(
              CAST.agentA.spiffe,
              'allow',
              'Joe, Agent A and the tool all match the rule, so the call may continue.',
            ),
            inPlay: ['agent-a-svid', 'joe-access'],
            yamlLines: rule,
          },
          {
            from: 'gateway',
            to: 'obs-mcp',
            kind: 'request',
            title: 'The Observability MCP server answers',
            narration:
              "agentgateway forwards the call without Joe's token, which it removed after validation, on its own MCP session with the server. It passes on Agent A's MCP-Protocol-Version, adds headers that name the method and the tool, and streams the result back to Agent A.",
            gatewayDoes:
              'Forwards the allowed call to the Observability MCP backend on its own session with it.',
            http: {
              request: {
                start: 'POST /mcp HTTP/1.1',
                headers: [
                  ['Host', 'metrics.acme.example'],
                  ['Content-Type', 'application/json'],
                  ['Accept', 'text/event-stream, application/json'],
                  ['Mcp-Session-Id', SESSION_UPSTREAM],
                  ['MCP-Protocol-Version', MCP_PROTOCOL_VERSION],
                  ['Mcp-Method', 'tools/call'],
                  ['Mcp-Name', TOOL],
                ],
                body: toolCall,
              },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'text/event-stream']],
                body: wire(
                  'event: message',
                  'data: {"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"checkout p99 latency 2.4 s since 13:52 UTC, baseline 310 ms"}]}}',
                ),
              },
            },
            inPlay: ['agent-a-svid'],
          },
        ],
      },
      {
        id: 'agent-b',
        label: 'Agent B',
        steps: [
          {
            from: 'agent-b',
            to: 'spire',
            kind: 'request',
            title: 'Agent B gets its SVID',
            narration: `Agent B, the logs agent, gets its own X.509-SVID from the Workload API, for ${CAST.agentB.spiffe}.`,
            http: fetchSvid(CAST.agentB.spiffe),
            inspect: { token: 'agent-b-svid' },
            inPlay: ['agent-b-svid'],
          },
          {
            from: 'agent-b',
            to: 'gateway',
            kind: 'request',
            title: 'Mutual TLS succeeds',
            narration:
              "Agent B's SVID chains to the same acme.corp bundle, so the handshake succeeds and the gateway records Agent B's SPIFFE ID. Mutual TLS proves who is calling. It does not decide what the caller may do.",
            gatewayDoes: "Accepts the client SVID and exposes Agent B's ID as source.spiffeId.",
            inspect: { token: 'agent-b-svid' },
            inPlay: ['agent-b-svid', 'gateway-svid'],
            yamlLines: listener,
          },
          {
            from: 'agent-b',
            to: 'gateway',
            kind: 'request',
            title: `Agent B calls ${TOOL}`,
            narration: `Agent A handed Agent B part of the task along with Joe's access token, and Agent B calls ${TOOL} with it. Its tool list never offered ${TOOL}, because the gateway filters tools/list by the same rule.`,
            gatewayDoes: "Validates Joe's token, which passes, and reads the tool name.",
            http: { request: callRequest(SESSION_B) },
            inspect: { token: 'joe-access' },
            inPlay: ['agent-b-svid', 'joe-access'],
          },
          {
            from: 'gateway',
            to: 'agent-b',
            kind: 'response',
            title: 'The gateway denies Agent B',
            narration: `Joe's token is valid, but source.spiffeId is Agent B's, so the rule does not match and nothing else allows the call. agentgateway does not say that a policy denied the call. It returns a generic unknown resource error, and Agent B's tools/list never showed the tool.`,
            gatewayDoes: 'Denies the call without forwarding it and returns a JSON-RPC error.',
            http: {
              response: {
                start: 'HTTP/1.1 400 Bad Request',
                headers: [['Content-Type', 'application/json']],
                body: wire(
                  '{"jsonrpc":"2.0","id":2,"error":',
                  ' {"code":-32602,"message":"unknown resource"}}',
                ),
              },
            },
            inspect: card(
              CAST.agentB.spiffe,
              'deny',
              "source.spiffeId is Agent B's, so the only Allow rule does not match.",
            ),
            inPlay: ['agent-b-svid', 'joe-access'],
            yamlLines: rule,
          },
        ],
      },
    ],
    callouts: [
      {
        kind: 'today',
        text: "agentgateway's SPIFFE support uses X.509-SVIDs on the TLS connection. It does not fetch JWT-SVIDs from the Workload API.",
      },
      {
        kind: 'today',
        text: 'A SPIFFE listener trusts only its own trust domain. Client SVIDs from federated trust domains are rejected.',
      },
      {
        kind: 'today',
        text: 'Which agent may use which tool for which user is a rule you write, as above. A rule can also require roles through roles.anyOf, and EnterpriseAgentgatewayRoleBinding resources grant those roles to callers by their dimensions: named CEL expressions, such as one that reads a JWT claim. There is no built-in agent type or agent registry behind either.',
      },
      {
        kind: 'note',
        text: 'Mutual TLS proves only the immediate peer. If Agent A called the gateway through another service, the gateway would see that service instead.',
      },
      {
        kind: 'note',
        text: 'On a SPIFFE listener, use source.spiffeId in rules. source.identity, which parses Istio-style identities, stays empty there.',
      },
      {
        kind: 'prereq',
        text: 'SPIRE and the SPIFFE CSI driver run in the cluster, with registration entries for the agents and the gateway. The jwt variables need the jwtAuthentication policy from Sign in on the same route.',
      },
    ],
    yaml: {
      title: 'AgentgatewayParameters, Gateway and EnterpriseAgentgatewayPolicy: SPIFFE',
      text: yaml,
    },
    sources: SOURCES,
  };
}

/** Chapter 1: agents prove who they are with SPIFFE X.509-SVIDs over mutual TLS. */
export const spiffe: ChapterDef = {
  slug: 'spiffe',
  n: 1,
  title: 'Agent identity',
  build,
};
