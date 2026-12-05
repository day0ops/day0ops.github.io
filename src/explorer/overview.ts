import { route } from './cast-geometry.ts';
import type { Box, Point, Route } from './cast-geometry.ts';
import { CLOUDS, IDPS } from './stack.ts';
import type { IdpId, Issuer, Stack } from './types.ts';

/**
 * A chapter a guide row points to. `variant` opens that variant of the chapter; `note` qualifies
 * the link, for example the one IdP a flow applies to; `idps`, when set, limits the link to
 * viewers whose stack uses one of those IdPs.
 */
export interface ChapterRef {
  slug: string;
  variant?: string;
  note?: string;
  idps?: IdpId[];
}

/** One row of the "which flow when" guide. */
export interface FlowGuideRow {
  situation: string;
  use: string;
  chapters: ChapterRef[];
}

export const WHICH_FLOW_WHEN: FlowGuideRow[] = [
  {
    situation: 'Your own MCP server or API that trusts the gateway',
    use: 'Token exchange via the STS; delegation when an agent acts',
    chapters: [{ slug: 'delegation' }, { slug: 'multi-hop' }],
  },
  {
    situation: 'An API that trusts your IdP (for example Microsoft Graph)',
    use: 'IdP exchange: Entra OBO, Okta, Google STS',
    chapters: [
      { slug: 'delegation', variant: 'idp-trust', note: 'IdP exchange variant' },
      { slug: 'xaa', note: 'Entra ID', idps: ['entra'] },
    ],
  },
  {
    situation: 'SaaS with its own authorization server; IdP and SaaS both support ID-JAG',
    use: 'Cross App Access',
    // On Entra ID the chapter shows the on-behalf-of path instead, which the row above links.
    chapters: [
      { slug: 'xaa', idps: ['okta', 'ping'] },
      { slug: 'xaa', note: 'not available with Keycloak yet', idps: ['keycloak'] },
    ],
  },
  {
    situation: 'SaaS with its own OAuth; user consents once when the client connects',
    use: 'Brokered elicitation',
    chapters: [{ slug: 'brokered' }, { slug: 'stored-token' }],
  },
  {
    situation: 'Per-user, per-target SaaS grants users and admins can see and revoke',
    use: 'Connectors',
    chapters: [{ slug: 'connectors' }],
  },
  {
    situation: 'Prove which workload is calling, at the connection',
    use: 'SPIFFE mTLS',
    chapters: [{ slug: 'spiffe' }],
  },
  {
    situation: 'Prove origin and path across hops at the HTTP layer',
    use: 'WIMSE',
    chapters: [{ slug: 'wimse' }],
  },
  {
    situation: 'Agent to a cloud model with no stored keys',
    use: 'Pod identity federation',
    chapters: [{ slug: 'models' }],
  },
];

/**
 * The chapters a guide row points to for a stack.
 * @param row the guide row.
 * @param stack the picked stack.
 * @returns the row's refs without those limited to other IdPs, in order.
 */
export function guideRefs(row: FlowGuideRow, stack: Stack): ChapterRef[] {
  return row.chapters.filter((ref) => !ref.idps || ref.idps.includes(stack.idp));
}

/** Size of a cast node unless its place sets a height. */
export const NODE_W = 144;
export const NODE_H = 42;

export type CastGroup = 'callers' | 'gateway' | 'internal' | 'saas' | 'models';

/** The cast's groups, in the order the cast list shows them. */
export const CAST_GROUPS: { id: CastGroup; name: string }[] = [
  { id: 'callers', name: 'Callers' },
  { id: 'gateway', name: 'agentgateway, IdP and STS' },
  { id: 'internal', name: 'Internal' },
  { id: 'saas', name: 'SaaS' },
  { id: 'models', name: 'Models' },
];

export interface CastNode {
  id: string;
  label: string;
  sub?: string;
  group: CastGroup;
  /** Slug of the chapter the node opens. */
  chapter?: string;
  /** Who mints tokens here, as in `Lane.issuer`. */
  issuer?: Issuer;
}

/** Who calls whom. `label` names the call on the map. */
export interface CastEdge {
  from: string;
  to: string;
  label?: string;
}

/**
 * The scenario's cast, in reading and focus order. The `idp` and `model` labels are placeholders
 * that `castNodes` replaces for the stack.
 */
export const CAST_NODES: CastNode[] = [
  { id: 'joe', label: 'Joe Blogg', sub: 'SRE at Acme', group: 'callers', chapter: 'sign-in' },
  {
    id: 'assist',
    label: 'Acme Assist',
    sub: 'chat app, MCP client',
    group: 'callers',
    chapter: 'sign-in',
  },
  {
    id: 'agent-a',
    label: 'Agent A',
    sub: 'triage agent',
    group: 'callers',
    chapter: 'spiffe',
    issuer: 'wl',
  },
  {
    id: 'agent-b',
    label: 'Agent B',
    sub: 'logs agent',
    group: 'callers',
    chapter: 'multi-hop',
    issuer: 'wl',
  },
  {
    id: 'gateway',
    label: 'agentgateway',
    sub: 'policy point',
    group: 'gateway',
    chapter: 'sign-in',
  },
  {
    id: 'idp',
    label: 'IdP',
    sub: 'identity provider',
    group: 'gateway',
    chapter: 'sign-in',
    issuer: 'idp',
  },
  {
    id: 'sts',
    label: 'STS',
    sub: 'token exchange',
    group: 'gateway',
    chapter: 'delegation',
    issuer: 'gw',
  },
  {
    id: 'observability',
    label: 'Observability MCP',
    sub: 'metrics',
    group: 'internal',
    chapter: 'delegation',
  },
  { id: 'logs-mcp', label: 'Logs MCP', sub: 'log search', group: 'internal', chapter: 'multi-hop' },
  {
    id: 'log-archive',
    label: 'Log Archive',
    sub: 'in-mesh service',
    group: 'internal',
    chapter: 'wimse',
  },
  { id: 'wiki', label: 'Wiki', sub: 'runbooks', group: 'saas', chapter: 'xaa', issuer: 'ext' },
  { id: 'jira', label: 'Jira', sub: 'tickets', group: 'saas', chapter: 'brokered', issuer: 'ext' },
  {
    id: 'github',
    label: 'GitHub',
    sub: 'pull requests',
    group: 'saas',
    chapter: 'connectors',
    issuer: 'ext',
  },
  {
    id: 'model',
    label: 'Model',
    sub: 'no stored keys',
    group: 'models',
    chapter: 'models',
    issuer: 'ext',
  },
];

const RESOURCE_GROUPS: CastGroup[] = ['internal', 'saas', 'models'];
const RESOURCES = CAST_NODES.filter((node) => RESOURCE_GROUPS.includes(node.group)).map(
  (node) => node.id,
);

/**
 * Who calls whom. Every call an agent makes, to a tool, another agent or a model, runs through
 * the gateway.
 */
export const CAST_EDGES: CastEdge[] = [
  { from: 'joe', to: 'assist' },
  { from: 'assist', to: 'idp' },
  { from: 'assist', to: 'agent-a' },
  { from: 'assist', to: 'gateway' },
  { from: 'agent-a', to: 'gateway' },
  // Agent A hands off to Agent B through the gateway; Agent B calls out through it too.
  { from: 'gateway', to: 'agent-b', label: 'A2A' },
  { from: 'agent-b', to: 'gateway' },
  { from: 'gateway', to: 'idp' },
  { from: 'gateway', to: 'sts' },
  ...RESOURCES.map((to) => ({ from: 'gateway', to })),
];

/** A node's centre, and its height when it is not `NODE_H`. */
export interface CastPlace {
  x: number;
  y: number;
  h?: number;
}

/** A group heading drawn in the map; `x` is where the text starts and `y` its baseline. */
export interface CastCaption {
  group: CastGroup;
  x: number;
  y: number;
}

/** One drawing of the cast: where each node sits and how edges that need help run. */
export interface CastLayout {
  width: number;
  height: number;
  places: Record<string, CastPlace>;
  /** Keyed by `edgeKey`; edges without one take the default route. */
  routes: Record<string, Route>;
  captions: CastCaption[];
}

export type CastLayoutName = 'wide' | 'compact';

/**
 * The map reads left to right where there is room: callers, the gateway between them and every
 * resource, the IdP above and the STS below it. The compact one stacks the same story top to
 * bottom, with the resources hanging off one spine below the gateway.
 */
export const CAST_LAYOUTS: Record<CastLayoutName, CastLayout> = {
  wide: {
    width: 960,
    height: 424,
    places: {
      joe: { x: 80, y: 150 },
      assist: { x: 262, y: 150 },
      'agent-a': { x: 444, y: 220 },
      'agent-b': { x: 444, y: 290 },
      gateway: { x: 642, y: 220, h: 188 },
      idp: { x: 444, y: 60 },
      sts: { x: 642, y: 371 },
      observability: { x: 860, y: 45 },
      'logs-mcp': { x: 860, y: 95 },
      'log-archive': { x: 860, y: 145 },
      wiki: { x: 860, y: 220 },
      jira: { x: 860, y: 270 },
      github: { x: 860, y: 320 },
      model: { x: 860, y: 398 },
    },
    routes: {
      'assist>idp': { exit: 'top' },
      'assist>agent-a': { exit: 'bottom' },
      'gateway>agent-b': { start: 283 },
      'agent-b>gateway': { start: 297 },
      'gateway>idp': { exit: 'top' },
    },
    captions: [
      { group: 'internal', x: 788, y: 16 },
      { group: 'saas', x: 788, y: 191 },
      { group: 'models', x: 788, y: 369 },
    ],
  },
  compact: {
    width: 608,
    height: 528,
    places: {
      joe: { x: 84, y: 36 },
      assist: { x: 304, y: 36 },
      'agent-a': { x: 84, y: 106 },
      'agent-b': { x: 84, y: 236 },
      gateway: { x: 304, y: 203, h: 126 },
      idp: { x: 524, y: 170 },
      sts: { x: 524, y: 236 },
      observability: { x: 84, y: 330 },
      'logs-mcp': { x: 84, y: 380 },
      'log-archive': { x: 84, y: 430 },
      wiki: { x: 524, y: 330 },
      jira: { x: 524, y: 380 },
      github: { x: 524, y: 430 },
      model: { x: 304, y: 500 },
    },
    routes: {
      'assist>idp': { enter: 'top' },
      'assist>agent-a': { exit: 'bottom', start: 264 },
      'agent-a>gateway': { exit: 'bottom', end: 170 },
      'gateway>agent-b': { start: 229 },
      'agent-b>gateway': { start: 243 },
      'gateway>idp': { start: 170 },
      'gateway>sts': { start: 236 },
      // The resources hang off one spine down from the gateway.
      'gateway>observability': { exit: 'bottom' },
      'gateway>logs-mcp': { exit: 'bottom' },
      'gateway>log-archive': { exit: 'bottom' },
      'gateway>wiki': { exit: 'bottom' },
      'gateway>jira': { exit: 'bottom' },
      'gateway>github': { exit: 'bottom' },
    },
    captions: [
      { group: 'internal', x: 12, y: 300 },
      { group: 'saas', x: 452, y: 300 },
      { group: 'models', x: 232, y: 470 },
    ],
  },
};

/**
 * The key of an edge in `CastLayout.routes`.
 * @param edge the edge.
 * @returns `from>to`.
 */
export function edgeKey(edge: CastEdge): string {
  return `${edge.from}>${edge.to}`;
}

/**
 * A node's box in a layout.
 * @param layout the layout.
 * @param id the node id.
 * @returns its centre and size.
 */
export function boxOf(layout: CastLayout, id: string): Box {
  const place = layout.places[id]!;
  return { x: place.x, y: place.y, w: NODE_W, h: place.h ?? NODE_H };
}

/**
 * Every edge of the cast, routed for a layout.
 * @param layout the layout.
 * @returns each edge with its corner points, in `CAST_EDGES` order.
 */
export function routeEdges(layout: CastLayout): { edge: CastEdge; points: Point[] }[] {
  return CAST_EDGES.map((edge) => ({
    edge,
    points: route(boxOf(layout, edge.from), boxOf(layout, edge.to), layout.routes[edgeKey(edge)]),
  }));
}

/**
 * The cast with the IdP and model named for the stack.
 * @param stack the picked IdP and model cloud.
 * @returns the nodes of `CAST_NODES`, in order.
 */
export function castNodes(stack: Stack): CastNode[] {
  return CAST_NODES.map((node) => {
    if (node.id === 'idp') return { ...node, label: IDPS[stack.idp].name };
    if (node.id === 'model') return { ...node, label: CLOUDS[stack.cloud].name };
    return node;
  });
}
