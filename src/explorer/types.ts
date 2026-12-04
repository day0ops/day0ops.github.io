export type IdpId = 'okta' | 'entra' | 'keycloak' | 'ping';
export type CloudId = 'aws' | 'gcp' | 'azure';
export interface Stack {
  idp: IdpId;
  cloud: CloudId;
}

export type Issuer = 'idp' | 'wl' | 'gw' | 'ext';
export type StatusKind =
  'supported' | 'enterprise' | 'preview' | 'experimental' | 'confirm' | 'unavailable';
export interface StatusChip {
  kind: StatusKind;
  label: string;
}

/** Lane id of the agentgateway policy point; the diagram gives that lane the accent outline. */
export const GATEWAY_LANE = 'gateway';

export interface Lane {
  /** Unique within a chapter. The agentgateway lane must use `GATEWAY_LANE`. */
  id: string;
  label: string;
  sub?: string;
  /** Who mints tokens on this lane; its palette colour outlines the lane header. */
  issuer?: Issuer;
}

/** `term` is a glossary key and defaults to `key`. */
export interface Claim {
  key: string;
  value: unknown;
  term?: string;
}

export interface Token {
  id: string;
  name: string;
  issuer: Issuer;
  issuerLabel: string;
  type: string;
  act?: boolean;
  format: 'jwt' | 'x509' | 'opaque';
  header?: Record<string, unknown>;
  claims: Claim[];
  derivedFrom?: string;
  /** One line under the badge in the inspector, for example who can read an opaque token. */
  note?: string;
}

export interface HttpMessage {
  start: string;
  headers?: [string, string][];
  body?: string;
}

export interface PolicyCard {
  expression: string;
  bindings: [string, string][];
  decision: 'allow' | 'deny';
  reason: string;
}

export interface Step {
  from: string;
  to: string;
  /** `internal` is work a lane does itself (`from === to`), drawn as a loop on its lifeline. */
  kind: 'request' | 'response' | 'internal';
  title: string;
  narration: string;
  gatewayDoes?: string;
  http?: { request?: HttpMessage; response?: HttpMessage };
  inspect?: { token: string } | { policy: PolicyCard };
  inPlay: string[];
  yamlLines?: [number, number];
  chips?: StatusChip[];
}

/** A variant may override its chapter's YAML; the effective YAML is `variant.yaml ?? content.yaml`. */
export interface Variant {
  id: string;
  label: string;
  steps: Step[];
  yaml?: { title: string; text: string };
}

export interface Callout {
  kind: 'today' | 'note' | 'prereq';
  text: string;
}

export interface Source {
  label: string;
  url: string;
}

export interface ChapterContent {
  flow: string;
  whenToUse: string;
  status: StatusChip[];
  banner?: string;
  lanes: Lane[];
  tokens: Token[];
  variants: Variant[];
  callouts: Callout[];
  yaml: { title: string; text: string };
  sources: Source[];
}

export interface ChapterDef {
  slug: string;
  n: number;
  title: string;
  build(stack: Stack): ChapterContent;
}

/** `chapter` is 'overview' or a chapter slug; `step` is 0-based. */
export interface ViewState {
  stack: Stack;
  chapter: string;
  variant: string | null;
  step: number;
}

export type Action =
  | 'next'
  | 'prev'
  | 'toggle-play'
  | 'replay'
  | 'next-chapter'
  | 'prev-chapter'
  | 'toggle-drawer'
  | 'toggle-present'
  | 'exit'
  | 'help';
