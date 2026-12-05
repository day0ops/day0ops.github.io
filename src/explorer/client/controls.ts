export interface ControlHandlers {
  replay(): void;
  prev(): void;
  togglePlay(): void;
  next(): void;
  setSpeed(speed: number): void;
}

export interface ControlState {
  /** 0-based. */
  step: number;
  count: number;
  playing: boolean;
  speed: number;
}

/**
 * Wires the step controls rendered by the page shell.
 * @param el the `#controls` container.
 * @param handlers actions for the buttons.
 */
export function bindControls(el: HTMLElement, handlers: ControlHandlers): void {
  el.addEventListener('click', (e) => {
    const button = e.target instanceof Element ? e.target.closest('button') : null;
    if (!button || button.getAttribute('aria-disabled') === 'true') return;
    const { action, speed } = button.dataset;
    if (speed !== undefined) handlers.setSpeed(Number(speed));
    else if (action === 'replay') handlers.replay();
    else if (action === 'prev') handlers.prev();
    else if (action === 'play') handlers.togglePlay();
    else if (action === 'next') handlers.next();
  });
}

/**
 * Reflects the player state in the controls and the progress bar.
 * @param el the `#controls` container.
 * @param state the current step, step count, play state and speed.
 */
export function updateControls(el: HTMLElement, state: ControlState): void {
  const { step, count, playing, speed } = state;
  const query = <T extends HTMLElement>(selector: string) => el.querySelector<T>(selector);

  query('[data-action="prev"]')?.setAttribute('aria-disabled', String(step <= 0));
  query('[data-action="next"]')?.setAttribute('aria-disabled', String(step >= count - 1));

  const play = query('[data-action="play"]');
  if (play) {
    play.dataset.playing = String(playing);
    const label = play.querySelector('.play-label');
    if (label) label.textContent = playing ? 'Pause' : 'Play';
  }

  const counter = query('.count');
  if (counter) counter.textContent = `${count === 0 ? 0 : step + 1} / ${count}`;

  const bar = query<HTMLElement>('.progress-fill');
  if (bar) bar.style.width = count === 0 ? '0%' : `${((step + 1) / count) * 100}%`;

  for (const button of el.querySelectorAll<HTMLButtonElement>('button[data-speed]')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.speed) === speed));
  }
}
