import { ALL_STACKS, DEFAULT_STACK } from './stack.ts';
import type { Action, CloudId, IdpId, Stack, ViewState } from './types.ts';

const IDP_IDS = new Set<string>(ALL_STACKS.map((s) => s.idp));
const CLOUD_IDS = new Set<string>(ALL_STACKS.map((s) => s.cloud));

function readStored(stored: unknown): Record<string, unknown> {
  let value = stored;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function pickId<T extends string>(valid: Set<string>, ...candidates: unknown[]): T | undefined {
  return candidates.find((c): c is T => typeof c === 'string' && valid.has(c));
}

/**
 * Resolves the initial view from the URL and persisted stack.
 * @param search location.search; `idp` and `cloud` win over `stored`.
 * @param hash location.hash: `#slug/step` or `#slug/variant/step`, step 1-based.
 * @param stored raw localStorage value (JSON string or object), parsed leniently.
 * @param slugs valid chapter slugs; anything else resolves to the overview.
 * @returns the view, with 0-based step.
 */
export function parseLocation(
  search: string,
  hash: string,
  stored: unknown,
  slugs: string[],
): ViewState {
  const query = new URLSearchParams(search);
  const saved = readStored(stored);
  const stack: Stack = {
    idp: pickId<IdpId>(IDP_IDS, query.get('idp'), saved.idp) ?? DEFAULT_STACK.idp,
    cloud: pickId<CloudId>(CLOUD_IDS, query.get('cloud'), saved.cloud) ?? DEFAULT_STACK.cloud,
  };

  const parts = hash.replace(/^#/, '').split('/');
  const chapter = parts[0] ?? '';
  if (!slugs.includes(chapter)) return { stack, chapter: 'overview', variant: null, step: 0 };

  const variant = parts.length >= 3 ? parts[1] || null : null;
  const n = Number.parseInt(parts[parts.length - 1] ?? '', 10);
  const step = parts.length >= 2 && Number.isFinite(n) && n >= 1 ? n - 1 : 0;
  return { stack, chapter, variant, step };
}

/**
 * Serialises a view to URL parts.
 * @param view the current view (0-based step).
 * @param defaultVariant the chapter's first variant id; omitted from the hash.
 * @returns `search` (`?idp=..&cloud=..`) and `hash` ('' for the overview).
 */
export function formatLocation(
  view: ViewState,
  defaultVariant: string | null,
): { search: string; hash: string } {
  const search = `?idp=${view.stack.idp}&cloud=${view.stack.cloud}`;
  if (view.chapter === 'overview') return { search, hash: '' };
  const n = view.step + 1;
  const hash =
    view.variant === null || view.variant === defaultVariant
      ? `#${view.chapter}/${n}`
      : `#${view.chapter}/${view.variant}/${n}`;
  return { search, hash };
}

/**
 * Forces a view into the bounds of the chapter's variants.
 * @param view the view to fix.
 * @param variants available variants with their step counts (empty for the overview).
 * @returns a view with a valid variant (first if unknown) and step in range.
 */
export function clampView(view: ViewState, variants: { id: string; steps: number }[]): ViewState {
  const first = variants[0];
  if (!first) return { ...view, variant: null, step: 0 };
  const current = variants.find((v) => v.id === view.variant) ?? first;
  const step = Math.min(Math.max(view.step, 0), Math.max(current.steps - 1, 0));
  return { ...view, variant: current.id, step };
}

/**
 * Moves one step forward.
 * @param view the current view.
 * @param stepCount number of steps in the current variant.
 * @returns the next view, and `done` (view unchanged) when already on the last step.
 */
export function advance(view: ViewState, stepCount: number): { view: ViewState; done: boolean } {
  if (view.step >= stepCount - 1) return { view, done: true };
  return { view: { ...view, step: view.step + 1 }, done: false };
}

const KEY_ACTIONS: Record<string, Action> = {
  ArrowRight: 'next',
  ArrowLeft: 'prev',
  ' ': 'toggle-play',
  r: 'replay',
  R: 'replay',
  ']': 'next-chapter',
  '[': 'prev-chapter',
  c: 'toggle-drawer',
  C: 'toggle-drawer',
  p: 'toggle-present',
  P: 'toggle-present',
  Escape: 'exit',
  '?': 'help',
};

/**
 * Where a key press lands: the page, an editable field, or a focused panel that scrolls sideways.
 */
export type KeyTarget = 'page' | 'field' | 'sideways-scroll';

/**
 * Maps a key press to an explorer action.
 * @param key KeyboardEvent.key.
 * @param mods held modifier keys; any of them disables the shortcut.
 * @param target where focus is; a field keeps every key, a sideways scroller its arrow keys.
 * @returns the action, or null when the key is unmapped, modified or belongs to the target.
 */
export function keyToAction(
  key: string,
  mods: { ctrl: boolean; meta: boolean; alt: boolean },
  target: KeyTarget,
): Action | null {
  if (target === 'field' || mods.ctrl || mods.meta || mods.alt) return null;
  if (target === 'sideways-scroll' && (key === 'ArrowLeft' || key === 'ArrowRight')) return null;
  return Object.hasOwn(KEY_ACTIONS, key) ? KEY_ACTIONS[key]! : null;
}
