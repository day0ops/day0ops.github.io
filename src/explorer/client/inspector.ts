import { GLOSSARY } from '../glossary.ts';
import { diffClaims, encodeJwt } from '../tokens.ts';
import type { ClaimDiff } from '../tokens.ts';
import type { Claim, PolicyCard, Token } from '../types.ts';
import { h, setChildren, svg } from './dom.ts';
import type { Child } from './dom.ts';

/** What the inspector shows: a token, or the policy decision of a step. */
export type InspectTarget = { token: Token } | { policy: PolicyCard };

type View = 'decoded' | 'raw';

// Decoded or Raw is a viewer setting, so it carries across steps and tokens.
let view: View = 'decoded';

const DIFF_LABEL: Record<Exclude<ClaimDiff, 'same'>, string> = {
  new: '+ new',
  changed: 'changed',
  narrowed: 'narrowed',
};
const HINT = 'Pick a claim name for a plain-language definition.';
const RAW_CAPTION = 'Illustrative token. The signature is not real.';

function badgeParts(token: Token): HTMLElement[] {
  const parts = [
    h('span', { class: 'iss' }, token.issuerLabel),
    h('span', { class: 'typ' }, token.type),
  ];
  if (token.act) parts.push(h('span', { class: 'act' }, 'act'));
  return parts;
}

/** A token badge: the issuer on its palette colour, the spec type, and `act` when delegated. */
function badge(token: Token): HTMLElement {
  return h('span', { class: 'tok', 'data-issuer': token.issuer }, ...badgeParts(token));
}

function formatValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const flat = Array.isArray(value) && value.every((v) => typeof v !== 'object' || v === null);
  return (flat ? JSON.stringify(value) : JSON.stringify(value, null, 2)) ?? '';
}

/**
 * Soft breaks after path slashes and name colons, so URLs, SPIFFE IDs and Kubernetes subjects
 * wrap between segments. Browsers also break after a hyphen, which would split names such as
 * agent-a, so hyphenated words wrap as a whole.
 */
function breakable(text: string): Child[] {
  return text
    .split(/(?<=\/)(?=[^/])|(?<=:)(?=\w)/)
    .flatMap((piece, i) => [i > 0 && h('wbr'), ...unbroken(piece)]);
}

function unbroken(text: string): Child[] {
  return text
    .split(/(\S*-\S*)/)
    .map((part, i) => (i % 2 === 1 ? h('span', { class: 'unbroken' }, part) : part));
}

/**
 * A claim value. Each line of pretty-printed JSON is its own block with a hanging indent, so a
 * line that wraps continues under itself instead of at the left edge.
 */
function valueNodes(value: unknown): Child[] {
  const text = formatValue(value);
  if (!text.includes('\n')) return breakable(text);
  return text.split('\n').map((line) => {
    const content = line.trimStart();
    const indent = line.length - content.length;
    return h('span', { class: 'ln', style: `--indent: ${indent}ch` }, ...breakable(content));
  });
}

function part(label: string): HTMLElement {
  return h('h4', { class: 'part' }, label);
}

/**
 * Sets the table roles explicitly. A narrow inspector stacks rows with display: grid, and some
 * browsers drop the implicit table roles when display changes, which loses the name-to-value
 * pairing for assistive tech.
 */
function withTableRoles(table: HTMLTableElement): HTMLTableElement {
  table.setAttribute('role', 'table');
  const roles = [
    ['tbody', 'rowgroup'],
    ['tr', 'row'],
    ['th', 'rowheader'],
    ['td', 'cell'],
  ];
  for (const [tag, role] of roles) {
    for (const el of table.querySelectorAll(tag)) el.setAttribute('role', role);
  }
  return table;
}

/** A claims table whose name column fits words of up to `keyCh` characters. */
function table(keyCh: number, ...rows: HTMLTableRowElement[]): HTMLTableElement {
  return withTableRoles(
    h('table', { class: 'claims', style: `--key-ch: ${keyCh}` }, h('tbody', {}, ...rows)),
  );
}

/**
 * Claim rows that fill the definition footer when selected. Each key is a button, so a claim
 * can be picked by keyboard; a click anywhere on the row picks it too.
 */
function claimRows(token: Token, parent: Token | undefined, define: HTMLElement) {
  const diffs = diffClaims(parent, token);
  const withDiffs = token.claims.some((c) => (diffs.get(c.key) ?? 'same') !== 'same');
  const rows: HTMLTableRowElement[] = [];

  const select = (claim: Claim, row: HTMLTableRowElement) => {
    for (const other of rows) {
      const on = other === row;
      other.classList.toggle('is-sel', on);
      other.querySelector('button')?.setAttribute('aria-pressed', String(on));
    }
    setChildren(define, ...definition(claim, diffs.get(claim.key) ?? 'same', parent));
  };

  for (const claim of token.claims) {
    const diff = diffs.get(claim.key) ?? 'same';
    const key = h(
      'button',
      { type: 'button', class: 'claim-key', 'aria-pressed': 'false', 'aria-controls': define.id },
      claim.key,
    );
    const row = h(
      'tr',
      { class: 'is-claim', 'data-claim': claim.key },
      h('th', { scope: 'row' }, key),
      h('td', { class: 'v' }, ...valueNodes(claim.value)),
      withDiffs &&
        h(
          'td',
          { class: 'd' },
          diff !== 'same' && h('span', { class: 'diff', 'data-diff': diff }, DIFF_LABEL[diff]),
        ),
    );
    key.addEventListener('click', () => select(claim, row));
    row.addEventListener('click', (e) => {
      if (e.target instanceof Element && !e.target.closest('button')) key.click();
    });
    rows.push(row);
  }
  return rows;
}

function definition(claim: Claim, diff: ClaimDiff, parent: Token | undefined): Child[] {
  const text = GLOSSARY[claim.term ?? claim.key];
  if (text === undefined) return [HINT];
  const before = parent?.claims.find((c) => c.key === claim.key);
  return [
    h('b', {}, claim.key),
    ` · ${text}`,
    (diff === 'changed' || diff === 'narrowed') &&
      before &&
      h(
        'span',
        { class: 'define-was' },
        `In ${parent?.name}: `,
        h('span', { class: 'mono' }, ...breakable(formatValue(before.value))),
      ),
  ];
}

function decodedBody(token: Token, parent: Token | undefined): Child[] {
  if (token.claims.length === 0 && !token.header) return [];
  const define = h('p', { class: 'define', id: 'insp-define', 'aria-live': 'polite' }, HINT);
  // One name column width for the header and the claims, so their values line up. Names wrap
  // at spaces, so the column needs to fit only their longest word.
  const keyCh = Math.max(
    ...[...Object.keys(token.header ?? {}), ...token.claims.map((claim) => claim.key)].flatMap(
      (key) => key.split(' ').map((word) => word.length),
    ),
  );
  const claims = token.claims.length > 0 ? table(keyCh, ...claimRows(token, parent, define)) : null;
  if (token.format !== 'jwt') {
    return claims
      ? [part(token.format === 'x509' ? 'Certificate' : 'Details'), claims, define]
      : [];
  }
  const header = Object.entries(token.header ?? {}).map(([key, value]) =>
    h('tr', {}, h('th', { scope: 'row' }, key), h('td', { class: 'v' }, formatValue(value))),
  );
  return [
    header.length > 0 && part('Header'),
    header.length > 0 && table(keyCh, ...header),
    claims && part('Payload'),
    claims,
    claims && define,
  ];
}

function rawBody(token: Token): Child[] {
  const [header = '', payload = '', signature = ''] = encodeJwt(token).split('.');
  return [
    h(
      'pre',
      { class: 'raw' },
      h('span', { class: 'raw-h' }, header),
      '.',
      h('span', { class: 'raw-p' }, payload),
      '.',
      h('span', { class: 'raw-s' }, signature),
    ),
    h('p', { class: 'caption' }, RAW_CAPTION),
  ];
}

function tokenView(token: Token, tokens: Token[]): Child[] {
  const parent = tokens.find((t) => t.id === token.derivedFrom);
  const body = h('div', { class: 'insp-body' });
  const showBody = () =>
    setChildren(body, ...(view === 'raw' ? rawBody(token) : decodedBody(token, parent)));

  let toggle: HTMLElement | null = null;
  if (token.format === 'jwt') {
    const buttons = (['decoded', 'raw'] as const).map((mode) =>
      h(
        'button',
        { type: 'button', 'data-view': mode, 'aria-pressed': String(view === mode) },
        mode === 'raw' ? 'Raw' : 'Decoded',
      ),
    );
    for (const button of buttons) {
      button.addEventListener('click', () => {
        view = button.dataset.view === 'raw' ? 'raw' : 'decoded';
        for (const b of buttons) b.setAttribute('aria-pressed', String(b === button));
        showBody();
      });
    }
    toggle = h(
      'div',
      { class: 'seg insp-view', role: 'group', 'aria-label': 'Token view' },
      ...buttons,
    );
  } else {
    // Only a JWT has an encoded form worth showing.
    setChildren(body, ...decodedBody(token, parent));
  }
  if (toggle) showBody();

  const note =
    token.note ??
    (token.format === 'opaque'
      ? `Opaque to the client. Only ${token.issuerLabel} can read what it grants.`
      : undefined);
  return [
    h('div', { class: 'insp-head' }, h('h3', {}, token.name), toggle),
    h(
      'p',
      { class: 'derived' },
      badge(token),
      parent && h('span', {}, 'derived from'),
      parent && badge(parent),
    ),
    note && h('p', { class: 'insp-note' }, note),
    body,
  ];
}

/**
 * Root identifiers of attribute paths (`jwt` in `jwt.sub`), outside string literals, which wrap
 * as claim values do.
 */
function celParts(line: string): Child[] {
  const out: Child[] = [];
  let last = 0;
  for (const m of line.matchAll(/"(?:[^"\\]|\\.)*"|(?<![\w.])[A-Za-z_]\w*(?=\.)/g)) {
    const literal = m[0].startsWith('"');
    out.push(
      line.slice(last, m.index),
      ...(literal ? breakable(m[0]) : [h('span', { class: 'var' }, m[0])]),
    );
    last = m.index + m[0].length;
  }
  out.push(line.slice(last));
  return out;
}

function decisionIcon(decision: PolicyCard['decision']): SVGSVGElement {
  return svg(
    'svg',
    { class: 'icon', viewBox: '0 0 16 16', 'aria-hidden': 'true' },
    svg('path', { d: decision === 'allow' ? 'M3.5 8.5 6.5 11.5 12.5 4.5' : 'M4 4l8 8M12 4l-8 8' }),
  );
}

function policyView(policy: PolicyCard): Child[] {
  // One condition per line, operators leading, as the expression would be written by hand.
  const lines = policy.expression.split(/\s+(?=&&|\|\|)/);
  const expression = lines.flatMap((line, i) => [i > 0 ? '\n' : '', ...celParts(line)]);
  const bindings = policy.bindings.map(([name, value]) =>
    h('tr', {}, h('th', { scope: 'row' }, name), h('td', { class: 'v' }, ...breakable(value))),
  );
  return [
    h(
      'div',
      { class: 'insp-head' },
      h('h3', {}, 'Policy decision'),
      h(
        'span',
        { class: 'chip decision', 'data-decision': policy.decision },
        decisionIcon(policy.decision),
        policy.decision === 'allow' ? 'Allow' : 'Deny',
      ),
    ),
    part('Expression'),
    h('pre', { class: 'cel' }, ...expression),
    bindings.length > 0 && part('Bindings'),
    bindings.length > 0 &&
      withTableRoles(h('table', { class: 'claims bindings' }, h('tbody', {}, ...bindings))),
    h('p', { class: 'reason' }, policy.reason),
  ];
}

/**
 * Shows a token (name, issuer badge, lineage, Decoded or Raw claims with diff tags and
 * click-to-define) or a policy decision (expression, bindings, decision, reason).
 * @param el the `#inspector` card; hidden when there is nothing to inspect. Its `data-kind`
 *   is `policy` or the token format, for layout.
 * @param target what to show, or null.
 * @param tokens the chapter's tokens, to find the one a token was derived from.
 */
export function renderInspector(
  el: HTMLElement,
  target: InspectTarget | null,
  tokens: Token[],
): void {
  el.hidden = target === null;
  if (target === null) {
    delete el.dataset.kind;
    el.replaceChildren();
  } else if ('policy' in target) {
    el.dataset.kind = 'policy';
    setChildren(el, ...policyView(target.policy));
  } else {
    el.dataset.kind = target.token.format;
    setChildren(el, ...tokenView(target.token, tokens));
  }
}

/**
 * Renders the tokens in play as badges with their names, an arrow marking each token derived
 * from the one before it. Pressing a badge inspects that token.
 * @param el the `#tokens-in-play` container; hidden when no token is in play.
 * @param tokens the step's tokens in play, in order.
 * @param onInspect called with the token id when its badge is pressed.
 */
export function renderTokensInPlay(
  el: HTMLElement,
  tokens: Token[],
  onInspect: (id: string) => void,
): void {
  el.hidden = tokens.length === 0;
  const items = tokens.map((token, i) => {
    const button = h(
      'button',
      {
        type: 'button',
        class: 'tok',
        'data-issuer': token.issuer,
        'data-token': token.id,
        'aria-label': `${token.name}: ${[token.issuerLabel, token.type, token.act && 'act'].filter(Boolean).join(' ')}`,
      },
      ...badgeParts(token),
    );
    button.addEventListener('click', () => onInspect(token.id));
    const card = h(
      'div',
      { class: 'tokcard' },
      h('span', { class: 'tokname' }, token.name),
      button,
    );
    card.addEventListener('click', (e) => {
      if (e.target instanceof Element && !e.target.closest('button')) button.click();
    });
    const derived = i > 0 && token.derivedFrom === tokens[i - 1]?.id;
    return h(
      'li',
      {},
      derived && h('span', { class: 'lineage', 'aria-hidden': 'true' }, '→'),
      card,
    );
  });
  setChildren(
    el,
    h('span', { class: 'in-play-label', id: 'in-play-label' }, 'Tokens in play'),
    h('ol', { 'aria-labelledby': 'in-play-label' }, ...items),
  );
}

/**
 * Marks the badge of the inspected token with `aria-current`.
 * @param el the `#tokens-in-play` container.
 * @param id the inspected token id, or null when the inspector shows something else.
 */
export function setTokensFocus(el: HTMLElement, id: string | null): void {
  for (const button of el.querySelectorAll<HTMLButtonElement>('button.tok')) {
    const on = button.dataset.token === id;
    if (on) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
    button.closest('.tokcard')?.classList.toggle('is-focus', on);
  }
}
