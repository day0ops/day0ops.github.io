import { CAST } from '../stack.ts';
import type { ChapterContent, ChapterDef, PolicyCard, Source, Stack } from '../types.ts';
import {
  GATEWAY_HOST,
  MCP_PROTOCOL_VERSION,
  STS_HOST,
  TRUNC,
  lineRange,
  onWire,
  wire,
} from './common.ts';
import { joeSignIn } from './joe.ts';
import {
  CALL_AT,
  SRC_CEL,
  SRC_K8S_SA,
  SRC_KEYCLOAK_EXCHANGE,
  SRC_RFC8693,
  SRC_STS_ABOUT,
  SRC_STS_DELEGATION,
  SRC_TOKEN_EXCHANGE,
  STS_AUDIENCE,
  STS_ISSUER,
  STS_JWKS_URL,
  exchangePolicy,
  heldScope,
  joeMayAct,
  mayActChip,
  mayActPrereq,
  saToken,
  scopeClaim,
  stsRequest,
  stsResponse,
  stsToken,
  value,
} from './sts.ts';
import type { Exchange } from './sts.ts';

const AGENT_B = 'https://agent-b.acme.example';
const LOGS = 'https://logs.acme.example/mcp';
const TOOL = 'search_logs';
const SESSION_B = `f4a72c19-6e3b-4d80-${TRUNC}`;
const SESSION_UPSTREAM = `0d9b3e57-a2c6-41f8-${TRUNC}`;
const A2A_PATH = '/a2a/agent-b';

const TASK = wire(
  '{"jsonrpc":"2.0","id":1,"method":"SendMessage",',
  ` "params":{"message":{"role":"ROLE_USER","messageId":"5c1d8e2a-7b40-4f93-${TRUNC}",`,
  '  "parts":[{"text":"Find checkout errors since 13:52 UTC"}]}}}',
);

const TOOL_CALL = wire(
  '{"jsonrpc":"2.0","id":3,"method":"tools/call",',
  ` "params":{"name":"${TOOL}","arguments":`,
  '  {"service":"checkout","query":"level:error",',
  '   "since":"13:52Z"}}}',
);

const SOURCES: Source[] = [
  SRC_RFC8693,
  {
    label: 'A2A Protocol Specification',
    url: 'https://a2a-protocol.org/latest/specification/',
  },
  SRC_TOKEN_EXCHANGE,
  SRC_STS_ABOUT,
  SRC_STS_DELEGATION,
  SRC_CEL,
  SRC_K8S_SA,
];

function build(stack: Stack): ChapterContent {
  const si = joeSignIn(stack.idp);
  const scope = heldScope(si);
  const joeToken = joeMayAct(stack.idp);
  const agentA = saToken('agent-a');
  const agentB = saToken('agent-b');

  const hop1: Exchange = {
    id: 'agent-b-token',
    name: 'Delegated token for Agent B',
    subject: joeToken,
    actor: agentA,
    audience: AGENT_B,
    scope,
    at: CALL_AT,
  };
  const forAgentB = stsToken(hop1);
  const hop2: Exchange = {
    id: 'logs-token',
    name: 'Delegated token for Logs MCP',
    subject: forAgentB,
    actor: agentB,
    audience: LOGS,
    scope,
    at: CALL_AT + 5,
  };
  const forLogs = stsToken(hop2);

  const agents = `[${[CAST.agentA.k8s, CAST.agentB.k8s].map((sub) => `"${sub}"`).join(', ')}]`;
  // recurse() lists jwt.act and every act nested in it, so the rule checks each actor at any depth.
  const chain = ['has(jwt.act) && jwt.act.recurse("act").all(a,', `a.sub in ${agents})`];
  const card: PolicyCard = {
    expression: chain.join(' '),
    bindings: [['jwt.act', JSON.stringify(value(forAgentB, 'act'))]],
    decision: 'allow',
    reason:
      'The only actor in the chain is Agent A, one of the two agents, so the call may continue.',
  };

  const yaml = wire(
    ...exchangePolicy(
      { name: 'agent-b-delegation', namespace: 'agents' },
      'agent-b',
      AGENT_B,
      scope,
    ),
    '---',
    'apiVersion: agentgateway.dev/v1alpha1',
    'kind: AgentgatewayPolicy',
    'metadata: {name: logs-chain, namespace: tools}',
    'spec:',
    '  targetRefs:',
    '  - {group: gateway.networking.k8s.io, kind: HTTPRoute, name: logs-mcp}',
    '  traffic:',
    '    jwtAuthentication:',
    '      mode: Strict',
    '      providers:',
    `      - issuer: ${STS_ISSUER}`,
    `        audiences: [${AGENT_B}]`,
    '        jwks:',
    '          remote:',
    `            url: ${STS_JWKS_URL}`,
    '      preserveToken: true',
    '    authorization:',
    '      action: Require',
    '      policy:',
    '        matchExpressions:',
    // A folded scalar joins these lines with a space, giving exactly the card's expression.
    '        - >-',
    ...chain.map((line) => `          ${line}`),
    '---',
    ...exchangePolicy({ name: 'logs-delegation', namespace: 'tools' }, 'logs-mcp', LOGS, scope),
    '',
  );
  const firstExchange = lineRange(yaml, 'oauthTokenExchange:', 'scopes:');
  const secondExchange = lineRange(yaml, 'oauthTokenExchange:', 'scopes:', 'logs-delegation');

  return {
    flow: 'Multi-hop delegation',
    whenToUse:
      'One agent hands work to another, and every hop must stay tied to the user. Each exchange nests the previous actor in act, so the last server sees the whole chain, and the gateway can check it in CEL before it exchanges again.',
    status: [{ kind: 'enterprise', label: 'STS delegation · Enterprise' }],
    lanes: [
      { id: 'agent-a', label: 'Agent A', sub: 'triage agent', issuer: 'wl' },
      { id: 'gateway', label: 'agentgateway', sub: 'A2A and MCP routes' },
      { id: 'sts', label: 'STS', sub: 'token exchange', issuer: 'gw' },
      { id: 'agent-b', label: 'Agent B', sub: 'logs agent', issuer: 'wl' },
      { id: 'logs-mcp', label: 'Logs MCP', sub: 'log search' },
    ],
    tokens: [joeToken, agentA, forAgentB, agentB, forLogs],
    variants: [
      {
        id: 'main',
        label: 'Two hops',
        steps: [
          {
            from: 'agent-a',
            to: 'gateway',
            kind: 'request',
            title: 'Agent A hands the log search to Agent B',
            narration:
              "Agent A sends Agent B an A2A task to search the checkout logs, through agentgateway, with Joe's access token and its own service account token in X-Actor-Token. Joe's may_act lists both agents, so each of them can act for him in turn.",
            gatewayDoes:
              'Matches the A2A route to Agent B, whose backend policy exchanges the incoming tokens at the STS.',
            http: {
              request: {
                start: `POST ${A2A_PATH} HTTP/1.1`,
                headers: [
                  ['Host', GATEWAY_HOST],
                  ['Authorization', `Bearer ${onWire(joeToken)}`],
                  ['X-Actor-Token', onWire(agentA)],
                  ['Content-Type', 'application/json'],
                  ['A2A-Version', '1.0'],
                ],
                body: TASK,
              },
            },
            inspect: { token: joeToken.id },
            inPlay: [joeToken.id, agentA.id],
          },
          {
            from: 'gateway',
            to: 'sts',
            kind: 'request',
            title: 'The STS mints a token for Agent B',
            narration:
              "When it has no cached token for this pair of tokens, agentgateway exchanges Joe's token and Agent A's token at the STS, with Agent B as the audience. The STS checks that may_act lists Agent A and mints a token with sub Joe and act naming Agent A.",
            gatewayDoes:
              "Sends Joe's token as subject_token and Agent A's token as actor_token, with Agent B's URL as the audience.",
            chips: [mayActChip(stack.idp)],
            http: { request: stsRequest(hop1), response: stsResponse(hop1) },
            inspect: { token: forAgentB.id },
            inPlay: [joeToken.id, agentA.id, forAgentB.id],
            yamlLines: firstExchange,
          },
          {
            from: 'gateway',
            to: 'agent-b',
            kind: 'request',
            title: 'Agent B gets the task and a token for it',
            narration:
              'agentgateway replaces both incoming tokens with the new one and forwards the task to Agent B. The token is for Agent B, so the Logs MCP server would not accept it directly.',
            gatewayDoes:
              'Removes the incoming tokens and forwards the task with the new token as the bearer token.',
            http: {
              request: {
                start: `POST ${A2A_PATH} HTTP/1.1`,
                headers: [
                  ['Host', 'agent-b.acme.example'],
                  ['Authorization', `Bearer ${onWire(forAgentB)}`],
                  ['Content-Type', 'application/json'],
                  ['A2A-Version', '1.0'],
                ],
                body: TASK,
              },
            },
            inspect: { token: forAgentB.id },
            inPlay: [forAgentB.id],
          },
          {
            from: 'agent-b',
            to: 'gateway',
            kind: 'request',
            title: `Agent B calls ${TOOL}`,
            narration: `Agent B calls ${TOOL} on the Logs MCP server through agentgateway, with the token that came with the task as the bearer token and its own service account token in X-Actor-Token. agentgateway accepts only tokens that the STS minted for Agent B.`,
            gatewayDoes:
              "Validates the bearer token with jwtAuthentication against the STS's keys and Agent B's audience, and keeps it on the request.",
            http: {
              request: {
                start: 'POST /mcp/logs HTTP/1.1',
                headers: [
                  ['Host', GATEWAY_HOST],
                  ['Authorization', `Bearer ${onWire(forAgentB)}`],
                  ['X-Actor-Token', onWire(agentB)],
                  ['Content-Type', 'application/json'],
                  ['Accept', 'application/json, text/event-stream'],
                  ['Mcp-Session-Id', SESSION_B],
                  ['MCP-Protocol-Version', MCP_PROTOCOL_VERSION],
                ],
                body: TOOL_CALL,
              },
            },
            inspect: { token: agentB.id },
            inPlay: [forAgentB.id, agentB.id],
            yamlLines: lineRange(yaml, 'jwtAuthentication:', 'preserveToken:'),
          },
          {
            from: 'gateway',
            to: 'gateway',
            kind: 'internal',
            title: 'The gateway checks the delegation chain',
            narration:
              'Before it exchanges again, agentgateway checks the act chain of the token: recurse("act") walks from jwt.act through every act nested in it, and each actor must be Agent A or Agent B. A token without act, with any other agent anywhere in its chain, or with an act that is not an object, which recurse() rejects as an error, would get HTTP 403 here.',
            gatewayDoes:
              'Evaluates the traffic.authorization rule in CEL over the act chain of the token.',
            inspect: { policy: card },
            inPlay: [forAgentB.id, agentB.id],
            yamlLines: lineRange(yaml, 'authorization:', chain[chain.length - 1]),
          },
          {
            from: 'gateway',
            to: 'sts',
            kind: 'request',
            title: 'The STS nests Agent A under Agent B',
            narration:
              "When it has no cached token for this pair, agentgateway exchanges again, with the token for Agent B as the subject_token and Agent B's token as the actor_token. The STS validates the subject token with its own keys, checks that may_act still lists Agent B, and moves the earlier act inside the new one. If Joe's may_act did not list Agent B, the STS would answer 401 unauthorized_client here, and Agent B would get HTTP 500.",
            gatewayDoes:
              "Sends the token for Agent B as subject_token and Agent B's token as actor_token, with the Logs MCP server as the audience.",
            http: { request: stsRequest(hop2), response: stsResponse(hop2) },
            inspect: { token: forLogs.id },
            inPlay: [forAgentB.id, agentB.id, forLogs.id],
            yamlLines: secondExchange,
          },
          {
            from: 'gateway',
            to: 'logs-mcp',
            kind: 'request',
            title: 'Logs MCP sees Joe, Agent B and Agent A',
            narration:
              "agentgateway replaces both incoming tokens with the new one and forwards the call. The Logs MCP server validates it with the STS's keys, and its act chain reads Agent B, then Agent A, all for Joe.",
            gatewayDoes:
              'Removes the incoming tokens, sends the new token as the bearer token, and forwards the call on its own MCP session with the server.',
            http: {
              request: {
                start: 'POST /mcp HTTP/1.1',
                headers: [
                  ['Host', 'logs.acme.example'],
                  ['Authorization', `Bearer ${onWire(forLogs)}`],
                  ['Content-Type', 'application/json'],
                  ['Accept', 'text/event-stream, application/json'],
                  ['Mcp-Session-Id', SESSION_UPSTREAM],
                  ['MCP-Protocol-Version', MCP_PROTOCOL_VERSION],
                  ['Mcp-Method', 'tools/call'],
                  ['Mcp-Name', TOOL],
                ],
                body: TOOL_CALL,
              },
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'text/event-stream']],
                body: wire(
                  'event: message',
                  'data: {"jsonrpc":"2.0","id":3,"result":{"content":[{"type":"text","text":"312 checkout errors since 13:52 UTC, most are payment provider timeouts"}]}}',
                ),
              },
            },
            inspect: { token: forLogs.id },
            inPlay: [forLogs.id],
          },
          {
            from: 'agent-b',
            to: 'gateway',
            kind: 'response',
            title: 'Agent B answers Agent A',
            narration:
              'Agent B completes the task with what the logs show, and agentgateway returns its answer to Agent A as the response to the A2A request.',
            gatewayDoes: "Returns Agent B's response to Agent A on the A2A route.",
            http: {
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'application/json']],
                body: wire(
                  `{"jsonrpc":"2.0","id":1,"result":{"task":{"id":"8f3e6b21-${TRUNC}",`,
                  ` "contextId":"2a7c9d40-${TRUNC}","status":{"state":"TASK_STATE_COMPLETED"},`,
                  ` "artifacts":[{"artifactId":"c6e1f8a3-${TRUNC}",`,
                  '  "parts":[{"text":"312 checkout errors since 13:52 UTC, mostly payment provider timeouts"}]}]}}}',
                ),
              },
            },
            inPlay: [],
          },
        ],
      },
    ],
    callouts: [
      {
        kind: 'today',
        text: "The actor is a token, such as an agent's service account token, not the agent's SPIFFE ID. The STS does not take the actor from the mutual TLS connection.",
      },
      {
        kind: 'today',
        text: 'A backend has one auth mechanism, so the gateway cannot exchange or inject a token for a hop and also mint a WIMSE proof for it. A bearer token the caller already sends can still be bound to such a proof with bindAccessToken.',
      },
      {
        kind: 'note',
        text: 'The STS checks may_act only for the newest actor; earlier actors were checked when their own hop was exchanged. The CEL rule on the Logs MCP route checks the whole chain before the gateway exchanges again.',
      },
      {
        kind: 'note',
        text: `Each token carries the scope its policy asks for, and at each hop the STS answers 400 invalid_scope to any scope that the incoming token does not hold: the ${scopeClaim(si)} claim of Joe's token at the first hop, and the scope that the STS wrote into the token for Agent B at the second. The chain cannot widen it.`,
      },
      {
        kind: 'note',
        text: "The gateway caches each new token for the incoming tokens it came from, so Agent B's next search skips both exchanges until shortly before a token expires. No token outlives the token it was exchanged from.",
      },
      {
        kind: 'prereq',
        text: "Joe's may_act must list every agent in the chain. The STS copies it unchanged into each token it mints, so no hop can add an agent.",
      },
      { kind: 'prereq', text: mayActPrereq(stack.idp) },
      {
        kind: 'prereq',
        text: `The STS runs with the Helm values from Query metrics, chapter 3, and validates the tokens it minted itself with its own keys. Like Agent A, Agent B mounts a projected service account token for the ${STS_AUDIENCE} audience, which the STS checks with a Kubernetes TokenReview. ${STS_HOST} stands for the STS's address inside the cluster.`,
      },
      {
        kind: 'prereq',
        text: `An AgentgatewayBackend named agent-b, of type a2a, points at agent-b.acme.example, and an HTTPRoute sends ${A2A_PATH} to it. An HTTPRoute named logs-mcp sends /mcp/logs to the logs-mcp MCP backend at logs.acme.example.`,
      },
    ],
    yaml: {
      title: 'AgentgatewayPolicy: delegation on each hop and a CEL check of the chain',
      text: yaml,
    },
    sources: stack.idp === 'keycloak' ? [...SOURCES, SRC_KEYCLOAK_EXCHANGE] : SOURCES,
  };
}

/** Chapter 4: Agent A hands a task to Agent B, and each hop nests the previous actor in act. */
export const multiHop: ChapterDef = {
  slug: 'multi-hop',
  n: 4,
  title: 'Hand off logs',
  build,
};
