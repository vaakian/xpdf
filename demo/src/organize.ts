import { PDF, type PDFDocument, type PDFPage } from 'xpdfjs';
import { doc, on, plural, state, undo, viewer, goToPage, setMode } from './app';
import { call, code } from './code';
import { thumb } from './thumbs';
import { download, h, pickFile, readImage, toast } from './ui';

// The Pages mode: a grid to pick, drag and change pages.

export const selection = new Set<PDFPage>();
const listeners: (() => void)[] = [];
export const onSelect = (fn: () => void) => void listeners.push(fn);

const grid = h('div', { class: 'grid', role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': 'Pages' });
const note = h('p', { class: 'grid-note' });
export const organizer = h('div', { class: 'organizer', hidden: true }, note, grid);
const marker = h('i', { class: 'drop-marker', hidden: true });
let last = 0;

const picked = () => doc().pages.filter((p) => selection.has(p));
const indexes = () => picked().map((p) => p.index);

function changed() {
  for (const el of grid.querySelectorAll<HTMLElement>('.card')) el.setAttribute('aria-selected', String(selection.has(doc().pages[Number(el.dataset.i)])));
  note.textContent = selection.size ? `${plural(selection.size, 'page')} selected` : 'Click to select, drag to reorder, double-click to open';
  listeners.forEach((f) => f());
}

export function build() {
  if (organizer.hidden || !viewer.document) return;
  for (const p of [...selection]) if (!doc().pages.includes(p)) selection.delete(p);
  const top = organizer.scrollTop;
  grid.replaceChildren(
    ...doc().pages.map((p, i) =>
      h('button', { type: 'button', class: 'card', role: 'option', 'data-i': String(i), 'aria-label': `Page ${i + 1}`, onclick: (e: MouseEvent) => select(i, e), ondblclick: () => openPage(i), onpointerdown: (e: PointerEvent) => drag(i, e) }, thumb(p, 180), h('span', {}, String(i + 1))),
    ),
    marker,
  );
  organizer.scrollTop = top;
  changed();
}

function openPage(i: number) {
  setMode('view');
  goToPage(i);
}

let dragged = false;
function select(i: number, e: MouseEvent) {
  if (dragged) return;
  const { pages } = doc();
  if (e.shiftKey) for (let k = Math.min(i, last); k <= Math.max(i, last); k++) selection.add(pages[k]);
  else if (selection.has(pages[i])) selection.delete(pages[i]);
  else selection.add(pages[i]);
  last = i;
  changed();
}

function drag(i: number, e: PointerEvent) {
  dragged = false;
  if (e.button || e.pointerType === 'touch') return;
  const start = { x: e.clientX, y: e.clientY };
  let ghost: HTMLElement | null = null;
  let to = -1;
  const move = (ev: PointerEvent) => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return;
      dragged = true;
      const page = doc().pages[i];
      if (!selection.has(page)) {
        selection.clear();
        selection.add(page);
        changed();
      }
      const card = grid.children[i].querySelector('.thumb')!;
      const copy = h('canvas');
      const src = card.querySelector('canvas');
      if (src) {
        Object.assign(copy, { width: src.width, height: src.height });
        copy.getContext('2d')!.drawImage(src, 0, 0);
      }
      ghost = h('div', { class: 'drag-ghost', 'data-count': String(selection.size) }, copy, selection.size > 1 && h('b', {}, String(selection.size)));
      document.body.append(ghost);
      document.body.classList.add('dragging');
    }
    ghost.style.transform = `translate(${ev.clientX + 10}px,${ev.clientY + 10}px)`;
    // the gap nearest to the pointer
    let best = Infinity;
    const box = grid.getBoundingClientRect();
    for (const el of grid.querySelectorAll<HTMLElement>('.card')) {
      const r = el.querySelector('.thumb')!.getBoundingClientRect();
      const row = ev.clientY < r.top - 20 ? r.top - ev.clientY : ev.clientY > r.bottom + 30 ? ev.clientY - r.bottom : 0;
      for (const side of [0, 1]) {
        const x = side ? r.right + 10 : r.left - 10;
        const d = Math.abs(ev.clientX - x) + row * 4;
        if (d >= best) continue;
        best = d;
        to = Number(el.dataset.i) + side;
        marker.style.cssText = `left:${x - box.left}px;top:${r.top - box.top}px;height:${r.height}px`;
      }
    }
    marker.hidden = false;
    const edge = organizer.getBoundingClientRect();
    if (ev.clientY < edge.top + 60) organizer.scrollTop -= 12;
    if (ev.clientY > edge.bottom - 120) organizer.scrollTop += 12;
  };
  const end = (ev: PointerEvent) => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    ghost?.remove();
    marker.hidden = true;
    document.body.classList.remove('dragging');
    if (!ghost || ev.type === 'pointercancel' || to < 0) return;
    const moving = indexes();
    const dest = to - moving.filter((x) => x < to).length;
    const rest = doc().pages.map((_, x) => x).filter((x) => !moving.includes(x));
    rest.splice(dest, 0, ...moving);
    if (rest.every((x, k) => x === k)) return;
    void call(code`await viewer.edit('Move pages', (doc) => doc.movePages(${moving}, ${dest}));`, () => viewer.edit('Move pages', (d) => d.movePages(moving, dest)));
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
}

// ---------------------------------------------------------------- actions

const done = (text: string) => toast(text, { action: 'Undo', run: () => void undo() });

export const rotate = (pages = indexes()) => call(code`await viewer.edit('Rotate pages', (doc) => doc.rotatePages(${pages}, 90));`, () => viewer.edit('Rotate pages', (d) => d.rotatePages(pages, 90)));

export async function duplicate(): Promise<void> {
  const pages = indexes();
  const at = pages[pages.length - 1] + 1;
  await call(code`await viewer.edit('Duplicate pages', (doc) =>\n  doc.importPages(doc, ${{ pages, at }})\n);`, () => viewer.edit('Duplicate pages', (d) => d.importPages(d, { pages, at })));
}

export async function remove(): Promise<void> {
  const pages = indexes();
  if (pages.length === doc().pageCount) return toast('A document needs at least one page');
  await call(code`await viewer.edit('Delete pages', (doc) => doc.deletePages(${pages[0]}${pages.length > 1 ? { raw: pages.slice(1).map((p) => `, ${p}`).join('') } : { raw: '' }}));`, () => viewer.edit('Delete pages', (d) => d.deletePages(...pages)));
  done(`${plural(pages.length, 'page')} deleted`);
}

export async function extract(): Promise<void> {
  const pages = indexes();
  const bytes = await call(code`const part = await viewer.document.extractPages(${pages});\nconst bytes = await part.save();`, async () => {
    const part = await doc().extractPages(pages);
    const out = await part.save();
    await part.close();
    return out;
  });
  download(bytes, `${state.name.replace(/\.pdf$/i, '')}-pages-${pages.map((p) => p + 1).join('-').slice(0, 40)}.pdf`);
}

/** Where new pages go: after the selection, or at the end. */
const target = () => (selection.size ? Math.max(...indexes()) + 1 : doc().pageCount);

export async function insertBlank(): Promise<void> {
  const at = target();
  const { width, height } = doc().getPage(Math.max(0, at - 1));
  const o = { at, width, height };
  await call(code`await viewer.edit('Insert page', (doc) => doc.addPage(${o}));`, () => viewer.edit('Insert page', (d) => d.addPage(o)));
}

export async function insertFiles(): Promise<void> {
  const files = await pickFile('application/pdf,image/*', true);
  if (!files.length) return;
  const at = target();
  const parts: PDFDocument[] = [];
  for (const f of files) parts.push(f.type.startsWith('image/') ? await PDF.fromImages([(await readImage(f)).bytes]) : await PDF.open(f));
  const n = parts.reduce((s, p) => s + p.pageCount, 0);
  await call(code`const other = await PDF.open(file);\nawait viewer.edit('Insert file', (doc) => doc.importPages(other, ${{ at }}));`, () =>
    viewer.edit('Insert file', async (d) => {
      let to = at;
      for (const p of parts) to += (await d.importPages(p, { at: to })).length;
    }),
  );
  await Promise.all(parts.map((p) => p.close()));
  done(`${plural(n, 'page')} inserted`);
}

on('mode', (mode) => {
  organizer.hidden = mode !== 'pages';
  if (mode !== 'pages') return;
  selection.clear();
  build();
  grid.children[viewer.currentPage]?.scrollIntoView({ block: 'center' });
});
viewer.on('load', build);
organizer.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') selection.clear();
  else if ((e.key === 'Delete' || e.key === 'Backspace') && selection.size) void remove();
  else if (e.key === 'a' && (e.metaKey || e.ctrlKey)) doc().pages.forEach((p) => selection.add(p));
  else return;
  e.preventDefault();
  changed();
});
organizer.addEventListener('pointerdown', () => (dragged = false), true);
organizer.addEventListener('click', (e) => {
  if (dragged || (e.target as HTMLElement).closest('.card') || !selection.size) return; // a drag ends with a click on the grid
  selection.clear();
  changed();
});
