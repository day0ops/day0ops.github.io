import type { CloudId, IdpId, Stack, Variant } from '../types.ts';
import { byId, h } from './dom.ts';

/**
 * Wires the IdP and model pickers rendered by the page shell.
 * @param onChange called with the picked stack whenever either picker changes.
 */
export function bindPickers(onChange: (stack: Stack) => void): void {
  const idp = byId<HTMLSelectElement>('idp-picker');
  const cloud = byId<HTMLSelectElement>('cloud-picker');
  // Option values come from IDPS and CLOUDS, so they are valid ids.
  const emit = () => onChange({ idp: idp.value as IdpId, cloud: cloud.value as CloudId });
  idp.addEventListener('change', emit);
  cloud.addEventListener('change', emit);
}

/**
 * Shows the current stack in the pickers.
 * @param stack the active stack.
 */
export function setPickers(stack: Stack): void {
  byId<HTMLSelectElement>('idp-picker').value = stack.idp;
  byId<HTMLSelectElement>('cloud-picker').value = stack.cloud;
}

/**
 * Renders one toggle button per variant; hidden when the chapter has a single variant.
 * @param el the `#variant-switch` container.
 * @param variants the chapter's variants.
 * @param onSelect called with the variant id when a button is pressed.
 */
export function renderVariantSwitch(
  el: HTMLElement,
  variants: Variant[],
  onSelect: (id: string) => void,
): void {
  el.hidden = variants.length < 2;
  const buttons = variants.map((variant) => {
    const button = h(
      'button',
      { type: 'button', 'data-variant': variant.id, 'aria-pressed': 'false' },
      variant.label,
    );
    button.addEventListener('click', () => onSelect(variant.id));
    return button;
  });
  el.replaceChildren(
    h('span', { class: 'seg-label', id: 'variant-label' }, 'Variant'),
    h('span', { class: 'seg' }, ...buttons),
  );
}

/**
 * Presses the active variant's button.
 * @param el the `#variant-switch` container.
 * @param id the active variant id.
 */
export function setVariantSwitch(el: HTMLElement, id: string): void {
  for (const button of el.querySelectorAll<HTMLButtonElement>('button[data-variant]')) {
    button.setAttribute('aria-pressed', String(button.dataset.variant === id));
  }
}
