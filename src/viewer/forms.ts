import type { FormField } from '../core/types';
import type { PageView } from './types';
import type { PDFViewer } from './viewer';

/**
 * Fill-in controls laid over the form widgets of a page. PDFium draws the fields; the controls are transparent
 * until they are focused, so the page always shows what will be saved.
 */
export class FormLayer {
  constructor(private readonly viewer: PDFViewer) {}

  async build(v: PageView): Promise<void> {
    const { rev } = v;
    const fields = await v.page.getFormFields();
    if (v.rev !== rev) return; // changed meanwhile: a newer build is on its way
    const layer = v.formLayer;
    // the control being typed in stays as it is
    const active = layer.contains(layer.ownerDocument.activeElement) ? (layer.ownerDocument.activeElement as HTMLElement) : null;
    let keep = active && layer.contains(active) ? active : null;
    const typing = !!keep && keep.localName !== 'button';
    const key = keep?.dataset.key;
    if (!typing) keep = null;
    for (const el of [...layer.children]) if (el !== keep) el.remove();
    for (const f of fields) {
      f.widgets.forEach((w, i) => {
        const id = `${f.name}:${i}`;
        if (keep && id === key) {
          keep = null; // what follows goes after it
          return;
        }
        const el = this.control(v, f, w, i);
        if (!el) return;
        el.classList.add('xpdf-field');
        el.dataset.key = id;
        el.dataset.field = f.name;
        el.title = f.label ?? '';
        el.setAttribute('aria-label', f.label ?? f.name);
        if (f.required) el.setAttribute('aria-required', 'true');
        this.viewer._place(el, w.rect);
        layer.insertBefore(el, keep);
        if (id === key) el.focus({ preventScroll: true });
      });
    }
    keep?.remove();
  }

  private control(v: PageView, f: FormField, w: FormField['widgets'][number], i: number): HTMLElement | null {
    const d = v.el.ownerDocument;
    const set = (value: string | boolean) => void this.viewer.setFormField(f.name, value).catch((e) => this.viewer._fail(e));
    if (f.type === 'checkbox' || f.type === 'radio') {
      const b = d.createElement('button');
      b.type = 'button';
      const on = f.type === 'radio' ? !!f.exportValue && f.exportValue === w.exportValue : !!f.checked;
      b.setAttribute('role', f.type);
      b.setAttribute('aria-checked', String(on));
      b.disabled = f.readOnly;
      b.addEventListener('click', () => {
        if (f.type === 'checkbox') set(!on);
        else if (!on && w.exportValue) set(w.exportValue);
      });
      return b;
    }
    const fontSize = f.fontSize || Math.min(12, w.rect.height * 0.62);
    const style = (el: HTMLElement) => {
      el.style.fontSize = `calc(var(--xpdf-z) * ${fontSize}px)`;
      el.style.padding = '0 calc(var(--xpdf-z) * 2px)';
    };
    if (f.type === 'combobox' || f.type === 'listbox') {
      const s = d.createElement('select');
      if (f.type === 'listbox') s.size = Math.max(2, f.options?.length ?? 2);
      for (const o of f.options ?? []) s.add(new Option(o.label, o.label, false, o.selected));
      if (!f.options?.some((o) => o.selected)) s.selectedIndex = -1;
      s.disabled = f.readOnly;
      s.addEventListener('change', () => set(s.value));
      style(s);
      return s;
    }
    if (f.type !== 'text' || i > 99) return null;
    const t = d.createElement(f.multiline ? 'textarea' : 'input') as HTMLInputElement;
    if (!f.multiline) t.type = f.password ? 'password' : 'text';
    t.value = f.value;
    t.readOnly = f.readOnly;
    t.autocomplete = 'off';
    t.spellcheck = false;
    if (f.maxLength) t.maxLength = f.maxLength;
    style(t);
    if (f.multiline) t.style.paddingTop = 'calc(var(--xpdf-z) * 1.5px)';
    t.addEventListener('blur', () => {
      if (t.value !== f.value && !f.readOnly) {
        f.value = t.value;
        const { value } = t;
        // the engine may answer before the next control gets the focus, and the rebuild would take it away
        setTimeout(() => set(value));
      }
    });
    t.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        t.value = f.value;
        t.blur();
      } else if (e.key === 'Enter' && !f.multiline) t.blur();
      else return;
      e.stopPropagation();
    });
    return t;
  }
}
