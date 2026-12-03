import { PDF } from '../core/pdf';
import { PDFDocument } from '../core/document';
import type { PDFPage } from '../core/page';
import type { PDFSource } from '../core/source';
import { charAt, hitOffset, isOverText, lineRange, rangeRects, rangeText, wordRange } from '../core/text-geometry';
import type { Annotation, ColorInput, Point, Rect, SearchMatch, SearchOptions, TextLayout } from '../core/types';
import { injectStyles } from './styles';

export type ZoomMode = number | 'fit-width' | 'fit-page';

/** Interaction mode of the viewer. */
export type ViewerTool =
  | 'select'
  | 'pan'
  | 'highlight'
  | 'underline'
  | 'strikeout'
  | 'squiggly'
  | 'ink'
  | 'rect'
  | 'ellipse'
  | 'note'
  | 'text'
  | 'redact'
  | 'redact-area';

export interface ToolStyle {
  color?: ColorInput;
  /** Stroke width for ink / shapes. */
  width?: number;
  opacity?: number;
  fontSize?: number;
}

export interface ViewerOptions {
  /** Initial zoom. Default `'fit-width'`. */
  zoom?: ZoomMode;
  /** Gap between pages in CSS px. Default 16. */
  gap?: number;
  /** Enable text selection (drawn natively on canvas from PDFium glyph boxes). Default true. */
  textSelection?: boolean;
  /** Text selection colour. Default `rgba(0, 110, 255, 0.32)` (multiplied onto the page). */
  selectionColor?: string;
  /** Upper bound for devicePixelRatio used when rendering (memory vs sharpness). Default 2. */
  maxPixelRatio?: number;
  /** Pages rendered beyond the viewport, in viewport heights. Default 1. */
  overscan?: number;
  /** Author name written into created annotations. */
  author?: string;
  /** Called when a tool needs text (note / free text). Default: `window.prompt`. */
  requestText?: (kind: 'note' | 'text') => Promise<string | null> | string | null;
  /** Open external links. Default: `window.open(url, '_blank', 'noopener')`. */
  openUrl?: (url: string) => void;
}

/** A position between two characters of a page. */
export interface TextPosition {
  pageIndex: number;
  /** Caret offset: `offset` sits before character `offset`. */
  offset: number;
}

/** The current text selection, split per page. */
export interface ViewerSelection {
  text: string;
  ranges: { pageIndex: number; start: number; end: number; text: string; rects: Rect[] }[];
}

export interface ViewerEvents {
  /** Document loaded (or re-laid out after `reload()`). */
  load: { document: PDFDocument };
  /** The page most visible in the viewport changed. */
  pagechange: { pageIndex: number };
  zoomchange: { zoom: number };
  toolchange: { tool: ViewerTool };
  /** Text selection changed. `text` is empty when the selection was cleared. */
  selectionchange: { text: string; pageIndex: number | null; selection: ViewerSelection | null };
  annotationcreate: { annotation: Annotation };
  annotationselect: { annotation: Annotation | null };
  annotationremove: { annotation: Annotation };
  searchchange: { query: string; total: number; current: number; match: SearchMatch | null };
  /** A page finished rendering. */
  pagerender: { pageIndex: number };
  error: { error: unknown };
}

type Handler<T> = (ev: T) => void;

interface PageView {
  page: PDFPage;
  el: HTMLDivElement;
  /** Rendered page bitmap. */
  canvas: HTMLCanvasElement | null;
  /** Overlay canvas for selection + search highlights (multiplied onto the page). */
  hl: HTMLCanvasElement | null;
  linkLayer: HTMLDivElement;
  uiLayer: HTMLDivElement;
  renderedZoom: number;
  renderToken: number;
  linksBuilt: boolean;
  annotations: Annotation[] | null;
  layout: TextLayout | null;
  layoutPromise: Promise<TextLayout> | null;
}

interface SelectionState {
  anchor: TextPosition;
  focus: TextPosition;
  /** Colour override while a markup tool is dragging. */
  color?: string;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const MARKUP_TOOLS = new Set<ViewerTool>(['highlight', 'underline', 'strikeout', 'squiggly', 'redact']);

const cmp = (a: TextPosition, b: TextPosition) => a.pageIndex - b.pageIndex || a.offset - b.offset;

/**
 * A complete, framework-agnostic PDF viewer: virtualized rendering, canvas-drawn text
 * selection, search highlighting, links, and annotation tools.
 *
 * @example
 * const viewer = new PDFViewer(document.getElementById('viewer')!);
 * await viewer.open('/file.pdf');
 * viewer.setTool('highlight');
 */
export class PDFViewer {
  readonly container: HTMLElement;
  readonly options: Required<Omit<ViewerOptions, 'author' | 'requestText' | 'openUrl'>> & ViewerOptions;
  /** Style used by drawing tools. */
  toolStyle: ToolStyle = { color: undefined, width: 2, opacity: 1, fontSize: 14 };

  private pagesEl: HTMLDivElement;
  private views: PageView[] = [];
  private _doc: PDFDocument | null = null;
  private ownsDoc = false;
  private _zoom = 1;
  private zoomMode: ZoomMode = 'fit-width';
  private _tool: ViewerTool = 'select';
  private _current = 0;
  private listeners = new Map<string, Set<Handler<any>>>();
  private queue: Promise<void> = Promise.resolve();
  private scrollRaf = 0;
  private resizeObs: ResizeObserver | null = null;
  private search: { query: string; options: SearchOptions; matches: SearchMatch[]; index: number } | null = null;
  private selected: Annotation | null = null;
  private sel: SelectionState | null = null;
  /** Pages whose highlight canvas currently shows something. */
  private painted = new Set<number>();
  /** Invisible DOM copy of the selected text, placed under the pointer for the native context menu. */
  private menuProxy: HTMLDivElement | null = null;
  private cleanup: (() => void)[] = [];
  private destroyed = false;
  /** Multi-click tracking (pointerdown's `detail` is unreliable across browsers). */
  private lastClick = { t: 0, x: 0, y: 0, count: 0 };

  constructor(container: HTMLElement, options: ViewerOptions = {}) {
    injectStyles(container.ownerDocument);
    this.container = container;
    this.options = {
      zoom: 'fit-width',
      gap: 16,
      textSelection: true,
      selectionColor: 'rgba(0, 110, 255, 0.32)',
      maxPixelRatio: 2,
      overscan: 1,
      ...options,
    };
    this.zoomMode = this.options.zoom;
    container.classList.add('xpdf-viewer');
    container.tabIndex = container.tabIndex >= 0 ? container.tabIndex : 0;
    container.style.setProperty('--xpdf-gap', `${this.options.gap}px`);
    container.dataset.tool = this._tool;
    this.pagesEl = container.ownerDocument.createElement('div');
    this.pagesEl.className = 'xpdf-pages';
    container.appendChild(this.pagesEl);
    this.bindEvents();
  }

  // ------------------------------------------------------------------ events

  on<K extends keyof ViewerEvents>(event: K, handler: Handler<ViewerEvents[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(handler);
    return () => this.off(event, handler);
  }

  off<K extends keyof ViewerEvents>(event: K, handler: Handler<ViewerEvents[K]>): void {
    this.listeners.get(event)?.delete(handler);
  }

  private emit<K extends keyof ViewerEvents>(event: K, data: ViewerEvents[K]): void {
    this.listeners.get(event)?.forEach((h) => {
      try {
        h(data);
      } catch (e) {
        console.error(e);
      }
    });
  }

  // ------------------------------------------------------------------ document

  /** The loaded document (or null). */
  get document(): PDFDocument | null {
    return this._doc;
  }

  get pageCount(): number {
    return this._doc?.pageCount ?? 0;
  }

  /** Index of the page most visible in the viewport. */
  get currentPage(): number {
    return this._current;
  }

  get zoom(): number {
    return this._zoom;
  }

  get tool(): ViewerTool {
    return this._tool;
  }

  /**
   * Open a document (URL, File, bytes…) or display an already-open {@link PDFDocument}.
   * Documents opened by the viewer are closed when another one is opened or on {@link destroy}.
   */
  async open(source: PDFSource | PDFDocument, options: { password?: string } = {}): Promise<PDFDocument> {
    const doc = source instanceof PDFDocument ? source : await PDF.open(source, options);
    if (this._doc && this.ownsDoc && this._doc !== doc) await this._doc.close();
    this._doc = doc;
    this.ownsDoc = !(source instanceof PDFDocument);
    this.search = null;
    this.selected = null;
    this.sel = null;
    this._current = 0;
    this.layout();
    this.container.scrollTop = 0;
    this.emit('load', { document: doc });
    this.emit('pagechange', { pageIndex: 0 });
    return doc;
  }

  /** Rebuild all page views (call after adding / removing / moving / rotating pages). */
  reload(): void {
    this.sel = null;
    this.layout();
    if (this._doc) this.emit('load', { document: this._doc });
  }

  private layout(): void {
    const doc = this._doc;
    const d = this.container.ownerDocument;
    this.removeMenuProxy();
    this.pagesEl.textContent = '';
    this.views = [];
    this.painted.clear();
    if (!doc) return;
    this._zoom = this.computeZoom(this.zoomMode);
    for (const page of doc.pages) {
      const el = d.createElement('div');
      el.className = 'xpdf-page';
      el.dataset.pageIndex = String(page.index);
      const mk = (cls: string) => {
        const l = d.createElement('div');
        l.className = `xpdf-layer ${cls}`;
        el.appendChild(l);
        return l;
      };
      const view: PageView = {
        page,
        el,
        canvas: null,
        hl: null,
        linkLayer: mk('xpdf-link-layer'),
        uiLayer: mk('xpdf-ui-layer'),
        renderedZoom: 0,
        renderToken: 0,
        linksBuilt: false,
        annotations: null,
        layout: null,
        layoutPromise: null,
      };
      this.sizeView(view);
      this.pagesEl.appendChild(el);
      this.views.push(view);
    }
    this.updateVisible();
  }

  private sizeView(v: PageView): void {
    v.el.style.width = `${Math.floor(v.page.width * this._zoom)}px`;
    v.el.style.height = `${Math.floor(v.page.height * this._zoom)}px`;
  }

  // ------------------------------------------------------------------ zoom & navigation

  private computeZoom(mode: ZoomMode): number {
    if (typeof mode === 'number') return Math.max(0.1, Math.min(10, mode));
    const doc = this._doc;
    if (!doc || !doc.pageCount) return 1;
    const ref = doc.getPage(Math.min(this._current, doc.pageCount - 1));
    const gap = this.options.gap;
    const availW = Math.max(100, this.container.clientWidth - gap * 2 - 2);
    const availH = Math.max(100, this.container.clientHeight - gap * 2);
    const maxW = Math.max(...doc.pages.map((p) => p.width));
    const fw = availW / maxW;
    return mode === 'fit-width' ? fw : Math.min(fw, availH / ref.height);
  }

  /** Set zoom: a factor (1 = 100%), `'fit-width'` or `'fit-page'`. Keeps the current scroll anchor. */
  setZoom(zoom: ZoomMode): void {
    this.zoomMode = zoom;
    const next = this.computeZoom(zoom);
    if (Math.abs(next - this._zoom) < 1e-4) return;
    const c = this.container;
    const anchorY = (c.scrollTop + c.clientHeight / 2) / Math.max(1, c.scrollHeight);
    const anchorX = (c.scrollLeft + c.clientWidth / 2) / Math.max(1, c.scrollWidth);
    this._zoom = next;
    for (const v of this.views) {
      this.sizeView(v);
      v.linksBuilt = false;
      v.linkLayer.textContent = '';
      this.drawAnnotationBox(v);
    }
    c.scrollTop = anchorY * c.scrollHeight - c.clientHeight / 2;
    c.scrollLeft = anchorX * c.scrollWidth - c.clientWidth / 2;
    this.repaintAll();
    this.emit('zoomchange', { zoom: next });
    this.updateVisible();
  }

  zoomIn(step = 1.25): void {
    this.setZoom(Math.min(10, this._zoom * step));
  }

  zoomOut(step = 1.25): void {
    this.setZoom(Math.max(0.1, this._zoom / step));
  }

  /** Scroll to a page; optionally to a point (page space) on it. */
  goToPage(index: number, point?: Partial<Point>, behavior: ScrollBehavior = 'auto'): void {
    const v = this.views[Math.max(0, Math.min(this.views.length - 1, index))];
    if (!v) return;
    const top = v.el.offsetTop + (point?.y ?? 0) * this._zoom - (point?.y !== undefined ? 40 : this.options.gap);
    const left = point?.x !== undefined ? v.el.offsetLeft + point.x * this._zoom - 40 : this.container.scrollLeft;
    this.container.scrollTo({ top, left, behavior });
  }

  nextPage(): void {
    this.goToPage(this._current + 1);
  }

  prevPage(): void {
    this.goToPage(this._current - 1);
  }

  // ------------------------------------------------------------------ rendering

  private updateVisible(): void {
    if (!this._doc || this.destroyed) return;
    const c = this.container;
    const over = c.clientHeight * this.options.overscan;
    const top = c.scrollTop - over;
    const bottom = c.scrollTop + c.clientHeight + over;
    const mid = c.scrollTop + c.clientHeight / 3;
    let current = this._current;
    let best = Infinity;
    for (const v of this.views) {
      const y0 = v.el.offsetTop;
      const y1 = y0 + v.el.offsetHeight;
      const visible = y1 >= top && y0 <= bottom;
      const dist = mid < y0 ? y0 - mid : mid > y1 ? mid - y1 : 0;
      if (dist < best) {
        best = dist;
        current = v.page.index;
      }
      if (visible) this.schedule(v);
      else if (v.canvas && (y1 < top - over * 2 || y0 > bottom + over * 2)) this.evict(v);
    }
    if (current !== this._current) {
      this._current = current;
      this.emit('pagechange', { pageIndex: current });
    }
  }

  private evict(v: PageView): void {
    v.canvas?.remove();
    v.canvas = null;
    v.renderedZoom = 0;
  }

  private schedule(v: PageView): void {
    if (v.renderedZoom === this._zoom && v.canvas) return;
    const token = ++v.renderToken;
    this.queue = this.queue.then(() => this.renderView(v, token)).catch((error) => this.emit('error', { error }));
  }

  private pixelRatio(): number {
    return Math.min(this.options.maxPixelRatio, globalThis.devicePixelRatio || 1);
  }

  private async renderView(v: PageView, token: number): Promise<void> {
    if (this.destroyed || token !== v.renderToken || !this._doc || this._doc.closed) return;
    const c = this.container;
    const over = c.clientHeight * (this.options.overscan + 1);
    const y0 = v.el.offsetTop;
    if (y0 + v.el.offsetHeight < c.scrollTop - over || y0 > c.scrollTop + c.clientHeight + over) return;
    const zoom = this._zoom;
    let scale = zoom * this.pixelRatio();
    // Keep each canvas under ~16 megapixels (browser limits & memory); CSS scales it up.
    const MAX_PIXELS = 16_777_216;
    const pixels = v.page.width * v.page.height * scale * scale;
    if (pixels > MAX_PIXELS) scale *= Math.sqrt(MAX_PIXELS / pixels);
    const img = await v.page.render({ scale });
    if (token !== v.renderToken || zoom !== this._zoom) return;
    const canvas = this.container.ownerDocument.createElement('canvas');
    canvas.className = 'xpdf-canvas';
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext('2d')!.putImageData(new ImageData(img.data as any, img.width, img.height), 0, 0);
    v.canvas?.remove();
    v.el.insertBefore(canvas, v.el.firstChild);
    v.canvas = canvas;
    v.renderedZoom = zoom;
    if (!v.linksBuilt) await this.buildLinkLayer(v);
    // prefetch glyph geometry so selection / cursor feedback is instant
    if (this.options.textSelection) void this.ensureLayout(v).catch(() => undefined);
    this.emit('pagerender', { pageIndex: v.page.index });
  }

  private ensureLayout(v: PageView): Promise<TextLayout> {
    if (v.layout) return Promise.resolve(v.layout);
    v.layoutPromise ??= v.page.getTextLayout().then((l) => {
      v.layout = l;
      v.layoutPromise = null;
      return l;
    });
    return v.layoutPromise;
  }

  private async buildLinkLayer(v: PageView): Promise<void> {
    v.linksBuilt = true;
    const links = await v.page.getLinks();
    const zoom = this._zoom;
    v.linkLayer.textContent = '';
    for (const link of links) {
      if (link.target.type === 'unknown') continue;
      const a = this.container.ownerDocument.createElement('a');
      this.place(a, link.rect, zoom);
      const t = link.target;
      if (t.type === 'url') {
        if (!/^(https?:|mailto:)/i.test(t.url)) continue; // never expose javascript:/file: etc.
        a.href = t.url;
        a.title = t.url;
        a.addEventListener('click', (e) => {
          e.preventDefault();
          (this.options.openUrl ?? ((u: string) => globalThis.open?.(u, '_blank', 'noopener')))(t.url);
        });
      } else if (t.type === 'page') {
        a.href = `#page=${t.pageIndex + 1}`;
        a.title = `Page ${t.pageIndex + 1}`;
        a.addEventListener('click', (e) => {
          e.preventDefault();
          this.goToPage(t.pageIndex, t.y !== undefined ? { y: t.y } : undefined);
        });
      } else continue;
      a.draggable = false;
      v.linkLayer.appendChild(a);
    }
  }

  private place(el: HTMLElement, r: Rect, zoom = this._zoom): void {
    el.style.left = `${r.x * zoom}px`;
    el.style.top = `${r.y * zoom}px`;
    el.style.width = `${r.width * zoom}px`;
    el.style.height = `${r.height * zoom}px`;
  }

  /** Re-render pages after the document was modified (all pages when omitted). */
  async refresh(pageIndex?: number | number[]): Promise<void> {
    const list = pageIndex === undefined ? this.views : ([] as number[]).concat(pageIndex).map((i) => this.views[i]).filter(Boolean);
    for (const v of list) {
      v.renderedZoom = 0;
      v.linksBuilt = false;
      v.annotations = null;
      // content may have changed: drop cached glyph geometry and any selection on the page
      v.layout = null;
      v.layoutPromise = null;
      if (this.sel && this.selectionPages().includes(v.page.index)) this.clearSelection();
      this.schedule(v);
    }
    await this.queue;
  }

  // ------------------------------------------------------------------ highlight canvas (selection + search)

  private repaintAll(): void {
    const pages = new Set<number>(this.painted);
    for (const p of this.selectionPages()) pages.add(p);
    for (const m of this.search?.matches ?? []) pages.add(m.pageIndex);
    pages.forEach((i) => this.repaint(i));
  }

  /** Redraw the highlight overlay of one page from the current selection & search state. */
  private repaint(pageIndex: number): void {
    const v = this.views[pageIndex];
    if (!v) return;
    const zoom = this._zoom;
    const items: { rects: Rect[]; color: string; outline?: string }[] = [];
    const s = this.search;
    if (s) {
      s.matches.forEach((m, i) => {
        if (m.pageIndex !== pageIndex) return;
        items.push(
          i === s.index
            ? { rects: m.rects, color: 'rgba(255, 150, 0, 0.75)', outline: 'rgba(230, 90, 0, 0.9)' }
            : { rects: m.rects, color: 'rgba(255, 220, 0, 0.55)' },
        );
      });
    }
    const range = this.pageRange(pageIndex);
    if (range && v.layout) {
      items.push({ rects: rangeRects(v.layout, range[0], range[1]), color: this.sel?.color ?? this.options.selectionColor });
    }
    if (!items.length) {
      if (v.hl) {
        v.hl.remove();
        v.hl = null;
      }
      this.painted.delete(pageIndex);
      return;
    }
    const dpr = this.pixelRatio();
    const w = Math.max(1, Math.round(v.page.width * zoom * dpr));
    const h = Math.max(1, Math.round(v.page.height * zoom * dpr));
    if (!v.hl) {
      v.hl = this.container.ownerDocument.createElement('canvas');
      v.hl.className = 'xpdf-highlight';
      v.el.insertBefore(v.hl, v.linkLayer);
    }
    if (v.hl.width !== w || v.hl.height !== h) {
      v.hl.width = w;
      v.hl.height = h;
    }
    const ctx = v.hl.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const k = zoom * dpr;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    for (const it of items) {
      // one path per group: overlapping line bands are painted once (no darker seams)
      ctx.fillStyle = it.color;
      ctx.beginPath();
      for (const r of it.rects) ctx.rect(r.x, r.y, r.width, r.height);
      ctx.fill('nonzero');
      if (it.outline) {
        ctx.strokeStyle = it.outline;
        ctx.lineWidth = 1.5 / zoom;
        for (const r of it.rects) ctx.strokeRect(r.x, r.y, r.width, r.height);
      }
    }
    this.painted.add(pageIndex);
  }

  // ------------------------------------------------------------------ search

  /** Search the document and highlight all matches. Resolves to the number of matches. */
  async find(query: string, options: SearchOptions = {}): Promise<number> {
    this.clearFind();
    if (!this._doc || !query) return 0;
    const matches = await this._doc.search(query, options);
    this.search = { query, options, matches, index: matches.length ? 0 : -1 };
    const first = matches.findIndex((m) => m.pageIndex >= this._current);
    if (first > 0) this.search.index = first;
    this.repaintAll();
    this.revealMatch();
    return matches.length;
  }

  /** Go to the next search match. */
  findNext(): void {
    this.stepMatch(1);
  }

  /** Go to the previous search match. */
  findPrevious(): void {
    this.stepMatch(-1);
  }

  clearFind(): void {
    const pages = new Set((this.search?.matches ?? []).map((m) => m.pageIndex));
    this.search = null;
    pages.forEach((p) => this.repaint(p));
    this.emit('searchchange', { query: '', total: 0, current: -1, match: null });
  }

  private stepMatch(dir: number): void {
    const s = this.search;
    if (!s || !s.matches.length) return;
    const prev = s.matches[s.index]?.pageIndex;
    s.index = (s.index + dir + s.matches.length) % s.matches.length;
    if (prev !== undefined) this.repaint(prev);
    this.repaint(s.matches[s.index].pageIndex);
    this.revealMatch();
  }

  private revealMatch(): void {
    const s = this.search;
    if (!s) return;
    const m = s.matches[s.index] ?? null;
    if (m) {
      const v = this.views[m.pageIndex];
      const r = m.rects[0];
      if (v && r) {
        const c = this.container;
        const y = v.el.offsetTop + r.y * this._zoom;
        if (y < c.scrollTop + 40 || y > c.scrollTop + c.clientHeight - 60) c.scrollTo({ top: y - c.clientHeight / 3 });
        const x = v.el.offsetLeft + r.x * this._zoom;
        if (x < c.scrollLeft || x > c.scrollLeft + c.clientWidth - 40) c.scrollTo({ left: x - 40 });
      }
    }
    this.emit('searchchange', { query: s.query, total: s.matches.length, current: s.index, match: m });
  }

  // ------------------------------------------------------------------ text selection

  /** Ordered [start, end] positions of the current selection. */
  private ordered(): [TextPosition, TextPosition] | null {
    const s = this.sel;
    if (!s) return null;
    return cmp(s.anchor, s.focus) <= 0 ? [s.anchor, s.focus] : [s.focus, s.anchor];
  }

  private selectionPages(): number[] {
    const o = this.ordered();
    if (!o) return [];
    const out: number[] = [];
    for (let i = o[0].pageIndex; i <= o[1].pageIndex; i++) out.push(i);
    return out;
  }

  /** `[start, end)` of the selection on one page, or null. */
  private pageRange(pageIndex: number): [number, number] | null {
    const o = this.ordered();
    if (!o) return null;
    const [a, b] = o;
    if (pageIndex < a.pageIndex || pageIndex > b.pageIndex) return null;
    const layout = this.views[pageIndex]?.layout;
    const n = layout?.chars.length ?? 0;
    const start = pageIndex === a.pageIndex ? a.offset : 0;
    const end = pageIndex === b.pageIndex ? b.offset : n;
    return end > start ? [start, end] : null;
  }

  /**
   * The current text selection with per-page ranges and highlight rects (page space).
   * Pages whose glyph geometry is not loaded yet are skipped.
   */
  getSelection(): ViewerSelection | null {
    const pages = this.selectionPages();
    if (!pages.length) return null;
    const ranges: ViewerSelection['ranges'] = [];
    for (const p of pages) {
      const r = this.pageRange(p);
      const layout = this.views[p]?.layout;
      if (!r || !layout) continue;
      ranges.push({ pageIndex: p, start: r[0], end: r[1], text: rangeText(layout, r[0], r[1]), rects: rangeRects(layout, r[0], r[1]) });
    }
    if (!ranges.length) return null;
    return { text: ranges.map((r) => r.text).join('\n').replace(/\n{3,}/g, '\n\n'), ranges };
  }

  /** Currently selected text. */
  getSelectedText(): string {
    return this.getSelection()?.text ?? '';
  }

  /** Select a character range on a page (e.g. a search match: `selectText(m.pageIndex, m.start, m.start + m.length)`). */
  async selectText(pageIndex: number, start: number, end: number): Promise<void> {
    const v = this.views[pageIndex];
    if (!v) return;
    await this.ensureLayout(v);
    this.setSelection({ anchor: { pageIndex, offset: start }, focus: { pageIndex, offset: end } });
  }

  /** Select all text of a page (default: the current page). */
  async selectAll(pageIndex = this._current): Promise<void> {
    const v = this.views[pageIndex];
    if (!v) return;
    const layout = await this.ensureLayout(v);
    this.setSelection({ anchor: { pageIndex, offset: 0 }, focus: { pageIndex, offset: layout.chars.length } });
  }

  clearSelection(): void {
    if (!this.sel) return;
    this.setSelection(null);
  }

  /** Copy the selected text to the clipboard. Resolves to the copied text. */
  async copySelection(): Promise<string> {
    const text = this.getSelectedText();
    if (text) await globalThis.navigator?.clipboard?.writeText(text);
    return text;
  }

  private setSelection(next: SelectionState | null, emit = true): void {
    this.removeMenuProxy();
    const before = new Set(this.selectionPages());
    this.sel = next;
    for (const p of this.selectionPages()) before.add(p);
    before.forEach((p) => this.repaint(p));
    if (emit) this.emitSelection();
  }

  private emitSelection(): void {
    const selection = this.sel && !this.sel.color ? this.getSelection() : null;
    this.emit('selectionchange', {
      text: selection?.text ?? '',
      pageIndex: selection ? selection.ranges[0].pageIndex : null,
      selection,
    });
  }

  // ------------------------------------------------------------------ native context menu

  /**
   * Runs on the press that is about to open the context menu. The selection only exists on canvas,
   * so the browser would offer its image menu; instead we put a transparent element holding the
   * selected text under the pointer and select it, which yields the browser's own text menu
   * (Copy, Look Up, Search, Translate…). "Copy" goes through the regular `copy` handler.
   */
  private prepareContextMenu(v: PageView | undefined, e: PointerEvent): void {
    if (!this.options.textSelection) return;
    const p = v && this.toPagePoint(v, e, false);
    const range = v && this.pageRange(v.page.index);
    const inside =
      !!p &&
      !!range &&
      !!v.layout &&
      rangeRects(v.layout, range[0], range[1]).some((r) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height);
    if (!inside) {
      // elsewhere: links keep their own menu; otherwise macOS selects the word under the pointer
      // and other platforms drop the selection (same as Chrome's PDF viewer)
      if (this._tool !== 'select' || (e.target as HTMLElement).closest?.('.xpdf-link-layer a')) return;
      const ch = isMac() && p && v.layout ? charAt(v.layout, p) : -1;
      if (!v?.layout || ch < 0 || !v.layout.chars[ch].text.trim()) return this.clearSelection();
      const pageIndex = v.page.index;
      const [start, end] = wordRange(v.layout, ch);
      this.setSelection({ anchor: { pageIndex, offset: start }, focus: { pageIndex, offset: end } });
    }
    const text = this.getSelectedText();
    const domSelection = this.container.ownerDocument.getSelection();
    if (!v || !text || !domSelection) return;
    const el = this.container.ownerDocument.createElement('div');
    el.className = 'xpdf-menu-proxy';
    el.setAttribute('aria-hidden', 'true');
    el.textContent = text;
    const box = v.el.getBoundingClientRect();
    // the pointer ends up over the first glyph of the (24px) proxy text
    el.style.left = `${e.clientX - box.left - 4}px`;
    el.style.top = `${e.clientY - box.top - 12}px`;
    v.el.appendChild(el);
    this.menuProxy = el;
    domSelection.selectAllChildren(el);
  }

  private removeMenuProxy(): void {
    const el = this.menuProxy;
    if (!el) return;
    this.menuProxy = null;
    const s = el.ownerDocument.getSelection();
    if (s && el.contains(s.anchorNode)) s.removeAllRanges();
    el.remove();
  }

  // ------------------------------------------------------------------ annotations

  /** The annotation currently selected with the select tool. */
  get selectedAnnotation(): Annotation | null {
    return this.selected;
  }

  selectAnnotation(annotation: Annotation | null): void {
    const prev = this.selected;
    this.selected = annotation;
    if (prev) this.drawAnnotationBox(this.views[prev.pageIndex]);
    if (annotation) this.drawAnnotationBox(this.views[annotation.pageIndex]);
    this.emit('annotationselect', { annotation });
  }

  /** Delete the selected annotation. */
  async deleteSelectedAnnotation(): Promise<void> {
    const a = this.selected;
    if (!a || !this._doc) return;
    await this._doc.getPage(a.pageIndex).removeAnnotation(a.id);
    this.selectAnnotation(null);
    await this.refresh(a.pageIndex);
    this.emit('annotationremove', { annotation: a });
  }

  private drawAnnotationBox(v: PageView | undefined): void {
    if (!v) return;
    v.uiLayer.querySelectorAll('.xpdf-sel-box').forEach((n) => n.remove());
    const a = this.selected;
    if (!a || a.pageIndex !== v.page.index) return;
    const box = this.container.ownerDocument.createElement('div');
    box.className = 'xpdf-sel-box';
    this.place(box, a.rect);
    v.uiLayer.appendChild(box);
  }

  private async annotationAt(v: PageView, p: Point): Promise<Annotation | null> {
    v.annotations ??= await v.page.getAnnotations();
    return (
      [...v.annotations]
        .reverse()
        .find(
          (a) =>
            !['link', 'widget', 'popup'].includes(a.type) &&
            p.x >= a.rect.x &&
            p.x <= a.rect.x + a.rect.width &&
            p.y >= a.rect.y &&
            p.y <= a.rect.y + a.rect.height,
        ) ?? null
    );
  }

  // ------------------------------------------------------------------ tools

  /** Switch interaction mode. */
  setTool(tool: ViewerTool, style?: ToolStyle): void {
    this._tool = tool;
    if (style) this.toolStyle = { ...this.toolStyle, ...style };
    this.container.dataset.tool = tool;
    this.container.style.cursor = '';
    this.emit('toolchange', { tool });
  }

  private viewAt(target: EventTarget | null): PageView | undefined {
    const el = (target as HTMLElement | null)?.closest?.('.xpdf-page') as HTMLElement | null;
    if (!el) return undefined;
    return this.views[Number(el.dataset.pageIndex)];
  }

  /** The page under (or nearest to) a client position — used while dragging across pages. */
  private viewNear(clientX: number, clientY: number): PageView | undefined {
    let best: PageView | undefined;
    let bestD = Infinity;
    for (const v of this.views) {
      const r = v.el.getBoundingClientRect();
      if (r.bottom < -2000 || r.top > globalThis.innerHeight + 2000) continue;
      const dy = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
      const dx = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0;
      const d = dy * 4 + dx;
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
    return best;
  }

  private toPagePoint(v: PageView, e: { clientX: number; clientY: number }, clamp = true): Point {
    const r = v.el.getBoundingClientRect();
    const x = (e.clientX - r.left) / this._zoom;
    const y = (e.clientY - r.top) / this._zoom;
    if (!clamp) return { x, y };
    return { x: Math.max(0, Math.min(v.page.width, x)), y: Math.max(0, Math.min(v.page.height, y)) };
  }

  private bindEvents(): void {
    const c = this.container;
    const onScroll = () => {
      if (this.scrollRaf) return;
      this.scrollRaf = requestAnimationFrame(() => {
        this.scrollRaf = 0;
        this.updateVisible();
      });
    };
    c.addEventListener('scroll', onScroll, { passive: true });
    this.cleanup.push(() => c.removeEventListener('scroll', onScroll));

    if (typeof ResizeObserver !== 'undefined') {
      let lastW = c.clientWidth;
      this.resizeObs = new ResizeObserver(() => {
        if (typeof this.zoomMode === 'string' && Math.abs(c.clientWidth - lastW) > 2) {
          lastW = c.clientWidth;
          this.setZoom(this.zoomMode);
        } else this.updateVisible();
      });
      this.resizeObs.observe(c);
    }

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      this.setZoom(this._zoom * Math.exp(-e.deltaY * 0.002));
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    this.cleanup.push(() => c.removeEventListener('wheel', onWheel));

    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected) {
        e.preventDefault();
        void this.deleteSelectedAnnotation();
      } else if (e.key === 'Escape') {
        this.selectAnnotation(null);
        this.clearSelection();
      } else if (mod && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        this.zoomIn();
      } else if (mod && e.key === '-') {
        e.preventDefault();
        this.zoomOut();
      } else if (mod && e.key.toLowerCase() === 'a' && this.options.textSelection) {
        e.preventDefault();
        void this.selectAll();
      }
    };
    c.addEventListener('keydown', onKey);
    this.cleanup.push(() => c.removeEventListener('keydown', onKey));

    // Ctrl/⌘+C: with no DOM selection Chrome targets <body>, so listen on the document and
    // only answer when the viewer has focus.
    const doc = c.ownerDocument;
    const onCopy = (e: ClipboardEvent) => {
      if (!c.contains(doc.activeElement)) return;
      const text = this.getSelectedText();
      if (!text || !e.clipboardData) return;
      e.preventDefault();
      e.clipboardData.setData('text/plain', text);
    };
    doc.addEventListener('copy', onCopy);
    this.cleanup.push(() => doc.removeEventListener('copy', onCopy));

    // I-beam cursor over text
    const onHover = (e: PointerEvent) => {
      // the menu is closed: stop covering the page, but keep the DOM selection for a pending menu command
      if (!e.buttons && this.menuProxy) this.menuProxy.style.pointerEvents = 'none';
      if (e.buttons || this._tool !== 'select' || !this.options.textSelection) return;
      const v = this.viewAt(e.target);
      const overLink = (e.target as HTMLElement).closest?.('.xpdf-link-layer a');
      const text = !!v?.layout && !overLink && isOverText(v.layout, this.toPagePoint(v, e, false));
      const cur = text ? 'text' : '';
      if (c.style.cursor !== cur) c.style.cursor = cur;
    };
    c.addEventListener('pointermove', onHover);
    this.cleanup.push(() => c.removeEventListener('pointermove', onHover));

    const onDown = (e: PointerEvent) => {
      const v = this.viewAt(e.target); // before the proxy (a possible target) is detached
      this.removeMenuProxy();
      // Ctrl+click is a secondary click on macOS
      if (e.pointerType !== 'touch' && (e.button === 2 || (e.button === 0 && e.ctrlKey && isMac()))) {
        c.focus({ preventScroll: true });
        return this.prepareContextMenu(v, e);
      }
      if (e.button !== 0) return;
      const onLink = (e.target as HTMLElement).closest?.('.xpdf-link-layer a');
      if (onLink && (this._tool === 'select' || this._tool === 'pan')) return;
      c.focus({ preventScroll: true });
      if (this._tool === 'pan') return this.startPan(e);
      if (!v) {
        if (this._tool === 'select') this.clearSelection();
        return;
      }
      e.preventDefault(); // no native drag / DOM selection
      if (this._tool === 'select' || MARKUP_TOOLS.has(this._tool)) return void this.startTextDrag(v, e);
      this.startTool(v, e);
    };
    c.addEventListener('pointerdown', onDown);
    this.cleanup.push(() => c.removeEventListener('pointerdown', onDown));
    // keep the browser from starting its own selection inside the viewer
    const onSelectStart = (e: Event) => e.preventDefault();
    c.addEventListener('selectstart', onSelectStart);
    this.cleanup.push(() => c.removeEventListener('selectstart', onSelectStart));
  }

  private startPan(e: PointerEvent): void {
    const c = this.container;
    const sx = e.clientX, sy = e.clientY, sl = c.scrollLeft, st = c.scrollTop;
    c.classList.add('xpdf-panning');
    const move = (ev: PointerEvent) => {
      c.scrollLeft = sl - (ev.clientX - sx);
      c.scrollTop = st - (ev.clientY - sy);
    };
    const up = () => {
      c.classList.remove('xpdf-panning');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  /**
   * Text selection by dragging (select tool) — also drives the text-markup tools, which turn the
   * selection into highlight / underline / strikeout / squiggly annotations or a redaction.
   * Double-click selects a word, triple-click a line, Shift+click extends.
   */
  private async startTextDrag(v: PageView, e: PointerEvent): Promise<void> {
    const tool = this._tool;
    const markup = MARKUP_TOOLS.has(tool);
    if (!this.options.textSelection && !markup) {
      // selection disabled: only annotation picking
      const hit = await this.annotationAt(v, this.toPagePoint(v, e));
      this.selectAnnotation(hit);
      return;
    }
    const c = this.container;
    const sx = e.clientX, sy = e.clientY;
    const start = this.toPagePoint(v, e);
    const layout = await this.ensureLayout(v);
    const offset = hitOffset(layout, start);
    const color = markup ? this.markupColor(tool) : undefined;

    // multi-click: word / line
    const lc = this.lastClick;
    const now = performance.now();
    lc.count = now - lc.t < 450 && Math.hypot(e.clientX - lc.x, e.clientY - lc.y) < 6 ? lc.count + 1 : 1;
    Object.assign(lc, { t: now, x: e.clientX, y: e.clientY });
    const clicks = lc.count > 3 ? 1 : lc.count;
    if (!markup && clicks >= 2 && offset !== null) {
      const ch = charAt(layout, start, 2);
      const idx = ch >= 0 ? ch : Math.max(0, offset - 1);
      const [s, en] = clicks === 2 ? wordRange(layout, idx) : lineRange(layout, idx);
      this.setSelection({ anchor: { pageIndex: v.page.index, offset: s }, focus: { pageIndex: v.page.index, offset: en } });
      return;
    }

    const extend = e.shiftKey && !markup && this.sel;
    let anchor: TextPosition | null =
      extend ? this.sel!.anchor : offset === null ? null : { pageIndex: v.page.index, offset };
    let focus: TextPosition | null = anchor;
    if (extend && offset !== null) focus = { pageIndex: v.page.index, offset };
    if (!extend) this.setSelection(null, false);
    if (extend && anchor && focus) this.setSelection({ anchor, focus });

    let lastX = e.clientX, lastY = e.clientY;
    let dragged = false;
    let raf = 0;

    const update = () => {
      const pv = this.viewNear(lastX, lastY);
      if (!pv) return;
      if (!pv.layout) {
        void this.ensureLayout(pv).then(update);
        return;
      }
      const off = hitOffset(pv.layout, this.toPagePoint(pv, { clientX: lastX, clientY: lastY }));
      if (off === null) return;
      const pos = { pageIndex: pv.page.index, offset: off };
      if (!anchor) anchor = pos;
      focus = pos;
      this.setSelection({ anchor, focus, color }, false);
    };

    // auto-scroll when dragging near the container edges
    const autoScroll = () => {
      raf = 0;
      const r = c.getBoundingClientRect();
      const edge = 36;
      let dy = 0;
      if (lastY < r.top + edge) dy = -Math.ceil((r.top + edge - lastY) / 3);
      else if (lastY > r.bottom - edge) dy = Math.ceil((lastY - (r.bottom - edge)) / 3);
      if (dy) {
        c.scrollTop += dy;
        update();
        raf = requestAnimationFrame(autoScroll);
      }
    };

    const move = (ev: PointerEvent) => {
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (!dragged && Math.hypot(lastX - sx, lastY - sy) < 3) return;
      dragged = true;
      update();
      if (!raf) raf = requestAnimationFrame(autoScroll);
    };
    const up = async (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (raf) cancelAnimationFrame(raf);
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (!dragged) {
        if (extend) return this.emitSelection();
        // plain click: pick an annotation (select tool) and clear any text selection
        this.setSelection(null);
        if (tool === 'select') this.selectAnnotation(await this.annotationAt(v, start));
        return;
      }
      update();
      if (!markup) {
        if (this.sel && anchor && focus && cmp(anchor, focus) === 0) this.setSelection(null);
        else this.emitSelection();
        return;
      }
      // markup tools: convert the selection into annotations / redactions, page by page
      const selection = this.getSelection();
      this.setSelection(null, false);
      if (!selection) return;
      try {
        for (const r of selection.ranges) {
          if (!r.rects.length) continue;
          const page = this.views[r.pageIndex].page;
          if (tool === 'redact') {
            await page.redact(r.rects);
            await this.refresh(r.pageIndex);
            continue;
          }
          const style = this.toolStyle;
          const anns = await page.highlight(r.rects, {
            style: tool as 'highlight',
            color: style.color,
            opacity: style.opacity,
            author: this.options.author,
            contents: r.text,
          });
          await this.created(this.views[r.pageIndex], anns);
        }
      } catch (error) {
        this.emit('error', { error });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  private markupColor(tool: ViewerTool): string {
    const c = this.toolStyle.color;
    const base = c ? this.cssColor(c, '#ffd400') : tool === 'redact' ? '#000000' : tool === 'highlight' ? '#ffd400' : '#e53935';
    // translucent preview of the tool colour
    if (base.startsWith('#') && (base.length === 7 || base.length === 4)) {
      const hex = base.length === 4 ? base.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3') : base;
      const n = parseInt(hex.slice(1), 16);
      return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${tool === 'redact' ? 0.5 : 0.45})`;
    }
    return base;
  }

  private async created(v: PageView, annotation: Annotation | Annotation[]): Promise<void> {
    await this.refresh(v.page.index);
    for (const a of ([] as Annotation[]).concat(annotation)) this.emit('annotationcreate', { annotation: a });
  }

  private svg(v: PageView): SVGSVGElement {
    const s = this.container.ownerDocument.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
    v.uiLayer.appendChild(s);
    return s;
  }

  private cssColor(c: ColorInput | undefined, fallback: string): string {
    if (!c) return fallback;
    return typeof c === 'string' ? c : `rgb(${c.r},${c.g},${c.b})`;
  }

  /** Drawing tools: ink, rect, ellipse, note, text, redact-area. */
  private startTool(v: PageView, e: PointerEvent): void {
    const tool = this._tool;
    const start = this.toPagePoint(v, e);
    const style = this.toolStyle;
    const zoom = this._zoom;
    const author = this.options.author;
    const page = v.page;
    const run = (p: Promise<unknown>) => p.catch((error) => this.emit('error', { error }));

    if (tool === 'note' || tool === 'text') {
      const ask = this.options.requestText ?? ((k: string) => globalThis.prompt?.(k === 'note' ? 'Comment:' : 'Text:') ?? null);
      run(
        (async () => {
          const text = await ask(tool);
          if (!text) return;
          const a =
            tool === 'note'
              ? await page.addNote(start, text, { color: style.color, author })
              : await page.addFreeText(
                  { x: start.x, y: start.y, width: Math.max(80, text.length * (style.fontSize ?? 14) * 0.55), height: (style.fontSize ?? 14) * 1.6 },
                  text,
                  { fontSize: style.fontSize, fontColor: style.color ?? '#000000' },
                );
          await this.created(v, a);
        })(),
      );
      return;
    }

    const svg = this.svg(v);
    const points: Point[] = [start];
    let current = start;
    const draw = () => {
      svg.textContent = '';
      const w = String((style.width ?? 2) * zoom);
      if (tool === 'ink') {
        const path = document.createElementNS(SVG_NS, 'polyline');
        path.setAttribute('points', points.map((p) => `${p.x * zoom},${p.y * zoom}`).join(' '));
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', this.cssColor(style.color, '#1e88e5'));
        path.setAttribute('stroke-width', w);
        path.setAttribute('stroke-linecap', 'round');
        path.setAttribute('stroke-linejoin', 'round');
        svg.appendChild(path);
        return;
      }
      const r = rectOf(start, current);
      const shape = document.createElementNS(SVG_NS, tool === 'ellipse' ? 'ellipse' : 'rect');
      if (tool === 'ellipse') {
        shape.setAttribute('cx', String((r.x + r.width / 2) * zoom));
        shape.setAttribute('cy', String((r.y + r.height / 2) * zoom));
        shape.setAttribute('rx', String((r.width / 2) * zoom));
        shape.setAttribute('ry', String((r.height / 2) * zoom));
      } else {
        shape.setAttribute('x', String(r.x * zoom));
        shape.setAttribute('y', String(r.y * zoom));
        shape.setAttribute('width', String(r.width * zoom));
        shape.setAttribute('height', String(r.height * zoom));
      }
      shape.setAttribute('fill', tool === 'redact-area' ? 'rgba(0,0,0,.45)' : 'none');
      shape.setAttribute('stroke', this.cssColor(style.color, tool === 'redact-area' ? '#000' : '#e53935'));
      shape.setAttribute('stroke-width', w);
      svg.appendChild(shape);
    };
    const move = (ev: PointerEvent) => {
      current = this.toPagePoint(v, ev);
      if (tool === 'ink') points.push(current);
      draw();
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      current = this.toPagePoint(v, ev);
      run(
        (async () => {
          try {
            if (tool === 'ink') {
              if (points.length < 2) return;
              await this.created(v, await page.addInk([simplify(points, 0.4 / zoom)], { color: style.color, width: style.width, opacity: style.opacity }));
            } else {
              const r = rectOf(start, current);
              if (r.width < 3 || r.height < 3) return;
              if (tool === 'redact-area') {
                await page.redact([r]);
                await this.refresh(page.index);
                return;
              }
              const a = await page.addShape(tool === 'ellipse' ? 'circle' : 'square', r, { color: style.color, width: style.width, opacity: style.opacity });
              await this.created(v, a);
            }
          } finally {
            svg.remove();
          }
        })(),
      );
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  // ------------------------------------------------------------------ teardown

  /** Remove the viewer from the DOM and release resources (closes documents it opened). */
  async destroy(): Promise<void> {
    this.destroyed = true;
    this.removeMenuProxy();
    this.cleanup.forEach((f) => f());
    this.resizeObs?.disconnect();
    this.container.classList.remove('xpdf-viewer');
    this.pagesEl.remove();
    if (this._doc && this.ownsDoc) await this._doc.close();
    this._doc = null;
    this.listeners.clear();
  }
}

const isMac = () => /Mac/.test(globalThis.navigator?.platform ?? '');

function rectOf(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/** Drop points closer than `tol` to keep ink annotations small. */
function simplify(points: Point[], tol: number): Point[] {
  const out: Point[] = [points[0]];
  for (const p of points.slice(1)) {
    const last = out[out.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) >= tol) out.push(p);
  }
  if (out.length === 1 && points.length > 1) out.push(points[points.length - 1]);
  return out;
}
