import { Copy, Trash2, X } from 'lucide';
import { PDFDocument, PDFPage, type Annotation } from 'xpdfjs';
import { button, h, toast } from './ui';

// The code panel: everything done in the demo, as calls to the library.

interface Entry {
  el: HTMLElement;
  code: string;
  key?: string;
}

const list = h('div', { class: 'code-list', tabIndex: 0, role: 'log', 'aria-label': 'Library calls' });
const entries: Entry[] = [];
let quiet = 0;

/** Characters that fit into a line of the panel. */
const WIDTH = 44;
const num = (n: number) => String(Math.round(n * 10) / 10);

/** Source of a value. `short` leaves out the middle of long point lists. */
function js(v: unknown, short: boolean, indent = '', column = indent.length): string {
  if (typeof v === 'string') return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
  if (typeof v === 'number') return num(v);
  if (v instanceof Uint8Array) return 'imageBytes';
  if (v === null || typeof v !== 'object') return String(v);
  const inner = indent + '  ';
  let parts: string[];
  let [open, close] = ['{ ', ' }'];
  if (Array.isArray(v)) {
    [open, close] = ['[', ']'];
    const cut = short && v.length > 3 && typeof v[0] === 'object';
    parts = (cut ? v.slice(0, 1) : v).map((x) => js(x, short, inner));
    if (cut) parts.push(`/* ${v.length - 1} more */`);
  } else {
    parts = Object.entries(v)
      .filter(([, x]) => x !== undefined && !(short && x === false))
      .map(([k, x]) => `${/^\w+$/.test(k) ? k : js(k, short)}: ${js(x, short, inner)}`);
  }
  const line = open + parts.join(', ') + close;
  if (line.length + column <= WIDTH && !line.includes('\n')) return parts.length ? line : open.trim() + close.trim();
  // numbers (a rectangle) share lines, everything else gets its own
  const rows = parts.every((p) => /^\w+: -?[\d.]+$/.test(p)) && parts.length > 2 ? [parts.slice(0, 2).join(', '), parts.slice(2).join(', ')] : parts;
  return `${open.trim()}\n${rows.map((p) => inner + p).join(',\n')},\n${indent}${close.trim()}`;
}

/** Template tag: values are printed as source, `raw()` ones as they are. */
export interface Code {
  full: string;
  short: string;
}
export const raw = (text: string) => ({ raw: text });
export function code(strings: TemplateStringsArray, ...values: unknown[]): Code {
  const build = (short: boolean) =>
    strings.reduce((s, part, i) => {
      const v = values[i - 1];
      const line = s.slice(s.lastIndexOf('\n') + 1);
      return s + (v && typeof v === 'object' && 'raw' in v ? String(v.raw) : js(v, short, /^ */.exec(line)![0], line.length)) + part;
    });
  return { full: build(false), short: build(true) };
}

const TOKEN = /(\/\*.*?\*\/|\/\/.*)|('(?:[^'\\]|\\.)*')|\b(import|from|const|await|new|true|false|null|async|for|of)\b|\b(\d+(?:\.\d+)?)\b|(\w+)(?=\()/g;
function highlight(src: string): HTMLElement {
  const el = h('code');
  let at = 0;
  for (const m of src.matchAll(TOKEN)) {
    el.append(src.slice(at, m.index));
    const cls = ['c', 's', 'k', 'n', 'f'][m.slice(1).findIndex((g) => g !== undefined)];
    el.append(h('span', { class: `t-${cls}` }, m[0]));
    at = m.index + m[0].length;
  }
  el.append(src.slice(at));
  return el;
}

/** Add a call to the panel. Calls with the same `key` in a row replace each other (dragging, typing, zooming). */
export function log(c: Code, key?: string): void {
  if (quiet) return;
  const last = entries[entries.length - 1];
  if (key && last?.key === key) {
    last.el.remove();
    entries.pop();
  }
  const copy = button({ icon: Copy, label: 'Copy', class: 'copy', onclick: () => void copyText(c.full, 'Code copied') });
  const el = h('div', { class: 'entry' }, h('pre', {}, highlight(c.short)), copy);
  entries.push({ el, code: c.full, key });
  if (entries.length > 300) entries.shift()!.el.remove();
  const follow = list.scrollTop + list.clientHeight > list.scrollHeight - 80;
  list.append(el);
  if (follow) list.scrollTop = list.scrollHeight;
}

/** Log a call and run it, without logging what it does underneath. */
export async function call<T>(c: Code, fn: () => Promise<T> | T, key?: string): Promise<T> {
  log(c, key);
  quiet++;
  try {
    return await fn();
  } finally {
    quiet--;
  }
}

export const copyText = async (text: string, message: string): Promise<void> => {
  await navigator.clipboard.writeText(text);
  toast(message);
};

export function reset(c: Code): void {
  entries.splice(0).forEach((e) => e.el.remove());
  log(c);
}

/** Report edits made with the mouse on the page: the viewer calls the same public methods. */
export function instrument(): void {
  const label = { replaceTextRange: 'Edit text', updateObject: 'Move image', removeObject: 'Delete image', redact: 'Redact' } as const;
  const wrap = <T extends object>(proto: T, name: keyof T & string, print: (self: any, args: any[]) => [Code, string?]) => {
    const original = proto[name] as (...args: unknown[]) => Promise<unknown>;
    (proto as Record<string, unknown>)[name] = async function (this: T, ...args: unknown[]) {
      const entry = quiet ? null : print(this, args);
      const result = await original.apply(this, args);
      if (entry) log(...entry);
      return result;
    };
  };
  wrap(PDFPage.prototype, 'addAnnotation', (p: PDFPage, [input]) => {
    if ((input as Annotation).inReplyTo) return [code`await viewer.replyTo(annotation, ${(input as Annotation).contents});`];
    const { id: _, flags: __, author: ___, opacity, ...rest } = input as Annotation;
    if (opacity < 1) Object.assign(rest, { opacity });
    return [code`await viewer.createAnnotation(${p.index}, ${rest});`];
  });
  wrap(PDFPage.prototype, 'updateAnnotation', (_, [id, patch]) => [code`await viewer.updateAnnotation(annotation, ${patch});`, `update ${id} ${Object.keys(patch).join()}`]);
  wrap(PDFPage.prototype, 'removeAnnotation', () => [code`await viewer.removeAnnotation(annotation);`]);
  wrap(PDFDocument.prototype, 'setFormField', (_, [name, value]) => [code`await viewer.setFormField(${name}, ${value});`, `field ${name}`]);
  for (const name of Object.keys(label) as (keyof typeof label)[]) {
    wrap(PDFPage.prototype, name, (p: PDFPage, args) => {
      const list = args.filter((a) => a !== undefined).map((a) => js(a, true, '    '));
      const one = list.join(', ');
      const call = `doc.getPage(${p.index}).${name}`;
      const inner = call.length + one.length + 4 <= WIDTH ? `${call}(${one})` : `${call}(\n${list.map((a) => `    ${a},\n`).join('')}  )`;
      return [code`await viewer.edit(${label[name]}, (doc) =>\n  ${raw(inner)}\n);`];
    });
  }
}

export const codePanel = (close: () => void): HTMLElement =>
  h(
    'aside',
    { class: 'code', 'aria-label': 'Code' },
    h(
      'header',
      {},
      h('b', {}, 'Code'),
      h('span', {}, 'for what you do here'),
      button({ icon: Copy, label: 'Copy all', onclick: () => void copyText(entries.map((e) => e.code).join('\n\n'), 'All code copied') }),
      button({ icon: Trash2, label: 'Clear', onclick: () => entries.splice(0).forEach((e) => e.el.remove()) }),
      button({ icon: X, label: 'Close', onclick: close }),
    ),
    list,
  );
