import { CAST, IDPS } from '../stack.ts';
import type {
  Callout,
  ChapterContent,
  ChapterDef,
  PolicyCard,
  Source,
  Stack,
  Step,
  Token,
} from '../types.ts';
import {
  GATEWAY_HOST,
  MCP_PROTOCOL_VERSION,
  STS_HOST,
  TRUNC,
  lineRange,
  onWire,
  wire,
} from './common.ts';
import { IDP_EXCHANGE, METRICS, backendPolicy } from './idp-exchange.ts';
import { joeSignIn } from './joe.ts';
import {
  CALL_AT,
  SRC_CEL,
  SRC_K8S_SA,
  SRC_RFC8693,
  SRC_STS_ABOUT,
  SRC_STS_DELEGATION,
  SRC_TOKEN_EXCHANGE,
  STS_AUDIENCE,
  STS_ISSUER,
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
  stsValues,
} from './sts.ts';
import type { Exchange } from './sts.ts';

const TOOL = 'query_metrics';
const SESSION_A = `3b8e1f60-9c24-4a7d-${TRUNC}`;
const SESSION_UPSTREAM = `c71a5d93-0e48-4f2b-${TRUNC}`;
const VALUES_COMMENT = '# Helm values of agentgateway Enterprise';

const TOOL_CALL = wire(
  '{"jsonrpc":"2.0","id":4,"method":"tools/call",',
  ` "params":{"name":"${TOOL}","arguments":`,
  '  {"service":"checkout","metric":"latency_p99",',
  '   "window":"1h"}}}',
);

const SOURCES: Source[] = [
  SRC_RFC8693,
  SRC_TOKEN_EXCHANGE,
  SRC_STS_ABOUT,
  SRC_STS_DELEGATION,
  SRC_CEL,
  SRC_K8S_SA,
];

function build(stack: Stack): ChapterContent {
  const idp = IDPS[stack.idp];
  const si = joeSignIn(stack.idp);
  const joe = idp.joeSub;
  const scope = heldScope(si);
  const viaIdp = IDP_EXCHANGE[stack.idp](si);

  const joeAccess = si.accessToken;
  const joeWithMayAct = joeMayAct(stack.idp);
  const agentA = saToken('agent-a');
  const exchanges = {
    delegation: {
      id: 'delegated',
      name: 'Delegated token',
      subject: joeWithMayAct,
      actor: agentA,
      audience: METRICS,
      scope,
      at: CALL_AT,
    },
    impersonation: {
      id: 'impersonated',
      name: 'Impersonation token',
      subject: joeAccess,
      audience: METRICS,
      scope,
      at: CALL_AT,
    },
    unchecked: {
      id: 'delegated-no-may-act',
      name: 'Delegated token without may_act',
      subject: joeAccess,
      actor: agentA,
      audience: METRICS,
      scope,
      at: CALL_AT,
    },
  } satisfies Record<string, Exchange>;

  const clauses = [
    `jwt.sub == "${joe}"`,
    `source.spiffeId == "${CAST.agentA.spiffe}"`,
    `mcp.tool.name == "${TOOL}"`,
  ];
  const card: PolicyCard = {
    expression: clauses.join(' && '),
    bindings: [
      ['jwt.sub', joe],
      ['source.spiffeId', CAST.agentA.spiffe],
      ['mcp.tool.name', TOOL],
    ],
    decision: 'allow',
    reason: 'Joe, Agent A and the tool all match the rule, so the call may continue.',
  };

  const delegationYaml = (actor: boolean) =>
    wire(
      VALUES_COMMENT,
      ...stsValues(si),
      '---',
      ...exchangePolicy(
        { name: 'observability-delegation', namespace: 'tools' },
        'observability-mcp',
        METRICS,
        scope,
        actor,
      ),
      '',
    );
  const yaml = delegationYaml(true);
  const impersonationYaml = delegationYaml(false);
  const uncheckedYaml = wire(
    VALUES_COMMENT,
    ...stsValues(si, true),
    '---',
    ...exchangePolicy(
      { name: 'observability-delegation', namespace: 'tools' },
      'observability-mcp',
      METRICS,
      scope,
    ),
    '---',
    backendPolicy(true, 'observability-tools', [
      '    mcp:',
      '      authorization:',
      '        action: Allow',
      '        policy:',
      '          matchExpressions:',
      // A folded scalar joins these lines with spaces, giving exactly the card's expression.
      '          - >-',
      `            ${clauses[0]}`,
      `            && ${clauses[1]}`,
      `            && ${clauses[2]}`,
    ]),
  );
  const exchangeLines = (text: string) => lineRange(text, 'oauthTokenExchange:', 'scopes:');

  const agentCalls = (bearer: Token, actor: Token | undefined, narration: string): Step => {
    const headers: [string, string][] = [
      ['Host', GATEWAY_HOST],
      ['Authorization', `Bearer ${onWire(bearer)}`],
    ];
    if (actor) headers.push(['X-Actor-Token', onWire(actor)]);
    headers.push(
      ['Content-Type', 'application/json'],
      ['Accept', 'application/json, text/event-stream'],
      ['Mcp-Session-Id', SESSION_A],
      ['MCP-Protocol-Version', MCP_PROTOCOL_VERSION],
    );
    return {
      from: 'agent-a',
      to: 'gateway',
      kind: 'request',
      title: `Agent A calls ${TOOL} for Joe`,
      narration,
      gatewayDoes:
        "Validates Joe's access token with the jwtAuthentication policy from Sign in and keeps it on the request, because preserveToken is set.",
      http: { request: { start: 'POST /mcp HTTP/1.1', headers, body: TOOL_CALL } },
      inspect: { token: actor ? actor.id : bearer.id },
      inPlay: actor ? [bearer.id, actor.id] : [bearer.id],
    };
  };

  const checks = (inPlay: string[], narration: string, yamlLines?: [number, number]): Step => ({
    from: 'gateway',
    to: 'gateway',
    kind: 'internal',
    title: 'The gateway checks Joe, Agent A and the tool',
    narration,
    gatewayDoes:
      'Evaluates the backend.mcp.authorization rule in CEL before it exchanges any token.',
    inspect: { policy: card },
    inPlay,
    ...(yamlLines ? { yamlLines } : {}),
  });
  const checksAsBefore = (inPlay: string[]) =>
    checks(
      inPlay,
      "agentgateway evaluates the rule from Agent identity, chapter 1, over Joe's token, Agent A's SPIFFE ID from the mutual TLS connection, and the tool. If it did not match, the call would end here with the unknown resource error, before any exchange.",
    );

  const asksSts = (x: Exchange, narration: string, gatewayDoes: string, text: string): Step => ({
    from: 'gateway',
    to: 'sts',
    kind: 'request',
    title: 'The gateway asks the STS for a token',
    narration,
    gatewayDoes,
    http: { request: stsRequest(x) },
    inPlay: x.actor ? [x.subject.id, x.actor.id] : [x.subject.id],
    yamlLines: exchangeLines(text),
  });

  const mints = (x: Exchange, narration: string, text: string): Step => ({
    from: 'sts',
    to: 'gateway',
    kind: 'response',
    title: 'The STS mints a token for the Observability MCP server',
    narration,
    gatewayDoes: 'Caches the new token for the incoming tokens until shortly before it expires.',
    http: { response: stsResponse(x) },
    inspect: { token: x.id },
    inPlay: [...(x.actor ? [x.subject.id, x.actor.id] : [x.subject.id]), x.id],
    yamlLines: lineRange(text, `issuer: ${STS_ISSUER}`, 'tokenExpiration:'),
  });

  const forwards = (minted: Token, narration: string, gatewayDoes: string): Step => ({
    from: 'gateway',
    to: 'obs-mcp',
    kind: 'request',
    title: 'The gateway forwards the call with the new token',
    narration,
    gatewayDoes,
    http: {
      request: {
        start: 'POST /mcp HTTP/1.1',
        headers: [
          ['Host', 'metrics.acme.example'],
          ['Authorization', `Bearer ${onWire(minted)}`],
          ['Content-Type', 'application/json'],
          ['Accept', 'text/event-stream, application/json'],
          ['Mcp-Session-Id', SESSION_UPSTREAM],
          ['MCP-Protocol-Version', MCP_PROTOCOL_VERSION],
          ['Mcp-Method', 'tools/call'],
          ['Mcp-Name', TOOL],
        ],
        body: TOOL_CALL,
      },
    },
    inspect: { token: minted.id },
    inPlay: [minted.id],
  });

  const answers = (minted: Token, narration: string): Step => ({
    from: 'obs-mcp',
    to: 'gateway',
    kind: 'response',
    title: 'The Observability MCP server answers',
    narration,
    gatewayDoes: "Streams the server's result back to Agent A on Agent A's session.",
    http: {
      response: {
        start: 'HTTP/1.1 200 OK',
        headers: [['Content-Type', 'text/event-stream']],
        body: wire(
          'event: message',
          'data: {"jsonrpc":"2.0","id":4,"result":{"content":[{"type":"text","text":"checkout p99 latency 2.4 s since 13:52 UTC, baseline 310 ms"}]}}',
        ),
      },
    },
    inspect: { token: minted.id },
    inPlay: [minted.id],
  });

  const delegated = stsToken(exchanges.delegation);
  const impersonated = stsToken(exchanges.impersonation);
  const unchecked = stsToken(exchanges.unchecked);
  const replaces =
    'Removes the incoming tokens, sends the new token as the bearer token, and forwards the call on its own MCP session with the server.';
  const viaSts =
    "Sends Joe's token as subject_token and the X-Actor-Token header as actor_token, with the audience and scope from the policy.";

  const callouts: Callout[] = [
    {
      kind: 'today',
      text: "The actor is a token, such as Agent A's service account token, not Agent A's SPIFFE ID. The STS does not take the actor from the mutual TLS connection.",
    },
    {
      kind: 'today',
      text: 'A backend has one auth mechanism, so the gateway cannot exchange or inject a token for the Observability MCP server and also mint a WIMSE proof for it. A bearer token the caller already sends can still be bound to such a proof with bindAccessToken.',
    },
    {
      kind: 'note',
      text: 'Agents can also call the STS directly, as the Delegation page of the agentgateway docs shows. This chapter shows the gateway doing the exchange for them.',
    },
    {
      kind: 'note',
      text: "skipMayActClaimValidation, in the No may_act variant, lets the STS accept any actor that its actor validators accept, for any user, so turn it on only in trusted environments. The CEL rule on source.spiffeId then becomes the only control over which agent may act for which user. That is weaker, because nothing in Joe's token limits his agents any more, but the delegated token still records act. The rule checks the mutual TLS peer, while act names whoever's token was in X-Actor-Token, and the two agree only because each pod holds its own projected token.",
    },
    {
      kind: 'note',
      text: 'The gateway can already have exchanged the tokens when Agent A opened its MCP session, because it forwards that request to the server too. It caches the token it gets for the incoming tokens, so later calls skip the exchange until shortly before that token expires.',
    },
    { kind: 'note', text: viaIdp.callout },
    { kind: 'prereq', text: mayActPrereq(stack.idp) },
    {
      kind: 'prereq',
      text: "Set preserveToken: true on the jwtAuthentication policy from Sign in. Without it the gateway removes Joe's token once it has validated it, and has no subject token left to exchange.",
    },
    {
      kind: 'prereq',
      text: `Agent A's pod mounts a projected service account token for the ${STS_AUDIENCE} audience and sends it in X-Actor-Token. The STS checks that token with a Kubernetes TokenReview, which k8sConfig.audiences turns on. ${STS_HOST} stands for the STS's address inside the cluster, and ${STS_ISSUER} is the issuer it writes into the tokens it mints.`,
    },
  ];

  return {
    flow: 'Token exchange (delegation)',
    whenToUse:
      'An agent calls your own MCP server or API for a user, and the server should see both: the user in sub and the agent in act. The STS mints a short-lived token for that one server, so the agent never holds a token the server accepts.',
    status: [{ kind: 'enterprise', label: 'STS delegation · Enterprise' }],
    lanes: [
      { id: 'agent-a', label: 'Agent A', sub: 'triage agent', issuer: 'wl' },
      { id: 'gateway', label: 'agentgateway', sub: 'MCP route' },
      { id: 'sts', label: 'STS', sub: 'token exchange', issuer: 'gw' },
      { id: 'idp', label: idp.name, sub: 'token endpoint', issuer: 'idp' },
      { id: 'obs-mcp', label: 'Observability MCP', sub: 'metrics' },
    ],
    tokens: [joeWithMayAct, agentA, delegated, joeAccess, impersonated, viaIdp.token, unchecked],
    variants: [
      {
        id: 'delegation',
        label: 'Delegation',
        steps: [
          agentCalls(
            joeWithMayAct,
            agentA,
            `Agent A calls ${TOOL} for Joe, with Joe's access token as the bearer token and its own Kubernetes service account token in X-Actor-Token. Joe's token says whose data this is, and the actor token says which agent is asking.`,
          ),
          checksAsBefore([joeWithMayAct.id, agentA.id]),
          asksSts(
            exchanges.delegation,
            "When it has no cached token for this pair of tokens, agentgateway sends a token exchange (RFC 8693) to the STS. Joe's token is the subject_token, Agent A's token is the actor_token, and the Observability MCP server is the audience.",
            viaSts,
            yaml,
          ),
          {
            from: 'sts',
            to: 'sts',
            kind: 'internal',
            title: 'The STS checks both tokens and may_act',
            narration: `The STS validates Joe's token with ${idp.name}'s keys, and Agent A's token with a Kubernetes TokenReview for the ${STS_AUDIENCE} audience. It then checks that may_act on Joe's token lists Agent A's identity. If it did not, the STS would answer 401 unauthorized_client, and the gateway would fail the call with HTTP 500.`,
            chips: [mayActChip(stack.idp)],
            inspect: { token: joeWithMayAct.id },
            inPlay: [joeWithMayAct.id, agentA.id],
            yamlLines: lineRange(yaml, 'subjectValidators:', 'k8sConfig:'),
          },
          mints(
            exchanges.delegation,
            `The STS signs a token for the Observability MCP server: sub is still Joe, act names Agent A, and scope is ${scope}, the scope the policy asks for, which the ${scopeClaim(si)} claim of Joe's token holds. The STS would answer 400 invalid_scope to a scope that Joe's token does not hold. The token expires after the STS's 5 minutes, or sooner if Joe's token or Agent A's token expires first.`,
            yaml,
          ),
          forwards(
            delegated,
            "agentgateway replaces Joe's token and the X-Actor-Token header with the delegated token and forwards the call. Agent A never holds a token that the Observability MCP server accepts.",
            replaces,
          ),
          answers(
            delegated,
            "The Observability MCP server validates the token with the STS's keys from /.well-known/jwks.json and checks that aud is its own URL. Its logs record Joe as the user and Agent A, from act, as the agent that asked.",
          ),
        ],
      },
      {
        id: 'impersonation',
        label: 'Impersonation',
        yaml: {
          title: 'Helm values and AgentgatewayPolicy: STS impersonation',
          text: impersonationYaml,
        },
        steps: [
          agentCalls(
            joeAccess,
            undefined,
            `Agent A calls ${TOOL} with Joe's access token only. Without an actor token, nothing in the exchange will say that an agent made the call.`,
          ),
          checksAsBefore([joeAccess.id]),
          asksSts(
            exchanges.impersonation,
            "When it has no cached token, agentgateway sends Joe's token to the STS as the subject_token, with no actor_token. RFC 8693 calls this impersonation: the new token stands for Joe alone.",
            "Sends Joe's token as subject_token, with the audience and scope from the policy and no actor token.",
            impersonationYaml,
          ),
          mints(
            exchanges.impersonation,
            "The STS validates Joe's token and, with no actor token, checks no may_act. The token it signs has sub Joe and no act, so the Observability MCP server cannot tell that an agent made the call.",
            impersonationYaml,
          ),
          forwards(
            impersonated,
            "agentgateway replaces Joe's token with the new one and forwards the call. To the server, it looks as if Joe called the tool himself.",
            replaces,
          ),
          answers(
            impersonated,
            "The Observability MCP server validates the token with the STS's keys and logs Joe as the caller. Use impersonation when the server needs only the user, and delegation when it should also know the agent.",
          ),
        ],
      },
      {
        id: 'idp-trust',
        label: 'IdP exchange',
        yaml: viaIdp.yaml,
        steps: [
          agentCalls(
            joeAccess,
            undefined,
            `Agent A calls ${TOOL} with Joe's access token only. Here the Observability MCP server trusts ${idp.name} directly, so the gateway exchanges the token at ${idp.name} instead of the STS.`,
          ),
          checksAsBefore([joeAccess.id]),
          {
            from: 'gateway',
            to: 'idp',
            kind: 'request',
            title: `The gateway asks ${idp.name} for a token`,
            narration: viaIdp.narration,
            gatewayDoes: viaIdp.gatewayDoes,
            http: {
              request: viaIdp.request,
              ...(viaIdp.response ? { response: viaIdp.response } : {}),
            },
            inspect: { token: viaIdp.token.id },
            inPlay: [joeAccess.id, viaIdp.token.id],
            yamlLines: [
              lineRange(viaIdp.yaml.text, '  backend:')[0],
              viaIdp.yaml.text.trimEnd().split('\n').length,
            ],
          },
          forwards(
            viaIdp.token,
            `agentgateway replaces Joe's token with ${idp.name}'s new token and forwards the call. No STS is involved: the Observability MCP server trusts ${idp.name} directly.`,
            `Removes Joe's token, sends ${idp.name}'s token as the bearer token, and forwards the call on its own MCP session with the server.`,
          ),
          answers(
            viaIdp.token,
            `The Observability MCP server validates the token with ${idp.name}'s published keys and checks that aud is its own. It sees Joe as the user and, at most, the gateway as the client: no token in this variant names Agent A.`,
          ),
        ],
      },
      {
        id: 'no-may-act',
        label: 'No may_act',
        yaml: {
          title:
            'Helm values, AgentgatewayPolicy and EnterpriseAgentgatewayPolicy: delegation without may_act',
          text: uncheckedYaml,
        },
        steps: [
          agentCalls(
            joeAccess,
            agentA,
            `Agent A calls ${TOOL} with Joe's access token and its service account token, as in Delegation, but Joe's token has no may_act. This variant is for identity providers that cannot add the claim.`,
          ),
          checks(
            [joeAccess.id, agentA.id],
            'With may_act unchecked, this rule is the only control over which agent may act for which user. It must name both, Joe from his token and Agent A from its SPIFFE ID, together with the tool.',
            lineRange(uncheckedYaml, '    mcp:', clauses[2]),
          ),
          asksSts(
            exchanges.unchecked,
            "When it has no cached token for this pair of tokens, agentgateway sends the same token exchange as in Delegation, with Joe's token as the subject_token and Agent A's token as the actor_token.",
            viaSts,
            uncheckedYaml,
          ),
          {
            from: 'sts',
            to: 'sts',
            kind: 'internal',
            title: 'The STS skips the may_act check',
            narration: `The STS validates both tokens as in Delegation, but skipMayActClaimValidation is on, so it does not look for may_act. It would now mint a token for Joe with any actor token that passes the TokenReview, so the gateway's rule is what keeps other agents out.`,
            inspect: { token: agentA.id },
            inPlay: [joeAccess.id, agentA.id],
            yamlLines: lineRange(uncheckedYaml, 'skipMayActClaimValidation'),
          },
          mints(
            exchanges.unchecked,
            "The STS signs the token as in Delegation, with act naming Agent A, but without may_act, because Joe's token had none. The Observability MCP server still sees who acted for Joe.",
            uncheckedYaml,
          ),
          forwards(
            unchecked,
            "agentgateway replaces Joe's token and the X-Actor-Token header with the delegated token and forwards the call.",
            replaces,
          ),
          answers(
            unchecked,
            "The Observability MCP server validates the token with the STS's keys and logs Joe as the user and Agent A as the agent, as in Delegation.",
          ),
        ],
      },
    ],
    callouts,
    yaml: { title: 'Helm values and AgentgatewayPolicy: STS delegation', text: yaml },
    sources: [...SOURCES, ...viaIdp.sources],
  };
}

/** Chapter 3: the STS mints a token for Joe that names Agent A as the actor (RFC 8693). */
export const delegation: ChapterDef = {
  slug: 'delegation',
  n: 3,
  title: 'Query metrics',
  build,
};
