import {
  ArrowUpRight, ChevronLeft, ChevronRight, Circle, FilePlus, FileUp, Highlighter, Image, Minus, MousePointer2, PanelTop, Pencil, Plus, Replace,
  RotateCw, Scissors, Signature, Slash, Square, SquareDashed, Stamp, StickyNote, Strikethrough, Trash2, Type, Underline, Waves, Copy, EyeOff, Droplet,
} from 'lucide';
import type { IconNode } from 'lucide';
import type { StampName, ToolStyle, ViewerTool } from 'xpdfjs';
import { goToPage, on, placeImage, run, setMode, setPageTheme, setSpread, setStyle, setTool, setZoom, state, styles, viewer, zoomBy } from './app';
import { findReplace, headerFooter, sign, signature, watermark } from './dialogs';
import * as organize from './organize';
import { button, dismissPopover, h, icon, menu, pickFile } from './ui';

// The tray at the bottom: pens that rise when picked up, everything else next to them.

export const MARKERS = ['#ffe45c', '#8cf0a8', '#8fd0ff', '#ffb3d1', '#ffc48a'];
export const INKS = ['#16181d', '#2447e8', '#e5383b', '#0e9f6e', '#f08c00'];
const MARKUP: ViewerTool[] = ['highlight', 'underline', 'strikeout', 'squiggly'];
const SHAPES: { tool: ViewerTool; label: string; icon: IconNode; key: string }[] = [
  { tool: 'rect', label: 'Rectangle', icon: Square, key: 'R' },
  { tool: 'ellipse', label: 'Ellipse', icon: Circle, key: 'O' },
  { tool: 'arrow', label: 'Arrow', icon: ArrowUpRight, key: 'A' },
  { tool: 'line', label: 'Line', icon: Slash, key: 'L' },
];
const STAMPS: [StampName, string][] = [
  ['Approved', 'Approved'],
  ['Draft', 'Draft'],
  ['Final', 'Final'],
  ['Confidential', 'Confidential'],
  ['ForComment', 'For comment'],
  ['NotApproved', 'Not approved'],
];
let shape = SHAPES[0];
let stampName: StampName = 'Approved';

const svg = (markup: string) => {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 34 84" width="34" height="84" aria-hidden="true">${markup}</svg>`;
  return t.content.firstChild as SVGElement;
};
/** Shading across a barrel. */
const barrel = (id: string) =>
  `<defs><linearGradient id="${id}"><stop offset="0" stop-color="#d5d8dd"/><stop offset=".28" stop-color="#fff"/><stop offset=".62" stop-color="#f4f5f7"/><stop offset="1" stop-color="#c3c7ce"/></linearGradient>
  <linearGradient id="${id}s"><stop offset="0" stop-opacity=".2"/><stop offset=".3" stop-opacity="0"/><stop offset=".65" stop-opacity="0"/><stop offset="1" stop-opacity=".24"/></linearGradient></defs>`;
const PENS = {
  highlight: () =>
    svg(`${barrel('hb')}<path d="M11 13 23 6v11H11z" class="ink"/><path d="M11 13 23 6v11H11z" fill="url(#hbs)"/><path d="M9 17h16l3 13H6z" fill="#2b2e35"/><path d="M9 17h16l3 13H6z" fill="url(#hbs)"/>
    <path d="M5 30h24v54H5z" fill="url(#hb)"/><path d="M5 37h24v9H5z" class="ink"/><path d="M5 37h24v9H5z" fill="url(#hbs)"/>`),
  ink: () =>
    svg(`${barrel('pb')}<path d="M15.6 8.5a1.5 1.5 0 0 1 2.8 0L20.5 16h-7z" class="ink"/><path d="M13.5 16h7L26 35H8z" fill="url(#pb)"/><path d="M8 35h18v49H8z" fill="url(#pb)"/><path d="M8 41h18v5H8z" class="ink"/><path d="M8 41h18v5H8z" fill="url(#pbs)"/>`),
  eraser: () =>
    svg(`${barrel('eb')}<path d="M6 34V17a7 7 0 0 1 7-7h8a7 7 0 0 1 7 7v17z" fill="#f3b3ae"/><path d="M6 34V17a7 7 0 0 1 7-7h8a7 7 0 0 1 7 7v17z" fill="url(#ebs)"/><path d="M5 32h24v52H5z" fill="url(#eb)"/><path d="M5 38h24v1.5H5zM5 42h24v1.5H5z" fill="#b9bec7"/>`),
};

function pen(tool: keyof typeof PENS, label: string, key: string) {
  return h('button', { type: 'button', class: 'pen', 'data-tool': tool, 'aria-label': label, 'data-tip': label, 'data-key': key, onclick: () => pick(tool) }, PENS[tool]());
}

/** Click a tool again to put it down. */
function pick(tool: ViewerTool) {
  const active = tool === 'highlight' ? MARKUP.includes(viewer.tool) : viewer.tool === tool;
  if (active) return setTool(state.mode === 'edit' ? 'edit' : 'select');
  if (tool === 'stamp') return pickStamp(stampName);
  setTool(tool);
}

function pickStamp(name: StampName) {
  stampName = name;
  signing = false;
  setTool('stamp', { stamp: { image: name, width: 150, height: 45 } });
  render();
}
let signing = false;

export async function startSigning(again = false) {
  if (state.mode !== 'annotate') setMode('annotate');
  const s = (!again && signature()) || (await sign());
  if (!s) return;
  signing = true;
  const width = Math.min(170, (70 * s.width) / s.height);
  setTool('stamp', { stamp: { image: s.bytes, width, height: (width * s.height) / s.width } });
  render();
}

const tool = (label: string, node: IconNode, onclick: (e: MouseEvent) => void, attrs: Record<string, unknown> = {}) => h('button', { type: 'button', class: 'tool', onclick, ...attrs }, icon(node, 20), h('span', {}, label));

const shapeButton = tool('Shapes', shape.icon, (e) => {
  const at = e.currentTarget as HTMLElement;
  menu(at, SHAPES.map((s) => ({ label: s.label, icon: s.icon, key: s.key, run: () => pickShape(s.tool) })), 'center');
}, { 'data-tool': 'shape' });

export function pickShape(t: ViewerTool) {
  shape = SHAPES.find((s) => s.tool === t)!;
  shapeButton.replaceChildren(icon(shape.icon, 20), h('span', {}, 'Shapes'));
  setTool(t);
}

const trays = {
  view: h('div', { class: 'tray' }),
  annotate: h(
    'div',
    { class: 'tray' },
    tool('Select', MousePointer2, () => setTool('select'), { 'data-tool': 'select', 'data-tip': 'Select text and annotations', 'data-key': 'V' }),
    h('div', { class: 'pens' }, pen('highlight', 'Highlighter', 'H'), pen('ink', 'Pen', 'P'), pen('eraser', 'Eraser', 'E')),
    shapeButton,
    tool('Text', Type, () => pick('text'), { 'data-tool': 'text', 'data-tip': 'Write on the page', 'data-key': 'T' }),
    tool('Comment', StickyNote, () => pick('note'), { 'data-tool': 'note', 'data-tip': 'Place a comment', 'data-key': 'N' }),
    tool('Stamp', Stamp, () => pick('stamp'), { 'data-tool': 'stamp', 'data-tip': 'Stamp the page' }),
    tool('Sign', Signature, () => run(signing && viewer.tool === 'stamp' ? setTool('select') : startSigning()), { 'data-tool': 'sign', 'data-tip': 'Add your signature', 'data-key': 'S' }),
  ),
  edit: h(
    'div',
    { class: 'tray' },
    tool('Edit', Pencil, () => setTool('edit'), { 'data-tool': 'edit', 'data-tip': 'Click text or a picture to change it' }),
    tool('Add text', Type, () => pick('text'), { 'data-tool': 'text', 'data-tip': 'Click where the text should go' }),
    tool('Picture', Image, () => run(pickFile('image/*').then(([f]) => f && placeImage(f))), { 'data-tip': 'Add a picture to the page' }),
    h('i', { class: 'sep' }),
    tool('Redact', EyeOff, () => pick('redact'), { 'data-tool': 'redact', 'data-tip': 'Drag over text to remove it for good' }),
    tool('Area', SquareDashed, () => pick('redact-area'), { 'data-tool': 'redact-area', 'data-tip': 'Remove everything in a rectangle' }),
    h('i', { class: 'sep' }),
    tool('Replace', Replace, () => run(findReplace()), { 'data-tip': 'Find and replace in the whole document' }),
    tool('Watermark', Droplet, () => run(watermark()), { 'data-tip': 'Write across every page' }),
    tool('Numbers', PanelTop, () => run(headerFooter()), { 'data-tip': 'Page numbers, header and footer' }),
  ),
  pages: h(
    'div',
    { class: 'tray' },
    tool('Rotate', RotateCw, () => run(organize.rotate()), { 'data-needs': 'selection' }),
    tool('Duplicate', Copy, () => run(organize.duplicate()), { 'data-needs': 'selection' }),
    tool('Extract', Scissors, () => run(organize.extract()), { 'data-needs': 'selection', 'data-tip': 'Download the selected pages as a new file' }),
    tool('Delete', Trash2, () => run(organize.remove()), { 'data-needs': 'selection' }),
    h('i', { class: 'sep' }),
    tool('Blank page', FilePlus, () => run(organize.insertBlank())),
    tool('Insert file', FileUp, () => run(organize.insertFiles()), { 'data-tip': 'Add the pages of other PDFs or pictures' }),
  ),
};

// ---------------------------------------------------------------- colour and width of the tool in hand

export function swatch(color: string, active: boolean, onclick: () => void) {
  return h('button', { type: 'button', class: 'swatch', style: `--c:${color}`, 'aria-label': color, 'aria-pressed': String(active), onclick });
}
export function customColor(value: string | undefined, known: string[], onpick: (c: string) => void) {
  const own = !!value && !known.includes(value);
  const input = h('input', { type: 'color', value: value ?? '#000000', 'aria-label': 'Other colour', onchange: () => onpick(input.value) });
  return h('label', { class: 'swatch custom', 'aria-pressed': String(own), style: own ? `--c:${value}` : '', 'data-tip': 'Other colour' }, !own && icon(Plus, 12), input);
}
export function widths(current: number, values: number[], onpick: (w: number) => void) {
  return values.map((w) =>
    h('button', { type: 'button', class: 'width', 'aria-label': `${w} pt wide`, 'data-tip': `${w} pt`, 'aria-pressed': String(Math.abs(w - current) < 0.05), onclick: () => onpick(w) }, h('i', { style: `height:${Math.max(1.5, w)}px` })),
  );
}

const options = h('div', { class: 'options', hidden: true });

function renderOptions(): void {
  const t = viewer.tool;
  const s: ToolStyle = styles[t] ?? {};
  const set = (patch: ToolStyle) => setStyle(t, patch);
  const colors = (list: string[]) => [...list.map((c) => swatch(c, s.color === c, () => set({ color: c }))), customColor(s.color as string, list, (c) => set({ color: c }))];
  const sep = () => h('i', { class: 'sep' });
  let items: Node[] = [];
  if (MARKUP.includes(t)) {
    const kinds: [ViewerTool, string, IconNode][] = [['highlight', 'Highlight', Highlighter], ['underline', 'Underline', Underline], ['strikeout', 'Strike through', Strikethrough], ['squiggly', 'Squiggle', Waves]];
    items = [...kinds.map(([k, label, node]) => button({ icon: node, label, class: 'sm', 'aria-pressed': String(t === k), onclick: () => setTool(k) })), sep(), ...colors(t === 'highlight' ? MARKERS : INKS)];
  } else if (t === 'ink') items = [...colors(INKS), sep(), ...widths(s.width!, [1, 2.4, 5, 9], (width) => set({ width }))];
  else if (SHAPES.some((x) => x.tool === t)) {
    const fill = t === 'rect' || t === 'ellipse';
    items = [...SHAPES.map((x) => button({ icon: x.icon, label: x.label, class: 'sm', 'aria-pressed': String(t === x.tool), onclick: () => pickShape(x.tool) })), sep(), ...colors(INKS), sep(), ...widths(s.width!, [1, 2, 4], (width) => set({ width }))];
    if (fill) {
      const on = !!s.fillColor;
      items.push(sep(), h('button', { type: 'button', class: 'btn sm text', 'aria-pressed': String(on), onclick: () => set({ fillColor: on ? undefined : `${s.color}` }) }, 'Fill'));
    }
  } else if (t === 'text') {
    const sizes = [10, 14, 20, 32];
    items = [...colors(INKS), sep(), ...sizes.map((n) => h('button', { type: 'button', class: 'btn sm text', 'aria-label': `${n} points`, 'aria-pressed': String(s.fontSize === n), onclick: () => set({ fontSize: n }) }, String(n)))];
  } else if (t === 'note') items = colors(MARKERS);
  else if (t === 'stamp' && signing) items = [h('span', { class: 'hint' }, 'Click where you want to sign'), h('button', { type: 'button', class: 'btn sm text', onclick: () => run(startSigning(true)) }, 'New signature')];
  else if (t === 'stamp') items = STAMPS.map(([name, label]) => h('button', { type: 'button', class: 'btn sm text', 'aria-pressed': String(name === stampName), onclick: () => pickStamp(name) }, label));
  else if (t === 'eraser') items = [h('span', { class: 'hint' }, 'Drag over drawings and highlights')];
  else if (t === 'edit') items = [h('span', { class: 'hint' }, 'Click a line of text or a picture')];
  else if (t === 'redact') items = [h('span', { class: 'hint' }, 'Drag over text. It is removed from the file')];
  else if (t === 'redact-area') items = [h('span', { class: 'hint' }, 'Draw a box. Everything in it is removed')];
  options.replaceChildren(...items);
  options.hidden = !items.length || state.mode === 'pages' || state.mode === 'view';
}

// ---------------------------------------------------------------- pages and zoom

const pageInput = h('input', {
  type: 'text',
  inputMode: 'numeric',
  'aria-label': 'Page',
  onchange: () => {
    const n = parseInt(pageInput.value, 10);
    if (n >= 1 && n <= viewer.pageCount) goToPage(n - 1);
    else pageInput.value = String(viewer.currentPage + 1);
  },
  onkeydown: (e: KeyboardEvent) => e.key === 'Enter' && pageInput.blur(),
  onfocus: () => pageInput.select(),
});
const pageCount = h('span');
const zoomLabel = h('button', { type: 'button', class: 'btn sm text zoom', 'aria-label': 'Zoom and layout', onclick: () => viewMenu(zoomLabel) });

function viewMenu(anchor: HTMLElement) {
  const theme = (t: typeof state.pageTheme, label: string) => ({ label, checked: state.pageTheme === t, run: () => setPageTheme(t) });
  const spread = (s: typeof viewer.spread, label: string) => ({ label, checked: viewer.spread === s, run: () => setSpread(s) });
  menu(
    anchor,
    [
      { label: 'Fit width', checked: state.zoom === 'fit-width', run: () => setZoom('fit-width') },
      { label: 'Fit page', checked: state.zoom === 'fit-page', run: () => setZoom('fit-page') },
      { label: 'Actual size', checked: state.zoom === 1, key: 'mod+0', run: () => setZoom(1) },
      '',
      spread('none', 'One page'),
      spread('two', 'Two pages'),
      spread('cover', 'Two pages after a cover'),
      '',
      theme('light', 'Paper as it is'),
      theme('sepia', 'Warm paper'),
      theme('dark', 'Dark paper'),
    ],
    'center',
  );
}

const pager = h(
  'div',
  { class: 'pill pager' },
  button({ icon: ChevronLeft, label: 'Previous page', class: 'sm', onclick: () => goToPage(Math.max(0, viewer.currentPage - 1)) }),
  h('label', { class: 'page-no' }, pageInput, pageCount),
  button({ icon: ChevronRight, label: 'Next page', class: 'sm', onclick: () => goToPage(Math.min(viewer.pageCount - 1, viewer.currentPage + 1)) }),
  h('i', { class: 'sep' }),
  button({ icon: Minus, label: 'Zoom out', key: 'mod+-', class: 'sm', onclick: () => zoomBy(-1) }),
  zoomLabel,
  button({ icon: Plus, label: 'Zoom in', key: 'mod++', class: 'sm', onclick: () => zoomBy(1) }),
);

const tray = h('div', { class: 'pill dock', role: 'toolbar', 'aria-label': 'Tools' });
export const dock = h('div', { class: 'bottom' }, h('div', { class: 'dock-wrap' }, options, tray), pager);

function render(): void {
  const t = viewer.tool;
  tray.hidden = state.mode === 'view';
  const now = trays[state.mode];
  if (tray.firstChild !== now) tray.replaceChildren(now);
  for (const el of now.querySelectorAll<HTMLElement>('[data-tool]')) {
    const own = el.dataset.tool as string;
    const active =
      own === 'highlight' ? MARKUP.includes(t) : own === 'shape' ? SHAPES.some((s) => s.tool === t) : own === 'stamp' ? t === 'stamp' && !signing : own === 'sign' ? t === 'stamp' && signing : own === t;
    el.setAttribute('aria-pressed', String(active));
    if (own === 'highlight') el.style.setProperty('--ink', String(styles[MARKUP.includes(t) ? t : 'highlight']!.color));
    if (own === 'ink') el.style.setProperty('--ink', String(styles.ink!.color));
  }
  for (const el of now.querySelectorAll<HTMLButtonElement>('[data-needs]')) el.disabled = !organize.selection.size;
  renderOptions();
}

on('mode', () => {
  dismissPopover();
  render();
});
on('style', render);
organize.onSelect(render);
viewer.on('toolchange', ({ tool: t }) => {
  if (t !== 'stamp') signing = false;
  render();
});
const showPage = () => {
  if (document.activeElement !== pageInput) pageInput.value = String(viewer.currentPage + 1);
  pageInput.style.width = `${String(viewer.pageCount).length + 1.2}ch`;
  pageCount.textContent = `/ ${viewer.pageCount}`;
};
const showZoom = () => (zoomLabel.textContent = `${Math.round(viewer.zoom * 100)}%`);
viewer.on('pagechange', showPage);
viewer.on('load', showPage);
viewer.on('load', showZoom);
viewer.on('zoomchange', showZoom);
render();

