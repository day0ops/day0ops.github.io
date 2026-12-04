import { CAST, CLOUDS, ENTRA, IDPS } from '../stack.ts';
import type {
  Callout,
  ChapterContent,
  ChapterDef,
  HttpMessage,
  Lane,
  Source,
  Stack,
  StatusChip,
  Step,
  Token,
} from '../types.ts';
import {
  GATEWAY_HOST,
  TRUNC,
  formBody,
  lineRange,
  onWire,
  soloDocs,
  tokenRequest,
  wire,
} from './common.ts';
import { SRC_MS_OBO, SRC_RFC7523, entraOboRequest, entraPreset } from './idp-exchange.ts';
import { ENTRA_KID, joeSignIn } from './joe.ts';
import type { JoeSignIn } from './joe.ts';
import { CALL_AT, K8S_KID, SRC_K8S_SA, SRC_RFC8693 } from './sts.ts';

const { T0 } = CAST;

const ROUTE = '/v1/chat/completions';
const PROMPT = `Summarize the checkout p99 latency spike in these metrics: ${TRUNC}`;
const ANSWER = 'p99 rose from 380 ms to 2.4 s at 23:41, when calls to payments began timing out.';
const MAX_TOKENS = 1024;
const USAGE = { prompt: 412, completion: 96 };
const GATEWAY_K8S = 'system:serviceaccount:agentgateway-system:agentgateway';

/** The Kubernetes service account token that a cloud's webhook projects into the gateway's pod. */
function gatewaySa(audience: string, lifetime: number): Token {
  const iat = T0 - 600;
  return {
    id: 'gateway-sa',
    name: "The gateway's service account token",
    issuer: 'wl',
    issuerLabel: 'Kubernetes',
    type: 'sa-token',
    format: 'jwt',
    header: { alg: 'RS256', kid: K8S_KID },
    claims: [
      { key: 'iss', value: CAST.k8sIssuer },
      { key: 'sub', value: GATEWAY_K8S },
      { key: 'aud', value: [audience] },
      {
        key: 'kubernetes.io',
        value: {
          namespace: 'agentgateway-system',
          pod: {
            name: 'agentgateway-7d4b9c6f58-h2xq9',
            uid: 'f3a8c1d6-9e24-4b7a-8c05-2d6e9b1f4a73',
          },
          serviceaccount: { name: 'agentgateway', uid: '5b9e2f74-1c8d-4a36-b7e0-9f3d6a2c8e15' },
        },
      },
      { key: 'jti', value: '0c7e3a91-6f2d-4b58-a9e4-8d1b5c7f2a60' },
      { key: 'iat', value: iat },
      { key: 'nbf', value: iat },
      { key: 'exp', value: iat + lifetime },
    ],
    note: `The kubelet projects it into the gateway's pod for the ${audience} audience and replaces it before it expires.`,
  };
}

/** Agent A's chat completion on the LLM route, with Joe's access token in the Per user variant. */
function chatCall(model: string, joe?: Token): HttpMessage {
  const auth: [string, string][] = joe ? [['Authorization', `Bearer ${onWire(joe)}`]] : [];
  return {
    start: `POST ${ROUTE} HTTP/1.1`,
    headers: [['Host', GATEWAY_HOST], ...auth, ['Content-Type', 'application/json']],
    body: wire(
      `{"model":"${model}","max_tokens":${MAX_TOKENS},`,
      ` "messages":[{"role":"user","content":"${PROMPT}"}]}`,
    ),
  };
}

const json = (body: string): HttpMessage => ({
  start: 'HTTP/1.1 200 OK',
  headers: [['Content-Type', 'application/json']],
  body,
});

/** The chat completion that Agent A gets back. */
function chatAnswer(model: string): HttpMessage {
  const { prompt, completion } = USAGE;
  return json(
    wire(
      `{"id":"${TRUNC}","object":"chat.completion","created":${CALL_AT + 2},"model":"${model}",`,
      ` "choices":[{"index":0,"message":{"role":"assistant","content":"${ANSWER}"},"finish_reason":"stop"}],`,
      ` "usage":{"prompt_tokens":${prompt},"completion_tokens":${completion},"total_tokens":${prompt + completion}}}`,
    ),
  );
}

const backendRef = (name: string) =>
  `{group: agentgateway.dev, kind: AgentgatewayBackend, name: ${name}}`;

/**
 * AgentgatewayParameters that annotate the gateway's service account, and the Gateway that uses
 * them.
 * @param annotations the service account annotations.
 * @param deployment overlay lines under `spec:` for the gateway's Deployment.
 */
function gatewayDocs(annotations: string[], deployment: string[] = []): string[] {
  return [
    'apiVersion: agentgateway.dev/v1alpha1',
    'kind: AgentgatewayParameters',
    'metadata: {name: models, namespace: agentgateway-system}',
    'spec:',
    '  serviceAccount:',
    '    metadata:',
    '      annotations:',
    ...annotations.map((line) => `        ${line}`),
    ...deployment,
    '---',
    'apiVersion: gateway.networking.k8s.io/v1',
    'kind: Gateway',
    'metadata: {name: agentgateway, namespace: agentgateway-system}',
    'spec:',
    '  gatewayClassName: enterprise-agentgateway',
    '  infrastructure:',
    '    parametersRef: {group: agentgateway.dev, kind: AgentgatewayParameters, name: models}',
    '  listeners:',
    '  - name: https',
    '    protocol: HTTPS',
    '    port: 443',
    '    tls:',
    '      mode: Terminate',
    '      certificateRefs: [{name: gateway-tls}]',
    '    allowedRoutes:',
    '      namespaces: {from: All}',
    '---',
  ];
}

/** The AI backend for the model, and the HTTPRoute that sends the LLM route to it. */
function modelDocs(name: string, provider: string[]): string[] {
  return [
    'apiVersion: agentgateway.dev/v1alpha1',
    'kind: AgentgatewayBackend',
    `metadata: {name: ${name}, namespace: models}`,
    'spec:',
    '  ai:',
    '    provider:',
    ...provider,
    '---',
    'apiVersion: gateway.networking.k8s.io/v1',
    'kind: HTTPRoute',
    'metadata: {name: models, namespace: models}',
    'spec:',
    '  parentRefs:',
    '  - {name: agentgateway, namespace: agentgateway-system}',
    '  rules:',
    '  - matches:',
    `    - path: {type: Exact, value: ${ROUTE}}`,
    '    backendRefs:',
    `    - ${backendRef(name)}`,
    '---',
  ];
}

/** A backend for a token endpoint that an exchange preset calls over TLS. */
function staticDoc(name: string, host: string): string[] {
  return [
    'apiVersion: agentgateway.dev/v1alpha1',
    'kind: AgentgatewayBackend',
    `metadata: {name: ${name}, namespace: models}`,
    'spec:',
    '  static:',
    `    host: ${host}`,
    '    port: 443',
    '  policies:',
    '    tls:',
    `      sni: ${host}`,
    '---',
  ];
}

/** The jwtAuthentication policy from Sign in, on the LLM route. */
function jwtDoc(si: JoeSignIn, preserveToken: boolean): string[] {
  return [
    'apiVersion: enterpriseagentgateway.solo.io/v1alpha1',
    'kind: EnterpriseAgentgatewayPolicy',
    'metadata: {name: models-authn, namespace: models}',
    'spec:',
    '  targetRefs:',
    '  - {group: gateway.networking.k8s.io, kind: HTTPRoute, name: models}',
    '  traffic:',
    '    jwtAuthentication:',
    '      mode: Strict',
    '      providers:',
    `      - issuer: ${si.issuer}`,
    `        audiences: [${si.audience}]`,
    '        jwks:',
    '          remote:',
    `            url: ${si.jwksUrl}`,
    ...(preserveToken ? ['      preserveToken: true'] : []),
    '---',
  ];
}

/** A backend policy on the model's backend; `body` holds the lines under `backend:`. */
function policyDoc(enterprise: boolean, name: string, target: string, body: string[]): string[] {
  return [
    enterprise
      ? 'apiVersion: enterpriseagentgateway.solo.io/v1alpha1'
      : 'apiVersion: agentgateway.dev/v1alpha1',
    enterprise ? 'kind: EnterpriseAgentgatewayPolicy' : 'kind: AgentgatewayPolicy',
    `metadata: {name: ${name}, namespace: models}`,
    'spec:',
    '  targetRefs:',
    `  - ${backendRef(target)}`,
    '  backend:',
    ...body,
    '',
  ];
}

/** What one cloud adds to the chapter. */
interface CloudFlow {
  tokenService: Omit<Lane, 'id'>;
  model: Omit<Lane, 'id'>;
  perUser: StatusChip;
  banner?: string;
  tokens: Token[];
  main: Step[];
  yaml: { title: string; text: string };
  perUserSteps: Step[];
  perUserYaml?: { title: string; text: string };
  callouts: Callout[];
  sources: Source[];
}

/** Agent A's call in the Per user variant, which carries Joe's access token and the variant's chip. */
function perUserCall(
  si: JoeSignIn,
  model: string,
  chip: StatusChip,
  narration: string,
  gatewayDoes: string,
  yamlLines?: [number, number],
): Step {
  return {
    from: 'agent-a',
    to: 'gateway',
    kind: 'request',
    title: 'Agent A calls the model for Joe',
    narration,
    gatewayDoes,
    http: { request: chatCall(model, si.accessToken) },
    inspect: { token: 'joe-access' },
    inPlay: ['joe-access'],
    chips: [chip],
    ...(yamlLines ? { yamlLines } : {}),
  };
}

function answerStep(model: string, narration: string, gatewayDoes: string): Step {
  return {
    from: 'gateway',
    to: 'agent-a',
    kind: 'response',
    title: 'Agent A gets the answer',
    narration,
    gatewayDoes,
    http: { response: chatAnswer(model) },
    inPlay: [],
  };
}

// --- AWS ---

const AWS = {
  account: '111122223333',
  region: 'us-east-1',
  model: 'amazon.nova-pro-v1:0',
  host: 'bedrock-runtime.us-east-1.amazonaws.com',
  sts: 'sts.us-east-1.amazonaws.com',
};
const AMZ_DATE = new Date(CALL_AT * 1000).toISOString().replace(/[-:]|\.\d+/g, '');
const AMZ_DAY = AMZ_DATE.slice(0, 8);
// STS issues one-hour sessions unless DurationSeconds asks otherwise.
const AWS_EXPIRES = new Date((CALL_AT + 3600) * 1000).toISOString().replace('.000', '');
// The gateway signs Bedrock calls itself, offering the signer only Host, Content-Type, Date,
// x-amz-* and x-amzn-* headers.
const GATEWAY_SIGNED_HEADERS = 'content-type;host;x-amz-date;x-amz-security-token';
// The AWS SDK signs its own STS calls, with every header it sets before signing but User-Agent.
const SDK_SIGNED_HEADERS =
  'content-length;content-type;host;x-amz-date;x-amz-security-token;x-amz-user-agent';
// aws-sdk-sts 1.128.0 on aws-types 1.7.0, the SDK versions agentgateway 2026.12 builds with.
const STS_USER_AGENT = `aws-sdk-rust/1.7.0 ua/2.1 api/sts/1.128.0 ${TRUNC}`;

/** One AWS role session: the role it assumes and the temporary credentials STS returns. */
interface AwsSession {
  role: string;
  roleId: string;
  name: string;
  key: string;
  secret: string;
  sessionToken: string;
  signature: string;
}

const roleArn = (role: string) => `arn:aws:iam::${AWS.account}:role/${role}`;
const sessionArn = (s: AwsSession) =>
  `arn:aws:sts::${AWS.account}:assumed-role/${s.role}/${s.name}`;

/** The request ids of the two STS responses. */
const STS_REQUEST_IDS = {
  web: '7f3c9a2e-5b1d-4e8a-9c6f-2d4b8e1a6f93',
  assume: 'b2e8d4a1-9c3f-4a7e-8d5b-6f1c3e9a2d47',
};

/** The gateway's session from IRSA, named the way the AWS SDK names web identity sessions. */
const GATEWAY_SESSION: AwsSession = {
  role: 'agentgateway-bedrock',
  roleId: 'AROA5HZQ2XKL4NV7TQ8MD',
  name: `web-identity-token-${CALL_AT * 1000}`,
  key: 'ASIA5HZQ2XKLM7RTN4WB',
  secret: `wJx9Lq2Rv7Tk4Nm8Pc3Y${TRUNC}`,
  sessionToken: `IQoJb3JpZ2luX2VjEJr${TRUNC}`,
  signature: `8f3a1c9e2b7d4f60${TRUNC}`,
};

/**
 * The IRSA session that signs AssumeRole. The assume-role path asks the AWS SDK's credential chain
 * again, so this is a fresh session from AssumeRoleWithWebIdentity, not GATEWAY_SESSION.
 */
const SOURCE_SESSION: AwsSession = {
  ...GATEWAY_SESSION,
  key: 'ASIA5HZQ2XKLR4JDV8CS',
  secret: `Hn3Vb7Xq5Lt2Wm9Rk4Pz${TRUNC}`,
  sessionToken: `IQoJb3JpZ2luX2VjEKa${TRUNC}`,
  signature: `c47e1b8d3a9f2e65${TRUNC}`,
};

function joeSession(sub: string): AwsSession {
  return {
    role: 'bedrock-per-user',
    roleId: 'AROA5HZQ2XKLB3W9RC6PY',
    name: sub,
    key: 'ASIA5HZQ8VCNP3DKW6YF',
    secret: `Kp4Wn8Xr2Lv6Tq9Zm3Bc${TRUNC}`,
    sessionToken: `IQoJb3JpZ2luX2VjEKt${TRUNC}`,
    signature: `3b9e7d2a6c1f5e84${TRUNC}`,
  };
}

/**
 * An AWS Query protocol body as the AWS SDK writes one: parameters in the order of the API's
 * input shape, one per line, values percent-encoded. `TRUNC` stays readable.
 */
function awsQuery(params: [string, string][]): string {
  const encode = (value: string) =>
    encodeURIComponent(value)
      .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
      .replaceAll(encodeURIComponent(TRUNC), TRUNC);
  return wire(...params.map(([key, value], i) => `${i ? '&' : ''}${key}=${encode(value)}`));
}

/**
 * The SigV4 headers that sign a request with a session's credentials for one AWS service.
 * @param s the session whose credentials sign.
 * @param service the AWS service the signing key is scoped to.
 * @param signedHeaders the names of the signed headers, in the order SigV4 lists them.
 * @returns X-Amz-Date, X-Amz-Security-Token and Authorization.
 */
function sigv4(s: AwsSession, service: string, signedHeaders: string): [string, string][] {
  return [
    ['X-Amz-Date', AMZ_DATE],
    ['X-Amz-Security-Token', s.sessionToken],
    [
      'Authorization',
      `AWS4-HMAC-SHA256 Credential=${s.key}/${AMZ_DAY}/${AWS.region}/${service}/aws4_request, SignedHeaders=${signedHeaders}, Signature=${s.signature}`,
    ],
  ];
}

/** An STS call from the AWS SDK. Signed calls show the headers that the signature covers. */
function stsRequest(params: [string, string][], signer?: AwsSession): HttpMessage {
  const body = awsQuery(params);
  const signed: [string, string][] = signer
    ? [
        ['Content-Length', String(new TextEncoder().encode(body.replaceAll('\n', '')).length)],
        ['X-Amz-User-Agent', STS_USER_AGENT],
        ...sigv4(signer, 'sts', SDK_SIGNED_HEADERS),
      ]
    : [];
  return {
    start: 'POST / HTTP/1.1',
    headers: [['Host', AWS.sts], ['Content-Type', 'application/x-www-form-urlencoded'], ...signed],
    body,
  };
}

/**
 * The STS response for a session. `before` and `after` are result elements around
 * AssumedRoleUser and Credentials, in the order of the example in the API reference.
 */
function stsResponse(
  action: string,
  s: AwsSession,
  requestId: string,
  { before = [], after = [] }: { before?: string[]; after?: string[] } = {},
): HttpMessage {
  return {
    start: 'HTTP/1.1 200 OK',
    headers: [['Content-Type', 'text/xml']],
    body: wire(
      `<${action}Response xmlns="https://sts.amazonaws.com/doc/2011-06-15/">`,
      `  <${action}Result>`,
      ...before.map((line) => `    ${line}`),
      '    <AssumedRoleUser>',
      `      <Arn>${sessionArn(s)}</Arn>`,
      `      <AssumedRoleId>${s.roleId}:${s.name}</AssumedRoleId>`,
      '    </AssumedRoleUser>',
      '    <Credentials>',
      `      <AccessKeyId>${s.key}</AccessKeyId>`,
      `      <SecretAccessKey>${s.secret}</SecretAccessKey>`,
      `      <SessionToken>${s.sessionToken}</SessionToken>`,
      `      <Expiration>${AWS_EXPIRES}</Expiration>`,
      '    </Credentials>',
      ...after.map((line) => `    ${line}`),
      `  </${action}Result>`,
      '  <ResponseMetadata>',
      `    <RequestId>${requestId}</RequestId>`,
      '  </ResponseMetadata>',
      `</${action}Response>`,
    ),
  };
}

function converse(s: AwsSession): { request: HttpMessage; response: HttpMessage } {
  const { prompt, completion } = USAGE;
  return {
    request: {
      start: `POST /model/${AWS.model}/converse HTTP/1.1`,
      headers: [
        ['Host', AWS.host],
        ['Content-Type', 'application/json'],
        ...sigv4(s, 'bedrock', GATEWAY_SIGNED_HEADERS),
      ],
      body: wire(
        `{"messages":[{"role":"user","content":[{"text":"${PROMPT}"}]}],`,
        ` "inferenceConfig":{"maxTokens":${MAX_TOKENS}}}`,
      ),
    },
    response: json(
      wire(
        `{"output":{"message":{"role":"assistant","content":[{"text":"${ANSWER}"}]}},"stopReason":"end_turn",`,
        ` "usage":{"inputTokens":${prompt},"outputTokens":${completion},"totalTokens":${prompt + completion}},"metrics":{"latencyMs":1840}}`,
      ),
    ),
  };
}

function awsCreds(
  id: string,
  name: string,
  s: AwsSession,
  derivedFrom: string,
  note: string,
): Token {
  return {
    id,
    name,
    issuer: 'ext',
    issuerLabel: 'AWS STS',
    type: 'aws-credentials',
    format: 'opaque',
    derivedFrom,
    claims: [
      { key: 'AccessKeyId', value: s.key },
      { key: 'AssumedRoleUser', value: sessionArn(s) },
      { key: 'Expiration', value: AWS_EXPIRES },
    ],
    note,
  };
}

function aws(stack: Stack, si: JoeSignIn): CloudFlow {
  const sub = IDPS[stack.idp].joeSub;
  const gw = GATEWAY_SESSION;
  const joe = joeSession(sub);
  const sa = gatewaySa('sts.amazonaws.com', 86400);
  const annotation = `eks.amazonaws.com/role-arn: ${roleArn(gw.role)}`;
  const gateway = gatewayDocs([annotation]);
  const bedrock = modelDocs('bedrock', [
    '      bedrock:',
    `        region: ${AWS.region}`,
    `        model: ${AWS.model}`,
  ]);
  const yaml = wire(
    ...gateway,
    ...bedrock,
    ...policyDoc(false, 'bedrock-auth', 'bedrock', ['    auth:', '      aws: {}']),
  );
  const perUserYaml = wire(
    ...gateway,
    ...bedrock,
    ...jwtDoc(si, false),
    ...policyDoc(false, 'bedrock-per-user', 'bedrock', [
      '    auth:',
      '      aws:',
      '        assumeRole:',
      `          roleArn: ${roleArn(joe.role)}`,
      '          sessionNameExpression: jwt.sub',
      '          tags:',
      '          - {key: user, expression: jwt.sub}',
    ]),
  );
  const translate = 'Translates the Converse response to a chat completion.';

  return {
    tokenService: { label: 'AWS STS', sub: 'sts.us-east-1', issuer: 'ext' },
    model: { label: 'Bedrock', sub: 'Amazon Nova Pro' },
    perUser: { kind: 'supported', label: 'Per-user attribution · supported' },
    tokens: [
      sa,
      awsCreds(
        'gateway-creds',
        "The gateway's AWS credentials",
        gw,
        'gateway-sa',
        'Temporary credentials: the secret access key only signs requests and never leaves the gateway, and the session token travels in X-Amz-Security-Token.',
      ),
      awsCreds(
        'source-creds',
        "The gateway's fresh IRSA credentials",
        SOURCE_SESSION,
        'gateway-sa',
        'Temporary credentials for agentgateway-bedrock that the AWS SDK gets with a new AssumeRoleWithWebIdentity on each miss of the session cache, only to sign AssumeRole. They are not the cached credentials of the Gateway identity variant.',
      ),
      awsCreds(
        'joe-creds',
        "Joe's session credentials",
        joe,
        'source-creds',
        "Temporary credentials for the role bedrock-per-user, in a session named after Joe's sub. They carry the role's permissions, not Joe's.",
      ),
    ],
    main: [
      {
        from: 'agent-a',
        to: 'gateway',
        kind: 'request',
        title: 'Agent A asks the model',
        narration:
          "Agent A sends a chat completion to the gateway's LLM route, with no cloud credential of its own. The route's backend is Amazon Nova Pro on Bedrock, so the gateway translates the request to the Bedrock Converse API.",
        gatewayDoes:
          'Matches the LLM route and translates the chat completion to a Converse request.',
        http: { request: chatCall(AWS.model) },
        inPlay: [],
        yamlLines: lineRange(yaml, 'bedrock:', 'model:', 'kind: AgentgatewayBackend'),
      },
      {
        from: 'gateway',
        to: 'token-service',
        kind: 'request',
        title: 'The gateway assumes its role with its service account token',
        narration:
          "The IRSA webhook (Amazon EKS Pod Identity Webhook) mounts a service account token for the sts.amazonaws.com audience in the gateway's pod, and sets AWS_ROLE_ARN from the eks.amazonaws.com/role-arn annotation. The AWS SDK's default credential chain finds the token and sends it in AssumeRoleWithWebIdentity, a call that needs no signature because the token is the proof. AWS STS checks it against the cluster's IAM OIDC provider and the role's trust policy, and returns temporary credentials.",
        gatewayDoes:
          "Gets credentials from the AWS SDK's web identity provider, caches them and fetches new ones once 60 seconds or less remain.",
        http: {
          request: stsRequest([
            ['Action', 'AssumeRoleWithWebIdentity'],
            ['Version', '2011-06-15'],
            ['RoleArn', roleArn(gw.role)],
            ['RoleSessionName', gw.name],
            ['WebIdentityToken', onWire(sa)],
          ]),
          response: stsResponse('AssumeRoleWithWebIdentity', gw, STS_REQUEST_IDS.web, {
            before: [
              `<SubjectFromWebIdentityToken>${GATEWAY_K8S}</SubjectFromWebIdentityToken>`,
              '<Audience>sts.amazonaws.com</Audience>',
            ],
            // STS names the IAM OIDC provider by its ARN, the issuer without https://.
            after: [
              `<Provider>arn:aws:iam::${AWS.account}:oidc-provider/${CAST.k8sIssuer.replace(/^https:\/\//, '')}</Provider>`,
            ],
          }),
        },
        inspect: { token: 'gateway-sa' },
        inPlay: ['gateway-sa', 'gateway-creds'],
        yamlLines: lineRange(yaml, 'eks.amazonaws.com/role-arn'),
      },
      {
        from: 'gateway',
        to: 'model',
        kind: 'request',
        title: 'The gateway signs the Converse call with SigV4',
        narration:
          'The gateway signs the Converse request with SigV4, an HMAC over the method, path, signed headers and body hash, with a key derived from the secret access key, the date, the region and the bedrock service. Bedrock sees the AccessKeyId, the session token and the signature, never the secret. It checks the signature and the bedrock:InvokeModel permission of the role, then runs Amazon Nova Pro.',
        gatewayDoes:
          'Signs the request with SigV4 for the bedrock service in us-east-1 with the cached credentials.',
        http: converse(gw),
        inspect: { token: 'gateway-creds' },
        inPlay: ['gateway-creds'],
        yamlLines: lineRange(yaml, '  backend:', 'aws: {}', 'kind: AgentgatewayPolicy'),
      },
      answerStep(
        AWS.model,
        'The gateway translates the answer from Bedrock back to a chat completion for Agent A. No AWS access key was stored anywhere: what AWS trusts is the IAM OIDC provider of the cluster and the trust policy of the role.',
        translate,
      ),
    ],
    yaml: {
      title: 'AgentgatewayParameters, Gateway, backend, route and policy: Bedrock with IRSA',
      text: yaml,
    },
    perUserSteps: [
      perUserCall(
        si,
        AWS.model,
        { kind: 'supported', label: 'Per-user attribution · supported' },
        "Agent A sends the same chat completion with Joe's access token from Sign in, so the gateway knows which user the call is for. The jwtAuthentication policy on the route validates the token and keeps its claims for the backend policy.",
        "Validates Joe's access token with the route's jwtAuthentication policy.",
        lineRange(perUserYaml, 'jwtAuthentication:', 'url:'),
      ),
      {
        from: 'gateway',
        to: 'gateway',
        kind: 'internal',
        title: 'The gateway names the session after Joe',
        narration: `The assumeRole policy evaluates sessionNameExpression and the expression of the user tag, both jwt.sub, against Joe's validated token, so both become ${sub}. A value that is not a valid session name or tag value fails the request before any call to AWS.`,
        gatewayDoes:
          'Evaluates jwt.sub for the session name and the user tag, and rejects the request if either value is invalid.',
        inspect: { token: 'joe-access' },
        inPlay: ['joe-access'],
        yamlLines: lineRange(perUserYaml, 'sessionNameExpression:', '{key: user'),
      },
      {
        from: 'gateway',
        to: 'token-service',
        kind: 'request',
        title: "The gateway opens Joe's session",
        narration: `On a miss of its session cache, the gateway calls AssumeRole for bedrock-per-user with RoleSessionName and the user session tag set to ${sub}, signed with SigV4 using IRSA credentials that the AWS SDK first gets with a fresh AssumeRoleWithWebIdentity, not the cached ones of the Gateway identity variant. AWS STS checks that agentgateway-bedrock may assume the role and tag the session, and returns credentials for a session named after Joe. The gateway caches them per role, session name and tag values, up to 8192 sessions, so Joe's next calls reuse them.`,
        gatewayDoes:
          "On a cache miss, gets fresh IRSA credentials, calls AssumeRole with them and caches Joe's session credentials until 60 seconds before they expire.",
        http: {
          request: stsRequest(
            [
              ['Action', 'AssumeRole'],
              ['Version', '2011-06-15'],
              ['RoleArn', roleArn(joe.role)],
              ['RoleSessionName', sub],
              ['Tags.member.1.Key', 'user'],
              ['Tags.member.1.Value', sub],
            ],
            SOURCE_SESSION,
          ),
          response: stsResponse('AssumeRole', joe, STS_REQUEST_IDS.assume),
        },
        inspect: { token: 'joe-creds' },
        inPlay: ['source-creds', 'joe-creds'],
        yamlLines: lineRange(perUserYaml, 'assumeRole:', 'roleArn:', 'kind: AgentgatewayPolicy'),
      },
      {
        from: 'gateway',
        to: 'model',
        kind: 'request',
        title: "The gateway signs the call with Joe's session",
        narration: `The gateway signs the Converse request with SigV4 using the credentials of Joe's session. CloudTrail shows ${sessionArn(joe)} as the caller of every call it logs, and IAM conditions can read the tag as aws:PrincipalTag/user.`,
        gatewayDoes: "Signs the request with SigV4 with the credentials of Joe's session.",
        http: converse(joe),
        inspect: { token: 'joe-creds' },
        inPlay: ['joe-creds'],
      },
      answerStep(
        AWS.model,
        "Agent A gets the same chat completion as in the Gateway identity variant. Per user on Bedrock means attribution: every user's session runs with the permissions of the role bedrock-per-user, and AWS tells users apart by session name and tag, not by AWS identities of their own.",
        translate,
      ),
    ],
    perUserYaml: {
      title:
        'AgentgatewayParameters, Gateway, backend, route and policies: Bedrock sessions per user',
      text: perUserYaml,
    },
    callouts: [
      {
        kind: 'note',
        text: 'The gateway gets source credentials from the default credential chain of the AWS SDK, in this order: environment variables, the shared config and credentials files, web identity (IRSA), the container credentials endpoint, then instance metadata. With EKS Pod Identity instead of IRSA, the gateway sends no STS request: the EKS Pod Identity Agent at 169.254.170.23 exchanges a token for the pods.eks.amazonaws.com audience and hands the gateway credentials through the container credentials endpoint.',
      },
      {
        kind: 'note',
        text: 'To reach a role through intermediate roles, for example in another account, the entAws field of an EnterpriseAgentgatewayPolicy assumes a chain of roles in order, each with an optional external ID, and sets the session name and tags on the last one.',
      },
      {
        kind: 'prereq',
        text: `Create an IAM OIDC provider for the cluster's issuer, and a role ${gw.role} whose trust policy allows sts:AssumeRoleWithWebIdentity for that provider with conditions on sub, ${GATEWAY_K8S}, and aud, sts.amazonaws.com. Allow the role bedrock:InvokeModel on the model. ${CAST.k8sIssuer} stands for the cluster's issuer, https://oidc.eks.${AWS.region}.amazonaws.com/id/ followed by the cluster's id.`,
      },
      {
        kind: 'prereq',
        text: `In the Per user variant, allow ${gw.role} sts:AssumeRole and sts:TagSession on ${joe.role}, whose trust policy must allow both for ${gw.role}, and allow ${joe.role} bedrock:InvokeModel. The jwtAuthentication policy must validate Joe's token on the route, because sessionNameExpression and the tag expression read jwt.sub.`,
      },
      {
        kind: 'today',
        text: `Per user on Bedrock is attribution, not Joe's own AWS identity: all users share the permissions of ${joe.role}. To scope a user's access, write IAM conditions on aws:PrincipalTag/user, and activate user as a cost allocation tag to see it in the Cost and Usage Report.`,
      },
    ],
    sources: [
      SRC_K8S_SA,
      soloDocs('AWS backend authentication', 'documentation/security/backend-authn/providers/aws'),
      soloDocs(
        'AWS AssumeRole chaining',
        'documentation/security/backend-authn/providers/aws-assume-role-chain',
      ),
      {
        label: 'AWS: IAM roles for service accounts',
        url: 'https://docs.aws.amazon.com/eks/latest/userguide/iam-roles-for-service-accounts.html',
      },
      {
        label: 'AWS: Assign IAM roles to Kubernetes service accounts',
        url: 'https://docs.aws.amazon.com/eks/latest/userguide/associate-service-account-role.html',
      },
      {
        label: 'AWS: Amazon EKS Pod Identity Webhook',
        url: 'https://github.com/aws/amazon-eks-pod-identity-webhook',
      },
      {
        label: 'AWS: Learn how EKS Pod Identity grants pods access to AWS services',
        url: 'https://docs.aws.amazon.com/eks/latest/userguide/pod-identities.html',
      },
      {
        label: 'AWS SDKs and Tools: Standardized credential providers',
        url: 'https://docs.aws.amazon.com/sdkref/latest/guide/standardized-credentials.html',
      },
      {
        label: 'AWS STS API Reference: AssumeRoleWithWebIdentity',
        url: 'https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRoleWithWebIdentity.html',
      },
      {
        label: 'AWS STS API Reference: AssumeRole',
        url: 'https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRole.html',
      },
      {
        label: 'AWS IAM: Pass session tags in AWS STS',
        url: 'https://docs.aws.amazon.com/IAM/latest/UserGuide/id_session-tags.html',
      },
      {
        label: 'AWS IAM: Create a signed AWS API request',
        url: 'https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html',
      },
      {
        label: 'Amazon Bedrock API Reference: Converse',
        url: 'https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_Converse.html',
      },
    ],
  };
}

// --- Google Cloud ---

const GCP = {
  project: 'acme-ai-prod',
  number: '714502369188',
  region: 'us-central1',
  model: 'gemini-2.5-pro',
};
const POOLS = `//iam.googleapis.com/projects/${GCP.number}/locations/global/workloadIdentityPools`;
const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';

function vertex(bearer: string): { request: HttpMessage; response: HttpMessage } {
  const { prompt, completion } = USAGE;
  return {
    request: {
      start: `POST /v1/projects/${GCP.project}/locations/${GCP.region}/publishers/google/models/${GCP.model}:generateContent HTTP/1.1`,
      headers: [
        ['Host', `${GCP.region}-aiplatform.googleapis.com`],
        ['Authorization', `Bearer ${bearer}`],
        ['Content-Type', 'application/json'],
      ],
      body: wire(
        `{"contents":[{"role":"user","parts":[{"text":"${PROMPT}"}]}],`,
        ` "generationConfig":{"maxOutputTokens":${MAX_TOKENS}}}`,
      ),
    },
    response: json(
      wire(
        `{"candidates":[{"content":{"role":"model","parts":[{"text":"${ANSWER}"}]},"finishReason":"STOP"}],`,
        ` "usageMetadata":{"promptTokenCount":${prompt},"candidatesTokenCount":${completion},"totalTokenCount":${prompt + completion}},"modelVersion":"${GCP.model}"}`,
      ),
    ),
  };
}

function gcp(stack: Stack, si: JoeSignIn): CloudFlow {
  const sub = IDPS[stack.idp].joeSub;
  const audience = `${POOLS}/acme-users/providers/${stack.idp}`;
  const gatewayPrincipal = `principal:${POOLS}/${GCP.project}.svc.id.goog/subject/ns/agentgateway-system/sa/agentgateway`;
  const joePrincipal = `principal:${POOLS}/acme-users/subject/${sub}`;
  const gatewayToken = `ya29.d.c0ASRK0GZr7${TRUNC}`;
  const joeToken = `ya29.d.c0AXv0zTq8K${TRUNC}`;
  const confirm: StatusChip = { kind: 'confirm', label: 'Per-user token · confirm with Google' };
  const backend = modelDocs('vertex', [
    '      vertexai:',
    `        projectId: ${GCP.project}`,
    `        region: ${GCP.region}`,
    `        model: ${GCP.model}`,
  ]);
  const yaml = wire(
    ...backend,
    ...policyDoc(false, 'vertex-auth', 'vertex', ['    auth:', '      gcp: {type: AccessToken}']),
  );
  const perUserYaml = wire(
    ...backend,
    ...staticDoc('google-sts', 'sts.googleapis.com'),
    ...jwtDoc(si, true),
    ...policyDoc(true, 'vertex-per-user', 'vertex', [
      '    entTokenExchange:',
      '      google:',
      `        backendRef: ${backendRef('google-sts')}`,
      `        audience: ${audience}`,
    ]),
  );
  const translate = 'Translates the generateContent response to a chat completion.';

  return {
    tokenService: { label: 'Google STS', sub: 'and GKE metadata server', issuer: 'ext' },
    model: { label: 'Vertex AI', sub: 'Gemini 2.5 Pro' },
    perUser: confirm,
    tokens: [
      {
        id: 'gateway-gcp',
        name: "The gateway's Google access token",
        issuer: 'ext',
        issuerLabel: 'Google STS',
        type: 'access_token',
        format: 'opaque',
        claims: [{ key: 'principal', value: gatewayPrincipal }],
        note: "A federated access token: opaque, and only Google reads it. It stands for the gateway's Kubernetes service account.",
      },
      {
        id: 'joe-gcp',
        name: "Joe's Google access token",
        issuer: 'ext',
        issuerLabel: 'Google STS',
        type: 'access_token',
        format: 'opaque',
        derivedFrom: 'joe-access',
        claims: [
          { key: 'principal', value: joePrincipal },
          { key: 'scope', value: CLOUD_PLATFORM },
        ],
        note: 'A federated access token: opaque, and only Google reads it. It stands for Joe in the acme-users pool.',
      },
    ],
    main: [
      {
        from: 'agent-a',
        to: 'gateway',
        kind: 'request',
        title: 'Agent A asks the model',
        narration:
          "Agent A sends a chat completion to the gateway's LLM route, with no cloud credential of its own. The route's backend is Gemini 2.5 Pro on Vertex AI, so the gateway translates the request to the Gemini generateContent API.",
        gatewayDoes:
          'Matches the LLM route and translates the chat completion to a generateContent request.',
        http: { request: chatCall(GCP.model) },
        inPlay: [],
        yamlLines: lineRange(yaml, 'vertexai:', 'model:'),
      },
      {
        from: 'gateway',
        to: 'token-service',
        kind: 'request',
        title: 'The gateway gets a token from the metadata server',
        narration: `On GKE the gateway has no Google credential file, so Application Default Credentials ask the metadata server for an access token, and with Workload Identity Federation for GKE turned on, the GKE metadata server on the node answers. It gets a service account token for the gateway's pod from the Kubernetes API server and exchanges it at sts.googleapis.com for a federated access token for the gateway's principal in the ${GCP.project}.svc.id.goog pool. The gateway holds no key for Google and never sees that service account token.`,
        gatewayDoes:
          'Gets an access token through Application Default Credentials, caches it and fetches a new one 4 minutes before it expires.',
        http: {
          request: {
            start: 'GET /computeMetadata/v1/instance/service-accounts/default/token HTTP/1.1',
            headers: [
              ['Host', 'metadata.google.internal'],
              ['Metadata-Flavor', 'Google'],
            ],
          },
          response: json(
            `{"access_token":"${gatewayToken}","expires_in":3599,"token_type":"Bearer"}`,
          ),
        },
        inspect: { token: 'gateway-gcp' },
        inPlay: ['gateway-gcp'],
        yamlLines: lineRange(
          yaml,
          '  backend:',
          'gcp: {type: AccessToken}',
          'kind: AgentgatewayPolicy',
        ),
      },
      {
        from: 'gateway',
        to: 'model',
        kind: 'request',
        title: 'The gateway calls Vertex AI with the token',
        narration: `The gateway sends the generateContent request to the regional Vertex AI endpoint with the access token as a bearer token. Vertex AI checks that the gateway's principal holds roles/aiplatform.user on ${GCP.project}, then runs Gemini 2.5 Pro.`,
        gatewayDoes: 'Sends the request with the access token in the Authorization header.',
        http: vertex(gatewayToken),
        inspect: { token: 'gateway-gcp' },
        inPlay: ['gateway-gcp'],
      },
      answerStep(
        GCP.model,
        'The gateway translates the answer from Vertex AI back to a chat completion for Agent A. No Google service account key was created or stored for any of it.',
        translate,
      ),
    ],
    yaml: {
      title: 'Backend, route and policy: Vertex AI with Workload Identity Federation for GKE',
      text: yaml,
    },
    perUserSteps: [
      perUserCall(
        si,
        GCP.model,
        confirm,
        "Agent A sends the same chat completion with Joe's access token from Sign in, so the gateway knows which user the call is for. The jwtAuthentication policy on the route validates the token, and preserveToken keeps it on the request for the exchange.",
        "Validates Joe's access token with the route's jwtAuthentication policy and keeps it on the request.",
        lineRange(perUserYaml, 'jwtAuthentication:', 'preserveToken:'),
      ),
      {
        from: 'gateway',
        to: 'token-service',
        kind: 'request',
        title: "The gateway exchanges Joe's token at Google STS",
        narration:
          "The entTokenExchange.google preset sends Joe's access token to sts.googleapis.com as the subject token of a token exchange (RFC 8693), with the acme-users provider as the audience. Google STS validates the token against the provider's issuer and allowed audiences, maps its sub to google.subject, and returns a federated access token for Joe's principal in the pool.",
        gatewayDoes:
          "Exchanges Joe's access token at Google STS with the entTokenExchange.google preset and caches the result.",
        http: {
          request: tokenRequest({ host: 'sts.googleapis.com', path: '/v1/token' }, [
            ['grant_type', 'urn:ietf:params:oauth:grant-type:token-exchange'],
            ['subject_token', onWire(si.accessToken)],
            ['subject_token_type', 'urn:ietf:params:oauth:token-type:jwt'],
            ['requested_token_type', 'urn:ietf:params:oauth:token-type:access_token'],
            ['audience', audience],
            ['scope', CLOUD_PLATFORM],
          ]),
          response: json(
            wire(
              `{"access_token":"${joeToken}",`,
              ' "issued_token_type":"urn:ietf:params:oauth:token-type:access_token",',
              ' "token_type":"Bearer","expires_in":3599}',
            ),
          ),
        },
        inspect: { token: 'joe-gcp' },
        inPlay: ['joe-access', 'joe-gcp'],
        yamlLines: lineRange(perUserYaml, 'entTokenExchange:', 'audience:'),
      },
      {
        from: 'gateway',
        to: 'model',
        kind: 'request',
        title: "The gateway calls Vertex AI with Joe's token",
        narration:
          "The gateway calls Vertex AI with Joe's federated token instead of its own. Vertex AI checks the roles that IAM grants Joe's principal, so Google decides access per user.",
        gatewayDoes: "Sends the request with Joe's federated token in the Authorization header.",
        http: vertex(joeToken),
        inspect: { token: 'joe-gcp' },
        inPlay: ['joe-gcp'],
      },
      answerStep(
        GCP.model,
        'The gateway translates the answer from Vertex AI back to a chat completion for Agent A.',
        translate,
      ),
    ],
    perUserYaml: {
      title: 'Backends, route and policies: Vertex AI with Google STS',
      text: perUserYaml,
    },
    callouts: [
      {
        kind: 'note',
        text: `Outside GKE, put a credential configuration of type external_account in the credentials.json key of a Secret that auth.gcp.secretRef names. It points at a projected service account token whose audience is https://iam.googleapis.com/ followed by the full resource name of the pool's provider, and the gateway then exchanges that token at sts.googleapis.com itself, optionally impersonating a service account.`,
      },
      {
        kind: 'prereq',
        text: `Turn on Workload Identity Federation for GKE on the cluster and its node pools, and grant roles/aiplatform.user on ${GCP.project} to the gateway's principal, the subject ns/agentgateway-system/sa/agentgateway in the ${GCP.project}.svc.id.goog pool. To act as a Google service account instead, annotate the gateway's service account with iam.gke.io/gcp-service-account and let the principal impersonate it with roles/iam.workloadIdentityUser.`,
      },
      {
        kind: 'prereq',
        text: `In the Per user variant, create a workload identity pool acme-users with an OIDC provider ${stack.idp} for ${si.issuer}, with ${si.audience} in its allowed audiences and google.subject mapped to assertion.sub. Grant roles/aiplatform.user to Joe's principal, his sub in the acme-users pool, or to the pool's principalSet for every user.`,
      },
      {
        kind: 'today',
        text: "Google builds Workforce Identity Federation for people and Workload Identity Federation for workloads, so confirm with Google that exchanging users' tokens in a workload pool, as here and in the preset's docs, fits your organization. A workforce pool takes an ID token, so set subjectTokenType: IdToken, and Google's examples add an options parameter with a billing userProject, which the preset does not send.",
      },
    ],
    sources: [
      soloDocs('GCP backend authentication', 'documentation/security/backend-authn/providers/gcp'),
      soloDocs('Google Cloud', 'documentation/security/backend-authn/token-exchange/idps/google'),
      SRC_RFC8693,
      {
        label: 'Google Cloud: About Workload Identity Federation for GKE',
        url: 'https://docs.cloud.google.com/kubernetes-engine/docs/concepts/workload-identity',
      },
      {
        label: 'Google Cloud: Authenticate to Google Cloud APIs from GKE workloads',
        url: 'https://docs.cloud.google.com/kubernetes-engine/docs/how-to/workload-identity',
      },
      {
        label: 'Google Cloud: Configure Workload Identity Federation with Kubernetes',
        url: 'https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-kubernetes',
      },
      {
        label: 'Google Cloud: Configure Workload Identity Federation with other identity providers',
        url: 'https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-other-providers',
      },
      {
        label: 'Google Cloud: Security Token Service method token',
        url: 'https://docs.cloud.google.com/iam/docs/reference/sts/rest/v1/TopLevel/token',
      },
      {
        label: 'Google Cloud: Workforce Identity Federation',
        url: 'https://docs.cloud.google.com/iam/docs/workforce-identity-federation',
      },
      {
        label: 'Google Cloud: Obtain short-lived tokens for Workforce Identity Federation',
        url: 'https://docs.cloud.google.com/iam/docs/workforce-obtaining-short-lived-credentials',
      },
      {
        label: 'Google Cloud: Method models.generateContent',
        url: 'https://docs.cloud.google.com/gemini-enterprise-agent-platform/reference/rest/v1/projects.locations.publishers.models/generateContent',
      },
    ],
  };
}

// --- Azure ---

const AZURE = {
  resource: 'acme-openai',
  host: 'acme-openai.openai.azure.com',
  model: 'gpt-4.1',
  // The deployment's model version, which Azure OpenAI reports in its answers.
  version: 'gpt-4.1-2025-04-14',
  resourceId: 'https://cognitiveservices.azure.com',
};
/** The user-assigned managed identity that the gateway's service account federates to. */
const MANAGED_IDENTITY = {
  name: 'agentgateway-models',
  clientId: '2f8c6a41-9d3e-4b75-a0c2-6e1f8b3d9a57',
  principalId: '8d4e2b67-1a5c-4f93-b8e0-3c7a9f2d6e14',
};
const ENTRA_V1_ISSUER = `https://sts.windows.net/${ENTRA.tenant}/`;
const USER_IMPERSONATION = `${AZURE.resourceId}/user_impersonation`;

function azureOpenAi(bearer: Token): { request: HttpMessage; response: HttpMessage } {
  return {
    request: {
      start: 'POST /openai/v1/chat/completions HTTP/1.1',
      headers: [
        ['Host', AZURE.host],
        ['Authorization', `Bearer ${onWire(bearer)}`],
        ['Content-Type', 'application/json'],
      ],
      body: chatCall(AZURE.model).body,
    },
    response: chatAnswer(AZURE.version),
  };
}

function azure(stack: Stack, si: JoeSignIn): CloudFlow {
  const entra = stack.idp === 'entra';
  const issuer = entra ? 'idp' : 'ext';
  const sa = gatewaySa('api://AzureADTokenExchange', 3600);
  const gatewayEntra: Token = {
    id: 'gateway-entra',
    name: "The gateway's Entra ID token",
    issuer,
    issuerLabel: 'Entra ID',
    type: 'access_token',
    format: 'jwt',
    header: { typ: 'JWT', alg: 'RS256', kid: ENTRA_KID },
    derivedFrom: 'gateway-sa',
    claims: [
      { key: 'iss', value: ENTRA_V1_ISSUER },
      { key: 'sub', value: MANAGED_IDENTITY.principalId },
      { key: 'aud', value: AZURE.resourceId },
      { key: 'appid', value: MANAGED_IDENTITY.clientId },
      { key: 'iat', value: CALL_AT },
      { key: 'nbf', value: CALL_AT },
      { key: 'exp', value: CALL_AT + 86399 },
    ],
    note: 'Illustrative: a v1.0 token for Azure OpenAI, issued to the managed identity agentgateway-models.',
  };
  const joeObo: Token = {
    id: 'joe-obo',
    name: "Joe's Entra ID token for Azure OpenAI",
    issuer: 'idp',
    issuerLabel: 'Entra ID',
    type: 'access_token',
    format: 'jwt',
    header: { typ: 'JWT', alg: 'RS256', kid: ENTRA_KID },
    derivedFrom: 'joe-access',
    claims: [
      { key: 'iss', value: ENTRA_V1_ISSUER },
      // sub is pairwise: Joe has a different one for every resource.
      { key: 'sub', value: 'Rw5nJoeBloggCognitiveServicesPairwiseSub000' },
      { key: 'aud', value: AZURE.resourceId },
      { key: 'appid', value: ENTRA.gatewayApp },
      { key: 'oid', value: ENTRA.joeOid },
      { key: 'scp', value: 'user_impersonation' },
      { key: 'tid', value: ENTRA.tenant },
      { key: 'iat', value: CALL_AT },
      { key: 'nbf', value: CALL_AT },
      { key: 'exp', value: CALL_AT + 3599 },
    ],
    note: "Illustrative: a v1.0 token for Azure OpenAI that names Joe, issued to the gateway's app registration.",
  };
  const backend = modelDocs('azure-openai', [
    '      azure:',
    `        resourceName: ${AZURE.resource}`,
    '        resourceType: OpenAI',
    `        model: ${AZURE.model}`,
  ]);
  const yaml = wire(
    ...gatewayDocs(
      [`azure.workload.identity/client-id: ${MANAGED_IDENTITY.clientId}`],
      [
        '  deployment:',
        '    spec:',
        '      template:',
        '        metadata:',
        '          labels:',
        '            azure.workload.identity/use: "true"',
      ],
    ),
    ...backend,
    ...policyDoc(false, 'azure-openai-auth', 'azure-openai', [
      '    auth:',
      '      azure:',
      '        workloadIdentity: {}',
    ]),
  );
  const perUserYaml = entra
    ? wire(
        ...backend,
        ...staticDoc('entra', 'login.microsoftonline.com'),
        ...jwtDoc(si, true),
        ...policyDoc(
          true,
          'azure-openai-per-user',
          'azure-openai',
          entraPreset(USER_IMPERSONATION),
        ),
      )
    : undefined;
  const callModel = (
    title: string,
    narration: string,
    gatewayDoes: string,
    token: Token,
  ): Step => ({
    from: 'gateway',
    to: 'model',
    kind: 'request',
    title,
    narration,
    gatewayDoes,
    http: azureOpenAi(token),
    inspect: { token: token.id },
    inPlay: [token.id],
  });
  const passThrough = (narration: string) =>
    answerStep(
      AZURE.version,
      narration,
      'Returns the answer from Azure OpenAI to Agent A unchanged.',
    );
  const gatewayModelCall = callModel(
    'The gateway calls Azure OpenAI with its token',
    `The gateway sends the chat completion to ${AZURE.host} with the Entra ID token as a bearer token. Azure OpenAI checks that the managed identity holds the Cognitive Services OpenAI User role on ${AZURE.resource}, then runs the gpt-4.1 deployment.`,
    'Sends the request with its Entra ID token in the Authorization header.',
    gatewayEntra,
  );
  const perUser: StatusChip = entra
    ? { kind: 'supported', label: 'Per-user token · supported with Entra ID' }
    : { kind: 'unavailable', label: 'Per-user token · not available' };
  const idpName = IDPS[stack.idp].name;

  const perUserSteps: Step[] = perUserYaml
    ? [
        perUserCall(
          si,
          AZURE.model,
          perUser,
          "Agent A sends the same chat completion with Joe's access token from Sign in, so the gateway knows which user the call is for. The jwtAuthentication policy on the route validates the token, and preserveToken keeps it on the request for the exchange.",
          "Validates Joe's access token with the route's jwtAuthentication policy and keeps it on the request.",
          lineRange(perUserYaml, 'jwtAuthentication:', 'preserveToken:'),
        ),
        {
          from: 'gateway',
          to: 'token-service',
          kind: 'request',
          title: "The gateway exchanges Joe's token on his behalf",
          narration:
            "The entTokenExchange.entra preset sends Joe's access token to Entra ID in an on-behalf-of request for the user_impersonation scope of Azure Cognitive Services, authenticated with the client secret of the gateway's app registration. Entra ID checks that Joe's token was issued to that app and that the app has consent for the scope, and returns a token for Azure OpenAI that names Joe.",
          gatewayDoes:
            "Exchanges Joe's access token on his behalf with the entTokenExchange.entra preset and caches the result.",
          http: {
            request: entraOboRequest(si, USER_IMPERSONATION),
            response: json(
              wire(
                `{"token_type":"Bearer","scope":"${USER_IMPERSONATION}",`,
                ` "expires_in":3599,"ext_expires_in":3599,"access_token":"${onWire(joeObo)}"}`,
              ),
            ),
          },
          inspect: { token: 'joe-obo' },
          inPlay: ['joe-access', 'joe-obo'],
          yamlLines: lineRange(perUserYaml, 'entTokenExchange:', 'scopes:'),
        },
        callModel(
          "The gateway calls Azure OpenAI with Joe's token",
          `The gateway calls Azure OpenAI with Joe's token instead of the token of the managed identity. Azure OpenAI checks Joe's own role on ${AZURE.resource}, so access is decided per user.`,
          "Sends the request with Joe's Entra ID token in the Authorization header.",
          joeObo,
        ),
        passThrough(
          'Azure OpenAI answers in the chat completions format, so the gateway passes the answer to Agent A as it is.',
        ),
      ]
    : [
        {
          from: 'agent-a',
          to: 'gateway',
          kind: 'request',
          title: 'Agent A calls the model for Joe',
          narration: `Agent A sends the same chat completion with Joe's access token from ${idpName}. Azure OpenAI accepts Entra ID tokens, not tokens from other identity providers, and the on-behalf-of exchange of Entra ID takes only tokens that Entra ID issued, so the gateway cannot turn Joe's token into one for Azure OpenAI.`,
          gatewayDoes: 'Matches the LLM route, whose policy can only authenticate as the gateway.',
          http: { request: chatCall(AZURE.model, si.accessToken) },
          inspect: { token: 'joe-access' },
          inPlay: ['joe-access'],
          chips: [perUser],
        },
        {
          from: 'gateway',
          to: 'gateway',
          kind: 'internal',
          title: 'The gateway falls back to its own identity',
          narration:
            "The backend's policy authenticates with the gateway's workload identity, as in the Gateway identity variant, so the call reaches Azure OpenAI as the managed identity agentgateway-models, not as Joe. Role checks and logs at Azure see only the managed identity.",
          gatewayDoes: 'Uses the cached Entra ID token of its managed identity for the backend.',
          inspect: { token: 'gateway-entra' },
          inPlay: ['joe-access', 'gateway-entra'],
          yamlLines: lineRange(
            yaml,
            '  backend:',
            'workloadIdentity: {}',
            'kind: AgentgatewayPolicy',
          ),
        },
        gatewayModelCall,
        passThrough(
          "Agent A gets the answer, made with the permissions of the managed identity rather than with Joe's.",
        ),
      ];

  return {
    tokenService: { label: 'Entra ID', sub: 'token endpoint', issuer },
    model: { label: 'Azure OpenAI', sub: 'gpt-4.1 deployment' },
    perUser,
    ...(entra
      ? {}
      : {
          banner: `Per-user calls to Azure OpenAI need Joe to sign in with Entra ID, so they are not available with ${idpName}. The Per user variant shows the fallback, the gateway's own identity. To call as Joe, sign users in with Entra ID and use its on-behalf-of exchange.`,
        }),
    tokens: entra ? [sa, gatewayEntra, joeObo] : [sa, gatewayEntra],
    main: [
      {
        from: 'agent-a',
        to: 'gateway',
        kind: 'request',
        title: 'Agent A asks the model',
        narration:
          "Agent A sends a chat completion to the gateway's LLM route, with no cloud credential of its own. The route's backend is a gpt-4.1 deployment on Azure OpenAI, which speaks the chat completions API, so the gateway forwards the request as it is.",
        gatewayDoes:
          'Matches the LLM route and keeps the chat completion as it is for Azure OpenAI.',
        http: { request: chatCall(AZURE.model) },
        inPlay: [],
        yamlLines: lineRange(yaml, 'azure:', 'model:', 'kind: AgentgatewayBackend'),
      },
      {
        from: 'gateway',
        to: 'token-service',
        kind: 'request',
        title: 'The gateway trades its service account token at Entra ID',
        narration:
          "The AKS workload identity webhook mounts a service account token for the api://AzureADTokenExchange audience in the gateway's pod, and sets AZURE_CLIENT_ID from the azure.workload.identity/client-id annotation. The workload identity credential of the gateway sends that token to Entra ID as the client_assertion of a client credentials request for the managed identity agentgateway-models. Entra ID matches the issuer, subject and audience of the token to a federated identity credential on that identity, and returns an access token for Azure OpenAI.",
        gatewayDoes:
          'Gets a token for the scope https://cognitiveservices.azure.com/.default with the workload identity credential and caches it until 5 minutes before it expires.',
        http: {
          // The Azure SDK writes the form in this order.
          request: {
            start: `POST /${ENTRA.tenant}/oauth2/v2.0/token HTTP/1.1`,
            headers: [
              ['Host', 'login.microsoftonline.com'],
              ['Content-Type', 'application/x-www-form-urlencoded'],
            ],
            body: formBody([
              ['client_assertion', onWire(sa)],
              ['client_assertion_type', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'],
              ['client_id', MANAGED_IDENTITY.clientId],
              ['grant_type', 'client_credentials'],
              ['scope', `${AZURE.resourceId}/.default`],
            ]),
          },
          response: json(
            wire(
              '{"token_type":"Bearer","expires_in":86399,"ext_expires_in":86399,',
              ` "access_token":"${onWire(gatewayEntra)}"}`,
            ),
          ),
        },
        inspect: { token: 'gateway-sa' },
        inPlay: ['gateway-sa', 'gateway-entra'],
        yamlLines: lineRange(
          yaml,
          'azure.workload.identity/client-id',
          'azure.workload.identity/use',
        ),
      },
      {
        ...gatewayModelCall,
        yamlLines: lineRange(
          yaml,
          '  backend:',
          'workloadIdentity: {}',
          'kind: AgentgatewayPolicy',
        ),
      },
      passThrough(
        'Azure OpenAI answers in the chat completions format, so the gateway passes the answer to Agent A as it is.',
      ),
    ],
    yaml: {
      title:
        'AgentgatewayParameters, Gateway, backend, route and policy: Azure OpenAI with workload identity',
      text: yaml,
    },
    perUserSteps,
    ...(perUserYaml
      ? {
          perUserYaml: {
            title: 'Backends, route and policies: Azure OpenAI on behalf of Joe',
            text: perUserYaml,
          },
        }
      : {}),
    callouts: [
      {
        kind: 'note',
        text: 'The Azure SDK in the gateway keeps the access token until 5 minutes before it expires, and reads the projected token file again once its copy is 10 minutes old, so it follows the rotations of the kubelet.',
      },
      {
        kind: 'prereq',
        text: `Turn on the OIDC issuer and workload identity on the AKS cluster, and create the managed identity ${MANAGED_IDENTITY.name} with a federated identity credential for the cluster's issuer, the subject ${GATEWAY_K8S} and the audience api://AzureADTokenExchange. Give it the Cognitive Services OpenAI User role on ${AZURE.resource}. ${CAST.k8sIssuer} stands for the cluster's OIDC issuer URL.`,
      },
      ...(entra
        ? ([
            {
              kind: 'note',
              text: "The entTokenExchange.entra preset authenticates the gateway's app registration with a client secret, as here, or a certificate through certificateKeyPairRef, so this exchange is not keyless.",
            },
            {
              kind: 'prereq',
              text: `In the Per user variant, give the gateway's app registration the delegated user_impersonation permission of Azure Cognitive Services with admin consent, put its client secret in the entra-client Secret, and give Joe the Cognitive Services OpenAI User role on ${AZURE.resource}.`,
            },
          ] satisfies Callout[])
        : []),
    ],
    sources: [
      SRC_K8S_SA,
      soloDocs(
        'Azure backend authentication',
        'documentation/security/backend-authn/providers/azure',
      ),
      ...(entra
        ? [
            soloDocs(
              'Azure AI Foundry with Entra ID',
              'documentation/security/backend-authn/token-exchange/idps/entra-foundry',
            ),
            SRC_MS_OBO,
          ]
        : []),
      SRC_RFC7523,
      {
        label: 'Microsoft: Use Microsoft Entra Workload ID on AKS',
        url: 'https://learn.microsoft.com/en-us/azure/aks/workload-identity-overview',
      },
      {
        label: 'Microsoft: Deploy and configure an AKS cluster with Microsoft Entra Workload ID',
        url: 'https://learn.microsoft.com/en-us/azure/aks/workload-identity-deploy-cluster',
      },
      {
        label: 'Microsoft: Workload identity federation',
        url: 'https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation',
      },
      {
        label: 'Microsoft: OAuth 2.0 client credentials flow',
        url: 'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow',
      },
      {
        label: 'Microsoft: Configure Azure OpenAI with Microsoft Entra ID authentication',
        url: 'https://learn.microsoft.com/en-us/azure/foundry-classic/openai/how-to/managed-identity',
      },
    ],
  };
}

const FLOWS = { aws, gcp, azure };

function build(stack: Stack): ChapterContent {
  const si = joeSignIn(stack.idp);
  const { name, mechanism } = CLOUDS[stack.cloud];
  const flow = FLOWS[stack.cloud](stack, si);
  return {
    flow: `Keyless · ${mechanism}`,
    whenToUse: `An agent calls a cloud model through the gateway, and the gateway authenticates to ${name} with its Kubernetes service account through ${mechanism}, so it stores no cloud keys for its own identity. The Per user variant shows how far the cloud can also see which user each call is for.`,
    status: [{ kind: 'supported', label: `${mechanism} · supported` }, flow.perUser],
    ...(flow.banner ? { banner: flow.banner } : {}),
    lanes: [
      { id: 'agent-a', label: 'Agent A', sub: 'triage agent', issuer: 'wl' },
      { id: 'gateway', label: 'agentgateway', sub: 'LLM route' },
      { id: 'token-service', ...flow.tokenService },
      { id: 'model', ...flow.model },
    ],
    tokens: [si.accessToken, ...flow.tokens],
    variants: [
      { id: 'main', label: 'Gateway identity', steps: flow.main },
      {
        id: 'per-user',
        label: 'Per user',
        steps: flow.perUserSteps,
        ...(flow.perUserYaml ? { yaml: flow.perUserYaml } : {}),
      },
    ],
    callouts: [
      {
        kind: 'today',
        text: `There is no SVID-based federation to the clouds in agentgateway Enterprise 2026.12. The gateway proves itself to ${name} with its Kubernetes service account through ${mechanism}, not with a SPIFFE SVID.`,
      },
      ...flow.callouts,
    ],
    yaml: flow.yaml,
    sources: flow.sources,
  };
}

/** Chapter 9: Agent A briefs leadership with a cloud model that the gateway reaches without keys. */
export const models: ChapterDef = {
  slug: 'models',
  n: 9,
  title: 'Brief leadership',
  build,
};
