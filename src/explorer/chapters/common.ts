import { encodeJwt } from '../tokens.ts';
import type { HttpMessage, Source, Token } from '../types.ts';

/** Marks a token or value cut short for display. */
export const TRUNC = '…';

/** The public host of agentgateway in the scenario. */
export const GATEWAY_HOST = 'gateway.acme.example';

/** Stands for the STS's address inside the cluster. The STS also serves the OAuth issuer. */
export const STS_HOST = 'sts.internal.acme.example';

/** Where the identity provider and the gateway's OAuth issuer send Acme Assist's codes. */
export const ASSIST_CALLBACK = 'https://assist.acme.example/callback';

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

/** The MCP protocol version the gateway hard-codes in its protected resource metadata. */
export const PRM_PROTOCOL_VERSION = '2025-06-18';

/**
 * An MCP initialize request from the named client.
 * @param client the client's name in clientInfo.
 * @param capabilities the client capabilities as JSON, none by default.
 * @returns the request body.
 */
export function initialize(client: string, capabilities = '{}'): string {
  return wire(
    '{"jsonrpc":"2.0","id":1,"method":"initialize",',
    ` "params":{"protocolVersion":"${MCP_PROTOCOL_VERSION}",`,
    `  "capabilities":${capabilities},`,
    `  "clientInfo":{"name":"${client}","version":"1.4.0"}}}`,
  );
}

/**
 * The gateway's answer to an MCP call without a bearer token.
 * @param metadataPath the path of the protected resource metadata on the gateway.
 * @returns a 401 whose challenge names that metadata.
 */
export function unauthorized(metadataPath: string): HttpMessage {
  return {
    start: 'HTTP/1.1 401 Unauthorized',
    headers: [
      ['WWW-Authenticate', `Bearer resource_metadata="https://${GATEWAY_HOST}${metadataPath}"`],
      ['Content-Type', 'application/json'],
    ],
    body: '{"error":"unauthorized","error_description":"JWT token required"}',
  };
}

/**
 * A query string as the controller writes one with Go's `url.Values.Encode`, which is how the
 * OAuth issuer of agentgateway Enterprise builds its redirects: keys sorted, `~` kept, `*` encoded
 * as `%2A` and a space as `+`. `TRUNC` stays readable.
 * @param params the parameters.
 * @returns the query, without the leading `?`.
 */
export function sortedQuery(params: Record<string, string>): string {
  const escape = (value: string) =>
    encodeURIComponent(value)
      .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
      .replaceAll('%20', '+')
      .replaceAll(encodeURIComponent(TRUNC), TRUNC);
  return Object.keys(params)
    .sort()
    .map((key) => `${key}=${escape(params[key])}`)
    .join('&');
}

/**
 * A token endpoint form body as the proxy writes one with Rust's `form_urlencoded`: one parameter
 * per line in the order given, `*` kept, `~` encoded as `%7E` and a space as `+`. `TRUNC` stays
 * readable.
 * @param params the parameters, in the order the gateway writes them.
 * @returns the body, with `&` starting every line after the first.
 */
export function formBody(params: [string, string][]): string {
  const encode = (value: string) =>
    encodeURIComponent(value)
      .replace(/[!'()~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
      .replaceAll('%20', '+')
      .replaceAll(encodeURIComponent(TRUNC), TRUNC);
  return wire(...params.map(([key, value], i) => `${i ? '&' : ''}${key}=${encode(value)}`));
}

/**
 * A token request as agentgateway sends it: the form headers, HTTP Basic client authentication
 * when the client uses it, and the form body.
 * @param endpoint the host and path of the token endpoint.
 * @param params the form parameters, in the order the gateway writes them.
 * @param basicClient the client id, when the gateway authenticates with HTTP Basic.
 * @returns the request.
 */
export function tokenRequest(
  endpoint: { host: string; path: string },
  params: [string, string][],
  basicClient?: string,
): HttpMessage {
  const headers: [string, string][] = [
    ['Host', endpoint.host],
    ['Content-Type', 'application/x-www-form-urlencoded'],
    ['Accept', 'application/json'],
  ];
  if (basicClient) headers.push(['Authorization', basicAuth(basicClient)]);
  return { start: `POST ${endpoint.path} HTTP/1.1`, headers, body: formBody(params) };
}

/** Splits `https://host/path` into host and path without percent-encoding placeholders. */
export function splitUrl(url: string): { host: string; path: string } {
  const m = /^https:\/\/([^/]+)(\/.*)$/.exec(url);
  if (!m) throw new Error(`unexpected url ${url}`);
  return { host: m[1], path: m[2] };
}

/**
 * The 1-based line range of a YAML document, for a step's `yamlLines`.
 * @param yaml the document.
 * @param first text on the first line of the range.
 * @param last text on the last line, searched from the first line on; defaults to the first line.
 * @param after text on a line at or before the range, when earlier lines match `first` too.
 * @returns the first and last line numbers.
 */
export function lineRange(
  yaml: string,
  first: string,
  last = first,
  after?: string,
): [number, number] {
  const lines = yaml.split('\n');
  const from = after === undefined ? 0 : lines.findIndex((line) => line.includes(after));
  if (from < 0) throw new Error(`no YAML line with ${after}`);
  const start = lines.findIndex((line, i) => i >= from && line.includes(first));
  const end = lines.findIndex((line, i) => i >= start && line.includes(last));
  if (start < 0 || end < 0) throw new Error(`no YAML line with ${start < 0 ? first : last}`);
  return [start + 1, end + 1];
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
