import type { HttpMessage, Lane, Step } from '../types.ts';
import { h, setChildren } from './dom.ts';

type Part = 'request' | 'response';
type Inline = Node | string;

export interface NarrationInput {
  step: Step;
  /** 0-based. */
  index: number;
  count: number;
  lanes: Lane[];
  /** Called by the `See config` button, shown when the step has `yamlLines`. */
  onSeeConfig: () => void;
}

const PART_NAME: Record<Part, string> = { request: 'Request', response: 'Response' };

const span = (cls: string, text: string) => h('span', { class: cls }, text);

function startLine(line: string): Inline[] {
  const status = /^(HTTP\/\S+) ((\d)\d\d.*)$/.exec(line);
  if (status) return [`${status[1]} `, span(`status status-${status[3]}xx`, status[2])];
  const request = /^(\S+)( .*)$/.exec(line);
  if (request) return [span('method', request[1]), request[2]];
  return [line];
}

function bodyLine(line: string): Inline[] {
  const form = /^(&?)([A-Za-z_][\w.-]*)=(.*)$/.exec(line);
  if (form) return [span('punct', form[1]), span('key', form[2]), `=${form[3]}`];
  const out: Inline[] = [];
  let last = 0;
  for (const match of line.matchAll(/"[^"\\]+"(?=\s*:)/g)) {
    out.push(line.slice(last, match.index), span('key', match[0]));
    last = match.index + match[0].length;
  }
  out.push(line.slice(last));
  return out;
}

/** Lightly highlights an HTTP message: start line, header names, form and JSON keys. */
function highlight(message: HttpMessage): Inline[] {
  const out = startLine(message.start);
  for (const [name, value] of message.headers ?? []) {
    out.push('\n', span('header', `${name}:`), ` ${value}`);
  }
  if (message.body !== undefined) {
    out.push('\n');
    for (const line of message.body.split('\n')) out.push('\n', ...bodyLine(line));
  }
  return out;
}

/** Which way the shown message travels, as lane labels. */
function direction(step: Step, part: Part, lanes: Lane[]): string {
  const label = (id: string) => lanes.find((lane) => lane.id === id)?.label ?? id;
  if (step.from === step.to) return label(step.from);
  const forward = (part === 'request') === (step.kind !== 'response');
  return forward
    ? `${label(step.from)} → ${label(step.to)}`
    : `${label(step.to)} → ${label(step.from)}`;
}

function httpPanel(step: Step, lanes: Lane[]): HTMLElement | null {
  const messages = (['request', 'response'] as const).flatMap((part) => {
    const message = step.http?.[part];
    return message ? [{ part, message }] : [];
  });
  if (messages.length === 0) return null;

  const tag = h('span', { class: 'tabs-tag' });
  const wire = h('pre', { class: 'wire', tabindex: 0 });
  const tabs = messages.map(({ part }) =>
    messages.length === 1
      ? h('span', { class: 'tab' }, PART_NAME[part])
      : h('button', { type: 'button', class: 'tab' }, PART_NAME[part]),
  );
  const show = (index: number) => {
    const { part, message } = messages[index]!;
    tabs.forEach((tab, i) => {
      tab.classList.toggle('is-on', i === index);
      if (tab instanceof HTMLButtonElement) tab.setAttribute('aria-pressed', String(i === index));
    });
    wire.setAttribute('aria-label', `HTTP ${part}`);
    wire.replaceChildren(...highlight(message));
    tag.textContent = direction(step, part, lanes);
  };
  tabs.forEach((tab, i) => tab.addEventListener('click', () => show(i)));
  show(0);
  return h('div', { class: 'http' }, h('div', { class: 'tabs' }, ...tabs, tag), wire);
}

/**
 * Renders the narration card for one step: counter, title, narration, what the gateway does,
 * and the HTTP exchange with Request and Response tabs.
 * @param el the `#narration` container; its content is replaced.
 * @param input the step, its position, the chapter lanes and the `See config` handler.
 */
export function renderNarration(el: HTMLElement, input: NarrationInput): void {
  const { step, index, count, lanes, onSeeConfig } = input;
  let seeConfig: HTMLButtonElement | null = null;
  if (step.yamlLines) {
    seeConfig = h('button', { type: 'button', class: 'see-config' }, 'See config');
    seeConfig.addEventListener('click', onSeeConfig);
  }
  const lane = lanes.find((l) => l.id === step.from)?.label ?? step.from;

  setChildren(
    el,
    h('p', { class: 'step-count' }, `Step ${index + 1} of ${count}`),
    h('h3', { class: 'step-title' }, step.title),
    h('p', { class: 'step-text' }, step.narration),
    step.gatewayDoes
      ? h(
          'div',
          { class: 'does' },
          h('span', { class: 'does-label' }, 'agentgateway does this'),
          h('p', {}, step.gatewayDoes, seeConfig && ' ', seeConfig),
        )
      : seeConfig && h('p', { class: 'see-config-row' }, seeConfig),
    httpPanel(step, lanes) ??
      (step.kind === 'internal' &&
        h('p', { class: 'no-wire' }, `No network traffic here: ${lane} handles this step itself.`)),
  );
}
