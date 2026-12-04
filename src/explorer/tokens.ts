import type { Token } from './types.ts';

export type ClaimDiff = 'new' | 'changed' | 'narrowed' | 'same';

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every(
    (k) =>
      Object.hasOwn(b, k) &&
      deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  );
}

function scopeSet(value: unknown): Set<string> | undefined {
  if (typeof value === 'string') return new Set(value.split(/\s+/).filter(Boolean));
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
    return new Set(value as string[]);
  }
  return undefined;
}

function isNarrowed(key: string, parent: unknown, child: unknown): boolean {
  if (key === 'scope' || key === 'scp') {
    const p = scopeSet(parent);
    const c = scopeSet(child);
    return !!p && !!c && c.size < p.size && [...c].every((s) => p.has(s));
  }
  if (key === 'exp') {
    return typeof parent === 'number' && typeof child === 'number' && child < parent;
  }
  return false;
}

/**
 * Compares a token's claims with those of the token it was derived from.
 * @param parent The source token, or undefined when there is none.
 * @param child The derived token.
 * @returns One entry per child claim key: new, changed, narrowed or same.
 */
export function diffClaims(parent: Token | undefined, child: Token): Map<string, ClaimDiff> {
  const result = new Map<string, ClaimDiff>();
  const parentClaims = new Map(parent?.claims.map((c) => [c.key, c.value]));
  for (const claim of child.claims) {
    if (!parent) {
      result.set(claim.key, 'same');
    } else if (!parentClaims.has(claim.key)) {
      result.set(claim.key, 'new');
    } else {
      const before = parentClaims.get(claim.key);
      if (deepEqual(before, claim.value)) result.set(claim.key, 'same');
      else if (isNarrowed(claim.key, before, claim.value)) result.set(claim.key, 'narrowed');
      else result.set(claim.key, 'changed');
    }
  }
  return result;
}

function base64url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/**
 * Encodes a token as an illustrative JWT. The signature segment is a fixed placeholder.
 * @param token A token with format `jwt`.
 * @returns `header.payload.signature`, each base64url encoded.
 * @throws If the token is not a JWT.
 */
export function encodeJwt(token: Token): string {
  if (token.format !== 'jwt') {
    throw new Error(`Cannot encode ${token.id} as a JWT: format is ${token.format}`);
  }
  const header = token.header ?? { alg: 'RS256', typ: 'JWT' };
  const payload = Object.fromEntries(token.claims.map((c) => [c.key, c.value]));
  return [
    base64url(JSON.stringify(header)),
    base64url(JSON.stringify(payload)),
    base64url('illustrative-signature'),
  ].join('.');
}
