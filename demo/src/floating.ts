import { Copy, CopyPlus, EyeOff, MessageSquarePlus, MessageSquareText, Strikethrough, Trash2, Underline } from 'lucide';
import type { Annotation, MarkupStyle, Rect } from 'xpdfjs';
import { hasStroke, run, stage, state, styles, viewer } from './app';
import { call, code, copyText } from './code';
import { customColor, INKS, MARKERS, swatch, widths } from './dock';
import { button, h } from './ui';

// The bar that appears next to selected text or a selected annotation.

const bar = h('div', { class: 'pill floating', role: 'toolbar', hidden: true });
stage.append(bar);
let anchor: { pageIndex: number; rect: Rect } | null = null;
let pressed = false;

const sep = () => h('i', { class: 'sep' });

// ---------------------------------------------------------------- text

async function mark(style: MarkupStyle, color: string, comment = false) {
  // an empty comment asks for an annotation of its own, even inside a highlight of the same colour
  const options = comment ? { color, contents: '' } : { color };
  const made = await call(code`await viewer.markSelection(${style}, ${options});`, () => viewer.markSelection(style, options));
  if (comment && made[0]) await viewer.openAnnotation(made[0]);
}

async function redactSelection() {
  const { ranges } = viewer.getSelection()!;
  viewer.clearSelection();
  await call(code`await viewer.edit('Redact', async (doc) => {\n  for (const r of selection.ranges) {\n    await doc.getPage(r.pageIndex).redact(r.rects);\n  }\n});`, () =>
    viewer.edit('Redact', async (d) => {
      for (const r of ranges) await d.getPage(r.pageIndex).redact(r.rects);
    }),
  );
}

const textBar = () => [
  ...MARKERS.map((c) => swatch(c, false, () => {
    styles.highlight = { ...styles.highlight, color: c };
    run(mark('highlight', c));
  })),
  sep(),
  button({ icon: Underline, label: 'Underline', class: 'sm', onclick: () => run(mark('underline', String(styles.underline!.color))) }),
  button({ icon: Strikethrough, label: 'Strike through', class: 'sm', onclick: () => run(mark('strikeout', String(styles.strikeout!.color))) }),
  button({ icon: MessageSquarePlus, label: 'Comment', class: 'sm', onclick: () => run(mark('highlight', String(styles.highlight!.color), true)) }),
  sep(),
  button({ icon: Copy, label: 'Copy', class: 'sm', onclick: () => run(copyText(viewer.getSelectedText(), 'Copied')) }),
  button({ icon: EyeOff, label: 'Redact', class: 'sm', onclick: () => run(redactSelection()) }),
];

// ---------------------------------------------------------------- annotations

function annotationBar(a: Annotation): Node[] {
  const markup = ['highlight', 'note'].includes(a.type);
  const list = markup ? MARKERS : INKS;
  const isText = a.type === 'freetext';
  const color = isText ? a.fontColor : a.color;
  const patch = (p: Parameters<typeof viewer.updateAnnotation>[1]) => run(viewer.updateAnnotation(a, p));
  const recolor = (c: string) => patch(isText ? { fontColor: c } : a.fillColor && a.fillColor === a.color ? { color: c, fillColor: c } : { color: c });
  const items: Node[] = [];
  if (!['stamp', 'redact'].includes(a.type)) items.push(...list.map((c) => swatch(c, c === color, () => recolor(c))), customColor(color, list, recolor), sep());
  if (hasStroke(a)) items.push(...widths(a.borderWidth ?? 1, a.type === 'ink' ? [1, 2.4, 5, 9] : [1, 2, 4], (w) => patch({ borderWidth: w })), sep());
  if (isText) items.push(...[10, 14, 20, 32].map((n) => h('button', { type: 'button', class: 'btn sm text', 'aria-pressed': String(Math.round(a.fontSize ?? 0) === n), onclick: () => patch({ fontSize: n }) }, String(n))), sep());
  else items.push(button({ icon: a.contents ? MessageSquareText : MessageSquarePlus, label: a.contents ? 'Open comment' : 'Comment', class: 'sm', onclick: () => run(viewer.openAnnotation(a)) }));
  if (!['highlight', 'underline', 'strikeout', 'squiggly'].includes(a.type)) items.push(button({ icon: CopyPlus, label: 'Duplicate', key: 'mod+d', class: 'sm', onclick: () => run(viewer.duplicateAnnotation(a)) }));
  items.push(button({ icon: Trash2, label: 'Delete', class: 'sm', onclick: () => run(viewer.removeAnnotation(a)) }));
  return items;
}

// ---------------------------------------------------------------- placing

function place() {
  bar.hidden = !anchor || pressed || state.mode === 'pages' || !!stage.querySelector('.xpdf-card, .xpdf-inline');
  if (bar.hidden) return;
  const r = viewer.toClientRect(anchor!.pageIndex, anchor!.rect);
  const s = stage.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: ht } = bar;
  const x = Math.max(8, Math.min(s.width - w - 8, r.left - s.left + r.width / 2 - w / 2));
  const room = r.top - s.top - ht - 14;
  const y = room > 4 ? room : r.bottom - s.top + 14;
  bar.hidden = r.bottom < s.top || r.top > s.bottom;
  bar.style.transform = `translate(${Math.round(x)}px,${Math.round(Math.min(y, s.height - ht - 90))}px)`;
}

function show() {
  const a = viewer.selectedAnnotation;
  const sel = viewer.getSelection();
  const first = sel?.ranges[0];
  if (a && state.mode !== 'edit') {
    anchor = { pageIndex: a.pageIndex, rect: a.rect };
    bar.replaceChildren(...annotationBar(a));
  } else if (first?.rects.length && (viewer.tool === 'select' || viewer.tool === 'pan')) {
    // above the first line, as wide as the selection
    const xs = first.rects.map((r) => [r.x, r.x + r.width]).flat();
    const ys = first.rects.map((r) => [r.y, r.y + r.height]).flat();
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    anchor = { pageIndex: first.pageIndex, rect: { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y } };
    bar.replaceChildren(...textBar());
  } else anchor = null;
  place();
}

// wait until the mouse button is up: nothing should move under the pointer while selecting or dragging
viewer.container.addEventListener('pointerdown', () => {
  pressed = true;
  place();
}, true);
for (const type of ['pointerup', 'pointercancel']) {
  addEventListener(type, () => {
    if (!pressed) return;
    pressed = false;
    requestAnimationFrame(show);
  }, true);
}
for (const e of ['selectionchange', 'annotationselect', 'annotationupdate', 'toolchange'] as const) viewer.on(e, show);
viewer.on('scroll', place);
// comment cards and text editors take the place of the bar
new MutationObserver(place).observe(viewer.container.querySelector('.xpdf-overlay')!, { childList: true });
bar.addEventListener('pointerdown', (e) => (e.target as HTMLElement).tagName !== 'INPUT' && e.preventDefault());
