import { CHAPTERS } from '../chapters/index.ts';
import { STACK_STORAGE_KEY } from '../stack.ts';
import { advance, clampView, formatLocation, keyToAction, parseLocation } from '../state.ts';
import type { KeyTarget } from '../state.ts';
import type { Action, ChapterContent, Stack, Step, Variant, ViewState } from '../types.ts';
import { bindControls, updateControls } from './controls.ts';
import { renderDiagram, revealDiagramStep, setDiagramStep } from './diagram.ts';
import { byId } from './dom.ts';
import {
  isDrawerOpen,
  renderDrawer,
  revealDrawerStep,
  setDrawerOpen,
  setDrawerStep,
} from './drawer.ts';
import type { DrawerYaml } from './drawer.ts';
import { renderInspector, renderTokensInPlay, setTokensFocus } from './inspector.ts';
import type { InspectTarget } from './inspector.ts';
import { renderCallouts, renderChips, renderNarration, renderSources } from './narration.ts';
import { renderOverview } from './overview.ts';
import { bindPickers, renderVariantSwitch, setPickers, setVariantSwitch } from './pickers.ts';
import { renderRail, setRailActive } from './rail.ts';

const STEP_MS = 2400;
// Space kept between a revealed step and the window's edges, in window px.
const REVEAL_MARGIN = 16;
const OVERVIEW = 'overview';
const SLUGS = CHAPTERS.map((c) => c.slug);
const ORDER = [OVERVIEW, ...SLUGS];
// Space keeps its native meaning on these; elsewhere it toggles play.
const CONTROLS = 'button, a, summary';

let view: ViewState;
let contents = new Map<string, ChapterContent>();
let playing = false;
let speed = 1;
let timer: number | undefined;
let renders = 0;
// A token picked from the tokens in play; null follows the step's own `inspect`.
let picked: string | null = null;

// What is on screen, so a render only rebuilds the parts whose data changed and focus inside
// unchanged parts survives.
const shown: {
  contents?: Map<string, ChapterContent>;
  overview?: Map<string, ChapterContent>;
  content?: ChapterContent;
  variant?: Variant;
  yaml?: DrawerYaml;
  step?: Step;
} = {};

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function buildContents(stack: Stack): Map<string, ChapterContent> {
  return new Map(CHAPTERS.map((def) => [def.slug, def.build(stack)]));
}

function currentVariant(): Variant | undefined {
  return contents.get(view.chapter)?.variants.find((v) => v.id === view.variant);
}

function settle(next: ViewState): ViewState {
  const variants = contents.get(next.chapter)?.variants ?? [];
  return clampView(
    next,
    variants.map((v) => ({ id: v.id, steps: v.steps.length })),
  );
}

function sameView(a: ViewState, b: ViewState): boolean {
  return (
    a.stack.idp === b.stack.idp &&
    a.stack.cloud === b.stack.cloud &&
    a.chapter === b.chapter &&
    a.variant === b.variant &&
    a.step === b.step
  );
}

function readStoredStack(): string | null {
  try {
    return localStorage.getItem(STACK_STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeStack(stack: Stack): void {
  try {
    localStorage.setItem(STACK_STORAGE_KEY, JSON.stringify(stack));
  } catch {
    // Storage can be blocked by privacy settings; the URL still carries the stack.
  }
}

function hrefFor(next: ViewState): string {
  const defaultVariant = contents.get(next.chapter)?.variants[0]?.id ?? null;
  const { search, hash } = formatLocation(next, defaultVariant);
  return `${location.pathname}${search}${hash}`;
}

/** Link to the start of a chapter, one of its variants or the overview, for the current stack. */
function chapterHref(slug: string, variant: string | null = null): string {
  return hrefFor({ ...view, chapter: slug, variant, step: 0 });
}

function writeLocation(mode: 'push' | 'replace'): void {
  const url = hrefFor(view);
  if (mode === 'push' && url !== `${location.pathname}${location.search}${location.hash}`) {
    history.pushState(null, '', url);
  } else {
    history.replaceState(null, '', url);
  }
}

/** Applies a new view: rebuilds content for a new stack, clamps, syncs the URL and renders. */
function commit(next: ViewState, mode: 'push' | 'replace'): void {
  const stackChanged = next.stack.idp !== view.stack.idp || next.stack.cloud !== view.stack.cloud;
  if (stackChanged) {
    contents = buildContents(next.stack);
    storeStack(next.stack);
  }
  const settled = settle(next);
  if (stackChanged || settled.chapter !== view.chapter || settled.variant !== view.variant) {
    stop();
  }
  view = settled;
  writeLocation(mode);
  render();
}

function syncControls(): void {
  updateControls(byId('controls'), {
    step: view.step,
    count: currentVariant()?.steps.length ?? 0,
    playing,
    speed,
  });
}

function stop(): void {
  if (!playing) return;
  playing = false;
  window.clearInterval(timer);
  syncControls();
}

function tick(): void {
  const count = currentVariant()?.steps.length ?? 0;
  const { view: next, done } = advance(view, count);
  if (done) {
    stop();
    return;
  }
  commit(next, 'replace');
  if (advance(view, count).done) stop();
}

function schedule(): void {
  window.clearInterval(timer);
  timer = window.setInterval(tick, STEP_MS / speed);
}

function play(): void {
  const count = currentVariant()?.steps.length ?? 0;
  if (count < 2) return;
  if (advance(view, count).done) commit({ ...view, step: 0 }, 'replace');
  playing = true;
  schedule();
  syncControls();
}

function togglePlay(): void {
  if (playing) stop();
  else play();
}

function replay(): void {
  if (view.chapter === OVERVIEW) return;
  stop();
  commit({ ...view, step: 0 }, 'replace');
  play();
}

function setSpeed(next: number): void {
  speed = next;
  if (playing) schedule();
  syncControls();
}

function goToStep(index: number): void {
  stop();
  if (index !== view.step) commit({ ...view, step: index }, 'replace');
}

function prevStep(): void {
  goToStep(Math.max(view.step - 1, 0));
}

function nextStep(): void {
  const { view: next, done } = advance(view, currentVariant()?.steps.length ?? 0);
  stop();
  if (!done) commit(next, 'replace');
}

function goToChapter(slug: string, variant: string | null = null): void {
  if (slug !== view.chapter) commit({ ...view, chapter: slug, variant, step: 0 }, 'push');
}

function goToVariant(id: string): void {
  if (id !== view.variant) commit({ ...view, variant: id, step: 0 }, 'replace');
}

function moveChapter(delta: number): void {
  const index = ORDER.indexOf(view.chapter) + delta;
  goToChapter(ORDER[Math.min(Math.max(index, 0), ORDER.length - 1)]!);
}

function toggleDrawer(): void {
  const drawer = byId('yaml-drawer');
  setDrawerOpen(drawer, !isDrawerOpen(drawer), { reveal: true });
}

/** `See config`: opens the drawer on the step's lines and moves focus there. */
function openConfig(): void {
  setDrawerOpen(byId('yaml-drawer'), true, { reveal: true, focus: true });
}

function isPresenting(): boolean {
  return document.documentElement.dataset.present === 'true';
}

function setPresenting(on: boolean): void {
  if (on) document.documentElement.dataset.present = 'true';
  else delete document.documentElement.dataset.present;
  byId('present-btn').setAttribute('aria-pressed', String(on));
}

function openHelp(): void {
  const dialog = byId<HTMLDialogElement>('shortcuts');
  if (!dialog.open) dialog.showModal();
}

function bindHelp(): void {
  const dialog = byId<HTMLDialogElement>('shortcuts');
  // The dialog has no padding of its own, so a click on the dialog itself is on the backdrop.
  dialog.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (target === dialog || target?.closest('[data-close]')) dialog.close();
  });
}

function inspectTarget(content: ChapterContent, step: Step): InspectTarget | null {
  const id = picked ?? (step.inspect && 'token' in step.inspect ? step.inspect.token : null);
  if (id === null) return step.inspect && 'policy' in step.inspect ? step.inspect : null;
  const token = content.tokens.find((t) => t.id === id);
  return token ? { token } : null;
}

function inspectedToken(target: InspectTarget | null) {
  return target && 'token' in target ? target.token : null;
}

function renderInspection(content: ChapterContent, step: Step): void {
  const target = inspectTarget(content, step);
  renderInspector(byId('inspector'), target, content.tokens);
  setTokensFocus(byId('tokens-in-play'), inspectedToken(target)?.id ?? null);
}

/**
 * A badge press inspects its token. Pressing the picked badge again goes back to what the step
 * inspects, so the step's own token is never held as a pick.
 */
function pickToken(id: string): void {
  const content = contents.get(view.chapter);
  const step = currentVariant()?.steps[view.step];
  if (!content || !step) return;
  const before = inspectedToken(inspectTarget(content, step));
  const own = step.inspect && 'token' in step.inspect ? step.inspect.token : null;
  picked = picked === id || id === own ? null : id;
  // Re-rendering the same token would only clear its selected claim.
  if (inspectedToken(inspectTarget(content, step)) !== before) renderInspection(content, step);
  revealInspector();
}

const twoColumns = () =>
  getComputedStyle(byId('chapter-view')).getPropertyValue('--ex-columns').trim() === '2';

const detailColumn = () => byId('narration').parentElement!;

/** In two columns, scrolls the right column to the inspector unless its top is already in view. */
function revealInspector(): void {
  const inspector = byId('inspector');
  if (!twoColumns() || inspector.hidden) return;
  const column = detailColumn();
  const box = column.getBoundingClientRect();
  const top = inspector.getBoundingClientRect().top;
  // In view when its top edge and heading show.
  const bottom = Math.min(box.bottom, innerHeight) - 3 * REVEAL_MARGIN;
  if (top >= box.top && top <= bottom) return;
  // The sticky column is the inspector's offsetParent. Unlike a rect, offsetTop is in the
  // column's scroll pixels, which presentation zoom does not scale.
  column.scrollTo({
    top: inspector.offsetTop - REVEAL_MARGIN,
    behavior: reducedMotion() ? 'instant' : 'smooth',
  });
}

/**
 * In two columns, scrolls the page so the active row and the controls sit below the sticky
 * TopBar, and starts the step's narration and inspector at their top. The right column stays
 * in view on its own. Stepping from the config drawer instead keeps the page on the drawer and,
 * in any layout, brings the step's highlighted lines into view.
 * @param smooth animate the page scroll.
 */
function revealStep(smooth: boolean): void {
  const columns = twoColumns();
  if (columns) detailColumn().scrollTop = 0;
  const drawer = byId('yaml-drawer');
  if (drawer.contains(document.activeElement)) {
    revealDrawerStep(drawer);
    return;
  }
  if (!columns) return;
  const row = byId('diagram').querySelector('g.row.is-active');
  if (!row) return;
  // Presentation zoom would scale the sticky top, but presentation mode sets it to 0.
  const sticky = getComputedStyle(byId('chapter-view')).getPropertyValue('--ex-sticky-top');
  const top = parseFloat(sticky) + REVEAL_MARGIN;
  const bottom = innerHeight - REVEAL_MARGIN;
  const rowTop = row.getBoundingClientRect().top;
  let dy = Math.max(0, byId('controls').getBoundingClientRect().bottom - bottom);
  if (rowTop - dy < top) dy = rowTop - top;
  if (dy !== 0) window.scrollBy({ top: dy, behavior: smooth ? 'smooth' : 'instant' });
}

function renderChapter(content: ChapterContent, variant: Variant): void {
  const def = CHAPTERS.find((c) => c.slug === view.chapter)!;
  const step = variant.steps[view.step]!;

  byId('chapter-kicker').textContent = `Chapter ${def.n} · ${def.title}`;
  byId('chapter-title').textContent = content.flow;
  byId('chapter-when').textContent = content.whenToUse;
  const banner = byId('banner');
  banner.hidden = !content.banner;
  byId('banner-text').textContent = content.banner ?? '';
  if (shown.content !== content) {
    renderChips(byId('chapter-chips'), content.status);
    renderCallouts(byId('callouts'), content.callouts);
    renderSources(byId('sources'), content.sources);
  }

  const variantSwitch = byId('variant-switch');
  if (shown.content !== content) renderVariantSwitch(variantSwitch, content.variants, goToVariant);
  setVariantSwitch(variantSwitch, variant.id);

  const diagram = byId('diagram');
  if (shown.variant !== variant) {
    renderDiagram(
      diagram,
      content.lanes,
      variant.steps,
      `Sequence diagram: ${content.flow}`,
      goToStep,
    );
  }
  setDiagramStep(diagram, view.step);

  const drawer = byId('yaml-drawer');
  const yaml = variant.yaml ?? content.yaml;
  if (shown.yaml !== yaml) renderDrawer(drawer, yaml, toggleDrawer);
  if (shown.yaml !== yaml || shown.step !== step) setDrawerStep(drawer, step.yamlLines, view.step);

  if (shown.step !== step) {
    renderNarration(byId('narration'), {
      step,
      index: view.step,
      count: variant.steps.length,
      lanes: content.lanes,
      onSeeConfig: openConfig,
    });
    picked = null;
    renderTokensInPlay(
      byId('tokens-in-play'),
      step.inPlay.flatMap((id) => content.tokens.filter((t) => t.id === id)),
      pickToken,
    );
    renderInspection(content, step);
    byId('step-status').textContent =
      `Step ${view.step + 1} of ${variant.steps.length}: ${step.title}. ${step.narration}`;
  }
  if (shown.variant !== variant || shown.step !== step) {
    // A new diagram jumps to its step; within one, the view follows the step.
    const within = shown.variant === variant;
    revealDiagramStep(diagram, within && !reducedMotion());
    if (within) revealStep(!reducedMotion());
  }

  shown.content = content;
  shown.variant = variant;
  shown.yaml = yaml;
  shown.step = step;
}

function render(): void {
  const rail = byId('rail');
  if (shown.contents !== contents) {
    renderRail(
      rail,
      { slug: OVERVIEW, href: chapterHref(OVERVIEW) },
      CHAPTERS.map((def) => {
        const content = contents.get(def.slug)!;
        return {
          slug: def.slug,
          n: def.n,
          title: def.title,
          flow: content.flow,
          warn: content.banner !== undefined,
          href: chapterHref(def.slug),
        };
      }),
      goToChapter,
    );
    shown.contents = contents;
  }
  setRailActive(rail, view.chapter);
  setPickers(view.stack);

  const content = contents.get(view.chapter);
  const variant = currentVariant();
  const isChapter = content !== undefined && variant !== undefined;
  byId('overview').hidden = isChapter;
  byId('chapter-view').hidden = !isChapter;
  byId('sources').hidden = !isChapter;
  if (isChapter) {
    renderChapter(content, variant);
  } else if (shown.overview !== contents) {
    // Its links carry the stack, so it is rebuilt only when the stack changes.
    renderOverview(
      byId('overview'),
      view.stack,
      CHAPTERS.map((def) => ({
        slug: def.slug,
        n: def.n,
        title: def.title,
        href: chapterHref(def.slug),
        variants: contents.get(def.slug)!.variants.map((v) => ({
          id: v.id,
          href: chapterHref(def.slug, v.id),
        })),
      })),
      goToChapter,
    );
    shown.overview = contents;
  }
  syncControls();

  const root = byId('explorer');
  root.dataset.chapter = view.chapter;
  root.dataset.variant = view.variant ?? '';
  root.dataset.step = String(view.step + 1);
  root.dataset.render = String(++renders);
}

/** Back, Forward and hand-edited hashes. */
function onNavigate(): void {
  // Older history entries carry the stack that was current when they were created; the
  // pickers own the stack, so navigation only moves between chapters and steps.
  const parsed = parseLocation(location.search, location.hash, null, SLUGS);
  const next = settle({ ...parsed, stack: view.stack });
  if (sameView(next, view)) {
    writeLocation('replace');
    return;
  }
  stop();
  commit(next, 'replace');
}

function perform(action: Action, target: Element | null): boolean {
  const inChapter = view.chapter !== OVERVIEW;
  switch (action) {
    case 'next':
      if (inChapter) nextStep();
      return inChapter;
    case 'prev':
      if (inChapter) prevStep();
      return inChapter;
    case 'toggle-play':
      if (!inChapter || target?.closest(CONTROLS)) return false;
      togglePlay();
      return true;
    case 'replay':
      replay();
      return inChapter;
    case 'next-chapter':
      moveChapter(1);
      return true;
    case 'prev-chapter':
      moveChapter(-1);
      return true;
    case 'toggle-drawer':
      if (inChapter) toggleDrawer();
      return inChapter;
    case 'toggle-present':
      setPresenting(!isPresenting());
      return true;
    case 'exit':
      if (!isPresenting()) return false;
      setPresenting(false);
      return true;
    case 'help':
      openHelp();
      return true;
  }
}

function keyTarget(target: Element | null): KeyTarget {
  if (target?.closest('select, input, textarea')) return 'field';
  if (!target) return 'page';
  const { overflowX } = getComputedStyle(target);
  const scrolls = overflowX === 'auto' || overflowX === 'scroll';
  return scrolls && target.scrollWidth > target.clientWidth ? 'sideways-scroll' : 'page';
}

function onKey(e: KeyboardEvent): void {
  // The open dialog owns the keyboard; it closes itself on Escape.
  if (byId<HTMLDialogElement>('shortcuts').open) return;
  const target = e.target instanceof Element ? e.target : null;
  const action = keyToAction(
    e.key,
    { ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey },
    keyTarget(target),
  );
  if (action !== null && perform(action, target)) e.preventDefault();
}

/** Starts the explorer: resolves the view from the URL and storage, wires input and renders. */
export function start(): void {
  const initial = parseLocation(location.search, location.hash, readStoredStack(), SLUGS);
  contents = buildContents(initial.stack);
  view = settle(initial);
  storeStack(view.stack);
  writeLocation('replace');

  bindPickers((stack) => commit({ ...view, stack }, 'replace'));
  bindControls(byId('controls'), {
    replay,
    prev: prevStep,
    togglePlay,
    next: nextStep,
    setSpeed,
  });
  byId('present-btn').addEventListener('click', () => setPresenting(!isPresenting()));
  bindHelp();
  document.addEventListener('keydown', onKey);
  window.addEventListener('popstate', onNavigate);
  window.addEventListener('hashchange', onNavigate);
  render();
}
