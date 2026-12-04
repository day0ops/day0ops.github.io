import { encodeJwt } from '../tokens.ts';
import type { Source, Token } from '../types.ts';

/** Marks a token or value cut short for display. */
export const TRUNC = '…';

/** The public host of agentgateway in the scenario. */
export const GATEWAY_HOST = 'gateway.acme.example';

/**
 * The agentgateway Enterprise docs. docs.solo.io versions only LTS releases, so these links follow
 * latest, which was 2026.12.0 when this explorer was verified. Re-verify every link when latest
 * moves past 2026.12.0.
 */
const SOLO_DOCS_ROOT = 'https://docs.solo.io/agentgateway/kubernetes/latest';

/**
 * A page of the agentgateway Enterprise docs that this explorer is verified against.
 * @param page the page title.
 * @param path the path under the docs version, such as `documentation/mcp/auth/setup` or
 *   `reference/cel`, without slashes at either end.
 * @returns the source, labelled with the docs site's name.
 */
export function soloDocs(page: string, path: string): Source {
  return {
    label: `Solo Enterprise for agentgateway docs: ${page}`,
    url: `${SOLO_DOCS_ROOT}/${path}/`,
  };
}

/** Joins lines into one HTTP body or YAML document. */
export const wire = (...lines: string[]): string => lines.join('\n');

/** The MCP protocol version that the scenario's clients speak. */
export const MCP_PROTOCOL_VERSION = '2025-11-25';

/** Splits `https://host/path` into host and path without percent-encoding placeholders. */
export function splitUrl(url: string): { host: string; path: string } {
  const m = /^https:\/\/([^/]+)(\/.*)$/.exec(url);
  if (!m) throw new Error(`unexpected url ${url}`);
  return { host: m[1], path: m[2] };
}

/** An HTTP Basic credential for a client, cut after the client id. */
export function basicAuth(clientId: string): string {
  // Base64 maps 3 bytes to 4 characters, so only whole groups encode the same with any secret.
  const id = `${clientId}:`;
  return `Basic ${btoa(id.slice(0, id.length - (id.length % 3)))}${TRUNC}`;
}

/** The start of a JWT as it appears on the wire, matching the token's raw view. */
export function onWire(token: Token): string {
  return `${encodeJwt(token).slice(0, 28)}${TRUNC}`;
}
