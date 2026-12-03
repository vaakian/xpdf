import { createElement, type IconNode } from 'lucide';

type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** Create an element. `on*` props are listeners, `class`, `data-*` and `aria-*` are attributes, the rest are properties. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style') el.style.cssText = String(v);
    else if (k === 'class' || k === 'for' || k === 'role' || k.includes('-')) el.setAttribute(k, v === true ? '' : String(v));
    else (el as unknown as Props)[k] = v;
  }
  el.append(...children.filter((c): c is Node | string => !!c || c === ''));
  return el;
}

export const icon = (node: IconNode, size = 18): SVGElement => createElement(node, { width: size, height: size, 'stroke-width': 1.75, 'aria-hidden': 'true' });

export const isMac = /Mac|iP(hone|ad|od)/.test(navigator.platform);
/** `mod+shift+k` → `⇧⌘K` or `Ctrl+Shift+K`. */
export function keys(combo: string): string {
  const parts = combo.split('+');
  const key = parts.pop()!;
  const name = key.length === 1 ? key.toUpperCase() : key;
  if (isMac) return (parts.includes('shift') ? '⇧' : '') + (parts.includes('mod') ? '⌘' : '') + name;
  return [parts.includes('mod') && 'Ctrl', parts.includes('shift') && 'Shift', name].filter(Boolean).join('+');
}

export interface ButtonOptions {
  icon?: IconNode;
  label: string;
  /** Show the label next to the icon instead of as a tooltip. */
  text?: boolean;
  key?: string;
  class?: string;
  onclick?: (e: MouseEvent) => void;
  [k: string]: unknown;
}

export function button({ icon: node, label, text, key, class: cls = '', ...rest }: ButtonOptions): HTMLButtonElement {
  return h(
    'button',
    { type: 'button', class: `btn ${cls}`, 'aria-label': label, 'data-tip': text ? undefined : label, 'data-key': key && !text ? keys(key) : undefined, ...rest },
    node && icon(node),
    text && h('span', {}, label),
  );
}

// ---------------------------------------------------------------- popovers

let closePopover: (() => void) | null = null;
export const dismissPopover = () => closePopover?.();

/** Show `content` next to `anchor` until something else is clicked. */
export function popover(anchor: HTMLElement, content: HTMLElement, { align = 'start', onclose }: { align?: 'start' | 'end' | 'center'; onclose?: () => void } = {}): () => void {
  const same = anchor.getAttribute('aria-expanded') === 'true';
  closePopover?.();
  if (same) return () => {};
  content.classList.add('popover');
  document.body.append(content);
  const a = anchor.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: ht } = content;
  const x = align === 'start' ? a.left : align === 'end' ? a.right - w : a.left + a.width / 2 - w / 2;
  const below = a.bottom + 6 + ht < innerHeight;
  content.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, x))}px`;
  content.style.top = `${below ? a.bottom + 6 : Math.max(8, a.top - ht - 8)}px`;
  content.dataset.side = below ? 'bottom' : 'top';
  anchor.setAttribute('aria-expanded', 'true');
  const onDown = (e: Event) => {
    const t = e.target as Node;
    if (!content.contains(t) && !anchor.contains(t)) close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    close();
    anchor.focus();
  };
  const close = () => {
    if (closePopover !== close) return;
    closePopover = null;
    content.remove();
    anchor.setAttribute('aria-expanded', 'false');
    removeEventListener('pointerdown', onDown, true);
    removeEventListener('keydown', onKey, true);
    onclose?.();
  };
  closePopover = close;
  addEventListener('pointerdown', onDown, true);
  addEventListener('keydown', onKey, true);
  return close;
}

export interface MenuItem {
  label: string;
  hint?: string;
  icon?: IconNode;
  key?: string;
  checked?: boolean;
  danger?: boolean;
  run: () => void;
}

export function menu(anchor: HTMLElement, items: (MenuItem | string)[], align: 'start' | 'end' | 'center' = 'start'): void {
  const list = h('div', { class: 'menu', role: 'menu' });
  let close = () => {};
  for (const it of items) {
    if (typeof it === 'string') {
      list.append(it ? h('div', { class: 'menu-title' }, it) : h('hr'));
      continue;
    }
    list.append(
      h(
        'button',
        {
          type: 'button',
          role: it.checked === undefined ? 'menuitem' : 'menuitemradio',
          'aria-checked': it.checked === undefined ? undefined : String(it.checked),
          class: it.danger ? 'danger' : '',
          onclick: () => {
            close();
            it.run();
          },
        },
        it.icon && icon(it.icon, 16),
        h('span', {}, it.label, it.hint && h('small', {}, it.hint)),
        it.key && h('kbd', {}, keys(it.key)),
      ),
    );
  }
  list.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...list.querySelectorAll('button')];
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length].focus();
  });
  close = popover(anchor, list, { align });
  list.querySelector('button')?.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- toasts

const toasts = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
document.body.append(toasts);

export function toast(text: string, options: { action?: string; run?: () => void; error?: boolean } = {}): void {
  while (toasts.children.length > 1) toasts.firstChild!.remove();
  const el = h('div', { class: `toast${options.error ? ' error' : ''}` }, h('span', {}, text));
  const close = () => el.remove();
  if (options.action) {
    el.append(
      h('button', {
        type: 'button',
        onclick: () => {
          close();
          options.run!();
        },
      }, options.action),
    );
  }
  toasts.append(el);
  setTimeout(close, options.error ? 7000 : options.action ? 6000 : 2600);
}

export const fail = (error: unknown): void => {
  console.warn(error);
  toast(error instanceof Error ? error.message : String(error), { error: true });
};

// ---------------------------------------------------------------- dialogs

export interface DialogOptions<T> {
  title: string;
  intro?: string;
  body: Child[];
  submit?: string;
  wide?: boolean;
  /** Called on submit. Return the result, or undefined to keep the dialog open. */
  result: (form: HTMLFormElement) => T | undefined | Promise<T | undefined>;
  extra?: Child;
}

/** Modal dialog with a form. Resolves to its result, or null when dismissed. */
export function dialog<T>(o: DialogOptions<T>): Promise<T | null> {
  dismissPopover();
  return new Promise((resolve) => {
    let value: T | null = null;
    const error = h('p', { class: 'form-error', role: 'alert' });
    const form = h(
      'form',
      {
        method: 'dialog',
        onsubmit: async (e: SubmitEvent) => {
          e.preventDefault();
          error.textContent = '';
          try {
            const r = await o.result(form);
            if (r === undefined) return;
            value = r;
            dlg.close();
          } catch (err) {
            error.textContent = err instanceof Error ? err.message : String(err);
          }
        },
      },
      h('h2', {}, o.title),
      o.intro && h('p', { class: 'intro' }, o.intro),
      ...o.body,
      error,
      h(
        'footer',
        {},
        o.extra,
        h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, o.submit ? 'Cancel' : 'Close'),
        o.submit && h('button', { type: 'submit', class: 'btn primary' }, o.submit),
      ),
    );
    const dlg = h('dialog', { class: o.wide ? 'wide' : '' }, form);
    // the dialog element itself is only hit when the backdrop is clicked
    dlg.addEventListener('pointerdown', (e) => e.target === dlg && dlg.close());
    dlg.addEventListener('keydown', (e) => e.stopPropagation());
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(value);
    });
    document.body.append(dlg);
    dlg.showModal();
    dlg.querySelector<HTMLElement>('[autofocus]')?.focus();
  });
}

export function field(label: string, props: Props = {}): HTMLLabelElement {
  const { options, hint, ...rest } = props as { options?: string[]; hint?: string };
  const control = options ? h('select', rest, ...options.map((o) => h('option', { value: o }, o))) : h('input', { type: 'text', spellcheck: false, autocomplete: 'off', ...rest });
  return h('label', { class: 'field' }, h('span', {}, label), control, hint && h('small', {}, hint));
}

export const check = (label: string, name: string, checked = false): HTMLLabelElement => h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked }), h('span', {}, label));

// ---------------------------------------------------------------- files

export function pickFile(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, multiple });
    input.addEventListener('change', () => resolve([...(input.files ?? [])]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

export function download(data: Uint8Array | string | Blob, name: string, type = 'application/pdf'): void {
  const a = h('a', { href: URL.createObjectURL(data instanceof Blob ? data : new Blob([data as BlobPart], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** PNG or JPEG bytes of any image file the browser can read, with its size in pixels. */
export async function readImage(file: Blob): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const bmp = await createImageBitmap(file);
  const { width, height } = bmp;
  let blob = file;
  if (!/png|jpe?g/.test(file.type)) {
    const c = h('canvas', { width, height });
    c.getContext('2d')!.drawImage(bmp, 0, 0);
    blob = (await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png')))!;
  }
  bmp.close();
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
}
