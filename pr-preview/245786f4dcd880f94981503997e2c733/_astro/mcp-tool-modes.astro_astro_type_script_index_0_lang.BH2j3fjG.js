var e={},t=[`bg`,`stage`,`panel`,`soft`,`ink`,`muted`,`line`,`rule`,`wire`,`grid`,`code-bg`,`code-hl`,`on-kind`,`defs`,`call`,`code`,`result`,`prompt`];function n(){let n=getComputedStyle(document.documentElement);for(let r of t)e[r.replace(/-(\w)/g,(e,t)=>t.toUpperCase())]=n.getPropertyValue(`--${r}`).trim()}n(),new MutationObserver(()=>{n(),M=!0}).observe(document.documentElement,{attributes:!0,attributeFilter:[`data-theme`]});var r=`"Geist", system-ui, -apple-system, sans-serif`,i=`"Geist Mono", ui-monospace, Menlo, monospace`,a=1200,o=600,s={llm:{x:20,y:20,w:172,h:72},bar:{x:40,y:166,w:104,h:404},harness:{x:222,y:196,w:172,h:118},gw:{x:440,y:20,w:404,h:560},rw:{x:462,y:66,w:360,h:66},cache:{x:462,y:144,w:360,h:66},pol:{x:462,y:222,w:360,h:66},sb:{x:462,y:300,w:360,h:264},gh:{x:900,y:52,w:280,h:168,label:`GitHub`,count:41},jira:{x:900,y:240,w:280,h:134,label:`Jira`,count:24},slack:{x:900,y:394,w:280,h:104,label:`Slack`,count:12}},c=s.bar.h/5e4,l={ctx:[[222,292],[144,292]],llm:[[192,56],[208,56],[208,222],[222,222]],"h-rw":[[394,222],[446,222],[446,99],[462,99]],"h-cache":[[394,238],[452,238],[452,177],[462,177]],"h-pol":[[394,255],[462,255]],"h-sb":[[394,272],[452,272],[452,338],[462,338]],"rw-gh":[[822,99],[882,99],[882,130],[900,130]],"rw-jira":[[822,99],[882,99],[882,300],[900,300]],"rw-slack":[[822,99],[882,99],[882,440],[900,440]],"ca-gh":[[822,177],[870,177],[870,142],[900,142]],"ca-jira":[[822,177],[870,177],[870,312],[900,312]],"ca-slack":[[822,177],[870,177],[870,452],[900,452]],"pol-gh":[[822,255],[858,255],[858,154],[900,154]],"sb-gh":[[792,300],[792,272],[822,272],[846,272],[846,166],[900,166]]},u={ctx:[`harness`,`bar`],llm:[`llm`,`harness`],"h-rw":[`harness`,`rw`],"h-cache":[`harness`,`cache`],"h-pol":[`harness`,`pol`],"h-sb":[`harness`,`sb`],"rw-gh":[`rw`,`gh`],"rw-jira":[`rw`,`jira`],"rw-slack":[`rw`,`slack`],"ca-gh":[`cache`,`gh`],"ca-jira":[`cache`,`jira`],"ca-slack":[`cache`,`slack`],"pol-gh":[`pol`,`gh`],"sb-gh":[`sb`,`pol`,`gh`]},d={list:24,read:28},f=430,p=8.5,m=2.6;function h(e){let t=0;for(let n=1;n<e.length;n++)t+=Math.hypot(e[n][0]-e[n-1][0],e[n][1]-e[n-1][1]);return t}function g(e,t){for(let n=1;n<e.length;n++){let[r,i]=e[n-1],[a,o]=e[n],s=Math.hypot(a-r,o-i);if(t<=s){let e=s?t/s:0;return[r+(a-r)*e,i+(o-i)*e]}t-=s}return e[e.length-1]}function _(e){return Math.max(2,Math.min(56,Math.round(Math.sqrt(e)/3.4)))}function v(e){return e>=1e3?(e/1e3).toFixed(e>=1e5?0:1).replace(/\.0$/,``)+`k`:String(Math.round(e))}var y=e=>1-(1-Math.min(1,Math.max(0,e)))**3,b=class{constructor(e,t,n){this.title=e,this.body=t,this.payload=n,this.actions=[],this.t=.25,this.parEnd=0}wait(e){return this.t+=e,this}push(e){return this.actions.push(e),this}flow(e,t,n,r,i={}){let a=i.reverse?l[e].slice().reverse():l[e],o=h(a),s=_(n),c=this.t+(i.delay||0),u=(o+s*p)/f+.05;return this.push({type:`flow`,start:c,dur:u,pts:a,len:o,n:s,kind:t,tokens:n,label:r,route:e}),i.par?this.parEnd=Math.max(this.parEnd,c+u):this.t=c+u,this}join(){return this.t=Math.max(this.t,this.parEnd),this.parEnd=0,this}pour(e,t,n,r=null){let i=l.ctx,a=h(i),o=_(t),s=this.t,c=(a+o*p)/f+.05;return this.push({type:`flow`,start:s,dur:c,pts:i,len:a,n:o,kind:e,tokens:t,label:r,route:`ctx`}),this.push({type:`ctx`,start:s+a/f,grow:Math.max(.3,o*p/f),kind:e,tokens:t,label:n}),this.t=s+c,this}turn(){return this.push({type:`turn`,start:this.t,dur:1.15}),this.t+=1.15,this}model(e,t,n,r){let i=l.llm,a=h(i),o=_(t),s=this.t,c=(a+o*p)/f+.05;return this.push({type:`flow`,start:s,dur:c,pts:i,len:a,n:o,kind:e,tokens:t,label:n,route:`llm`}),this.push({type:`ctx`,start:s+a/f,grow:Math.max(.3,o*p/f),kind:e,tokens:t,label:r}),this.t=s+c,this}set(e,t,n=0){return this.push({type:`set`,start:this.t+n,key:e,value:t})}add(e,t,n=0){return this.push({type:`add`,start:this.t+n,key:e,value:t})}flash(e,t,n,r=0){return this.push({type:`flash`,start:this.t+r,server:e,idx:t,kind:n})}flashAll(e,t,n=0){return this.push({type:`flashAll`,start:this.t+n,server:e,kind:t})}count(e=1,t=0){return this.push({type:`count`,start:this.t+t,n:e})}done(){return this.dur=this.t+.45,this.actions.sort((e,t)=>e.start-t.start),this}},x={prompt:1400,gh:17e3,jira:1e4,slack:5300,all:32300,search:860,codeApi:18400,codeSearch:1180,listCall:80,listRes:5200,statusCalls:450,statusRes:1100,lookup:40,jsonSchemaList:420,jsonSchemaRead:520,tsList:240,tsRead:280,miss:640,invoke:95,invoke5:520,script:260,codeOut:140,answer:160},S={};S.stdList={label:`tools/list result the agent receives (excerpt)`,lang:`js`,code:`{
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
}`};var C=e=>({label:`What the harness sends the model on turn 1`,lang:`js`,code:`// system   instructions for the agent          ~1.2k tokens
// user     "Which open pull requests in agentgateway/agentgateway
//           have failing checks?"
// tools    ${e}`});S.stdCall={label:`Model output on turn 1`,lang:`js`,code:`{
  "type": "tool_use",
  "name": "github_list_pull_requests",
  "input": { "owner": "agentgateway", "repo": "agentgateway", "state": "open" }
}`},S.route={label:`The call as it crosses the gateway`,lang:`js`,code:`// Harness to agentgateway
{ "method": "tools/call",
  "params": { "name": "github_list_pull_requests",
              "arguments": { "owner": "agentgateway", "repo": "agentgateway", "state": "open" } } }

// agentgateway to the github target, with the prefix removed
{ "method": "tools/call",
  "params": { "name": "list_pull_requests", "arguments": { ... } } }

// Result: 5 pull requests with every field GitHub returns, about 5.2k tokens,
// all of it appended to the model's context.`},S.stdStatus={label:`Model output on turn 2`,lang:`js`,code:`[
  { "type": "tool_use", "name": "github_pull_request_read",
    "input": { "owner": "agentgateway", "repo": "agentgateway",
               "pullNumber": 1873, "method": "get_status" } },
  { "type": "tool_use", "name": "github_pull_request_read",
    "input": { "owner": "agentgateway", "repo": "agentgateway",
               "pullNumber": 1876, "method": "get_status" } },
  // three more, one per open pull request
]`},S.statusRes={label:`One of five results, about 1.1k tokens each`,lang:`js`,code:`{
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
}`},S.answer={label:`Final answer`,lang:`text`,code:`Two open pull requests have failing checks:
  #1873  Add retry budget to MCP upstreams     (ci/e2e)
  #1880  Fix header casing in CEL transforms   (ci/lint)`},S.searchList={label:`tools/list result the agent receives in search mode`,lang:`js`,code:`{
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
}`},S.lookupReq={label:`Model output on turn 1`,lang:`js`,code:`{ "type": "tool_use", "name": "get_tool",
  "input": { "name": "github_list_pull_requests" } }`},S.hitJson={label:`get_tool result (structuredContent, also sent as JSON text)`,lang:`js`,code:`{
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
}`},S.invoke={label:`invoke_tool, before and after the gateway unwraps it`,lang:`js`,code:`// The model calls
{ "name": "invoke_tool",
  "arguments": {
    "name": "github_list_pull_requests",
    "arguments": { "owner": "agentgateway", "repo": "agentgateway", "state": "open" } } }

// agentgateway rewrites the request in place to
{ "name": "github_list_pull_requests",
  "arguments": { "owner": "agentgateway", "repo": "agentgateway", "state": "open" } }

// and routes it like any tools/call. The github target receives
{ "name": "list_pull_requests", "arguments": { ... } }`},S.miss={label:`get_tool { "name": "github_get_pull_request_status" }`,lang:`js`,code:`// Not an error: the lookup worked, there is just no such tool.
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
}`},S.hitJsonRead={label:`get_tool result, served from the session cache`,lang:`js`,code:`{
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
}`},S.invoke5={label:`Model output: five invoke_tool calls`,lang:`js`,code:`[
  { "type": "tool_use", "name": "invoke_tool",
    "input": { "name": "github_pull_request_read",
               "arguments": { "owner": "agentgateway", "repo": "agentgateway",
                              "pullNumber": 1873, "method": "get_status" } } },
  // four more, one per open pull request
]`},S.codeList={label:`The run_code description the agent receives (excerpt)`,lang:`js`,code:`Execute code to achieve a goal.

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

// ...75 more functions`},S.script={label:`run_code { "code": ... }, written by the model`,lang:`js`,code:`const prs = await github_list_pull_requests({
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
  .map(({ number, title }) => ({ number, title }))`},S.sandbox={label:`What the gateway sets up for this run_code call`,lang:`js`,code:`// New QuickJS runtime
//   heap limit     4 MiB (garbage collection at 2 MiB)
//   stack limit    256 KiB
//   built-ins      Promise, JSON, RegExp, eval
//   no network, filesystem, timers, or modules

// One global async function per allowed tool (77):
github_list_pull_requests   // tools/call github_list_pull_requests
github_pull_request_read    // tools/call github_pull_request_read
jira_search_issues          // tools/call jira_search_issues
// ...

// Budget: 20 tool calls, 60s wall clock, 1s CPU (defaults)`},S.bound={label:`What one await does`,lang:`js`,code:`const prs = await github_list_pull_requests({ ... });

// 1. Check the input is a JSON object
// 2. Count the call against the budget (1 of 20)
// 3. Authorize: RBAC and request guardrails for github / list_pull_requests
// 4. Send tools/call to the github target
// 5. Run response guardrails on the result
// 6. Normalize: structuredContent, else JSON text parsed, else plain text
// 7. Resolve the promise with that value. Tool errors reject it.`},S.parallel={label:`Five calls in flight at once`,lang:`js`,code:`const checks = await Promise.all(prs.map((pr) =>
  github_pull_request_read({ ..., pullNumber: pr.number, method: "get_status" })
));
// Budget now 6 of 20.
// timeout (wall clock, default 60s) keeps running while calls wait on GitHub.
// cpuTimeout (default 1s) only counts time spent executing JavaScript.`},S.codeResult={label:`run_code result, about 140 tokens`,lang:`js`,code:`{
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
}`},S.csList={label:`tools/list result the agent receives in code search mode (abbreviated)`,lang:`js`,code:`{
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
}`},S.csLookups=e=>({label:`Model output on turn 1`,lang:`js`,code:`[
  { "type": "tool_use", "name": "get_tool", "input": { "name": "github_list_pull_requests" } },
  { "type": "tool_use", "name": "get_tool", "input": { "name": "${e?`github_get_pull_request_status`:`github_pull_request_read`}" } }
]`}),S.hitTs={label:`get_tool result in code search mode`,lang:`js`,code:`{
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
async function github_list_pull_requests(input: Input): Promise<unknown>;`},S.hitTsRead={label:`get_tool result, served from the session cache`,lang:`js`,code:`// Get information on a specific pull request in a GitHub repository.
type Input = {
  method: "get" | "get_diff" | "get_status" | "get_files" | "get_review_comments" | "get_reviews" | "get_comments",
  owner: string,
  repo: string,
  pullNumber: number,
};
async function github_pull_request_read(input: Input): Promise<unknown>;`};function w(e,t,n,r,i){e.set(`harnessStatus`,`Sending tools/list`),e.flow(`h-rw`,`call`,30,`tools/list`),e.set(`rwText`,`Fanning tools/list out to every target`),[`gh`,`jira`,`slack`].forEach((t,n)=>e.flow(`rw-`+t,`call`,20,n===0?`tools/list`:null,{par:!0,delay:n*.08})),e.join(),[`gh`,`jira`,`slack`].forEach(t=>e.flashAll(t,`defs`)),e.flow(`rw-gh`,`defs`,x.gh,`41 tools, 17k tokens`,{reverse:!0,par:!0}),e.flow(`rw-jira`,`defs`,x.jira,`24 tools`,{reverse:!0,par:!0,delay:.1}),e.flow(`rw-slack`,`defs`,x.slack,`12 tools`,{reverse:!0,par:!0,delay:.2}),e.join(),e.set(`rwText`,r),e.wait(.35),e.flow(`h-rw`,`defs`,t,n,{reverse:!0}),e.set(`harnessTools`,i),e.set(`harnessStatus`,`${i} tool${i===1?``:`s`} registered`)}function ee(e){e.set(`cache`,`filling`),[`gh`,`jira`,`slack`].forEach((t,n)=>e.flow(`ca-`+t,`call`,20,n===0?`tools/list`:null,{par:!0,delay:n*.08})),e.join(),[`gh`,`jira`,`slack`].forEach(t=>e.flashAll(t,`defs`)),e.flow(`ca-gh`,`defs`,x.gh,`77 tools into the cache`,{reverse:!0,par:!0}),e.flow(`ca-jira`,`defs`,x.jira,null,{reverse:!0,par:!0,delay:.1}),e.flow(`ca-slack`,`defs`,x.slack,null,{reverse:!0,par:!0,delay:.2}),e.join(),e.set(`cache`,`warm`)}function te(e,t){e.set(`harnessStatus`,`Calling the gateway`),e.flow(`h-pol`,`call`,x.listCall,t),e.count(),e.flow(`pol-gh`,`call`,x.listCall,`list_pull_requests`),e.flash(`gh`,d.list,`call`),e.flow(`pol-gh`,`result`,x.listRes,`5 PRs, 5.2k tokens`,{reverse:!0}),e.flow(`h-pol`,`result`,x.listRes,null,{reverse:!0}),e.pour(`result`,x.listRes,`PR list`),e.set(`harnessStatus`,`Result added to context`)}function ne(e,t){e.set(`harnessStatus`,`Calling the gateway`);for(let n=0;n<5;n++)e.flow(`h-pol`,`call`,90,n===0?t:null,{par:!0,delay:n*.16});e.join();for(let t=0;t<5;t++)e.count(1,t*.16),e.flow(`pol-gh`,`call`,90,t===0?`5 × pull_request_read`:null,{par:!0,delay:t*.16});e.join(),e.flash(`gh`,d.read,`call`);for(let t=0;t<5;t++)e.flow(`pol-gh`,`result`,x.statusRes,t===0?`5 × 1.1k tokens`:null,{reverse:!0,par:!0,delay:t*.16});e.join(),e.flow(`h-pol`,`result`,x.statusRes*5,null,{reverse:!0}),e.pour(`result`,x.statusRes*5,`5 statuses`),e.set(`harnessStatus`,`Results added to context`)}function T(e){let t=new b(`Final turn: the model answers`,e,S.answer);return t.set(`harnessStatus`,`Waiting for the model`).turn().model(`prompt`,x.answer,`Answer`,`Answer`).set(`harnessStatus`,`Done`),t.done()}function re(e,t,n,r,i){e.set(`harnessStatus`,`Calling the gateway`),e.flow(`h-sb`,`code`,x.script,`tools/call run_code`),e.set(`sbState`,`starting`),i?ee(e):(e.set(`polText`,`Tool list read from the session cache`),e.wait(.5)),e.set(`sbBound`,77).set(`sbState`,`running`).wait(.6),e.set(`polText`,null),t.set(`sbLine`,0).wait(.3),t.count().add(`sbCalls`,1),t.set(`polText`,`Authorizing github / list_pull_requests`),t.flow(`sb-gh`,`call`,x.listCall,`list_pull_requests`),t.flash(`gh`,d.list,`call`),t.flow(`sb-gh`,`result`,x.listRes,`5.2k tokens stay in the sandbox`,{reverse:!0}),t.add(`sbData`,x.listRes).set(`polText`,null),n.set(`sbLine`,1).wait(.3),n.set(`polText`,`Authorizing 5 calls to github / pull_request_read`);for(let e=0;e<5;e++)n.count(1,e*.14),n.add(`sbCalls`,1,e*.14),n.flow(`sb-gh`,`call`,90,e===0?`Promise.all: 5 calls`:null,{par:!0,delay:e*.14});n.join(),n.flash(`gh`,d.read,`call`);for(let e=0;e<5;e++)n.flow(`sb-gh`,`result`,x.statusRes,e===0?`5.5k tokens stay in the sandbox`:null,{reverse:!0,par:!0,delay:e*.14});n.join(),n.add(`sbData`,x.statusRes*5).set(`polText`,null),r.set(`sbLine`,3).wait(.6).set(`sbOut`,x.codeOut),r.flow(`h-sb`,`result`,x.codeOut,`{ "success": [...] }, 140 tokens`,{reverse:!0}),r.set(`sbState`,`done`),r.pour(`result`,x.codeOut,`Script result`),r.set(`harnessStatus`,`Result added to context`)}function ie(){let e=[],t=new b(`The agent lists tools`,`<p>Your agent opens an MCP session with agentgateway and sends <code>tools/list</code>. The gateway fans the request out to every target, merges the answers, and drops anything RBAC hides.</p>
     <p>With more than one target, each name gets the target as a prefix, so GitHub's <code>list_pull_requests</code> becomes <code>github_list_pull_requests</code>. In standard mode the list then goes to the agent unchanged.</p>`,S.stdList);return w(t,x.all,`77 tool schemas, 32.3k tokens`,`Passes all 77 tools through`,77),e.push(t.done()),t=new b(`Every schema lands in the context`,`<p>The harness registers all 77 tools with the model. Their full JSON schemas sit in the context window next to the system prompt and the task: about 32k tokens before the model has done anything.</p>
     <p>The harness sends this whole context on every turn, so the schemas are paid for again each time, whether the model uses those tools or not.</p>`,C(`77 full JSON schemas                ~32.3k tokens`)),t.set(`harnessStatus`,`Building the model request`).pour(`prompt`,x.prompt,`Task and prompt`).pour(`defs`,x.all,`77 tool schemas`).set(`harnessStatus`,`Waiting for the model`),e.push(t.done()),t=new b(`Turn 1: the model picks a tool`,`<p>The model reads the entire context and emits a single tool call. Watch the input counter: it grows by the full context size on every turn, not just by what is new.</p>`,S.stdCall),t.turn().model(`call`,x.listCall,`tool_use github_list_pull_requests`,`Tool call`),e.push(t.done()),t=new b(`The gateway routes the call to GitHub`,`<p>agentgateway checks RBAC and request guardrails, strips the <code>github_</code> prefix, and forwards <code>tools/call</code> to the GitHub server. The response passes response guardrails on the way back.</p>
     <p>All of the raw JSON, five pull requests with every field GitHub returns, is appended to the model's context.</p>`,S.route),te(t,`tools/call github_list_pull_requests`),e.push(t.done()),t=new b(`Turn 2: five status checks`,`<p>To see which pull requests fail their checks, the model calls <code>github_pull_request_read</code> once per pull request. Parallel tool calls save turns, but the model still writes each call out and reads each result.</p>`,S.stdStatus),t.turn().model(`call`,x.statusCalls,`5 × tool_use`,`5 tool calls`),e.push(t.done()),t=new b(`Five raw results flow into the context`,`<p>Each status response is about 1.1k tokens of JSON. The model only needs one field from each, <code>state</code>, but it has to read all of them.</p>`,S.statusRes),ne(t,`5 × tools/call`),e.push(t.done()),e.push(T(`<p>The model reads about 45k tokens one last time and answers. Across three turns it processed well over 100k input tokens, and most of that was tool schemas it never used.</p>`)),e}function ae(e){let t=[],n=new b(`The agent lists tools`,`<p><code>tools/list</code> fans out to every target exactly as in standard mode. The difference is what happens to the merged result: the gateway replaces all 77 tools with two meta tools, <code>get_tool</code> and <code>invoke_tool</code>.</p>
     <p>The <code>get_tool</code> description ends with the name of every allowed tool, so the model still knows what exists. It just does not get the schemas yet.</p>`,S.searchList);w(n,x.search,`get_tool + invoke_tool, 860 tokens`,`77 tools in, get_tool and invoke_tool out`,2),t.push(n.done()),n=new b(`A small context to start`,`<p>The harness registers two tools. Upfront tool context drops from about 32k tokens to under 1k, and adding a server only adds a few tokens per tool name.</p>`,C(`get_tool, invoke_tool, 77 names       ~860 tokens`)),n.set(`harnessStatus`,`Building the model request`).pour(`prompt`,x.prompt,`Task and prompt`).pour(`defs`,x.search,`Meta tools`).set(`harnessStatus`,`Waiting for the model`),t.push(n.done()),n=new b(`Turn 1: look up a tool by name`,`<p>The model picks a name from the list and asks for its definition. Lookups are exact: one name in, one definition out.</p>`,S.lookupReq),n.turn().model(`call`,x.lookup,`tool_use get_tool`,`Lookup`),t.push(n.done()),n=new b(`The first lookup fills the session cache`,`<p><code>get_tool</code> never reaches an upstream server as a tool call. The gateway answers it. On the first lookup in a session it fetches each server's tool list once, applies RBAC, and caches the result for the session.</p>
     <p>A hit returns the tool's description and JSON input schema inside <code>results</code>.</p>`,S.hitJson),n.set(`harnessStatus`,`Calling the gateway`).flow(`h-cache`,`call`,x.lookup,`get_tool`),ee(n),n.flow(`h-cache`,`defs`,x.jsonSchemaList,`JSON schema, 420 tokens`,{reverse:!0}),n.pour(`defs`,x.jsonSchemaList,`One schema`).set(`harnessStatus`,`Result added to context`),t.push(n.done()),n=new b(`Turn 2: invoke the tool`,`<p>The model calls <code>invoke_tool</code> with the real tool name and the arguments it worked out from the schema.</p>`,S.invoke),n.turn().model(`call`,x.invoke,`tool_use invoke_tool`,`invoke_tool`),t.push(n.done()),n=new b(`invoke_tool becomes a normal call`,`<p>The gateway unwraps <code>invoke_tool</code> into a regular <code>tools/call</code> for <code>github_list_pull_requests</code>. From here it follows the standard path: RBAC, guardrails, routing, logs, and traces all see the real tool name.</p>
     <p>The raw result still lands in the model's context, just like standard mode.</p>`,S.invoke),n.set(`polText`,`invoke_tool unwrapped to github_list_pull_requests`,.6),te(n,`invoke_tool`),n.set(`polText`,null),t.push(n.done());let r=3;return e&&(n=new b(`Turn ${r}: a guessed name misses`,`<p>The model guesses <code>github_get_pull_request_status</code>, a name it remembers from training. That tool does not exist here.</p>
       <p>The gateway answers from the cache with a successful result: <code>status: "no_match"</code> plus the sorted list of available names. Because the miss is not an error and carries the names, the model can correct itself in one step instead of retrying blindly.</p>`,S.miss),n.turn().model(`call`,x.lookup,`tool_use get_tool`,`Lookup`),n.set(`harnessStatus`,`Calling the gateway`).flow(`h-cache`,`call`,x.lookup,`get_tool`),n.set(`cacheNote`,`No match: returning available names`).wait(.4),n.flow(`h-cache`,`defs`,x.miss,`no_match + available_tools`,{reverse:!0}),n.pour(`defs`,x.miss,`Miss`).set(`cacheNote`,null).set(`harnessStatus`,`Result added to context`),t.push(n.done()),r++),n=new b(`Turn ${r}: look up the status tool`,`<p>The model looks up <code>github_pull_request_read</code>. This lookup is served straight from the session cache, so no request reaches any upstream server.</p>`,S.hitJsonRead),n.turn().model(`call`,x.lookup,`tool_use get_tool`,`Lookup`),n.set(`harnessStatus`,`Calling the gateway`).flow(`h-cache`,`call`,x.lookup,`get_tool`),n.set(`cacheNote`,`Hit, answered from memory`).wait(.4),n.flow(`h-cache`,`defs`,x.jsonSchemaRead,`JSON schema, 520 tokens`,{reverse:!0}),n.pour(`defs`,x.jsonSchemaRead,`One schema`).set(`cacheNote`,null).set(`harnessStatus`,`Result added to context`),t.push(n.done()),r++,n=new b(`Turn ${r}: five invoke_tool calls`,`<p>Now the model knows the arguments, so it calls <code>invoke_tool</code> five times in parallel, one per pull request.</p>`,S.invoke5),n.turn().model(`call`,x.invoke5,`5 × tool_use invoke_tool`,`5 tool calls`),t.push(n.done()),r++,n=new b(`Five raw results flow into the context`,`<p>Each <code>invoke_tool</code> is unwrapped and routed like the first one. All five raw status responses go back into the context.</p>`,S.statusRes),n.set(`polText`,`5 × invoke_tool unwrapped to pull_request_read`,.5),ne(n,`5 × invoke_tool`),n.set(`polText`,null),t.push(n.done()),t.push(T(`<p>Search mode trades upfront context for extra turns: each tool the model has not seen yet costs one <code>get_tool</code> round trip. Raw results still pass through the context, exactly as in standard mode.</p>`)),t}function oe(){let e=[],t=new b(`The agent lists tools`,`<p>The gateway replaces all 77 tools with a single tool, <code>run_code</code>. Its description holds usage guidance plus a generated TypeScript-style API: one async function per allowed tool, with typed input, and typed output when the server declares an output schema.</p>
     <p>Tool names are turned into valid JavaScript identifiers, so <code>books.fetch</code> becomes <code>books_fetch</code>.</p>`,S.codeList);w(t,x.codeApi,`run_code + TypeScript API, 18.4k tokens`,`77 tools in, run_code with a typed API out`,1),e.push(t.done()),t=new b(`The whole API sits in the context`,`<p>TypeScript signatures are more compact than JSON schemas, but every tool is still described upfront. Here that is about 18k tokens, and it grows with every tool you add. Code search mode removes this cost.</p>`,C(`run_code with a 77-function API     ~18.4k tokens`)),t.set(`harnessStatus`,`Building the model request`).pour(`prompt`,x.prompt,`Task and prompt`).pour(`defs`,x.codeApi,`TypeScript API`).set(`harnessStatus`,`Waiting for the model`),e.push(t.done()),t=new b(`Turn 1: the model writes a program`,`<p>Instead of calling tools one at a time, the model writes JavaScript that calls them, filters the data, and leaves the answer as the final expression. The whole plan goes to the gateway in one tool call.</p>`,S.script),t.turn().model(`code`,x.script,`tool_use run_code`,`Script`),e.push(t.done());let n=new b(`The gateway starts a sandbox`,`<p>For each <code>run_code</code> call the gateway creates a fresh QuickJS runtime with no network, filesystem, or timers. It loads the session's allowed tools (fetched once, then cached) and installs one async function per tool.</p>
     <p>Those functions are the only way out of the sandbox.</p>`,S.sandbox),r=new b(`await github_list_pull_requests(...)`,`<p>The function turns the call into an MCP <code>tools/call</code>. It passes RBAC and request guardrails, goes to GitHub, and the result passes response guardrails on the way back.</p>
     <p>The 5.2k tokens of JSON land in a JavaScript variable inside the sandbox. None of it goes to the model.</p>`,S.bound),i=new b(`Promise.all fans out five calls`,`<p>The five status calls run concurrently, each checked by policy on its own. Every call counts against the budget of 20 per execution.</p>
     <p>Waiting on GitHub counts toward the wall clock <code>timeout</code> (60s by default) but not toward <code>cpuTimeout</code> (1s by default), which only measures time spent running JavaScript.</p>`,S.parallel),a=new b(`Only the answer leaves the sandbox`,`<p>The script filters about 10.7k tokens of raw JSON down to two pull requests. The gateway returns <code>{"success": ...}</code> and discards the runtime.</p>
     <p>If the script fails, the model gets <code>{"error": {"message", "diagnostic"}}</code> instead, with compile diagnostics that include the source so it can fix the script.</p>`,S.codeResult);return re(n,r,i,a,!0),e.push(n.done(),r.done(),i.done(),a.done()),e.push(T(`<p>Two turns, and almost no tool output in the context. The remaining cost is the upfront API in the <code>run_code</code> description, which is paid on both turns.</p>`)),e}function se(e){let t=[],n=new b(`The agent lists tools`,`<p>The gateway replaces the 77 tools with <code>get_tool</code> and <code>run_code</code>. As in search mode, <code>get_tool</code> lists every allowed name. <code>run_code</code> carries the usage guidance but no API, and tells the model to look up signatures before writing code.</p>
     <p>There is no <code>invoke_tool</code>: every upstream call happens inside a script.</p>`,S.csList);w(n,x.codeSearch,`get_tool + run_code, 1.2k tokens`,`77 tools in, get_tool and run_code out`,2),t.push(n.done()),n=new b(`A small context to start`,`<p>Two tools and a list of names, about 1.2k tokens. Like search mode, this stays nearly flat as the catalog grows.</p>`,C(`get_tool, run_code, 77 names          ~1.2k tokens`)),n.set(`harnessStatus`,`Building the model request`).pour(`prompt`,x.prompt,`Task and prompt`).pour(`defs`,x.codeSearch,`Meta tools`).set(`harnessStatus`,`Waiting for the model`),t.push(n.done()),n=new b(`Turn 1: look up both tools`,e?`<p>The model asks for two definitions in parallel. One name is right. The other, <code>github_get_pull_request_status</code>, is a guess from training data.</p>`:`<p>The model can tell from the names which two tools it needs, so it asks for both definitions in parallel.</p>`,S.csLookups(e)),n.turn().model(`call`,x.lookup*2,`2 × tool_use get_tool`,`2 lookups`),t.push(n.done()),n=new b(e?`One hit, one miss`:`Lookups return TypeScript`,e?`<p>The first lookup fills the session cache. The hit returns a TypeScript signature. The miss returns <code>status: "no_match"</code> with the sorted list of available names, so the model can pick the right one next.</p>`:`<p>In code search mode a hit returns the exact TypeScript signature the sandbox will expose, rather than a JSON schema, so the model writes calls against the same API it will run against. The first lookup fills the session cache.</p>`,e?S.miss:S.hitTs),n.set(`harnessStatus`,`Calling the gateway`).flow(`h-cache`,`call`,x.lookup*2,`2 × get_tool`),ee(n),e?(n.flow(`h-cache`,`defs`,x.tsList+x.miss,`1 signature + no_match`,{reverse:!0}),n.pour(`defs`,x.tsList+x.miss,`Lookups`)):(n.flow(`h-cache`,`defs`,x.tsList+x.tsRead,`2 signatures, 520 tokens`,{reverse:!0}),n.pour(`defs`,x.tsList+x.tsRead,`Signatures`)),n.set(`harnessStatus`,`Results added to context`),t.push(n.done());let r=2;e&&(n=new b(`Turn 2: look up the right name`,`<p>The model picks <code>github_pull_request_read</code> from the available names. The lookup is answered from the session cache with no upstream traffic.</p>`,S.hitTsRead),n.turn().model(`call`,x.lookup,`tool_use get_tool`,`Lookup`),n.set(`harnessStatus`,`Calling the gateway`).flow(`h-cache`,`call`,x.lookup,`get_tool`),n.set(`cacheNote`,`Hit, answered from memory`).wait(.4),n.flow(`h-cache`,`defs`,x.tsRead,`Signature, 280 tokens`,{reverse:!0}),n.pour(`defs`,x.tsRead,`Signature`).set(`cacheNote`,null).set(`harnessStatus`,`Result added to context`),t.push(n.done()),r++),n=new b(`Turn ${r}: the model writes a program`,`<p>With both signatures in hand, the model writes one script that lists the pull requests, checks all five statuses, and returns only the failing ones.</p>`,S.script),n.turn().model(`code`,x.script,`tool_use run_code`,`Script`),t.push(n.done()),r++;let i=new b(`The gateway starts a sandbox`,`<p>Same sandbox as code mode: a fresh QuickJS runtime with one async function per allowed tool. The session cache is already warm from the lookups, so nothing goes upstream to set it up.</p>`,S.sandbox),a=new b(`await github_list_pull_requests(...)`,`<p>The call is authorized, sent to GitHub, and checked by response guardrails. The 5.2k-token result stays in the sandbox as a JavaScript value.</p>`,S.bound),o=new b(`Promise.all fans out five calls`,`<p>Five concurrent calls, each checked by policy on its own and counted against the budget of 20.</p>`,S.parallel),s=new b(`Only the answer leaves the sandbox`,`<p>About 10.7k tokens of raw JSON are reduced to a 140-token answer. That is all the model sees.</p>`,S.codeResult);return re(i,a,o,s,!1),t.push(i.done(),a.done(),o.done(),s.done()),t.push(T(`<p>A small upfront context, definitions only for the tools actually used, and raw data that never reaches the model. The cost is a lookup turn before the first script runs.</p>`)),t}var E={standard:{name:`Standard`,tag:`standard`,k8s:`Standard`,build:()=>ie(),missable:!1,uses:{cache:!1,sb:!1},rwIdle:`Passes tools through, filtered by policy`,note:`Standard is the default. Every allowed tool is exposed as is, with full JSON schemas.`},search:{name:`Search`,tag:`search`,k8s:`Search`,build:e=>ae(e),missable:!0,uses:{cache:!0,sb:!1},rwIdle:`Replaces tools with get_tool and invoke_tool`,note:`Search mode exposes get_tool and invoke_tool. Use it when the catalog is large and tasks need only a few calls each.`},code:{name:`Code`,tag:`code`,k8s:`Code`,build:()=>oe(),missable:!1,uses:{cache:!0,sb:!0},rwIdle:`Replaces tools with run_code and a typed API`,note:`Code mode exposes run_code with the full API in its description. Use it for multi-step data work over a modest catalog.`},codeSearch:{name:`Code search`,tag:`codeSearch`,k8s:`CodeSearch`,build:e=>se(e),missable:!0,uses:{cache:!0,sb:!0},rwIdle:`Replaces tools with get_tool and run_code`,note:`Code search mode exposes get_tool and run_code. Use it for multi-step data work over a large catalog.`}},D=[`standard`,`search`,`code`,`codeSearch`];function ce(e,t,n){let r={segs:[],turns:0,processed:0,peak:0,upfront:null,upstream:0,flows:[],thinking:null,flashes:[],used:{gh:new Map,jira:new Map,slack:new Map},v:{harnessTools:null,harnessStatus:`Not connected`,rwText:null,cache:`empty`,cacheNote:null,polText:null,sbState:`idle`,sbBound:0,sbLine:-1,sbCalls:0,sbData:0,sbOut:0}},i=()=>r.segs.reduce((e,t)=>e+t.tokens,0);for(let a=0;a<=t;a++){let o=a<t?1/0:n;for(let t of e[a].actions){if(t.start>o)break;let e=o-t.start;switch(t.type){case`flow`:e<t.dur&&r.flows.push({a:t,age:e});break;case`ctx`:r.segs.push({kind:t.kind,tokens:t.tokens,label:t.label,p:Math.min(1,e/t.grow)}),r.peak=Math.max(r.peak,i());break;case`turn`:{r.upfront===null&&(r.upfront=r.segs.filter(e=>e.kind===`defs`).reduce((e,t)=>e+t.tokens,0));let n=i();r.turns++,r.processed+=n,e<t.dur&&(r.thinking={p:e/t.dur,tokens:n});break}case`set`:r.v[t.key]=t.value;break;case`add`:r.v[t.key]+=t.value;break;case`count`:r.upstream+=t.n;break;case`flash`:r.used[t.server].set(t.idx,t.kind),e<1.4&&r.flashes.push({server:t.server,idx:t.idx,kind:t.kind,age:e});break;case`flashAll`:e<1.2&&r.flashes.push({server:t.server,all:!0,kind:t.kind,age:e})}}}r.now=r.segs.reduce((e,t)=>e+t.tokens*y(t.p),0),r.toolOut=r.segs.filter(e=>e.kind===`result`).reduce((e,t)=>e+t.tokens,0),r.upfront===null&&(r.upfront=r.segs.filter(e=>e.kind===`defs`).reduce((e,t)=>e+t.tokens,0)),r.activeNodes=new Set,r.activeRoutes=new Set;for(let e of r.flows){r.activeRoutes.add(e.a.route);for(let t of u[e.a.route])r.activeNodes.add(t)}return r.thinking&&r.activeNodes.add(`llm`),r}var O=document.getElementById(`stage`),k=O.parentElement,A=O.getContext(`2d`),j=1,M=!0;function N(){let{width:e,height:t}=O.getBoundingClientRect(),n=window.devicePixelRatio||1,r=Math.round(e*n),i=Math.round(t*n);(r!==O.width||i!==O.height)&&(O.width=r,O.height=i,j=r/a,V.length&&ze()),k.scrollWidth>k.clientWidth?k.tabIndex=0:k.removeAttribute(`tabindex`)}new ResizeObserver(N).observe(k);function le(){window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener(`change`,()=>{N(),le()},{once:!0})}le();function P(e,t=400,n=!1){A.font=`${t} ${e}px ${n?i:r}`}function F(t,n,r,i={}){P(i.size||13,i.weight||400,i.mono),A.fillStyle=i.color||e.ink,A.textAlign=i.align||`left`,A.textBaseline=i.base||`alphabetic`,A.globalAlpha=i.alpha??1,A.fillText(t,n,r),A.globalAlpha=1}function I(e,t,n,r,i){if(P(n,r,i),A.measureText(e).width<=t)return e;let a=e;for(;a.length>1&&A.measureText(a+`…`).width>t;)a=a.slice(0,-1);return a+`…`}function L(t,n={}){A.save(),A.globalAlpha=n.alpha??1,A.beginPath(),A.roundRect(t.x,t.y,t.w,t.h,n.r??10),A.fillStyle=n.fill||e.panel,A.fill(),n.dash&&A.setLineDash(n.dash),A.lineWidth=n.lw||1,A.strokeStyle=n.stroke||e.line,A.stroke(),A.restore()}function ue(e,t,n,r=1){A.save(),A.globalAlpha=r,A.strokeStyle=t,A.lineWidth=n,A.lineJoin=`round`,A.beginPath(),A.moveTo(e[0][0],e[0][1]);for(let t=1;t<e.length;t++)A.lineTo(e[t][0],e[t][1]);A.stroke(),A.restore()}var de=new Set;function fe(t){A.setTransform(j,0,0,j,0,0),A.fillStyle=e.stage,A.fillRect(0,0,a,o);for(let t of de)ue(l[t],e.wire,1.2);for(let n of t.activeRoutes)ue(l[n],e.ink,1.6,.5);pe(t),me(t),ge(t),xe(t),Ce(t)}function pe(t){let n=s.llm,r=t.activeNodes.has(`llm`);L(n,{stroke:r?e.ink:e.line,lw:r?1.8:1}),F(`Model`,n.x+14,n.y+27,{size:15,weight:700});let i=`Idle`;t.thinking?i=`Reading ${v(t.thinking.tokens)} tokens`:t.activeRoutes.has(`llm`)&&(i=`Writing output`),F(i,n.x+14,n.y+47,{size:12.5,color:e.muted}),t.thinking&&(A.fillStyle=e.grid,A.fillRect(n.x+14,n.y+57,n.w-28,3),A.fillStyle=e.ink,A.fillRect(n.x+14,n.y+57,(n.w-28)*t.thinking.p,3));let a=s.bar;F(`Context window`,20,124,{size:13,weight:600,color:e.muted}),F(`${v(t.now)} tokens`,20,148,{size:19,weight:700}),L(a,{fill:e.soft,r:6});for(let t=0;t<=5;t++){let n=a.y+a.h-t*1e4*c;A.strokeStyle=e.line,A.lineWidth=1,A.beginPath(),A.moveTo(a.x+a.w,n),A.lineTo(a.x+a.w+5,n),A.stroke(),F(t===0?`0`:`${t*10}k`,a.x+a.w+9,n+4,{size:10.5,color:e.muted})}let o=a.y+a.h-3,l={x:a.x+4,w:a.w-8};for(let n of t.segs){let t=Math.max(1.5,n.tokens*y(n.p)*c);o-=t,A.fillStyle=e[n.kind],A.beginPath(),A.roundRect(l.x,o,l.w,t,2),A.fill(),t>=16&&n.label&&F(I(n.label,l.w-10,11,600),l.x+l.w/2,o+t/2+4,{size:11,weight:600,color:e.onKind,align:`center`}),--o}if(t.thinking){let n=o,r=a.y+a.h-3,i=n+(r-n)*t.thinking.p;A.save(),A.globalAlpha=.6,A.fillStyle=e.bg,A.fillRect(l.x,Math.max(n,i-5),l.w,10),A.restore(),A.strokeStyle=e.ink,A.lineWidth=1.5,A.beginPath(),A.moveTo(a.x-8,n),A.lineTo(a.x-12,n),A.lineTo(a.x-12,r),A.lineTo(a.x-8,r),A.stroke()}}function me(t){let n=s.harness,r=t.activeNodes.has(`harness`);L(n,{stroke:r?e.ink:e.line,lw:r?1.8:1}),F(`Agent harness`,n.x+14,n.y+26,{size:15,weight:700}),F(`MCP client`,n.x+14,n.y+44,{size:12.5,color:e.muted}),F(t.v.harnessTools===null?`–`:String(t.v.harnessTools),n.x+14,n.y+84,{size:30,weight:800}),F(`tools given to the model`,n.x+14,n.y+104,{size:12,color:e.muted}),F(I(t.v.harnessStatus,n.w+20,12.5,500),n.x,n.y+n.h+22,{size:12.5,weight:500,color:e.muted})}function he(t,n,r,i={}){let a=i.used!==!1;L(t,{r:8,stroke:i.active?e.ink:e.line,lw:i.active?1.8:1,dash:a?null:[4,4],alpha:a?1:.55,fill:a?e.panel:e.soft}),F(n,t.x+14,t.y+25,{size:13.5,weight:700,alpha:a?1:.5}),F(I(r,t.w-28-(i.reserve||0),12.5,400),t.x+14,t.y+46,{size:12.5,color:i.detailColor||e.muted,alpha:a?1:.6})}function ge(t){let n=s.gw,r=E[z];L(n,{fill:e.soft,stroke:e.rule,lw:1.6,r:14}),F(`agentgateway`,n.x+22,n.y+32,{size:17,weight:800}),F(`toolMode: ${r.tag}`,n.x+n.w-22,n.y+31,{size:12,mono:!0,weight:500,align:`right`,color:e.muted}),he(s.rw,`Tool list rewrite`,t.v.rwText||r.rwIdle,{active:t.activeNodes.has(`rw`)});let i=r.uses.cache,a=`Not used in standard mode`;if(i&&(a=t.v.cacheNote||(t.v.cache===`warm`?`77 tools cached for this session`:t.v.cache===`filling`?`Fetching each server’s tool list once`:`Empty until the first lookup or script`)),he(s.cache,`Session tool cache`,a,{used:i,active:t.activeNodes.has(`cache`),reserve:120}),i){let n=3.6,r=s.cache.x+s.cache.w-14-124.8,i=s.cache.y+18;for(let a=0;a<77;a++){let o=r+a%26*4.8,s=i+Math.floor(a/26)*5.8;A.fillStyle=t.v.cache===`warm`?e.defs:e.grid,A.fillRect(o,s,n,n)}}he(s.pol,`Policy: RBAC and guardrails`,t.v.polText||`Checks every upstream call, before and after`,{active:t.activeNodes.has(`pol`),detailColor:t.v.polText?e.call:e.muted}),be(t,r.uses.sb)}var _e=[`const prs = await github_list_pull_requests({…})`,`const checks = await Promise.all(prs.map((pr) =>`,`  github_pull_request_read({…, method: "get_status"})))`,`prs.filter((pr, i) => checks[i].state === "failure")`,`   .map(({ number, title }) => ({ number, title }))`];function ve(e,t,n,r){P(r.size,400,!0);let i=A.measureText(`0`).width;A.fillStyle=r.color,A.textAlign=`left`,A.textBaseline=`alphabetic`,A.globalAlpha=r.alpha??1,[...e].forEach((e,r)=>{e!==` `&&A.fillText(e,t+r*i,n)}),A.globalAlpha=1}var ye=250;function be(t,n){let r=s.sb,i=t.v,a=i.sbState===`running`||i.sbState===`starting`,o=t.activeNodes.has(`sb`)||a;if(!n){L(r,{r:8,dash:[4,4],alpha:.55,fill:e.soft}),F(`QuickJS sandbox`,r.x+14,r.y+25,{size:13.5,weight:700,alpha:.5}),F(`Only used in code and code search modes`,r.x+14,r.y+46,{size:12.5,color:e.muted,alpha:.7});return}L(r,{r:8,stroke:o?e.code:e.line,lw:o?1.8:1}),F(`QuickJS sandbox`,r.x+14,r.y+25,{size:13.5,weight:700});let c={idle:`Created per run_code call`,starting:`Starting`,running:`Running, ${i.sbBound} functions bound`,done:`Finished, runtime discarded`}[i.sbState];F(c,r.x+r.w-14,r.y+25,{size:12,align:`right`,color:i.sbState===`running`?e.code:e.muted,weight:i.sbState===`running`?600:400});let l=r.y+38;A.fillStyle=e.codeBg,A.beginPath(),A.roundRect(r.x+10,l,r.w-20,85,5),A.fill();let u=i.sbState!==`idle`,d=i.sbLine,f=i.sbLine===1?2:i.sbLine===3?4:i.sbLine;u&&d>=0&&(A.fillStyle=e.codeHl,A.fillRect(r.x+10,l+5+d*15,r.w-20,(f-d+1)*15)),_e.forEach((t,n)=>{ve(t,r.x+17,l+5+n*15+11,{size:9.8,color:u?e.ink:e.muted,alpha:u?1:.35})});let p=r.x+14,m=r.w-28,h=(e,t,n,r)=>{F(t,p,e,{size:12.5,weight:600}),F(n,p+m,e,{size:12.5,weight:600,align:`right`,color:r})},g=r.y+146;h(g,`Tool calls`,`${i.sbCalls} of 20`,i.sbCalls?e.call:e.muted);let _=m/20;for(let t=0;t<20;t++)A.fillStyle=t<i.sbCalls?e.call:e.grid,A.beginPath(),A.roundRect(p+t*_,g+7,_-3.5,8,2),A.fill();let y=m/44,b=(t,n)=>{let r=n?Math.max(1,Math.round(n/ye)):0;A.fillStyle=e.result;for(let e=0;e<Math.min(44,r);e++)A.fillRect(p+e*y,t,y-2,6)};g+=36,h(g,`Raw data held in the sandbox`,i.sbData?`${v(i.sbData)} tokens`:`0`,i.sbData?e.result:e.muted),b(g+8,i.sbData),g+=34,h(g,`Sent to the model`,i.sbOut?`${i.sbOut} tokens`:`0`,i.sbOut?e.result:e.muted),b(g+8,i.sbOut),F(`Defaults: 60s timeout, 1s CPU, 4 MiB heap, 20 calls`,p,r.y+r.h-13,{size:11.5,color:e.muted})}function xe(t){F(`Upstream MCP servers`,s.gh.x,38,{size:13,weight:600,color:e.muted});let n=s.slack.x,r=s.slack.y+s.slack.h+30;[`Servers only ever receive ordinary tools/list`,`and tools/call requests. get_tool, invoke_tool,`,`and run_code never leave the gateway.`].forEach((t,i)=>F(t,n,r+i*17,{size:12,color:e.muted}));for(let n of[`gh`,`jira`,`slack`]){let r=s[n],i=t.activeNodes.has(n);L(r,{stroke:i?e.ink:e.line,lw:i?1.8:1}),F(r.label,r.x+14,r.y+26,{size:15,weight:700}),F(`${r.count} tools`,r.x+r.w-14,r.y+26,{size:12.5,color:e.muted,align:`right`});let a=t.flashes.find(e=>e.server===n&&e.all);for(let i=0;i<r.count;i++){let o=r.x+14+i%18*14,s=r.y+42+Math.floor(i/18)*14,c=e.grid,l=1,u=t.used[n].get(i);u&&(c=e[u]),a&&(c=e[a.kind],l=.25+.75*(1-a.age/1.2)),A.globalAlpha=l,A.fillStyle=c,A.beginPath(),A.roundRect(o,s,10,10,2),A.fill(),A.globalAlpha=1;let d=t.flashes.find(e=>e.server===n&&!e.all&&e.idx===i);if(d){let t=1+7*(d.age/1.4);A.strokeStyle=e[d.kind],A.globalAlpha=1-d.age/1.4,A.lineWidth=2,A.beginPath(),A.roundRect(o-t,s-t,10+2*t,10+2*t,4),A.stroke(),A.globalAlpha=1}}if(n===`gh`){let n=[...t.used.gh.keys()];n.length&&F(I(`Called: `+n.map(e=>e===d.list?`list_pull_requests`:`pull_request_read`).join(`, `),r.w-28,12,500),r.x+14,r.y+r.h-16,{size:12,weight:500,color:e.call})}}}function Se(t,n,r,i){P(11,500,!0);let o=A.measureText(t).width+14,s=Math.min(a-o-4,Math.max(4,n-o/2)),c=Math.min(577,Math.max(4,r-30));A.beginPath(),A.roundRect(s,c,o,19,9.5),A.fillStyle=e.panel,A.fill(),A.strokeStyle=i,A.lineWidth=1.4,A.stroke(),F(t,s+7,c+13.3,{size:11,mono:!0,weight:500})}function Ce(t){let n=[];for(let{a:r,age:i}of t.flows){let t=i*f;A.fillStyle=e[r.kind];for(let e=0;e<r.n;e++){let n=t-e*p;if(n<0||n>r.len)continue;let[i,a]=g(r.pts,n);A.beginPath(),A.roundRect(i-3,a-3,6,6,1.5),A.fill()}if(r.label){let[i,a]=g(r.pts,Math.min(t,Math.max(0,r.len-24)));n.push([r.label,i,a,e[r.kind]])}}for(let e of n)Se(...e)}var we=window.matchMedia(`(prefers-reduced-motion: reduce)`),R=we.matches,z=`search`,B=!1,V=[],H=0,U=0,W=!R,Te=1,Ee=0,De=0,G=e=>document.getElementById(e),Oe=G(`steps`),ke=G(`inspector`),Ae=G(`stepStatus`),K=G(`play`);function q(e){return e.replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`)}function je(e,t){if(t===`text`)return q(e);if(t===`yaml`)return e.split(`
`).map(e=>{let t=e,n=``,r=e.search(/(^|\s)#/);return r>=0&&(t=e.slice(0,r),n=e.slice(r)),t=q(t).replace(/^(\s*-?\s*)([\w.\-]+)(:)/,`$1<span class="k">$2</span>$3`),t+(n?`<span class="c">${q(n)}</span>`:``)}).join(`
`);let n=/(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*")|\b(const|let|await|async|function|type|return|new)\b|(\b\d+(?:\.\d+)?\b)/g,r=``,i=0,a;for(;a=n.exec(e);)r+=q(e.slice(i,a.index)),a[1]?r+=`<span class="c">${q(a[1])}</span>`:a[2]?r+=`<span class="${/^\s*:/.test(e.slice(n.lastIndex))?`k`:`s`}">${q(a[2])}</span>`:a[3]?r+=`<span class="kw">${a[3]}</span>`:r+=`<span class="nu">${a[4]}</span>`,i=n.lastIndex;return r+q(e.slice(i))}function Me(){Oe.innerHTML=V.map((e,t)=>`<li><button data-i="${t}"><span class="n">${String(t+1).padStart(2,`0`)}</span><span>${q(e.title)}</span></button></li>`).join(``)}function Ne(){let e=V[H];ke.innerHTML=`<p class="count">Step ${H+1} of ${V.length}, ${q(E[z].name.toLowerCase())} mode</p>
    <h3>${q(e.title)}</h3><div class="body">${e.body}</div>`+(e.payload?`<figure class="payload"><figcaption>${q(e.payload.label)}</figcaption><pre><code>${je(e.payload.code,e.payload.lang)}</code></pre></figure>`:``),Oe.querySelectorAll(`button`).forEach((e,t)=>{t===H?e.setAttribute(`aria-current`,`step`):e.removeAttribute(`aria-current`),e.classList.toggle(`past`,t<H)}),G(`prev`).disabled=H===0,G(`next`).disabled=H===V.length-1}function J(){let e=H===V.length-1&&U>=V[H].dur;K.querySelector(`span`).textContent=W?`Pause`:e?`Replay`:`Play`,K.querySelector(`path`).setAttribute(`d`,W?`M4 2.5h3v11H4zM9 2.5h3v11H9z`:`M4 2.5v11L13 8z`)}var Pe=(()=>{let e=parseFloat(new URLSearchParams(location.search).get(`t`));return Number.isFinite(e)&&e>=0?e:null})();function Y(e){H=Math.max(0,Math.min(V.length-1,e)),U=R?V[H].dur:0,Ee=0,M=!0,Ne(),J(),Ae.textContent=W?``:`Step ${H+1} of ${V.length}: ${V[H].title}`}function X(){let e=`#${z}${W?``:`/${H+1}`}${B?`/miss`:``}`;location.hash!==e&&history.replaceState(null,``,e)}function Z(e){z=e;let t=E[e];t.missable||(B=!1),G(`miss`).checked=B,G(`miss`).disabled=!t.missable,G(`missWrap`).classList.toggle(`off`,!t.missable),V=t.build(B),de=new Set;for(let e of V)for(let t of e.actions)t.type===`flow`&&de.add(t.route);document.querySelectorAll(`.modes button`).forEach(t=>t.setAttribute(`aria-pressed`,String(t.dataset.mode===e))),document.querySelectorAll(`#glance [data-col]`).forEach(t=>t.classList.toggle(`on`,t.dataset.col===e)),Me(),He(),Ge(),Y(0)}var Fe={ctx:G(`st-ctx`),upfront:G(`st-upfront`),proc:G(`st-proc`),turns:G(`st-turns`),out:G(`st-out`),up:G(`st-up`)},Ie={};function Q(e,t){Ie[e]!==t&&(Ie[e]=t,Fe[e].innerHTML=t)}function Le(e){Q(`ctx`,`${v(e.now)}<small>tokens</small>`),Q(`upfront`,`${v(e.upfront)}<small>tokens</small>`),Q(`proc`,`${v(e.processed)}<small>tokens</small>`),Q(`turns`,String(e.turns)),Q(`out`,`${v(e.toolOut)}<small>tokens</small>`),Q(`up`,String(e.upstream))}function Re(e){let t=Math.min(.05,(e-(De||e))/1e3);De=e;let n=V[H];Pe===null?U<n.dur?(U=Math.min(n.dur,U+t*Te),M=!0,U>=n.dur&&J()):W&&(Ee+=t*Te,Ee>m&&(H<V.length-1?Y(H+1):(W=!1,J()))):U=Math.min(Pe,n.dur),M&&Be&&ze(),requestAnimationFrame(Re)}function ze(){M=!1;let e=ce(V,H,U);fe(e),Le(e)}var Be=!0;new IntersectionObserver(([e])=>{Be=e.isIntersecting}).observe(document.querySelector(`.stage`));var Ve={};for(let e of D){let t=E[e].build(!1);Ve[e]=ce(t,t.length-1,1/0)}function He(){let e=[[`upfront`,!0],[`peak`,!0],[`processed`,!0],[`turns`,!1],[`toolOut`,!0]],t={};for(let[n]of e)t[n]=Math.max(...D.map(e=>Ve[e][n]));G(`compareBody`).innerHTML=D.map(n=>{let r=Ve[n],i=e.map(([e,n])=>`<td><div class="bar"><span style="width:${Math.max(1,r[e]/t[e]*100)*.62}%"></span><b>${n?v(r[e]):r[e]}</b></div></td>`).join(``);return`<tr class="${n===z?`current`:``}"><td class="mode">${E[n].name}</td>${i}</tr>`}).join(``)}function Ue(){let e=+G(`nTools`).value,t=+G(`schemaSize`).value;G(`nToolsOut`).textContent=e,G(`schemaOut`).textContent=`${t} tokens`;let n=[[`Standard`,e*t,`${e} × ${t}`],[`Search`,330+e*7,`330 + ${e} × 7`],[`Code`,Math.round(640+e*t*.55),`640 + ${e} × ${Math.round(t*.55)}`],[`Code search`,760+e*7,`760 + ${e} × 7`]],r=Math.max(...n.map(e=>e[1]));G(`calcRows`).innerHTML=n.map(([e,t,n])=>{let i=`calc((100% - 104px) * ${(t/r).toFixed(4)})`;return`<div><div class="row"><span class="name">${e}</span><div class="track"><div class="fill" style="width:${i}"></div><span class="val" style="left:calc(${i} + 10px)">${v(t)} tokens</span></div></div><p class="formula">${n}</p></div>`}).join(``)}G(`nTools`).addEventListener(`input`,Ue),G(`schemaSize`).addEventListener(`input`,Ue);var We=`k8s`,$=(e,t)=>`${e}${` `.repeat(Math.max(2,34-e.length))}# ${t}`;function Ge(){let e=E[z],t=z===`code`||z===`codeSearch`,n;n=We===`k8s`?[`apiVersion: enterpriseagentgateway.solo.io/v1alpha1`,`kind: EnterpriseAgentgatewayBackend`,`metadata:`,`  name: dev-tools`,`  namespace: agents`,`spec:`,`  entMcp:`,$(`    toolMode: ${e.k8s}`,`Standard, Search, Code, or CodeSearch`),...t?[`    codeMode:`,$(`      timeout: 60s`,`wall clock per run_code call`),$(`      cpuTimeout: 1s`,`JavaScript CPU time per run_code call`)]:[],`    targets:`,...[`github`,`jira`,`slack`].flatMap(e=>[`    - name: ${e}`,`      static:`,`        host: ${e}-mcp.agents.svc.cluster.local`,`        port: 8080`,`        protocol: StreamableHTTP`])]:[`binds:`,`- port: 3000`,`  listeners:`,`  - routes:`,`    - backends:`,`      - mcp:`,$(`          toolMode: ${e.tag}`,`standard, search, code, or codeSearch`),...t?[`          codeModeSettings:`,$(`            timeout: 60s`,`wall clock per run_code call`),$(`            cpuTimeout: 1s`,`JavaScript CPU time per run_code call`)]:[],`          targets:`,...[`github`,`jira`,`slack`].flatMap(e=>[`          - name: ${e}`,`            mcp:`,`              host: http://${e}-mcp:8080/mcp`])];let r=n.join(`
`);G(`cfgCode`).innerHTML=je(r,`yaml`),G(`cfgNote`).textContent=e.note}document.querySelectorAll(`.cfg-tabs button`).forEach(e=>e.addEventListener(`click`,()=>{We=e.dataset.cfg,document.querySelectorAll(`.cfg-tabs button`).forEach(t=>t.setAttribute(`aria-pressed`,String(t===e))),Ge()})),document.querySelectorAll(`.modes button`).forEach(e=>e.addEventListener(`click`,()=>{W=!R,Z(e.dataset.mode),X()})),Oe.addEventListener(`click`,e=>{let t=e.target.closest(`button[data-i]`);t&&(W=!1,Y(+t.dataset.i),X())}),K.addEventListener(`click`,()=>{H===V.length-1&&U>=V[H].dur?(Y(0),W=!0):W=!W,J(),X()}),G(`prev`).addEventListener(`click`,()=>{W=!1,Y(H-1),X()}),G(`next`).addEventListener(`click`,()=>{W=!1,Y(H+1),X()}),G(`restart`).addEventListener(`click`,()=>{W=!R,Y(0),X()}),G(`speed`).addEventListener(`change`,e=>{Te=+e.target.value}),G(`miss`).addEventListener(`change`,e=>{B=e.target.checked,W=!R,Z(z),X()}),we.addEventListener(`change`,e=>{R=e.matches,R&&(W=!1,U=V[H].dur,M=!0,J())}),document.addEventListener(`keydown`,e=>{if(!(e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey)&&!e.target.closest(`input, select, textarea, [role="dialog"]`)){if(e.key===` `){if(e.target.closest(`button, a, [tabindex]`))return;e.preventDefault(),K.click()}else if(e.key===`ArrowRight`||e.key===`ArrowLeft`){if(e.target.closest(`.canvas-wrap`))return;W=!1,Y(H+(e.key===`ArrowRight`?1:-1)),X()}else/^[1-4]$/.test(e.key)&&(W=!R,Z(D[e.key-1]),X())}});function Ke(){let e=location.hash.match(/^#(standard|search|code|codeSearch)(?:\/(\d+))?(\/miss)?$/);return e?(B=!!e[3],W=!R&&!e[2],Z(e[1]),e[2]&&Y(e[2]-1),!0):!1}window.addEventListener(`hashchange`,Ke),N(),Ue(),Ke()||Z(`search`);var qe=document.fonts?Promise.all([document.fonts.load(`600 13px ${r}`),document.fonts.load(`500 11px ${i}`)]).catch(()=>{}).then(()=>{M=!0}):Promise.resolve();Promise.race([qe,new Promise(e=>setTimeout(e,1500))]).then(()=>requestAnimationFrame(Re));