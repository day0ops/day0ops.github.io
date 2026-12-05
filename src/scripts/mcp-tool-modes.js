// ---------- Palette and fonts ----------
// Canvas colors come from the CSS custom properties, so the theme toggle restyles the scene too.
const C = {};
const PALETTE = [
  'bg',
  'stage',
  'panel',
  'soft',
  'ink',
  'muted',
  'line',
  'rule',
  'wire',
  'grid',
  'code-bg',
  'code-hl',
  'on-kind',
  'defs',
  'call',
  'code',
  'result',
  'prompt',
];
function readPalette() {
  const cs = getComputedStyle(document.documentElement);
  for (const name of PALETTE)
    C[name.replace(/-(\w)/g, (_, c) => c.toUpperCase())] = cs.getPropertyValue(`--${name}`).trim();
}
readPalette();
new MutationObserver(() => {
  readPalette();
  dirty = true;
}).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['data-theme'],
});
const F_UI = '"Geist", system-ui, -apple-system, sans-serif';
const F_MONO = '"Geist Mono", ui-monospace, Menlo, monospace';

// ---------- Scene layout (logical canvas units) ----------
const W = 1200,
  H = 600;
const L = {
  llm: { x: 20, y: 20, w: 172, h: 72 },
  bar: { x: 40, y: 166, w: 104, h: 404 },
  harness: { x: 222, y: 196, w: 172, h: 118 },
  gw: { x: 440, y: 20, w: 404, h: 560 },
  rw: { x: 462, y: 66, w: 360, h: 66 },
  cache: { x: 462, y: 144, w: 360, h: 66 },
  pol: { x: 462, y: 222, w: 360, h: 66 },
  sb: { x: 462, y: 300, w: 360, h: 264 },
  gh: { x: 900, y: 52, w: 280, h: 168, label: 'GitHub', count: 41 },
  jira: { x: 900, y: 240, w: 280, h: 134, label: 'Jira', count: 24 },
  slack: { x: 900, y: 394, w: 280, h: 104, label: 'Slack', count: 12 },
};
const CTX_MAX = 50000;
const SC = L.bar.h / CTX_MAX;

const ROUTES = {
  ctx: [
    [222, 292],
    [144, 292],
  ],
  llm: [
    [192, 56],
    [208, 56],
    [208, 222],
    [222, 222],
  ],
  'h-rw': [
    [394, 222],
    [446, 222],
    [446, 99],
    [462, 99],
  ],
  'h-cache': [
    [394, 238],
    [452, 238],
    [452, 177],
    [462, 177],
  ],
  'h-pol': [
    [394, 255],
    [462, 255],
  ],
  'h-sb': [
    [394, 272],
    [452, 272],
    [452, 338],
    [462, 338],
  ],
  'rw-gh': [
    [822, 99],
    [882, 99],
    [882, 130],
    [900, 130],
  ],
  'rw-jira': [
    [822, 99],
    [882, 99],
    [882, 300],
    [900, 300],
  ],
  'rw-slack': [
    [822, 99],
    [882, 99],
    [882, 440],
    [900, 440],
  ],
  'ca-gh': [
    [822, 177],
    [870, 177],
    [870, 142],
    [900, 142],
  ],
  'ca-jira': [
    [822, 177],
    [870, 177],
    [870, 312],
    [900, 312],
  ],
  'ca-slack': [
    [822, 177],
    [870, 177],
    [870, 452],
    [900, 452],
  ],
  'pol-gh': [
    [822, 255],
    [858, 255],
    [858, 154],
    [900, 154],
  ],
  'sb-gh': [
    [792, 300],
    [792, 272],
    [822, 272],
    [846, 272],
    [846, 166],
    [900, 166],
  ],
};
const ROUTE_NODES = {
  ctx: ['harness', 'bar'],
  llm: ['llm', 'harness'],
  'h-rw': ['harness', 'rw'],
  'h-cache': ['harness', 'cache'],
  'h-pol': ['harness', 'pol'],
  'h-sb': ['harness', 'sb'],
  'rw-gh': ['rw', 'gh'],
  'rw-jira': ['rw', 'jira'],
  'rw-slack': ['rw', 'slack'],
  'ca-gh': ['cache', 'gh'],
  'ca-jira': ['cache', 'jira'],
  'ca-slack': ['cache', 'slack'],
  'pol-gh': ['pol', 'gh'],
  'sb-gh': ['sb', 'pol', 'gh'],
};
const TOOL_IDX = { list: 24, read: 28 };

const SPEED = 430; // px per second at 1x
const SPACING = 8.5; // px between token particles
const DWELL = 2.6; // seconds to hold a finished step while playing

function pathLength(pts) {
  let l = 0;
  for (let i = 1; i < pts.length; i++)
    l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return l;
}
function pointAt(pts, d) {
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1],
      [x1, y1] = pts[i];
    const seg = Math.hypot(x1 - x0, y1 - y0);
    if (d <= seg) {
      const r = seg ? d / seg : 0;
      return [x0 + (x1 - x0) * r, y0 + (y1 - y0) * r];
    }
    d -= seg;
  }
  return pts[pts.length - 1];
}
// Particle count grows with the square root of tokens so 40 and 32k tokens both read at a glance.
function particleCount(tokens) {
  return Math.max(2, Math.min(56, Math.round(Math.sqrt(tokens) / 3.4)));
}
function fmt(n) {
  if (n >= 1000) return (n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'k';
  return String(Math.round(n));
}
const ease = (p) => 1 - Math.pow(1 - Math.min(1, Math.max(0, p)), 3);

// ---------- Step builder ----------
// Each step is a list of timed actions. Rendering replays them, so any step can be shown at any time.
class Step {
  constructor(title, body, payload) {
    this.title = title;
    this.body = body;
    this.payload = payload;
    this.actions = [];
    this.t = 0.25;
    this.parEnd = 0;
  }
  wait(dt) {
    this.t += dt;
    return this;
  }
  push(a) {
    this.actions.push(a);
    return this;
  }
  flow(route, kind, tokens, label, o = {}) {
    const pts = o.reverse ? ROUTES[route].slice().reverse() : ROUTES[route];
    const len = pathLength(pts),
      n = particleCount(tokens);
    const start = this.t + (o.delay || 0);
    const dur = (len + n * SPACING) / SPEED + 0.05;
    this.push({ type: 'flow', start, dur, pts, len, n, kind, tokens, label, route });
    if (o.par) this.parEnd = Math.max(this.parEnd, start + dur);
    else this.t = start + dur;
    return this;
  }
  join() {
    this.t = Math.max(this.t, this.parEnd);
    this.parEnd = 0;
    return this;
  }
  // Harness appends tokens to the model's context; the segment grows as the stream lands.
  pour(kind, tokens, ctxLabel, flowLabel = null) {
    const pts = ROUTES.ctx,
      len = pathLength(pts),
      n = particleCount(tokens);
    const start = this.t,
      dur = (len + n * SPACING) / SPEED + 0.05;
    this.push({
      type: 'flow',
      start,
      dur,
      pts,
      len,
      n,
      kind,
      tokens,
      label: flowLabel,
      route: 'ctx',
    });
    this.push({
      type: 'ctx',
      start: start + len / SPEED,
      grow: Math.max(0.3, (n * SPACING) / SPEED),
      kind,
      tokens,
      label: ctxLabel,
    });
    this.t = start + dur;
    return this;
  }
  turn() {
    this.push({ type: 'turn', start: this.t, dur: 1.15 });
    this.t += 1.15;
    return this;
  }
  // Model output travels to the harness and becomes part of the context for the next turn.
  model(kind, tokens, label, ctxLabel) {
    const pts = ROUTES.llm,
      len = pathLength(pts),
      n = particleCount(tokens);
    const start = this.t,
      dur = (len + n * SPACING) / SPEED + 0.05;
    this.push({ type: 'flow', start, dur, pts, len, n, kind, tokens, label, route: 'llm' });
    this.push({
      type: 'ctx',
      start: start + len / SPEED,
      grow: Math.max(0.3, (n * SPACING) / SPEED),
      kind,
      tokens,
      label: ctxLabel,
    });
    this.t = start + dur;
    return this;
  }
  set(key, value, delay = 0) {
    return this.push({ type: 'set', start: this.t + delay, key, value });
  }
  add(key, value, delay = 0) {
    return this.push({ type: 'add', start: this.t + delay, key, value });
  }
  flash(server, idx, kind, delay = 0) {
    return this.push({ type: 'flash', start: this.t + delay, server, idx, kind });
  }
  flashAll(server, kind, delay = 0) {
    return this.push({ type: 'flashAll', start: this.t + delay, server, kind });
  }
  count(n = 1, delay = 0) {
    return this.push({ type: 'count', start: this.t + delay, n });
  }
  done() {
    this.dur = this.t + 0.45;
    this.actions.sort((a, b) => a.start - b.start);
    return this;
  }
}

// ---------- Token budget for the example ----------
const T = {
  prompt: 1400,
  gh: 17000,
  jira: 10000,
  slack: 5300,
  all: 32300,
  search: 860,
  codeApi: 18400,
  codeSearch: 1180,
  listCall: 80,
  listRes: 5200,
  statusCalls: 450,
  statusRes: 1100,
  lookup: 40,
  jsonSchemaList: 420,
  jsonSchemaRead: 520,
  tsList: 240,
  tsRead: 280,
  miss: 640,
  invoke: 95,
  invoke5: 520,
  script: 260,
  codeOut: 140,
  answer: 160,
};

// ---------- Payloads ----------
const P = {};
P.stdList = {
  label: 'tools/list result the agent receives (excerpt)',
  lang: 'js',
  code: `{
  "tools": [
    {
      "name": "github_list_pull_requests",
      "description": "List pull requests in a GitHub repository.",
      "inputSchema": {
        "type": "object",
        "properties": {
          "owner": { "type": "string", "description": "Repository owner" },
          "repo": { "type": "string", "description": "Repository name" },
          "state": { "type": "string", "enum": ["open", "closed", "all"] },
          "sort": { "type": "string", "enum": ["created", "updated", "popularity"] },
          "perPage": { "type": "number", "minimum": 1, "maximum": 100 },
          "page": { "type": "number", "minimum": 1 }
        },
        "required": ["owner", "repo"]
      }
    },
    // ...76 more tools, each with its full JSON schema:
    // github_pull_request_read, jira_search_issues, slack_post_message, ...
  ]
}`,
};
const turnOne = (tools) => ({
  label: 'What the harness sends the model on turn 1',
  lang: 'js',
  code: `// system   instructions for the agent          ~1.2k tokens
// user     "Which open pull requests in agentgateway/agentgateway
//           have failing checks?"
// tools    ${tools}`,
});
P.stdCall = {
  label: 'Model output on turn 1',
  lang: 'js',
  code: `{
  "type": "tool_use",
  "name": "github_list_pull_requests",
  "input": { "owner": "agentgateway", "repo": "agentgateway", "state": "open" }
}`,
};
P.route = {
  label: 'The call as it crosses the gateway',
  lang: 'js',
  code: `// Harness to agentgateway
{ "method": "tools/call",
  "params": { "name": "github_list_pull_requests",
              "arguments": { "owner": "agentgateway", "repo": "agentgateway", "state": "open" } } }

// agentgateway to the github target, with the prefix removed
{ "method": "tools/call",
  "params": { "name": "list_pull_requests", "arguments": { ... } } }

// Result: 5 pull requests with every field GitHub returns, about 5.2k tokens,
// all of it appended to the model's context.`,
};
P.stdStatus = {
  label: 'Model output on turn 2',
  lang: 'js',
  code: `[
  { "type": "tool_use", "name": "github_pull_request_read",
    "input": { "owner": "agentgateway", "repo": "agentgateway",
               "pullNumber": 1873, "method": "get_status" } },
  { "type": "tool_use", "name": "github_pull_request_read",
    "input": { "owner": "agentgateway", "repo": "agentgateway",
               "pullNumber": 1876, "method": "get_status" } },
  // three more, one per open pull request
]`,
};
P.statusRes = {
  label: 'One of five results, about 1.1k tokens each',
  lang: 'js',
  code: `{
  "state": "failure",
  "sha": "9f2c1e7a40c3...",
  "total_count": 14,
  "statuses": [
    { "context": "ci/lint", "state": "success", "description": "...", "target_url": "...", "created_at": "..." },
    { "context": "ci/e2e", "state": "failure", "description": "...", "target_url": "...", "created_at": "..." },
    // 12 more
  ],
  "commit_url": "...",
  "repository": { ... }
}`,
};
P.answer = {
  label: 'Final answer',
  lang: 'text',
  code: `Two open pull requests have failing checks:
  #1873  Add retry budget to MCP upstreams     (ci/e2e)
  #1880  Fix header casing in CEL transforms   (ci/lint)`,
};

P.searchList = {
  label: 'tools/list result the agent receives in search mode',
  lang: 'js',
  code: `{
  "tools": [
    {
      "name": "get_tool",
      "description": "Get information about available tools. Use 'name' for exact lookup by tool name. Hits return {\\"results\\": [...]}. Lookup misses return {\\"results\\": [], \\"status\\": \\"no_match\\", \\"available_tools\\": [...]}. Available tools: [github_add_issue_comment, github_create_branch, ..., jira_search_issues, ..., slack_post_message]",
      "inputSchema": {
        "type": "object",
        "properties": {
          "name": {
            "type": "string",
            "description": "Exact tool name. Use a name you have already seen from this server in the current session."
          }
        },
        "required": ["name"]
      },
      "outputSchema": { ... }   // results, status, available_tools
    },
    {
      "name": "invoke_tool",
      "description": "Invoke a tool by name with the given arguments. Use get_tool first to discover available tools and their required arguments.",
      "inputSchema": {
        "type": "object",
        "properties": {
          "name": { "type": "string", "description": "The name of the tool to invoke." },
          "arguments": { "type": "object", "description": "The arguments to pass to the tool." }
        },
        "required": ["name"]
      }
    }
  ]
}`,
};
P.lookupReq = {
  label: 'Model output on turn 1',
  lang: 'js',
  code: `{ "type": "tool_use", "name": "get_tool",
  "input": { "name": "github_list_pull_requests" } }`,
};
P.hitJson = {
  label: 'get_tool result (structuredContent, also sent as JSON text)',
  lang: 'js',
  code: `{
  "results": [
    {
      "name": "github_list_pull_requests",
      "tool_description": "List pull requests in a GitHub repository.",
      "args": {
        "type": "object",
        "properties": {
          "owner": { "type": "string", "description": "Repository owner" },
          "repo": { "type": "string", "description": "Repository name" },
          "state": { "type": "string", "enum": ["open", "closed", "all"] },
          "sort": { "type": "string", "enum": ["created", "updated", "popularity"] },
          "perPage": { "type": "number", "minimum": 1, "maximum": 100 },
          "page": { "type": "number", "minimum": 1 }
        },
        "required": ["owner", "repo"]
      }
    }
  ]
}`,
};
P.invoke = {
  label: 'invoke_tool, before and after the gateway unwraps it',
  lang: 'js',
  code: `// The model calls
{ "name": "invoke_tool",
  "arguments": {
    "name": "github_list_pull_requests",
    "arguments": { "owner": "agentgateway", "repo": "agentgateway", "state": "open" } } }

// agentgateway rewrites the request in place to
{ "name": "github_list_pull_requests",
  "arguments": { "owner": "agentgateway", "repo": "agentgateway", "state": "open" } }

// and routes it like any tools/call. The github target receives
{ "name": "list_pull_requests", "arguments": { ... } }`,
};
P.miss = {
  label: 'get_tool { "name": "github_get_pull_request_status" }',
  lang: 'js',
  code: `// Not an error: the lookup worked, there is just no such tool.
{
  "results": [],
  "status": "no_match",
  "available_tools": [
    "github_add_issue_comment",
    "github_create_branch",
    ...
    "github_pull_request_read",
    ...
    "slack_post_message"
  ]
}`,
};
P.hitJsonRead = {
  label: 'get_tool result, served from the session cache',
  lang: 'js',
  code: `{
  "results": [
    {
      "name": "github_pull_request_read",
      "tool_description": "Get information on a specific pull request in a GitHub repository.",
      "args": {
        "type": "object",
        "properties": {
          "method": { "type": "string",
                      "enum": ["get", "get_diff", "get_status", "get_files",
                               "get_review_comments", "get_reviews", "get_comments"] },
          "owner": { "type": "string" },
          "repo": { "type": "string" },
          "pullNumber": { "type": "number" }
        },
        "required": ["method", "owner", "repo", "pullNumber"]
      }
    }
  ]
}`,
};
P.invoke5 = {
  label: 'Model output: five invoke_tool calls',
  lang: 'js',
  code: `[
  { "type": "tool_use", "name": "invoke_tool",
    "input": { "name": "github_pull_request_read",
               "arguments": { "owner": "agentgateway", "repo": "agentgateway",
                              "pullNumber": 1873, "method": "get_status" } } },
  // four more, one per open pull request
]`,
};

P.codeList = {
  label: 'The run_code description the agent receives (excerpt)',
  lang: 'js',
  code: `Execute code to achieve a goal.

Write JavaScript. The code runs as a top-level script, not inside a function. Top-level await is available. The final expression becomes the result.
Do not use \`return\` at top level. When branching, assign to \`result\` and put \`result\` as the last expression.

Do filtering, sorting, aggregation, field projection, joins, and formatting inside the script before returning. Return the smallest value that directly answers the request, rather than dumping raw tool responses or pagination wrappers.

API Reference: ...   Examples: ...

Available API:
// List pull requests in a GitHub repository.
type Input = {
  // Repository owner
  owner: string,
  // Repository name
  repo: string,
  state?: "open" | "closed" | "all",
  sort?: "created" | "updated" | "popularity",
  perPage?: number,
  page?: number,
};
async function github_list_pull_requests(input: Input): Promise<unknown>;

// Get information on a specific pull request in a GitHub repository.
type Input = {
  method: "get" | "get_diff" | "get_status" | "get_files" | "get_review_comments" | "get_reviews" | "get_comments",
  owner: string,
  repo: string,
  pullNumber: number,
};
async function github_pull_request_read(input: Input): Promise<unknown>;

// ...75 more functions`,
};
P.script = {
  label: 'run_code { "code": ... }, written by the model',
  lang: 'js',
  code: `const prs = await github_list_pull_requests({
  owner: "agentgateway", repo: "agentgateway", state: "open",
});
const checks = await Promise.all(prs.map((pr) =>
  github_pull_request_read({
    owner: "agentgateway", repo: "agentgateway",
    pullNumber: pr.number, method: "get_status",
  })
));
prs
  .filter((pr, i) => checks[i].state === "failure")
  .map(({ number, title }) => ({ number, title }))`,
};
P.sandbox = {
  label: 'What the gateway sets up for this run_code call',
  lang: 'js',
  code: `// New QuickJS runtime
//   heap limit     4 MiB (garbage collection at 2 MiB)
//   stack limit    256 KiB
//   built-ins      Promise, JSON, RegExp, eval
//   no network, filesystem, timers, or modules

// One global async function per allowed tool (77):
github_list_pull_requests   // tools/call github_list_pull_requests
github_pull_request_read    // tools/call github_pull_request_read
jira_search_issues          // tools/call jira_search_issues
// ...

// Budget: 20 tool calls, 60s wall clock, 1s CPU (defaults)`,
};
P.bound = {
  label: 'What one await does',
  lang: 'js',
  code: `const prs = await github_list_pull_requests({ ... });

// 1. Check the input is a JSON object
// 2. Count the call against the budget (1 of 20)
// 3. Authorize: RBAC and request guardrails for github / list_pull_requests
// 4. Send tools/call to the github target
// 5. Run response guardrails on the result
// 6. Normalize: structuredContent, else JSON text parsed, else plain text
// 7. Resolve the promise with that value. Tool errors reject it.`,
};
P.parallel = {
  label: 'Five calls in flight at once',
  lang: 'js',
  code: `const checks = await Promise.all(prs.map((pr) =>
  github_pull_request_read({ ..., pullNumber: pr.number, method: "get_status" })
));
// Budget now 6 of 20.
// timeout (wall clock, default 60s) keeps running while calls wait on GitHub.
// cpuTimeout (default 1s) only counts time spent executing JavaScript.`,
};
P.codeResult = {
  label: 'run_code result, about 140 tokens',
  lang: 'js',
  code: `{
  "success": [
    { "number": 1873, "title": "Add retry budget to MCP upstreams" },
    { "number": 1880, "title": "Fix header casing in CEL transforms" }
  ]
}

// A script that fails to compile returns this instead:
{
  "error": {
    "message": "Failed to compile JavaScript script: ...",
    "diagnostic": "SyntaxError: ...\\n\\nSource:\\n..."
  }
}`,
};

P.csList = {
  label: 'tools/list result the agent receives in code search mode (abbreviated)',
  lang: 'js',
  code: `{
  "tools": [
    {
      "name": "get_tool",
      "description": "Get information about available tools. Use 'name' for exact lookup by tool name. ... Available tools: [github_add_issue_comment, ..., slack_post_message]",
      "inputSchema": { "type": "object", "properties": { "name": { "type": "string" } }, "required": ["name"] },
      "outputSchema": { ... }   // results: [{ "typescript": string }], status, available_tools
    },
    {
      "name": "run_code",
      "description": "Execute code to achieve a goal. ... Use get_tool to discover a tool's description and signature before writing code that calls it. Use the function name and signature returned by get_tool. ...",
      "inputSchema": { "type": "object", "properties": { "code": { "type": "string" } }, "required": ["code"] }
    }
  ]
}`,
};
P.csLookups = (miss) => ({
  label: 'Model output on turn 1',
  lang: 'js',
  code: `[
  { "type": "tool_use", "name": "get_tool", "input": { "name": "github_list_pull_requests" } },
  { "type": "tool_use", "name": "get_tool", "input": { "name": "${miss ? 'github_get_pull_request_status' : 'github_pull_request_read'}" } }
]`,
});
P.hitTs = {
  label: 'get_tool result in code search mode',
  lang: 'js',
  code: `{
  "results": [
    {
      "typescript": "// List pull requests in a GitHub repository.\\ntype Input = {\\n  // Repository owner\\n  owner: string,\\n ... };\\nasync function github_list_pull_requests(input: Input): Promise<unknown>;\\n"
    }
  ]
}

// That string, rendered:
// List pull requests in a GitHub repository.
type Input = {
  // Repository owner
  owner: string,
  // Repository name
  repo: string,
  state?: "open" | "closed" | "all",
  sort?: "created" | "updated" | "popularity",
  perPage?: number,
  page?: number,
};
async function github_list_pull_requests(input: Input): Promise<unknown>;`,
};
P.hitTsRead = {
  label: 'get_tool result, served from the session cache',
  lang: 'js',
  code: `// Get information on a specific pull request in a GitHub repository.
type Input = {
  method: "get" | "get_diff" | "get_status" | "get_files" | "get_review_comments" | "get_reviews" | "get_comments",
  owner: string,
  repo: string,
  pullNumber: number,
};
async function github_pull_request_read(input: Input): Promise<unknown>;`,
};

// ---------- Shared sequences ----------
function listTools(s, outTokens, outLabel, rwText, harnessTools) {
  s.set('harnessStatus', 'Sending tools/list');
  s.flow('h-rw', 'call', 30, 'tools/list');
  s.set('rwText', 'Fanning tools/list out to every target');
  ['gh', 'jira', 'slack'].forEach((sv, i) =>
    s.flow('rw-' + sv, 'call', 20, i === 0 ? 'tools/list' : null, { par: true, delay: i * 0.08 }),
  );
  s.join();
  ['gh', 'jira', 'slack'].forEach((sv) => s.flashAll(sv, 'defs'));
  s.flow('rw-gh', 'defs', T.gh, '41 tools, 17k tokens', { reverse: true, par: true });
  s.flow('rw-jira', 'defs', T.jira, '24 tools', { reverse: true, par: true, delay: 0.1 });
  s.flow('rw-slack', 'defs', T.slack, '12 tools', { reverse: true, par: true, delay: 0.2 });
  s.join();
  s.set('rwText', rwText);
  s.wait(0.35);
  s.flow('h-rw', 'defs', outTokens, outLabel, { reverse: true });
  s.set('harnessTools', harnessTools);
  s.set('harnessStatus', `${harnessTools} tool${harnessTools === 1 ? '' : 's'} registered`);
}
function fillCache(s) {
  s.set('cache', 'filling');
  ['gh', 'jira', 'slack'].forEach((sv, i) =>
    s.flow('ca-' + sv, 'call', 20, i === 0 ? 'tools/list' : null, { par: true, delay: i * 0.08 }),
  );
  s.join();
  ['gh', 'jira', 'slack'].forEach((sv) => s.flashAll(sv, 'defs'));
  s.flow('ca-gh', 'defs', T.gh, '77 tools into the cache', { reverse: true, par: true });
  s.flow('ca-jira', 'defs', T.jira, null, { reverse: true, par: true, delay: 0.1 });
  s.flow('ca-slack', 'defs', T.slack, null, { reverse: true, par: true, delay: 0.2 });
  s.join();
  s.set('cache', 'warm');
}
function directCall(s, label) {
  s.set('harnessStatus', 'Calling the gateway');
  s.flow('h-pol', 'call', T.listCall, label);
  s.count();
  s.flow('pol-gh', 'call', T.listCall, 'list_pull_requests');
  s.flash('gh', TOOL_IDX.list, 'call');
  s.flow('pol-gh', 'result', T.listRes, '5 PRs, 5.2k tokens', { reverse: true });
  s.flow('h-pol', 'result', T.listRes, null, { reverse: true });
  s.pour('result', T.listRes, 'PR list');
  s.set('harnessStatus', 'Result added to context');
}
function fiveDirectCalls(s, label) {
  s.set('harnessStatus', 'Calling the gateway');
  for (let i = 0; i < 5; i++)
    s.flow('h-pol', 'call', 90, i === 0 ? label : null, { par: true, delay: i * 0.16 });
  s.join();
  for (let i = 0; i < 5; i++) {
    s.count(1, i * 0.16);
    s.flow('pol-gh', 'call', 90, i === 0 ? '5 × pull_request_read' : null, {
      par: true,
      delay: i * 0.16,
    });
  }
  s.join();
  s.flash('gh', TOOL_IDX.read, 'call');
  for (let i = 0; i < 5; i++)
    s.flow('pol-gh', 'result', T.statusRes, i === 0 ? '5 × 1.1k tokens' : null, {
      reverse: true,
      par: true,
      delay: i * 0.16,
    });
  s.join();
  s.flow('h-pol', 'result', T.statusRes * 5, null, { reverse: true });
  s.pour('result', T.statusRes * 5, '5 statuses');
  s.set('harnessStatus', 'Results added to context');
}
function answer(body) {
  const st = new Step('Final turn: the model answers', body, P.answer);
  st.set('harnessStatus', 'Waiting for the model')
    .turn()
    .model('prompt', T.answer, 'Answer', 'Answer')
    .set('harnessStatus', 'Done');
  return st.done();
}
function sandboxRun(s0, s1, s2, s3, cold) {
  // s0: start; s1: list call; s2: Promise.all; s3: return
  s0.set('harnessStatus', 'Calling the gateway');
  s0.flow('h-sb', 'code', T.script, 'tools/call run_code');
  s0.set('sbState', 'starting');
  if (cold) fillCache(s0);
  else {
    s0.set('polText', 'Tool list read from the session cache');
    s0.wait(0.5);
  }
  s0.set('sbBound', 77).set('sbState', 'running').wait(0.6);
  s0.set('polText', null);

  s1.set('sbLine', 0).wait(0.3);
  s1.count().add('sbCalls', 1);
  s1.set('polText', 'Authorizing github / list_pull_requests');
  s1.flow('sb-gh', 'call', T.listCall, 'list_pull_requests');
  s1.flash('gh', TOOL_IDX.list, 'call');
  s1.flow('sb-gh', 'result', T.listRes, '5.2k tokens stay in the sandbox', { reverse: true });
  s1.add('sbData', T.listRes).set('polText', null);

  s2.set('sbLine', 1).wait(0.3);
  s2.set('polText', 'Authorizing 5 calls to github / pull_request_read');
  for (let i = 0; i < 5; i++) {
    s2.count(1, i * 0.14);
    s2.add('sbCalls', 1, i * 0.14);
    s2.flow('sb-gh', 'call', 90, i === 0 ? 'Promise.all: 5 calls' : null, {
      par: true,
      delay: i * 0.14,
    });
  }
  s2.join();
  s2.flash('gh', TOOL_IDX.read, 'call');
  for (let i = 0; i < 5; i++)
    s2.flow('sb-gh', 'result', T.statusRes, i === 0 ? '5.5k tokens stay in the sandbox' : null, {
      reverse: true,
      par: true,
      delay: i * 0.14,
    });
  s2.join();
  s2.add('sbData', T.statusRes * 5).set('polText', null);

  s3.set('sbLine', 3).wait(0.6).set('sbOut', T.codeOut);
  s3.flow('h-sb', 'result', T.codeOut, '{ "success": [...] }, 140 tokens', { reverse: true });
  s3.set('sbState', 'done');
  s3.pour('result', T.codeOut, 'Script result');
  s3.set('harnessStatus', 'Result added to context');
}

// ---------- Mode scripts ----------
function buildStandard() {
  const steps = [];
  let s = new Step(
    'The agent lists tools',
    `<p>Your agent opens an MCP session with agentgateway and sends <code>tools/list</code>. The gateway fans the request out to every target, merges the answers, and drops anything RBAC hides.</p>
     <p>With more than one target, each name gets the target as a prefix, so GitHub's <code>list_pull_requests</code> becomes <code>github_list_pull_requests</code>. In standard mode the list then goes to the agent unchanged.</p>`,
    P.stdList,
  );
  listTools(s, T.all, '77 tool schemas, 32.3k tokens', 'Passes all 77 tools through', 77);
  steps.push(s.done());

  s = new Step(
    'Every schema lands in the context',
    `<p>The harness registers all 77 tools with the model. Their full JSON schemas sit in the context window next to the system prompt and the task: about 32k tokens before the model has done anything.</p>
     <p>The harness sends this whole context on every turn, so the schemas are paid for again each time, whether the model uses those tools or not.</p>`,
    turnOne('77 full JSON schemas                ~32.3k tokens'),
  );
  s.set('harnessStatus', 'Building the model request')
    .pour('prompt', T.prompt, 'Task and prompt')
    .pour('defs', T.all, '77 tool schemas')
    .set('harnessStatus', 'Waiting for the model');
  steps.push(s.done());

  s = new Step(
    'Turn 1: the model picks a tool',
    `<p>The model reads the entire context and emits a single tool call. Watch the input counter: it grows by the full context size on every turn, not just by what is new.</p>`,
    P.stdCall,
  );
  s.turn().model('call', T.listCall, 'tool_use github_list_pull_requests', 'Tool call');
  steps.push(s.done());

  s = new Step(
    'The gateway routes the call to GitHub',
    `<p>agentgateway checks RBAC and request guardrails, strips the <code>github_</code> prefix, and forwards <code>tools/call</code> to the GitHub server. The response passes response guardrails on the way back.</p>
     <p>All of the raw JSON, five pull requests with every field GitHub returns, is appended to the model's context.</p>`,
    P.route,
  );
  directCall(s, 'tools/call github_list_pull_requests');
  steps.push(s.done());

  s = new Step(
    'Turn 2: five status checks',
    `<p>To see which pull requests fail their checks, the model calls <code>github_pull_request_read</code> once per pull request. Parallel tool calls save turns, but the model still writes each call out and reads each result.</p>`,
    P.stdStatus,
  );
  s.turn().model('call', T.statusCalls, '5 × tool_use', '5 tool calls');
  steps.push(s.done());

  s = new Step(
    'Five raw results flow into the context',
    `<p>Each status response is about 1.1k tokens of JSON. The model only needs one field from each, <code>state</code>, but it has to read all of them.</p>`,
    P.statusRes,
  );
  fiveDirectCalls(s, '5 × tools/call');
  steps.push(s.done());

  steps.push(
    answer(
      `<p>The model reads about 45k tokens one last time and answers. Across three turns it processed well over 100k input tokens, and most of that was tool schemas it never used.</p>`,
    ),
  );
  return steps;
}

function buildSearch(miss) {
  const steps = [];
  let s = new Step(
    'The agent lists tools',
    `<p><code>tools/list</code> fans out to every target exactly as in standard mode. The difference is what happens to the merged result: the gateway replaces all 77 tools with two meta tools, <code>get_tool</code> and <code>invoke_tool</code>.</p>
     <p>The <code>get_tool</code> description ends with the name of every allowed tool, so the model still knows what exists. It just does not get the schemas yet.</p>`,
    P.searchList,
  );
  listTools(
    s,
    T.search,
    'get_tool + invoke_tool, 860 tokens',
    '77 tools in, get_tool and invoke_tool out',
    2,
  );
  steps.push(s.done());

  s = new Step(
    'A small context to start',
    `<p>The harness registers two tools. Upfront tool context drops from about 32k tokens to under 1k, and adding a server only adds a few tokens per tool name.</p>`,
    turnOne('get_tool, invoke_tool, 77 names       ~860 tokens'),
  );
  s.set('harnessStatus', 'Building the model request')
    .pour('prompt', T.prompt, 'Task and prompt')
    .pour('defs', T.search, 'Meta tools')
    .set('harnessStatus', 'Waiting for the model');
  steps.push(s.done());

  s = new Step(
    'Turn 1: look up a tool by name',
    `<p>The model picks a name from the list and asks for its definition. Lookups are exact: one name in, one definition out.</p>`,
    P.lookupReq,
  );
  s.turn().model('call', T.lookup, 'tool_use get_tool', 'Lookup');
  steps.push(s.done());

  s = new Step(
    'The first lookup fills the session cache',
    `<p><code>get_tool</code> never reaches an upstream server as a tool call. The gateway answers it. On the first lookup in a session it fetches each server's tool list once, applies RBAC, and caches the result for the session.</p>
     <p>A hit returns the tool's description and JSON input schema inside <code>results</code>.</p>`,
    P.hitJson,
  );
  s.set('harnessStatus', 'Calling the gateway').flow('h-cache', 'call', T.lookup, 'get_tool');
  fillCache(s);
  s.flow('h-cache', 'defs', T.jsonSchemaList, 'JSON schema, 420 tokens', { reverse: true });
  s.pour('defs', T.jsonSchemaList, 'One schema').set('harnessStatus', 'Result added to context');
  steps.push(s.done());

  s = new Step(
    'Turn 2: invoke the tool',
    `<p>The model calls <code>invoke_tool</code> with the real tool name and the arguments it worked out from the schema.</p>`,
    P.invoke,
  );
  s.turn().model('call', T.invoke, 'tool_use invoke_tool', 'invoke_tool');
  steps.push(s.done());

  s = new Step(
    'invoke_tool becomes a normal call',
    `<p>The gateway unwraps <code>invoke_tool</code> into a regular <code>tools/call</code> for <code>github_list_pull_requests</code>. From here it follows the standard path: RBAC, guardrails, routing, logs, and traces all see the real tool name.</p>
     <p>The raw result still lands in the model's context, just like standard mode.</p>`,
    P.invoke,
  );
  s.set('polText', 'invoke_tool unwrapped to github_list_pull_requests', 0.6);
  directCall(s, 'invoke_tool');
  s.set('polText', null);
  steps.push(s.done());

  let turn = 3;
  if (miss) {
    s = new Step(
      `Turn ${turn}: a guessed name misses`,
      `<p>The model guesses <code>github_get_pull_request_status</code>, a name it remembers from training. That tool does not exist here.</p>
       <p>The gateway answers from the cache with a successful result: <code>status: "no_match"</code> plus the sorted list of available names. Because the miss is not an error and carries the names, the model can correct itself in one step instead of retrying blindly.</p>`,
      P.miss,
    );
    s.turn().model('call', T.lookup, 'tool_use get_tool', 'Lookup');
    s.set('harnessStatus', 'Calling the gateway').flow('h-cache', 'call', T.lookup, 'get_tool');
    s.set('cacheNote', 'No match: returning available names').wait(0.4);
    s.flow('h-cache', 'defs', T.miss, 'no_match + available_tools', { reverse: true });
    s.pour('defs', T.miss, 'Miss')
      .set('cacheNote', null)
      .set('harnessStatus', 'Result added to context');
    steps.push(s.done());
    turn++;
  }

  s = new Step(
    `Turn ${turn}: look up the status tool`,
    `<p>The model looks up <code>github_pull_request_read</code>. This lookup is served straight from the session cache, so no request reaches any upstream server.</p>`,
    P.hitJsonRead,
  );
  s.turn().model('call', T.lookup, 'tool_use get_tool', 'Lookup');
  s.set('harnessStatus', 'Calling the gateway').flow('h-cache', 'call', T.lookup, 'get_tool');
  s.set('cacheNote', 'Hit, answered from memory').wait(0.4);
  s.flow('h-cache', 'defs', T.jsonSchemaRead, 'JSON schema, 520 tokens', { reverse: true });
  s.pour('defs', T.jsonSchemaRead, 'One schema')
    .set('cacheNote', null)
    .set('harnessStatus', 'Result added to context');
  steps.push(s.done());
  turn++;

  s = new Step(
    `Turn ${turn}: five invoke_tool calls`,
    `<p>Now the model knows the arguments, so it calls <code>invoke_tool</code> five times in parallel, one per pull request.</p>`,
    P.invoke5,
  );
  s.turn().model('call', T.invoke5, '5 × tool_use invoke_tool', '5 tool calls');
  steps.push(s.done());
  turn++;

  s = new Step(
    'Five raw results flow into the context',
    `<p>Each <code>invoke_tool</code> is unwrapped and routed like the first one. All five raw status responses go back into the context.</p>`,
    P.statusRes,
  );
  s.set('polText', '5 × invoke_tool unwrapped to pull_request_read', 0.5);
  fiveDirectCalls(s, '5 × invoke_tool');
  s.set('polText', null);
  steps.push(s.done());

  steps.push(
    answer(
      `<p>Search mode trades upfront context for extra turns: each tool the model has not seen yet costs one <code>get_tool</code> round trip. Raw results still pass through the context, exactly as in standard mode.</p>`,
    ),
  );
  return steps;
}

function buildCode() {
  const steps = [];
  let s = new Step(
    'The agent lists tools',
    `<p>The gateway replaces all 77 tools with a single tool, <code>run_code</code>. Its description holds usage guidance plus a generated TypeScript-style API: one async function per allowed tool, with typed input, and typed output when the server declares an output schema.</p>
     <p>Tool names are turned into valid JavaScript identifiers, so <code>books.fetch</code> becomes <code>books_fetch</code>.</p>`,
    P.codeList,
  );
  listTools(
    s,
    T.codeApi,
    'run_code + TypeScript API, 18.4k tokens',
    '77 tools in, run_code with a typed API out',
    1,
  );
  steps.push(s.done());

  s = new Step(
    'The whole API sits in the context',
    `<p>TypeScript signatures are more compact than JSON schemas, but every tool is still described upfront. Here that is about 18k tokens, and it grows with every tool you add. Code search mode removes this cost.</p>`,
    turnOne('run_code with a 77-function API     ~18.4k tokens'),
  );
  s.set('harnessStatus', 'Building the model request')
    .pour('prompt', T.prompt, 'Task and prompt')
    .pour('defs', T.codeApi, 'TypeScript API')
    .set('harnessStatus', 'Waiting for the model');
  steps.push(s.done());

  s = new Step(
    'Turn 1: the model writes a program',
    `<p>Instead of calling tools one at a time, the model writes JavaScript that calls them, filters the data, and leaves the answer as the final expression. The whole plan goes to the gateway in one tool call.</p>`,
    P.script,
  );
  s.turn().model('code', T.script, 'tool_use run_code', 'Script');
  steps.push(s.done());

  const s0 = new Step(
    'The gateway starts a sandbox',
    `<p>For each <code>run_code</code> call the gateway creates a fresh QuickJS runtime with no network, filesystem, or timers. It loads the session's allowed tools (fetched once, then cached) and installs one async function per tool.</p>
     <p>Those functions are the only way out of the sandbox.</p>`,
    P.sandbox,
  );
  const s1 = new Step(
    'await github_list_pull_requests(...)',
    `<p>The function turns the call into an MCP <code>tools/call</code>. It passes RBAC and request guardrails, goes to GitHub, and the result passes response guardrails on the way back.</p>
     <p>The 5.2k tokens of JSON land in a JavaScript variable inside the sandbox. None of it goes to the model.</p>`,
    P.bound,
  );
  const s2 = new Step(
    'Promise.all fans out five calls',
    `<p>The five status calls run concurrently, each checked by policy on its own. Every call counts against the budget of 20 per execution.</p>
     <p>Waiting on GitHub counts toward the wall clock <code>timeout</code> (60s by default) but not toward <code>cpuTimeout</code> (1s by default), which only measures time spent running JavaScript.</p>`,
    P.parallel,
  );
  const s3 = new Step(
    'Only the answer leaves the sandbox',
    `<p>The script filters about 10.7k tokens of raw JSON down to two pull requests. The gateway returns <code>{"success": ...}</code> and discards the runtime.</p>
     <p>If the script fails, the model gets <code>{"error": {"message", "diagnostic"}}</code> instead, with compile diagnostics that include the source so it can fix the script.</p>`,
    P.codeResult,
  );
  sandboxRun(s0, s1, s2, s3, true);
  steps.push(s0.done(), s1.done(), s2.done(), s3.done());

  steps.push(
    answer(
      `<p>Two turns, and almost no tool output in the context. The remaining cost is the upfront API in the <code>run_code</code> description, which is paid on both turns.</p>`,
    ),
  );
  return steps;
}

function buildCodeSearch(miss) {
  const steps = [];
  let s = new Step(
    'The agent lists tools',
    `<p>The gateway replaces the 77 tools with <code>get_tool</code> and <code>run_code</code>. As in search mode, <code>get_tool</code> lists every allowed name. <code>run_code</code> carries the usage guidance but no API, and tells the model to look up signatures before writing code.</p>
     <p>There is no <code>invoke_tool</code>: every upstream call happens inside a script.</p>`,
    P.csList,
  );
  listTools(
    s,
    T.codeSearch,
    'get_tool + run_code, 1.2k tokens',
    '77 tools in, get_tool and run_code out',
    2,
  );
  steps.push(s.done());

  s = new Step(
    'A small context to start',
    `<p>Two tools and a list of names, about 1.2k tokens. Like search mode, this stays nearly flat as the catalog grows.</p>`,
    turnOne('get_tool, run_code, 77 names          ~1.2k tokens'),
  );
  s.set('harnessStatus', 'Building the model request')
    .pour('prompt', T.prompt, 'Task and prompt')
    .pour('defs', T.codeSearch, 'Meta tools')
    .set('harnessStatus', 'Waiting for the model');
  steps.push(s.done());

  s = new Step(
    'Turn 1: look up both tools',
    miss
      ? `<p>The model asks for two definitions in parallel. One name is right. The other, <code>github_get_pull_request_status</code>, is a guess from training data.</p>`
      : `<p>The model can tell from the names which two tools it needs, so it asks for both definitions in parallel.</p>`,
    P.csLookups(miss),
  );
  s.turn().model('call', T.lookup * 2, '2 × tool_use get_tool', '2 lookups');
  steps.push(s.done());

  s = new Step(
    miss ? 'One hit, one miss' : 'Lookups return TypeScript',
    miss
      ? `<p>The first lookup fills the session cache. The hit returns a TypeScript signature. The miss returns <code>status: "no_match"</code> with the sorted list of available names, so the model can pick the right one next.</p>`
      : `<p>In code search mode a hit returns the exact TypeScript signature the sandbox will expose, rather than a JSON schema, so the model writes calls against the same API it will run against. The first lookup fills the session cache.</p>`,
    miss ? P.miss : P.hitTs,
  );
  s.set('harnessStatus', 'Calling the gateway').flow(
    'h-cache',
    'call',
    T.lookup * 2,
    '2 × get_tool',
  );
  fillCache(s);
  if (miss) {
    s.flow('h-cache', 'defs', T.tsList + T.miss, '1 signature + no_match', { reverse: true });
    s.pour('defs', T.tsList + T.miss, 'Lookups');
  } else {
    s.flow('h-cache', 'defs', T.tsList + T.tsRead, '2 signatures, 520 tokens', { reverse: true });
    s.pour('defs', T.tsList + T.tsRead, 'Signatures');
  }
  s.set('harnessStatus', 'Results added to context');
  steps.push(s.done());

  let turn = 2;
  if (miss) {
    s = new Step(
      'Turn 2: look up the right name',
      `<p>The model picks <code>github_pull_request_read</code> from the available names. The lookup is answered from the session cache with no upstream traffic.</p>`,
      P.hitTsRead,
    );
    s.turn().model('call', T.lookup, 'tool_use get_tool', 'Lookup');
    s.set('harnessStatus', 'Calling the gateway').flow('h-cache', 'call', T.lookup, 'get_tool');
    s.set('cacheNote', 'Hit, answered from memory').wait(0.4);
    s.flow('h-cache', 'defs', T.tsRead, 'Signature, 280 tokens', { reverse: true });
    s.pour('defs', T.tsRead, 'Signature')
      .set('cacheNote', null)
      .set('harnessStatus', 'Result added to context');
    steps.push(s.done());
    turn++;
  }

  s = new Step(
    `Turn ${turn}: the model writes a program`,
    `<p>With both signatures in hand, the model writes one script that lists the pull requests, checks all five statuses, and returns only the failing ones.</p>`,
    P.script,
  );
  s.turn().model('code', T.script, 'tool_use run_code', 'Script');
  steps.push(s.done());
  turn++;

  const s0 = new Step(
    'The gateway starts a sandbox',
    `<p>Same sandbox as code mode: a fresh QuickJS runtime with one async function per allowed tool. The session cache is already warm from the lookups, so nothing goes upstream to set it up.</p>`,
    P.sandbox,
  );
  const s1 = new Step(
    'await github_list_pull_requests(...)',
    `<p>The call is authorized, sent to GitHub, and checked by response guardrails. The 5.2k-token result stays in the sandbox as a JavaScript value.</p>`,
    P.bound,
  );
  const s2 = new Step(
    'Promise.all fans out five calls',
    `<p>Five concurrent calls, each checked by policy on its own and counted against the budget of 20.</p>`,
    P.parallel,
  );
  const s3 = new Step(
    'Only the answer leaves the sandbox',
    `<p>About 10.7k tokens of raw JSON are reduced to a 140-token answer. That is all the model sees.</p>`,
    P.codeResult,
  );
  sandboxRun(s0, s1, s2, s3, false);
  steps.push(s0.done(), s1.done(), s2.done(), s3.done());

  steps.push(
    answer(
      `<p>A small upfront context, definitions only for the tools actually used, and raw data that never reaches the model. The cost is a lookup turn before the first script runs.</p>`,
    ),
  );
  return steps;
}

const MODES = {
  standard: {
    name: 'Standard',
    tag: 'standard',
    k8s: 'Standard',
    build: () => buildStandard(),
    missable: false,
    uses: { cache: false, sb: false },
    rwIdle: 'Passes tools through, filtered by policy',
    note: 'Standard is the default. Every allowed tool is exposed as is, with full JSON schemas.',
  },
  search: {
    name: 'Search',
    tag: 'search',
    k8s: 'Search',
    build: (m) => buildSearch(m),
    missable: true,
    uses: { cache: true, sb: false },
    rwIdle: 'Replaces tools with get_tool and invoke_tool',
    note: 'Search mode exposes get_tool and invoke_tool. Use it when the catalog is large and tasks need only a few calls each.',
  },
  code: {
    name: 'Code',
    tag: 'code',
    k8s: 'Code',
    build: () => buildCode(),
    missable: false,
    uses: { cache: true, sb: true },
    rwIdle: 'Replaces tools with run_code and a typed API',
    note: 'Code mode exposes run_code with the full API in its description. Use it for multi-step data work over a modest catalog.',
  },
  codeSearch: {
    name: 'Code search',
    tag: 'codeSearch',
    k8s: 'CodeSearch',
    build: (m) => buildCodeSearch(m),
    missable: true,
    uses: { cache: true, sb: true },
    rwIdle: 'Replaces tools with get_tool and run_code',
    note: 'Code search mode exposes get_tool and run_code. Use it for multi-step data work over a large catalog.',
  },
};
const MODE_ORDER = ['standard', 'search', 'code', 'codeSearch'];

// ---------- State replay ----------
function computeState(steps, idx, t) {
  const s = {
    segs: [],
    turns: 0,
    processed: 0,
    peak: 0,
    upfront: null,
    upstream: 0,
    flows: [],
    thinking: null,
    flashes: [],
    used: { gh: new Map(), jira: new Map(), slack: new Map() },
    v: {
      harnessTools: null,
      harnessStatus: 'Not connected',
      rwText: null,
      cache: 'empty',
      cacheNote: null,
      polText: null,
      sbState: 'idle',
      sbBound: 0,
      sbLine: -1,
      sbCalls: 0,
      sbData: 0,
      sbOut: 0,
    },
  };
  const fullTotal = () => s.segs.reduce((a, g) => a + g.tokens, 0);
  for (let i = 0; i <= idx; i++) {
    const lt = i < idx ? Infinity : t;
    for (const a of steps[i].actions) {
      if (a.start > lt) break;
      const age = lt - a.start;
      switch (a.type) {
        case 'flow':
          if (age < a.dur) s.flows.push({ a, age });
          break;
        case 'ctx':
          s.segs.push({
            kind: a.kind,
            tokens: a.tokens,
            label: a.label,
            p: Math.min(1, age / a.grow),
          });
          s.peak = Math.max(s.peak, fullTotal());
          break;
        case 'turn': {
          if (s.upfront === null)
            s.upfront = s.segs.filter((g) => g.kind === 'defs').reduce((x, g) => x + g.tokens, 0);
          const tot = fullTotal();
          s.turns++;
          s.processed += tot;
          if (age < a.dur) s.thinking = { p: age / a.dur, tokens: tot };
          break;
        }
        case 'set':
          s.v[a.key] = a.value;
          break;
        case 'add':
          s.v[a.key] += a.value;
          break;
        case 'count':
          s.upstream += a.n;
          break;
        case 'flash':
          s.used[a.server].set(a.idx, a.kind);
          if (age < 1.4) s.flashes.push({ server: a.server, idx: a.idx, kind: a.kind, age });
          break;
        case 'flashAll':
          if (age < 1.2) s.flashes.push({ server: a.server, all: true, kind: a.kind, age });
          break;
      }
    }
  }
  s.now = s.segs.reduce((a, g) => a + g.tokens * ease(g.p), 0);
  s.toolOut = s.segs.filter((g) => g.kind === 'result').reduce((a, g) => a + g.tokens, 0);
  if (s.upfront === null)
    s.upfront = s.segs.filter((g) => g.kind === 'defs').reduce((x, g) => x + g.tokens, 0);
  s.activeNodes = new Set();
  s.activeRoutes = new Set();
  for (const f of s.flows) {
    s.activeRoutes.add(f.a.route);
    for (const n of ROUTE_NODES[f.a.route]) s.activeNodes.add(n);
  }
  if (s.thinking) s.activeNodes.add('llm');
  return s;
}

// ---------- Canvas drawing ----------
const canvas = document.getElementById('stage');
const canvasWrap = canvas.parentElement;
const g = canvas.getContext('2d');
let scale = 1;
// Set when the scene needs a redraw; the frame loop draws nothing otherwise.
let dirty = true;

function resize() {
  const { width, height } = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(width * dpr);
  const h = Math.round(height * dpr);
  if (w !== canvas.width || h !== canvas.height) {
    canvas.width = w;
    canvas.height = h;
    scale = w / W;
    // Resizing clears the canvas after this frame's draw has run, so redraw right away.
    if (steps.length) render();
  }
  // The diagram scrolls sideways on narrow screens; only then does it need to be a tab stop.
  if (canvasWrap.scrollWidth > canvasWrap.clientWidth) canvasWrap.tabIndex = 0;
  else canvasWrap.removeAttribute('tabindex');
}
// Observe the wrapper: the canvas stops shrinking at its min-width while the wrapper keeps going.
new ResizeObserver(resize).observe(canvasWrap);
// Moving to a display with another pixel ratio changes no element size, so watch the ratio itself.
function watchPixelRatio() {
  window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener(
    'change',
    () => {
      resize();
      watchPixelRatio();
    },
    { once: true },
  );
}
watchPixelRatio();

function font(size, weight = 400, mono = false) {
  g.font = `${weight} ${size}px ${mono ? F_MONO : F_UI}`;
}
function text(str, x, y, o = {}) {
  font(o.size || 13, o.weight || 400, o.mono);
  g.fillStyle = o.color || C.ink;
  g.textAlign = o.align || 'left';
  g.textBaseline = o.base || 'alphabetic';
  g.globalAlpha = o.alpha ?? 1;
  g.fillText(str, x, y);
  g.globalAlpha = 1;
}
function fitText(str, maxW, size, weight, mono) {
  font(size, weight, mono);
  if (g.measureText(str).width <= maxW) return str;
  let s = str;
  while (s.length > 1 && g.measureText(s + '…').width > maxW) s = s.slice(0, -1);
  return s + '…';
}
function box(b, o = {}) {
  g.save();
  g.globalAlpha = o.alpha ?? 1;
  g.beginPath();
  g.roundRect(b.x, b.y, b.w, b.h, o.r ?? 10);
  g.fillStyle = o.fill || C.panel;
  g.fill();
  if (o.dash) g.setLineDash(o.dash);
  g.lineWidth = o.lw || 1;
  g.strokeStyle = o.stroke || C.line;
  g.stroke();
  g.restore();
}
function polyline(pts, color, lw, alpha = 1) {
  g.save();
  g.globalAlpha = alpha;
  g.strokeStyle = color;
  g.lineWidth = lw;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.stroke();
  g.restore();
}

let modeRoutes = new Set();

function draw(st) {
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.fillStyle = C.stage;
  g.fillRect(0, 0, W, H);
  for (const r of modeRoutes) polyline(ROUTES[r], C.wire, 1.2);
  for (const r of st.activeRoutes) polyline(ROUTES[r], C.ink, 1.6, 0.5);
  drawContext(st);
  drawHarness(st);
  drawGateway(st);
  drawServers(st);
  drawFlows(st);
}

function drawContext(st) {
  const b = L.llm,
    active = st.activeNodes.has('llm');
  box(b, { stroke: active ? C.ink : C.line, lw: active ? 1.8 : 1 });
  text('Model', b.x + 14, b.y + 27, { size: 15, weight: 700 });
  let status = 'Idle';
  if (st.thinking) status = `Reading ${fmt(st.thinking.tokens)} tokens`;
  else if (st.activeRoutes.has('llm')) status = 'Writing output';
  text(status, b.x + 14, b.y + 47, { size: 12.5, color: C.muted });
  if (st.thinking) {
    g.fillStyle = C.grid;
    g.fillRect(b.x + 14, b.y + 57, b.w - 28, 3);
    g.fillStyle = C.ink;
    g.fillRect(b.x + 14, b.y + 57, (b.w - 28) * st.thinking.p, 3);
  }

  const B = L.bar;
  text('Context window', 20, 124, { size: 13, weight: 600, color: C.muted });
  text(`${fmt(st.now)} tokens`, 20, 148, { size: 19, weight: 700 });
  box(B, { fill: C.soft, r: 6 });
  // 10k ticks on the right edge
  for (let k = 0; k <= 5; k++) {
    const y = B.y + B.h - k * 10000 * SC;
    g.strokeStyle = C.line;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(B.x + B.w, y);
    g.lineTo(B.x + B.w + 5, y);
    g.stroke();
    text(k === 0 ? '0' : `${k * 10}k`, B.x + B.w + 9, y + 4, { size: 10.5, color: C.muted });
  }
  let y = B.y + B.h - 3;
  const inner = { x: B.x + 4, w: B.w - 8 };
  for (const seg of st.segs) {
    const h = Math.max(1.5, seg.tokens * ease(seg.p) * SC);
    y -= h;
    g.fillStyle = C[seg.kind];
    g.beginPath();
    g.roundRect(inner.x, y, inner.w, h, 2);
    g.fill();
    if (h >= 16 && seg.label) {
      const lab = fitText(seg.label, inner.w - 10, 11, 600);
      text(lab, inner.x + inner.w / 2, y + h / 2 + 4, {
        size: 11,
        weight: 600,
        color: C.onKind,
        align: 'center',
      });
    }
    y -= 1;
  }
  if (st.thinking) {
    const top = y,
      bot = B.y + B.h - 3;
    const sy = top + (bot - top) * st.thinking.p;
    g.save();
    g.globalAlpha = 0.6;
    g.fillStyle = C.bg;
    g.fillRect(inner.x, Math.max(top, sy - 5), inner.w, 10);
    g.restore();
    g.strokeStyle = C.ink;
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(B.x - 8, top);
    g.lineTo(B.x - 12, top);
    g.lineTo(B.x - 12, bot);
    g.lineTo(B.x - 8, bot);
    g.stroke();
  }
}

function drawHarness(st) {
  const b = L.harness,
    active = st.activeNodes.has('harness');
  box(b, { stroke: active ? C.ink : C.line, lw: active ? 1.8 : 1 });
  text('Agent harness', b.x + 14, b.y + 26, { size: 15, weight: 700 });
  text('MCP client', b.x + 14, b.y + 44, { size: 12.5, color: C.muted });
  text(st.v.harnessTools === null ? '–' : String(st.v.harnessTools), b.x + 14, b.y + 84, {
    size: 30,
    weight: 800,
  });
  text('tools given to the model', b.x + 14, b.y + 104, { size: 12, color: C.muted });
  text(fitText(st.v.harnessStatus, b.w + 20, 12.5, 500), b.x, b.y + b.h + 22, {
    size: 12.5,
    weight: 500,
    color: C.muted,
  });
}

function drawBlock(b, title, detail, o = {}) {
  const used = o.used !== false;
  box(b, {
    r: 8,
    stroke: o.active ? C.ink : C.line,
    lw: o.active ? 1.8 : 1,
    dash: used ? null : [4, 4],
    alpha: used ? 1 : 0.55,
    fill: used ? C.panel : C.soft,
  });
  text(title, b.x + 14, b.y + 25, { size: 13.5, weight: 700, alpha: used ? 1 : 0.5 });
  text(fitText(detail, b.w - 28 - (o.reserve || 0), 12.5, 400), b.x + 14, b.y + 46, {
    size: 12.5,
    color: o.detailColor || C.muted,
    alpha: used ? 1 : 0.6,
  });
}

function drawGateway(st) {
  const G = L.gw,
    m = MODES[mode];
  box(G, { fill: C.soft, stroke: C.rule, lw: 1.6, r: 14 });
  text('agentgateway', G.x + 22, G.y + 32, { size: 17, weight: 800 });
  text(`toolMode: ${m.tag}`, G.x + G.w - 22, G.y + 31, {
    size: 12,
    mono: true,
    weight: 500,
    align: 'right',
    color: C.muted,
  });

  drawBlock(L.rw, 'Tool list rewrite', st.v.rwText || m.rwIdle, {
    active: st.activeNodes.has('rw'),
  });

  const cacheUsed = m.uses.cache;
  let cacheDetail = 'Not used in standard mode';
  if (cacheUsed)
    cacheDetail =
      st.v.cacheNote ||
      (st.v.cache === 'warm'
        ? '77 tools cached for this session'
        : st.v.cache === 'filling'
          ? 'Fetching each server’s tool list once'
          : 'Empty until the first lookup or script');
  drawBlock(L.cache, 'Session tool cache', cacheDetail, {
    used: cacheUsed,
    active: st.activeNodes.has('cache'),
    reserve: 120,
  });
  if (cacheUsed) {
    const cols = 26,
      sz = 3.6,
      gap = 1.2,
      x0 = L.cache.x + L.cache.w - 14 - cols * (sz + gap),
      y0 = L.cache.y + 18;
    for (let i = 0; i < 77; i++) {
      const cx = x0 + (i % cols) * (sz + gap),
        cy = y0 + Math.floor(i / cols) * (sz + gap + 1);
      g.fillStyle = st.v.cache === 'warm' ? C.defs : C.grid;
      g.fillRect(cx, cy, sz, sz);
    }
  }

  drawBlock(
    L.pol,
    'Policy: RBAC and guardrails',
    st.v.polText || 'Checks every upstream call, before and after',
    { active: st.activeNodes.has('pol'), detailColor: st.v.polText ? C.call : C.muted },
  );
  drawSandbox(st, m.uses.sb);
}

const SB_LINES = [
  'const prs = await github_list_pull_requests({…})',
  'const checks = await Promise.all(prs.map((pr) =>',
  '  github_pull_request_read({…, method: "get_status"})))',
  'prs.filter((pr, i) => checks[i].state === "failure")',
  '   .map(({ number, title }) => ({ number, title }))',
];
// Canvas has no ligature switch, so code is drawn one glyph at a time to keep "=>" and "===" literal.
function monoText(str, x, y, o) {
  font(o.size, 400, true);
  const cw = g.measureText('0').width;
  g.fillStyle = o.color;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.globalAlpha = o.alpha ?? 1;
  [...str].forEach((ch, i) => {
    if (ch !== ' ') g.fillText(ch, x + i * cw, y);
  });
  g.globalAlpha = 1;
}
const SB_TOKENS_PER_SQUARE = 250;

function drawSandbox(st, used) {
  const b = L.sb,
    v = st.v;
  const running = v.sbState === 'running' || v.sbState === 'starting';
  const active = st.activeNodes.has('sb') || running;
  if (!used) {
    box(b, { r: 8, dash: [4, 4], alpha: 0.55, fill: C.soft });
    text('QuickJS sandbox', b.x + 14, b.y + 25, { size: 13.5, weight: 700, alpha: 0.5 });
    text('Only used in code and code search modes', b.x + 14, b.y + 46, {
      size: 12.5,
      color: C.muted,
      alpha: 0.7,
    });
    return;
  }
  box(b, { r: 8, stroke: active ? C.code : C.line, lw: active ? 1.8 : 1 });
  text('QuickJS sandbox', b.x + 14, b.y + 25, { size: 13.5, weight: 700 });
  const stateLabel = {
    idle: 'Created per run_code call',
    starting: 'Starting',
    running: `Running, ${v.sbBound} functions bound`,
    done: 'Finished, runtime discarded',
  }[v.sbState];
  text(stateLabel, b.x + b.w - 14, b.y + 25, {
    size: 12,
    align: 'right',
    color: v.sbState === 'running' ? C.code : C.muted,
    weight: v.sbState === 'running' ? 600 : 400,
  });

  // Script with the current line highlighted
  const cy = b.y + 38,
    lh = 15;
  g.fillStyle = C.codeBg;
  g.beginPath();
  g.roundRect(b.x + 10, cy, b.w - 20, lh * 5 + 10, 5);
  g.fill();
  const hasCode = v.sbState !== 'idle';
  const hiStart = v.sbLine,
    hiEnd = v.sbLine === 1 ? 2 : v.sbLine === 3 ? 4 : v.sbLine;
  if (hasCode && hiStart >= 0) {
    g.fillStyle = C.codeHl;
    g.fillRect(b.x + 10, cy + 5 + hiStart * lh, b.w - 20, (hiEnd - hiStart + 1) * lh);
  }
  SB_LINES.forEach((ln, i) => {
    monoText(ln, b.x + 17, cy + 5 + i * lh + 11, {
      size: 9.8,
      color: hasCode ? C.ink : C.muted,
      alpha: hasCode ? 1 : 0.35,
    });
  });

  // Gauges: label and value on one line, the visual underneath across the full width.
  const gx = b.x + 14,
    gw = b.w - 28;
  const gauge = (y, label, value, valueColor) => {
    text(label, gx, y, { size: 12.5, weight: 600 });
    text(value, gx + gw, y, { size: 12.5, weight: 600, align: 'right', color: valueColor });
  };
  let y = b.y + 146;
  gauge(y, 'Tool calls', `${v.sbCalls} of 20`, v.sbCalls ? C.call : C.muted);
  const pitch = gw / 20;
  for (let i = 0; i < 20; i++) {
    g.fillStyle = i < v.sbCalls ? C.call : C.grid;
    g.beginPath();
    g.roundRect(gx + i * pitch, y + 7, pitch - 3.5, 8, 2);
    g.fill();
  }

  // Data squares share one scale so the two rows compare directly.
  const sqPitch = gw / 44;
  const squares = (y0, tokens) => {
    const n = tokens ? Math.max(1, Math.round(tokens / SB_TOKENS_PER_SQUARE)) : 0;
    g.fillStyle = C.result;
    for (let i = 0; i < Math.min(44, n); i++) g.fillRect(gx + i * sqPitch, y0, sqPitch - 2, 6);
  };
  y += 36;
  gauge(
    y,
    'Raw data held in the sandbox',
    v.sbData ? `${fmt(v.sbData)} tokens` : '0',
    v.sbData ? C.result : C.muted,
  );
  squares(y + 8, v.sbData);
  y += 34;
  gauge(y, 'Sent to the model', v.sbOut ? `${v.sbOut} tokens` : '0', v.sbOut ? C.result : C.muted);
  squares(y + 8, v.sbOut);

  text('Defaults: 60s timeout, 1s CPU, 4 MiB heap, 20 calls', gx, b.y + b.h - 13, {
    size: 11.5,
    color: C.muted,
  });
}

function drawServers(st) {
  text('Upstream MCP servers', L.gh.x, 38, { size: 13, weight: 600, color: C.muted });
  const nx = L.slack.x,
    ny = L.slack.y + L.slack.h + 30;
  [
    'Servers only ever receive ordinary tools/list',
    'and tools/call requests. get_tool, invoke_tool,',
    'and run_code never leave the gateway.',
  ].forEach((ln, i) => text(ln, nx, ny + i * 17, { size: 12, color: C.muted }));
  for (const key of ['gh', 'jira', 'slack']) {
    const b = L[key],
      active = st.activeNodes.has(key);
    box(b, { stroke: active ? C.ink : C.line, lw: active ? 1.8 : 1 });
    text(b.label, b.x + 14, b.y + 26, { size: 15, weight: 700 });
    text(`${b.count} tools`, b.x + b.w - 14, b.y + 26, {
      size: 12.5,
      color: C.muted,
      align: 'right',
    });
    const all = st.flashes.find((f) => f.server === key && f.all);
    for (let i = 0; i < b.count; i++) {
      const x = b.x + 14 + (i % 18) * 14,
        y = b.y + 42 + Math.floor(i / 18) * 14;
      let color = C.grid,
        alpha = 1;
      const used = st.used[key].get(i);
      if (used) color = C[used];
      if (all) {
        color = C[all.kind];
        alpha = 0.25 + 0.75 * (1 - all.age / 1.2);
      }
      g.globalAlpha = alpha;
      g.fillStyle = color;
      g.beginPath();
      g.roundRect(x, y, 10, 10, 2);
      g.fill();
      g.globalAlpha = 1;
      const fl = st.flashes.find((f) => f.server === key && !f.all && f.idx === i);
      if (fl) {
        const r = 1 + 7 * (fl.age / 1.4);
        g.strokeStyle = C[fl.kind];
        g.globalAlpha = 1 - fl.age / 1.4;
        g.lineWidth = 2;
        g.beginPath();
        g.roundRect(x - r, y - r, 10 + 2 * r, 10 + 2 * r, 4);
        g.stroke();
        g.globalAlpha = 1;
      }
    }
    if (key === 'gh') {
      const used = [...st.used.gh.keys()];
      if (used.length) {
        const names = used
          .map((i) => (i === TOOL_IDX.list ? 'list_pull_requests' : 'pull_request_read'))
          .join(', ');
        text(fitText('Called: ' + names, b.w - 28, 12, 500), b.x + 14, b.y + b.h - 16, {
          size: 12,
          weight: 500,
          color: C.call,
        });
      }
    }
  }
}

function pill(label, x, y, color) {
  font(11, 500, true);
  const w = g.measureText(label).width + 14,
    h = 19;
  const px = Math.min(W - w - 4, Math.max(4, x - w / 2));
  const py = Math.min(H - h - 4, Math.max(4, y - 30));
  g.beginPath();
  g.roundRect(px, py, w, h, 9.5);
  g.fillStyle = C.panel;
  g.fill();
  g.strokeStyle = color;
  g.lineWidth = 1.4;
  g.stroke();
  text(label, px + 7, py + 13.3, { size: 11, mono: true, weight: 500 });
}

function drawFlows(st) {
  const labels = [];
  for (const { a, age } of st.flows) {
    const head = age * SPEED;
    g.fillStyle = C[a.kind];
    for (let k = 0; k < a.n; k++) {
      const d = head - k * SPACING;
      if (d < 0 || d > a.len) continue;
      const [x, y] = pointAt(a.pts, d);
      g.beginPath();
      g.roundRect(x - 3, y - 3, 6, 6, 1.5);
      g.fill();
    }
    if (a.label) {
      // Labels stop short of the destination so they don't cover its title.
      const [x, y] = pointAt(a.pts, Math.min(head, Math.max(0, a.len - 24)));
      labels.push([a.label, x, y, C[a.kind]]);
    }
  }
  for (const l of labels) pill(...l);
}

// ---------- Player ----------
const reduceMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
let reduceMotion = reduceMotionQuery.matches;
let mode = 'search',
  miss = false,
  steps = [],
  idx = 0,
  lt = 0,
  playing = !reduceMotion,
  speed = 1,
  dwell = 0,
  last = 0;

const $ = (id) => document.getElementById(id);
const stepsEl = $('steps'),
  insp = $('inspector'),
  stepStatus = $('stepStatus'),
  playBtn = $('play');

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function hl(code, lang) {
  if (lang === 'text') return esc(code);
  if (lang === 'yaml') {
    return code
      .split('\n')
      .map((line) => {
        let body = line,
          com = '';
        const ci = line.search(/(^|\s)#/);
        if (ci >= 0) {
          body = line.slice(0, ci);
          com = line.slice(ci);
        }
        body = esc(body).replace(/^(\s*-?\s*)([\w.\-]+)(:)/, '$1<span class="k">$2</span>$3');
        return body + (com ? `<span class="c">${esc(com)}</span>` : '');
      })
      .join('\n');
  }
  const re =
    /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*")|\b(const|let|await|async|function|type|return|new)\b|(\b\d+(?:\.\d+)?\b)/g;
  let out = '',
    lastI = 0,
    m;
  while ((m = re.exec(code))) {
    out += esc(code.slice(lastI, m.index));
    if (m[1]) out += `<span class="c">${esc(m[1])}</span>`;
    else if (m[2])
      out += `<span class="${/^\s*:/.test(code.slice(re.lastIndex)) ? 'k' : 's'}">${esc(m[2])}</span>`;
    else if (m[3]) out += `<span class="kw">${m[3]}</span>`;
    else out += `<span class="nu">${m[4]}</span>`;
    lastI = re.lastIndex;
  }
  return out + esc(code.slice(lastI));
}

function renderSteps() {
  stepsEl.innerHTML = steps
    .map(
      (s, i) =>
        `<li><button data-i="${i}"><span class="n">${String(i + 1).padStart(2, '0')}</span><span>${esc(s.title)}</span></button></li>`,
    )
    .join('');
}
function renderInspector() {
  const s = steps[idx];
  insp.innerHTML =
    `<p class="count">Step ${idx + 1} of ${steps.length}, ${esc(MODES[mode].name.toLowerCase())} mode</p>
    <h3>${esc(s.title)}</h3><div class="body">${s.body}</div>` +
    (s.payload
      ? `<figure class="payload"><figcaption>${esc(s.payload.label)}</figcaption><pre><code>${hl(s.payload.code, s.payload.lang)}</code></pre></figure>`
      : '');
  stepsEl.querySelectorAll('button').forEach((b, i) => {
    if (i === idx) b.setAttribute('aria-current', 'step');
    else b.removeAttribute('aria-current');
    b.classList.toggle('past', i < idx);
  });
  $('prev').disabled = idx === 0;
  $('next').disabled = idx === steps.length - 1;
}
function updatePlay() {
  const atEnd = idx === steps.length - 1 && lt >= steps[idx].dur;
  playBtn.querySelector('span').textContent = playing ? 'Pause' : atEnd ? 'Replay' : 'Play';
  playBtn
    .querySelector('path')
    .setAttribute('d', playing ? 'M4 2.5h3v11H4zM9 2.5h3v11H9z' : 'M4 2.5v11L13 8z');
}
// Debug aid: ?t=<seconds> freezes every step at that moment, for screenshots.
const freezeT = (() => {
  const t = parseFloat(new URLSearchParams(location.search).get('t'));
  return Number.isFinite(t) && t >= 0 ? t : null;
})();

function goTo(i) {
  idx = Math.max(0, Math.min(steps.length - 1, i));
  lt = reduceMotion ? steps[idx].dur : 0;
  dwell = 0;
  dirty = true;
  renderInspector();
  updatePlay();
  // Announce steps the visitor moves to, not autoplay advances, which would flood screen readers.
  stepStatus.textContent = playing ? '' : `Step ${idx + 1} of ${steps.length}: ${steps[idx].title}`;
}
// Only the visitor's own player actions update the URL, so autoplay and page load never replace an
// anchor such as #config. A paused player links to its step, a playing one to its mode.
function syncHash() {
  const hash = `#${mode}${playing ? '' : `/${idx + 1}`}${miss ? '/miss' : ''}`;
  if (location.hash !== hash) history.replaceState(null, '', hash);
}
function setMode(m) {
  mode = m;
  const mm = MODES[m];
  if (!mm.missable) miss = false;
  $('miss').checked = miss;
  $('miss').disabled = !mm.missable;
  $('missWrap').classList.toggle('off', !mm.missable);
  steps = mm.build(miss);
  modeRoutes = new Set();
  for (const s of steps) for (const a of s.actions) if (a.type === 'flow') modeRoutes.add(a.route);
  document
    .querySelectorAll('.modes button')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
  document
    .querySelectorAll('#glance [data-col]')
    .forEach((c) => c.classList.toggle('on', c.dataset.col === m));
  renderSteps();
  renderCompare();
  renderConfig();
  goTo(0);
}

const statEls = {
  ctx: $('st-ctx'),
  upfront: $('st-upfront'),
  proc: $('st-proc'),
  turns: $('st-turns'),
  out: $('st-out'),
  up: $('st-up'),
};
const statCache = {};
function setStat(k, html) {
  if (statCache[k] !== html) {
    statCache[k] = html;
    statEls[k].innerHTML = html;
  }
}
function updateStats(st) {
  setStat('ctx', `${fmt(st.now)}<small>tokens</small>`);
  setStat('upfront', `${fmt(st.upfront)}<small>tokens</small>`);
  setStat('proc', `${fmt(st.processed)}<small>tokens</small>`);
  setStat('turns', String(st.turns));
  setStat('out', `${fmt(st.toolOut)}<small>tokens</small>`);
  setStat('up', String(st.upstream));
}

function frame(ts) {
  const dt = Math.min(0.05, (ts - (last || ts)) / 1000);
  last = ts;
  const step = steps[idx];
  if (freezeT !== null) {
    lt = Math.min(freezeT, step.dur);
  } else if (lt < step.dur) {
    lt = Math.min(step.dur, lt + dt * speed);
    dirty = true;
    if (lt >= step.dur) updatePlay();
  } else if (playing) {
    dwell += dt * speed;
    if (dwell > DWELL) {
      if (idx < steps.length - 1) goTo(idx + 1);
      else {
        playing = false;
        updatePlay();
      }
    }
  }
  if (dirty && stageVisible) render();
  requestAnimationFrame(frame);
}
function render() {
  dirty = false;
  const st = computeState(steps, idx, lt);
  draw(st);
  updateStats(st);
}
let stageVisible = true;
new IntersectionObserver(([entry]) => {
  stageVisible = entry.isIntersecting;
}).observe(document.querySelector('.stage'));

// ---------- Comparison table ----------
const finals = {};
for (const m of MODE_ORDER) {
  const ss = MODES[m].build(false);
  finals[m] = computeState(ss, ss.length - 1, Infinity);
}
function renderCompare() {
  const cols = [
    ['upfront', true],
    ['peak', true],
    ['processed', true],
    ['turns', false],
    ['toolOut', true],
  ];
  const max = {};
  for (const [k] of cols) max[k] = Math.max(...MODE_ORDER.map((m) => finals[m][k]));
  $('compareBody').innerHTML = MODE_ORDER.map((m) => {
    const f = finals[m];
    const cells = cols
      .map(([k, tok]) => {
        const pct = Math.max(1, (f[k] / max[k]) * 100);
        return `<td><div class="bar"><span style="width:${pct * 0.62}%"></span><b>${tok ? fmt(f[k]) : f[k]}</b></div></td>`;
      })
      .join('');
    return `<tr class="${m === mode ? 'current' : ''}"><td class="mode">${MODES[m].name}</td>${cells}</tr>`;
  }).join('');
}

// ---------- Catalog calculator ----------
function renderCalc() {
  const n = +$('nTools').value,
    s = +$('schemaSize').value;
  $('nToolsOut').textContent = n;
  $('schemaOut').textContent = `${s} tokens`;
  const rows = [
    ['Standard', n * s, `${n} × ${s}`],
    ['Search', 330 + n * 7, `330 + ${n} × 7`],
    ['Code', Math.round(640 + n * s * 0.55), `640 + ${n} × ${Math.round(s * 0.55)}`],
    ['Code search', 760 + n * 7, `760 + ${n} × 7`],
  ];
  const max = Math.max(...rows.map((r) => r[1]));
  $('calcRows').innerHTML = rows
    .map(([name, v, f]) => {
      // Bars scale within the track minus room for the value label.
      const w = `calc((100% - 104px) * ${(v / max).toFixed(4)})`;
      return `<div><div class="row"><span class="name">${name}</span><div class="track"><div class="fill" style="width:${w}"></div><span class="val" style="left:calc(${w} + 10px)">${fmt(v)} tokens</span></div></div><p class="formula">${f}</p></div>`;
    })
    .join('');
}
$('nTools').addEventListener('input', renderCalc);
$('schemaSize').addEventListener('input', renderCalc);

// ---------- Config ----------
let cfgFormat = 'k8s';
// Appends a YAML comment at a fixed column so comments line up.
const cmt = (line, comment) => `${line}${' '.repeat(Math.max(2, 34 - line.length))}# ${comment}`;
function renderConfig() {
  const m = MODES[mode],
    codey = mode === 'code' || mode === 'codeSearch';
  let lines;
  if (cfgFormat === 'k8s') {
    lines = [
      'apiVersion: enterpriseagentgateway.solo.io/v1alpha1',
      'kind: EnterpriseAgentgatewayBackend',
      'metadata:',
      '  name: dev-tools',
      '  namespace: agents',
      'spec:',
      '  entMcp:',
      cmt(`    toolMode: ${m.k8s}`, 'Standard, Search, Code, or CodeSearch'),
      ...(codey
        ? [
            '    codeMode:',
            cmt('      timeout: 60s', 'wall clock per run_code call'),
            cmt('      cpuTimeout: 1s', 'JavaScript CPU time per run_code call'),
          ]
        : []),
      '    targets:',
      ...['github', 'jira', 'slack'].flatMap((n) => [
        `    - name: ${n}`,
        '      static:',
        `        host: ${n}-mcp.agents.svc.cluster.local`,
        '        port: 8080',
        '        protocol: StreamableHTTP',
      ]),
    ];
  } else {
    lines = [
      'binds:',
      '- port: 3000',
      '  listeners:',
      '  - routes:',
      '    - backends:',
      '      - mcp:',
      cmt(`          toolMode: ${m.tag}`, 'standard, search, code, or codeSearch'),
      ...(codey
        ? [
            '          codeModeSettings:',
            cmt('            timeout: 60s', 'wall clock per run_code call'),
            cmt('            cpuTimeout: 1s', 'JavaScript CPU time per run_code call'),
          ]
        : []),
      '          targets:',
      ...['github', 'jira', 'slack'].flatMap((n) => [
        `          - name: ${n}`,
        '            mcp:',
        `              host: http://${n}-mcp:8080/mcp`,
      ]),
    ];
  }
  const y = lines.join('\n');
  $('cfgCode').innerHTML = hl(y, 'yaml');
  $('cfgNote').textContent = m.note;
}
document.querySelectorAll('.cfg-tabs button').forEach((b) =>
  b.addEventListener('click', () => {
    cfgFormat = b.dataset.cfg;
    document
      .querySelectorAll('.cfg-tabs button')
      .forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    renderConfig();
  }),
);

// ---------- Wiring ----------
document.querySelectorAll('.modes button').forEach((b) =>
  b.addEventListener('click', () => {
    playing = !reduceMotion;
    setMode(b.dataset.mode);
    syncHash();
  }),
);
stepsEl.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-i]');
  if (b) {
    playing = false;
    goTo(+b.dataset.i);
    syncHash();
  }
});
playBtn.addEventListener('click', () => {
  const atEnd = idx === steps.length - 1 && lt >= steps[idx].dur;
  if (atEnd) {
    goTo(0);
    playing = true;
  } else playing = !playing;
  updatePlay();
  syncHash();
});
$('prev').addEventListener('click', () => {
  playing = false;
  goTo(idx - 1);
  syncHash();
});
$('next').addEventListener('click', () => {
  playing = false;
  goTo(idx + 1);
  syncHash();
});
$('restart').addEventListener('click', () => {
  playing = !reduceMotion;
  goTo(0);
  syncHash();
});
$('speed').addEventListener('change', (e) => {
  speed = +e.target.value;
});
$('miss').addEventListener('change', (e) => {
  miss = e.target.checked;
  playing = !reduceMotion;
  setMode(mode);
  syncHash();
});
reduceMotionQuery.addEventListener('change', (e) => {
  reduceMotion = e.matches;
  if (!reduceMotion) return;
  playing = false;
  lt = steps[idx].dur;
  dirty = true;
  updatePlay();
});
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  // Form fields and the cookie dialog keep their keys.
  if (e.target.closest('input, select, textarea, [role="dialog"]')) return;
  if (e.key === ' ') {
    // A focused control handles Space itself.
    if (e.target.closest('button, a, [tabindex]')) return;
    e.preventDefault();
    playBtn.click();
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    // Arrows scroll the diagram while it has focus.
    if (e.target.closest('.canvas-wrap')) return;
    playing = false;
    goTo(idx + (e.key === 'ArrowRight' ? 1 : -1));
    syncHash();
  } else if (/^[1-4]$/.test(e.key)) {
    playing = !reduceMotion;
    setMode(MODE_ORDER[+e.key - 1]);
    syncHash();
  }
});

// Deep links: #<mode>[/<step>][/miss] opens a mode, paused at the step when one is given.
function applyDeepLink() {
  const link = location.hash.match(/^#(standard|search|code|codeSearch)(?:\/(\d+))?(\/miss)?$/);
  if (!link) return false;
  miss = Boolean(link[3]);
  playing = !reduceMotion && !link[2];
  setMode(link[1]);
  if (link[2]) goTo(+link[2] - 1);
  return true;
}
window.addEventListener('hashchange', applyDeepLink);

resize();
renderCalc();
if (!applyDeepLink()) setMode('search');

// Start once the canvas fonts load, or after a short wait if the font host is slow. Late fonts
// trigger a redraw.
const fontsLoaded = document.fonts
  ? Promise.all([
      document.fonts.load(`600 13px ${F_UI}`),
      document.fonts.load(`500 11px ${F_MONO}`),
    ])
      .catch(() => {})
      .then(() => {
        dirty = true;
      })
  : Promise.resolve();
Promise.race([fontsLoaded, new Promise((r) => setTimeout(r, 1500))]).then(() =>
  requestAnimationFrame(frame),
);
