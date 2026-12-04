import { CHAPTERS } from '../chapters/index.ts';
import { STACK_STORAGE_KEY } from '../stack.ts';
import { advance, clampView, formatLocation, keyToAction, parseLocation } from '../state.ts';
import type { KeyTarget } from '../state.ts';
import type { Action, ChapterContent, Stack, Step, Variant, ViewState } from '../types.ts';
import { bindControls, updateControls } from './controls.ts';
import { renderDiagram, revealDiagramStep, setDiagramStep } from './diagram.ts';
import { byId, h, isPlainClick, setChildren } from './dom.ts';
import { renderNarration } from './narration.ts';
import { bindPickers, renderVariantSwitch, setPickers, setVariantSwitch } from './pickers.ts';
import { renderRail, setRailActive } from './rail.ts';

const STEP_MS = 2400;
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

// What is on screen, so a render only rebuilds the parts whose data changed and focus inside
// unchanged parts survives.
const shown: {
  contents?: Map<string, ChapterContent>;
  content?: ChapterContent;
  variant?: Variant;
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

function goToChapter(slug: string): void {
  if (slug !== view.chapter) commit({ ...view, chapter: slug, variant: null, step: 0 }, 'push');
}

function goToVariant(id: string): void {
  if (id !== view.variant) commit({ ...view, variant: id, step: 0 }, 'replace');
}

function moveChapter(delta: number): void {
  const index = ORDER.indexOf(view.chapter) + delta;
  goToChapter(ORDER[Math.min(Math.max(index, 0), ORDER.length - 1)]!);
}

/** The config drawer is not built yet; `See config` calls this placeholder. */
function openConfig(): void {}

/** Renders the landing shown before the first chapter. */
function renderOverview(el: HTMLElement): void {
  const first = CHAPTERS[0];
  let start: HTMLAnchorElement | null = null;
  if (first) {
    const target = { ...view, chapter: first.slug, variant: null, step: 0 };
    start = h(
      'a',
      { class: 'btn primary', href: hrefFor(target) },
      `Start with chapter ${first.n}: ${first.title}`,
    );
    start.addEventListener('click', (e) => {
      if (!isPlainClick(e)) return;
      e.preventDefault();
      goToChapter(first.slug);
    });
  }
  setChildren(
    el,
    h('p', { class: 'kicker' }, 'Overview'),
    h('h2', {}, 'One incident, hop by hop'),
    h(
      'p',
      { class: 'overview-text' },
      "Each chapter follows one request from Joe Blogg's agent through agentgateway: who calls whom, which token travels, and what the gateway checks on the way.",
    ),
    start,
  );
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

  if (shown.step !== step) {
    renderNarration(byId('narration'), {
      step,
      index: view.step,
      count: variant.steps.length,
      lanes: content.lanes,
      onSeeConfig: openConfig,
    });
    byId('step-status').textContent =
      `Step ${view.step + 1} of ${variant.steps.length}: ${step.title}. ${step.narration}`;
  }
  if (shown.variant !== variant || shown.step !== step) {
    // A new diagram jumps to its step; within one, the view follows the step.
    revealDiagramStep(diagram, shown.variant === variant && !reducedMotion());
  }

  shown.content = content;
  shown.variant = variant;
  shown.step = step;
}

function render(): void {
  const rail = byId('rail');
  if (shown.contents !== contents) {
    renderRail(
      rail,
      CHAPTERS.map((def) => {
        const content = contents.get(def.slug)!;
        return {
          slug: def.slug,
          n: def.n,
          title: def.title,
          flow: content.flow,
          warn: content.banner !== undefined,
          href: hrefFor({ ...view, chapter: def.slug, variant: null, step: 0 }),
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
  if (isChapter) renderChapter(content, variant);
  else renderOverview(byId('overview'));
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
    default:
      return false;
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
  document.addEventListener('keydown', onKey);
  window.addEventListener('popstate', onNavigate);
  window.addEventListener('hashchange', onNavigate);
  render();
}
