import { matchingStandardFont } from '../core/fonts';
import type { Annotation, Rect } from '../core/types';
import type { PageView } from './types';
import type { PDFViewer } from './viewer';

export interface ViewerLabels {
  comment: string;
  reply: string;
  done: string;
  delete: string;
  close: string;
  text: string;
  page: string;
}

export const DEFAULT_LABELS: ViewerLabels = {
  comment: 'Add a comment…',
  reply: 'Reply…',
  done: 'Done',
  delete: 'Delete',
  close: 'Close',
  text: 'Type…',
  page: 'Page',
};

const CSS_FONTS = { Helvetica: 'Helvetica, Arial, "Liberation Sans", sans-serif', Times: '"Times New Roman", Times, "Liberation Serif", serif', Courier: '"Courier New", Courier, monospace' };

/** CSS font closest to a PDF font name. */
export function cssFont(fontName = 'Helvetica'): { fontFamily: string; fontWeight: string; fontStyle: string } {
  const std = matchingStandardFont(fontName);
  return {
    fontFamily: CSS_FONTS[std.split('-')[0] as keyof typeof CSS_FONTS],
    fontWeight: /Bold/.test(std) ? '700' : '400',
    fontStyle: /Italic|Oblique/.test(std) ? 'italic' : 'normal',
  };
}

export interface InlineTextOptions {
  value: string;
  fontSize: number;
  color?: string;
  fontName?: string;
  background?: string;
  /** One line that grows to the right, or a box that grows down. */
  multiline: boolean;
  align?: 'left' | 'center' | 'right';
  /** Keep the width of `rect` instead of growing with the text. */
  fixedWidth?: boolean;
  /** Put the caret at the end instead of selecting everything. */
  keepCaret?: boolean;
}

/**
 * Text editor placed right on the page, set in the size and colour of the final text.
 * Resolves to the text and the size it took up (points), or null when cancelled with Escape.
 */
export function editInline(viewer: PDFViewer, v: PageView, rect: Rect, o: InlineTextOptions): Promise<{ text: string; width: number; height: number } | null> {
  const z = viewer.zoom;
  const d = viewer.container.ownerDocument;
  const t = d.createElement('textarea');
  t.className = 'xpdf-inline';
  t.value = o.value;
  t.rows = 1;
  t.spellcheck = false;
  t.placeholder = o.value ? '' : viewer.labels.text;
  t.setAttribute('aria-label', viewer.labels.text);
  t.wrap = o.fixedWidth ? 'soft' : 'off';
  Object.assign(t.style, cssFont(o.fontName), {
    left: `${rect.x * z}px`,
    top: `${rect.y * z}px`,
    fontSize: `${o.fontSize * z}px`,
    lineHeight: o.multiline ? '1.2' : `${rect.height * z}px`,
    color: o.color ?? '#000',
    background: o.background ?? 'transparent',
    textAlign: o.align ?? 'left',
  });
  if (o.fixedWidth) t.style.width = `${rect.width * z}px`;
  const fit = () => {
    if (!o.fixedWidth) {
      t.style.width = '0';
      t.style.width = `${Math.max(rect.width * z, t.scrollWidth + o.fontSize * z * 0.4, t.value ? 0 : o.fontSize * z * 4)}px`;
    }
    t.style.height = '0';
    t.style.height = `${Math.max(rect.height * z, t.scrollHeight)}px`;
  };
  v.uiLayer.appendChild(t);
  fit();
  t.addEventListener('input', fit);
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      const size = { width: t.offsetWidth / z, height: t.offsetHeight / z };
      t.remove();
      viewer._editing = null;
      resolve(ok ? { text: t.value.replace(/\r\n?/g, '\n'), ...size } : null);
    };
    viewer._editing = () => finish(true);
    t.addEventListener('blur', () => finish(true));
    t.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') finish(false);
      else if (e.key === 'Enter' && (!o.multiline || e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        finish(true);
      } else return;
      viewer.container.focus({ preventScroll: true });
    });
    t.focus({ preventScroll: true });
    if (o.value && !o.keepCaret) t.select();
    else t.setSelectionRange(o.value.length, o.value.length);
  });
}

export function formatDate(pdfDate: string | undefined): string {
  const m = /^D:(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(Z|[+-]\d\d)?/.exec(pdfDate ?? '');
  if (!m) return '';
  const [, y, mo = '1', da = '1', h = '0', mi = '0', s = '0', tz = 'Z'] = m;
  const t = Date.UTC(+y, +mo - 1, +da, +h - (tz === 'Z' ? 0 : +tz), +mi, +s);
  return new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * Comment card anchored to an annotation: edit its text, read and write replies.
 * For a new note (`annotation` null) it only asks for the text.
 */
export function openCard(
  viewer: PDFViewer,
  v: PageView,
  anchor: Rect,
  annotation: Annotation | null,
  thread: Annotation[],
): Promise<{ text: string; reply: string; remove: boolean }> {
  const d = viewer.container.ownerDocument;
  const L = viewer.labels;
  const h = (tag: string, cls: string, text = '') => {
    const el = d.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  };
  const card = h('div', 'xpdf-card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', L.comment);
  const head = h('div', 'xpdf-card-head');
  head.append(h('b', '', annotation?.author ?? viewer.options.author ?? ''), h('time', '', formatDate(annotation?.modified)));
  const text = h('textarea', 'xpdf-card-text') as HTMLTextAreaElement;
  text.placeholder = L.comment;
  text.value = annotation?.contents ?? '';
  text.rows = 3;
  card.append(head, text);
  const reply = h('input', 'xpdf-card-reply') as HTMLInputElement;
  if (annotation) {
    for (const r of thread) {
      const item = h('div', 'xpdf-card-item');
      const meta = h('div', 'xpdf-card-head');
      meta.append(h('b', '', r.author ?? ''), h('time', '', formatDate(r.modified)));
      item.append(meta, h('p', '', r.contents ?? ''));
      card.append(item);
    }
    reply.placeholder = L.reply;
    card.append(reply);
  }
  const foot = h('div', 'xpdf-card-foot');
  const del = h('button', 'xpdf-card-delete', L.delete) as HTMLButtonElement;
  const ok = h('button', 'xpdf-card-ok', L.done) as HTMLButtonElement;
  del.type = ok.type = 'button';
  if (annotation) foot.append(del);
  foot.append(ok);
  card.append(foot);

  // next to the anchor, inside the visible part of the viewer
  const c = viewer.container;
  viewer._overlay.appendChild(card);
  const at = viewer.toClientRect(v.page.index, anchor);
  const box = c.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: ht } = card;
  let x = at.right + 10;
  if (x + w > box.left + c.clientWidth - 8) x = Math.max(box.left + 8, at.left - w - 10);
  const y = Math.max(box.top + 8, Math.min(at.top, box.top + c.clientHeight - ht - 8));
  card.style.left = `${x - box.left + c.scrollLeft}px`;
  card.style.top = `${y - box.top + c.scrollTop}px`;

  return new Promise((resolve) => {
    let done = false;
    const finish = (r: Partial<{ text: string; reply: string; remove: boolean }> = {}) => {
      if (done) return;
      done = true;
      const focused = card.contains(d.activeElement);
      card.remove();
      if (focused) c.focus({ preventScroll: true });
      viewer._editing = null;
      resolve({ text: text.value.trim(), reply: reply.value.trim(), remove: false, ...r });
    };
    viewer._editing = () => finish();
    card.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') finish({ text: annotation?.contents ?? '', reply: '' });
      else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || e.target === reply)) finish();
      else return;
      e.preventDefault();
    });
    ok.addEventListener('click', () => finish());
    del.addEventListener('click', () => finish({ remove: true }));
    (annotation?.contents ? reply : text).focus({ preventScroll: true });
  });
}
