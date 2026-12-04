import { IDPS } from '../stack.ts';
import type { Callout, ChapterContent, ChapterDef, Source, Stack, Step } from '../types.ts';
import {
  GATEWAY_HOST,
  MCP_PROTOCOL_VERSION,
  TRUNC,
  lineRange,
  onWire,
  soloDocs,
  splitUrl,
  wire,
} from './common.ts';
import {
  ATLASSIAN_TOKENS,
  JIRA,
  SRC_ABOUT,
  SRC_ATLASSIAN_3LO,
  SRC_ELICITATIONS,
  SRC_MS_CLAIMS,
  SRC_SETUP,
  STS_HOST,
  atlassianAuthorize,
  brokeredYaml,
  ownerClaim,
} from './jira.ts';
import { joeSignIn } from './joe.ts';

const STS_PATH = '/elicitations/oauth2/token';
const SESSION_AGENT = `d41f7a2c-9e63-4b85-${TRUNC}`;
const SESSION_UPSTREAM = `a83c5e10-6f2d-4b97-${TRUNC}`;
const CLOUD_ID = '7c1e4b2a-93d5-4f08-b6a1-2e9d0c5f8a73';
const STATE_AGAIN = `Rm5tK2wQ8xLz1VcB${TRUNC}`;
const CONSENT_URL = `${JIRA.issuer}/consent?state=${STATE_AGAIN}`;
const TOOL = 'create_issue';

const TOOL_CALL = wire(
  '{"jsonrpc":"2.0","id":3,"method":"tools/call",',
  ' "params":{"name":"create_issue","arguments":{"project":"OPS","type":"Bug",',
  '  "summary":"Checkout p99 latency 2.4 s since 13:52 UTC"}}}',
);

const SOURCES: Source[] = [
  {
    label: 'RFC 8693: OAuth 2.0 Token Exchange',
    url: 'https://www.rfc-editor.org/rfc/rfc8693',
  },
  soloDocs('Agent (upstream-only)', 'documentation/mcp/elicitation/brokered/agent'),
  SRC_ABOUT,
  SRC_SETUP,
  SRC_ELICITATIONS,
  {
    label: 'MCP specification: Elicitation',
    url: 'https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation',
  },
  SRC_ATLASSIAN_3LO,
  {
    label: 'Atlassian: Jira REST API, Issues',
    url: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/',
  },
];

function build(stack: Stack): ChapterContent {
  const idp = IDPS[stack.idp];
  const si = joeSignIn(stack.idp);
  const owner = ownerClaim(stack.idp);
  const at = si.accessToken;
  const yaml = brokeredYaml(si);
  const atlassian = splitUrl(atlassianAuthorize(STATE_AGAIN));
  const ownerChips = owner.chip ? { chips: [owner.chip] } : {};

  const agentCalls = (narration: string): Step => ({
    from: 'agent-a',
    to: 'gateway',
    kind: 'request',
    title: 'Agent A files the ticket',
    narration,
    gatewayDoes:
      "Validates Joe's access token and finds the elicitation token exchange in the backend's policy.",
    http: {
      request: {
        start: `POST ${JIRA.path} HTTP/1.1`,
        headers: [
          ['Host', GATEWAY_HOST],
          ['Authorization', `Bearer ${onWire(at)}`],
          ['Content-Type', 'application/json'],
          ['Accept', 'application/json, text/event-stream'],
          ['Mcp-Session-Id', SESSION_AGENT],
          ['MCP-Protocol-Version', MCP_PROTOCOL_VERSION],
        ],
        body: TOOL_CALL,
      },
    },
    inspect: { token: 'joe-access' },
    inPlay: ['joe-access'],
    yamlLines: lineRange(yaml, 'authentication:', 'jwks:'),
  });

  const asksSts: Step = {
    from: 'gateway',
    to: 'sts',
    kind: 'request',
    title: "The gateway asks the STS for Joe's Jira token",
    narration: `The gateway sends Joe's access token to the STS as the subject token of a token exchange (RFC 8693), with the Jira backend as the resource. The STS validates it with its subject validators and looks up the Jira token stored under Joe's ${owner.claim} and ${JIRA.resource}.`,
    gatewayDoes:
      "Sends a token exchange to the STS elicitation endpoint, with the backend's namespace and name as the resource.",
    http: {
      request: {
        start: `POST ${STS_PATH} HTTP/1.1`,
        headers: [
          ['Host', STS_HOST],
          ['Content-Type', 'application/x-www-form-urlencoded'],
          ['Accept', 'application/json'],
        ],
        body: wire(
          'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Atoken-exchange',
          `&subject_token=${onWire(at)}`,
          '&subject_token_type=urn%3Aietf%3Aparams%3Aoauth%3Atoken-type%3Ajwt',
          `&resource=${encodeURIComponent(JIRA.resource)}`,
        ),
      },
    },
    inPlay: ['joe-access'],
    yamlLines: lineRange(yaml, 'entTokenExchange:', 'elicitation: {}'),
    ...ownerChips,
  };

  const refresh = (title: string, narration: string, inPlay: string[]): Step => ({
    from: 'sts',
    to: 'atlassian',
    kind: 'request',
    title,
    narration,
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
          '&grant_type=refresh_token',
          `&refresh_token=${JIRA.refresh}`,
        ),
      },
    },
    inspect: { token: 'atlassian-refresh' },
    inPlay,
  });

  const forwards = (title: string, narration: string, gatewayDoes: string): Step => ({
    from: 'gateway',
    to: 'jira-mcp',
    kind: 'request',
    title,
    narration,
    gatewayDoes,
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
          ['Mcp-Method', 'tools/call'],
          ['Mcp-Name', TOOL],
        ],
        body: TOOL_CALL,
      },
    },
    inspect: { token: 'atlassian-token' },
    inPlay: ['atlassian-token'],
  });

  const callouts: Callout[] = [
    {
      kind: 'note',
      text: 'This chapter continues Connect Jira, chapter 2, where Joe approved Jira and the OAuth issuer stored his Atlassian tokens in the STS.',
    },
    {
      kind: 'today',
      text: 'Agent A gets a plain HTTP 400 with a JSON body, not an MCP elicitation request, so Agent A must know to show the url to Joe and retry. Connectors, in Open PR, chapter 8, use MCP URL-mode elicitation instead for clients that support it, and give other clients the grant URL in a tool error result, or in error -32603 for prompts and resources.',
    },
    {
      kind: 'today',
      text: 'The STS learns that Joe revoked his consent only when a refresh fails. Until then it keeps serving the stored token, calls with it fail at Atlassian, and the gateway can serve it from its cache for up to 5 minutes.',
    },
    {
      kind: 'note',
      text: "With the consent page turned off, url is Atlassian's authorize URL instead, and Joe goes straight to Atlassian.",
    },
    {
      kind: 'prereq',
      text: `The STS must trust ${idp.name}: add its issuer and keys to tokenExchange.subjectValidators in the Helm values, as the setup guide shows. ${STS_HOST} stands for the STS's address inside the cluster.`,
    },
    { kind: 'prereq', text: owner.prereq },
  ];

  return {
    flow: 'Stored token and re-consent',
    whenToUse:
      "An agent calls a SaaS tool that Joe connected through brokered elicitation. The gateway gets Joe's stored token from the STS and caches it, and asks Joe to approve again only when the token can no longer be refreshed.",
    status: [{ kind: 'enterprise', label: 'Brokered elicitation · Enterprise' }],
    lanes: [
      { id: 'joe', label: 'Joe Blogg', sub: 'browser' },
      { id: 'agent-a', label: 'Agent A', sub: 'triage agent', issuer: 'wl' },
      { id: 'gateway', label: 'agentgateway', sub: 'MCP route' },
      { id: 'sts', label: 'STS', sub: 'token store, OAuth issuer', issuer: 'gw' },
      { id: 'jira-mcp', label: 'Jira MCP', sub: 'Acme MCP server' },
      { id: 'atlassian', label: 'Atlassian', sub: 'OAuth and Jira API', issuer: 'ext' },
    ],
    tokens: [at, ...ATLASSIAN_TOKENS],
    variants: [
      {
        id: 'main',
        label: 'File ticket',
        steps: [
          agentCalls(
            "Agent A asks the Jira MCP server to file a ticket for the latency spike, on the MCP session it opened with Joe's access token from Sign in. The gateway validates that token first.",
          ),
          asksSts,
          refresh(
            'When due, the STS refreshes the Jira token',
            "When less than 10% of the stored token's lifetime remains, the STS first refreshes it at Atlassian's token endpoint with the stored refresh token. Atlassian rotates refresh tokens, so the STS stores the new one it gets back.",
            ['atlassian-refresh', 'atlassian-token'],
          ),
          {
            from: 'sts',
            to: 'gateway',
            kind: 'response',
            title: "The STS returns Joe's Jira token",
            narration:
              "The STS returns the Atlassian access token in a token exchange response. The gateway keeps the answer for up to 5 minutes, and never past the expiry of Joe's access token, so the next calls skip the STS.",
            gatewayDoes:
              "Caches the Jira token for up to 5 minutes, and never past the expiry of Joe's access token.",
            http: {
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [
                  ['Content-Type', 'application/json; charset=utf-8'],
                  ['Cache-Control', 'no-cache, no-store'],
                ],
                body: wire(
                  '{',
                  `  "access_token": "${JIRA.bearer}",`,
                  '  "issued_token_type": "urn:ietf:params:oauth:token-type:access_token",',
                  '  "token_type": "Bearer"',
                  '}',
                ),
              },
            },
            inspect: { token: 'atlassian-token' },
            inPlay: ['joe-access', 'atlassian-token'],
          },
          forwards(
            "The gateway calls Jira MCP with Joe's Jira token",
            "The gateway replaces Joe's access token with his Jira token and forwards the call on its own session with the Jira MCP server. Agent A never sees the Jira token.",
            "Sends the Jira token as the bearer token to the Jira MCP server, in place of Joe's access token.",
          ),
          {
            from: 'jira-mcp',
            to: 'atlassian',
            kind: 'request',
            title: 'Jira MCP creates the issue',
            narration:
              "The Jira MCP server calls the Jira REST API for Joe's site with the same token, so Atlassian files the ticket as Joe. Atlassian checks the write:jira-work scope and Joe's permissions in the project.",
            http: {
              request: {
                start: `POST /ex/jira/${CLOUD_ID}/rest/api/3/issue HTTP/1.1`,
                headers: [
                  ['Host', 'api.atlassian.com'],
                  ['Authorization', `Bearer ${JIRA.bearer}`],
                  ['Content-Type', 'application/json'],
                ],
                body: wire(
                  '{"fields":{"project":{"key":"OPS"},"issuetype":{"name":"Bug"},',
                  ' "summary":"Checkout p99 latency 2.4 s since 13:52 UTC"}}',
                ),
              },
              response: {
                start: 'HTTP/1.1 201 Created',
                headers: [['Content-Type', 'application/json']],
                body: `{"id":"10042","key":"OPS-1287","self":"${TRUNC}/rest/api/3/issue/10042"}`,
              },
            },
            inspect: { token: 'atlassian-token' },
            inPlay: ['atlassian-token'],
          },
          {
            from: 'gateway',
            to: 'agent-a',
            kind: 'response',
            title: 'Agent A gets the ticket key',
            narration:
              'The gateway streams the result back to Agent A, which tells Joe that it filed OPS-1287.',
            gatewayDoes:
              "Streams the Jira MCP server's result back to Agent A on Agent A's session.",
            http: {
              response: {
                start: 'HTTP/1.1 200 OK',
                headers: [['Content-Type', 'text/event-stream']],
                body: wire(
                  'event: message',
                  'data: {"jsonrpc":"2.0","id":3,"result":{"content":[{"type":"text","text":"Created OPS-1287"}]}}',
                ),
              },
            },
            inPlay: ['joe-access'],
          },
        ],
      },
      {
        id: 'revoked',
        label: 'Revoked',
        steps: [
          agentCalls(
            "Agent A files the ticket as before, but Joe has since revoked his consent to Acme's Jira app at Atlassian. Joe's access token is still valid, so the gateway accepts the call.",
          ),
          asksSts,
          refresh(
            'The refresh fails',
            "The stored token is due for a refresh, and Atlassian refuses the refresh token because Joe revoked his consent. The STS resets Joe's Jira connection and starts a new authorization for him at the issuer's consent page.",
            ['atlassian-refresh'],
          ),
          {
            from: 'sts',
            to: 'gateway',
            kind: 'response',
            title: 'The STS answers with a URL for Joe',
            narration:
              'The STS answers 400 with the error token_refresh_failed and, in elicitation_info, the URL where Joe can approve Jira again.',
            gatewayDoes:
              'Reads the url from elicitation_info and stops the call before it reaches the Jira MCP server.',
            http: {
              response: {
                start: 'HTTP/1.1 400 Bad Request',
                headers: [
                  ['Content-Type', 'application/json; charset=utf-8'],
                  ['Cache-Control', 'no-cache, no-store'],
                ],
                body: wire(
                  '{',
                  `  "elicitation_info": {"url": "${CONSENT_URL}"},`,
                  '  "error": "token_refresh_failed",',
                  '  "error_description": "token refresh failed, please re-authorize"',
                  '}',
                ),
              },
            },
            inPlay: ['joe-access'],
          },
          {
            from: 'gateway',
            to: 'agent-a',
            kind: 'response',
            title: 'Agent A gets the URL',
            narration:
              'Agent A gets HTTP 400 with only the URL in a JSON body, and shows Joe the link. This is a plain HTTP response, not an MCP elicitation request.',
            gatewayDoes: 'Returns 400 Bad Request with the url as the whole JSON body.',
            http: {
              response: {
                start: 'HTTP/1.1 400 Bad Request',
                headers: [['Content-Type', 'application/json']],
                body: JSON.stringify({ url: CONSENT_URL }),
              },
            },
            inPlay: ['joe-access'],
          },
          {
            from: 'joe',
            to: 'sts',
            kind: 'request',
            title: 'Joe opens the link and continues',
            narration: `Joe opens the link and selects Continue on the consent page, which the gateway routes to the OAuth issuer in the STS. The issuer checks that the state belongs to a pending authorization and redirects his browser to Atlassian with the same state. Joe does not sign in to ${idp.name} again, because his access token already proved who he is.`,
            http: {
              request: {
                start: `POST ${splitUrl(`${JIRA.issuer}/consent`).path} HTTP/1.1`,
                headers: [
                  ['Host', GATEWAY_HOST],
                  ['Content-Type', 'application/x-www-form-urlencoded'],
                ],
                body: `state=${STATE_AGAIN}&decision=allow`,
              },
              response: {
                start: 'HTTP/1.1 302 Found',
                headers: [['Location', atlassianAuthorize(STATE_AGAIN)]],
              },
            },
            inPlay: [],
          },
          {
            from: 'joe',
            to: 'atlassian',
            kind: 'request',
            title: 'Joe approves Jira access again',
            narration:
              "Joe approves Jira access again on Atlassian's consent screen. Atlassian redirects his browser to the issuer's upstream callback with a code, and the issuer redeems it at Atlassian, stores the new tokens in the STS and shows a page that says Authorization complete.",
            http: {
              request: {
                start: `GET ${atlassian.path} HTTP/1.1`,
                headers: [['Host', atlassian.host]],
              },
            },
            inPlay: [],
            yamlLines: lineRange(yaml, 'chainedAuth:', 'clientName:'),
          },
          forwards(
            'Agent A retries, and the call goes through',
            "Agent A retries the call. The STS now has Joe's new Jira token, the gateway sends it to the Jira MCP server, and the ticket is filed.",
            "Exchanges Joe's access token at the STS again and sends the new Jira token to the Jira MCP server.",
          ),
        ],
      },
    ],
    callouts,
    yaml: { title: 'HTTPRoute and EnterpriseAgentgatewayPolicy: brokered elicitation', text: yaml },
    sources: stack.idp === 'entra' ? [...SOURCES, SRC_MS_CLAIMS] : SOURCES,
  };
}

/** Chapter 7: Agent A files a ticket with Joe's stored Jira token, and Joe approves Jira again. */
export const storedToken: ChapterDef = {
  slug: 'stored-token',
  n: 7,
  title: 'File ticket',
  build,
};
