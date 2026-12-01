import { PDF } from '../core/pdf';
import { PDFDocument } from '../core/document';
import type { PDFPage } from '../core/page';
import type { PDFSource } from '../core/source';
import type { Annotation, ColorInput, Point, Rect, SearchMatch, SearchOptions, TextRange } from '../core/types';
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
  /** Build a transparent text layer for native selection / copy. Default true. */
  textLayer?: boolean;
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

export interface ViewerEvents {
  /** Document loaded (or re-laid out after `reload()`). */
  load: { document: PDFDocument };
  /** The page most visible in the viewport changed. */
  pagechange: { pageIndex: number };
  zoomchange: { zoom: number };
  toolchange: { tool: ViewerTool };
  /** Native text selection changed (select tool). */
  selectionchange: { text: string; pageIndex: number | null };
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
  canvas: HTMLCanvasElement | null;
  textLayer: HTMLDivElement;
  searchLayer: HTMLDivElement;
  linkLayer: HTMLDivElement;
  uiLayer: HTMLDivElement;
  renderedZoom: number;
  renderToken: number;
  textBuilt: boolean;
  linksBuilt: boolean;
  annotations: Annotation[] | null;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
let measureCtx: CanvasRenderingContext2D | null = null;

/**
 * A complete, framework-agnostic PDF viewer: virtualized rendering, native text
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
  private cleanup: (() => void)[] = [];
  private destroyed = false;

  constructor(container: HTMLElement, options: ViewerOptions = {}) {
    injectStyles(container.ownerDocument);
    this.container = container;
    this.options = { zoom: 'fit-width', gap: 16, textLayer: true, maxPixelRatio: 2, overscan: 1, ...options };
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
    this._current = 0;
    this.layout();
    this.container.scrollTop = 0;
    this.emit('load', { document: doc });
    this.emit('pagechange', { pageIndex: 0 });
    return doc;
  }

  /** Rebuild all page views (call after adding / removing / moving pages). */
  reload(): void {
    this.layout();
    if (this._doc) this.emit('load', { document: this._doc });
  }

  private layout(): void {
    const doc = this._doc;
    const d = this.container.ownerDocument;
    this.pagesEl.textContent = '';
    this.views = [];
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
        searchLayer: mk('xpdf-search-layer'),
        textLayer: mk('xpdf-text-layer'),
        linkLayer: mk('xpdf-link-layer'),
        uiLayer: mk('xpdf-ui-layer'),
        renderedZoom: 0,
        renderToken: 0,
        textBuilt: false,
        linksBuilt: false,
        annotations: null,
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
      v.textBuilt = false;
      v.linksBuilt = false;
      v.textLayer.textContent = '';
      v.linkLayer.textContent = '';
      this.drawSearch(v);
      this.drawSelection(v);
    }
    c.scrollTop = anchorY * c.scrollHeight - c.clientHeight / 2;
    c.scrollLeft = anchorX * c.scrollWidth - c.clientWidth / 2;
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

  private async renderView(v: PageView, token: number): Promise<void> {
    if (this.destroyed || token !== v.renderToken || !this._doc || this._doc.closed) return;
    // still visible?
    const c = this.container;
    const over = c.clientHeight * (this.options.overscan + 1);
    const y0 = v.el.offsetTop;
    if (y0 + v.el.offsetHeight < c.scrollTop - over || y0 > c.scrollTop + c.clientHeight + over) return;
    const zoom = this._zoom;
    let scale = zoom * Math.min(this.options.maxPixelRatio, globalThis.devicePixelRatio || 1);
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
    if (this.options.textLayer && !v.textBuilt) await this.buildTextLayer(v);
    if (!v.linksBuilt) await this.buildLinkLayer(v);
    this.emit('pagerender', { pageIndex: v.page.index });
  }

  private async buildTextLayer(v: PageView): Promise<void> {
    v.textBuilt = true;
    const layout = await v.page.getTextLayout();
    const zoom = this._zoom;
    const frag = this.container.ownerDocument.createDocumentFragment();
    measureCtx ??= this.container.ownerDocument.createElement('canvas').getContext('2d');
    for (const line of layout.lines) {
      const text = line.text.replace(/[\r\n]+/g, '');
      if (!text.trim()) continue;
      const r = line.rect;
      const vertical = r.height > r.width * 1.5 && text.length > 2;
      const span = this.container.ownerDocument.createElement('span');
      span.textContent = text + ' ';
      const fontPx = (vertical ? r.width : r.height) * zoom;
      span.style.fontSize = `${fontPx}px`;
      span.style.fontFamily = 'sans-serif';
      span.style.left = `${(vertical ? r.x + r.width : r.x) * zoom}px`;
      span.style.top = `${r.y * zoom}px`;
      let scaleX = 1;
      if (measureCtx) {
        measureCtx.font = `${fontPx}px sans-serif`;
        const w = measureCtx.measureText(text).width;
        if (w > 0) scaleX = ((vertical ? r.height : r.width) * zoom) / w;
      }
      span.style.transform = vertical ? `rotate(90deg) scaleX(${scaleX})` : `scaleX(${scaleX})`;
      span.dataset.start = String(line.start);
      frag.appendChild(span);
    }
    v.textLayer.textContent = '';
    v.textLayer.appendChild(frag);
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
      }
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
      v.textBuilt = false;
      v.linksBuilt = false;
      v.annotations = null;
      this.schedule(v);
    }
    await this.queue;
  }

  // ------------------------------------------------------------------ search

  /** Search the document and highlight all matches. Resolves to the number of matches. */
  async find(query: string, options: SearchOptions = {}): Promise<number> {
    this.clearFind();
    if (!this._doc || !query) return 0;
    const matches = await this._doc.search(query, options);
    this.search = { query, options, matches, index: matches.length ? 0 : -1 };
    // start at the first match at/after the current page
    const first = matches.findIndex((m) => m.pageIndex >= this._current);
    if (first > 0) this.search.index = first;
    this.views.forEach((v) => this.drawSearch(v));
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
    this.search = null;
    this.views.forEach((v) => (v.searchLayer.textContent = ''));
    this.emit('searchchange', { query: '', total: 0, current: -1, match: null });
  }

  private stepMatch(dir: number): void {
    const s = this.search;
    if (!s || !s.matches.length) return;
    s.index = (s.index + dir + s.matches.length) % s.matches.length;
    this.views.forEach((v) => this.drawSearch(v));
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

  private drawSearch(v: PageView): void {
    v.searchLayer.textContent = '';
    const s = this.search;
    if (!s) return;
    s.matches.forEach((m, i) => {
      if (m.pageIndex !== v.page.index) return;
      for (const r of m.rects) {
        const d = this.container.ownerDocument.createElement('div');
        if (i === s.index) d.className = 'current';
        this.place(d, r);
        v.searchLayer.appendChild(d);
      }
    });
  }

  // ------------------------------------------------------------------ selection

  /** Currently selected text (native selection in the text layer). */
  getSelectedText(): string {
    const sel = this.container.ownerDocument.getSelection();
    if (!sel || sel.isCollapsed || !this.container.contains(sel.anchorNode)) return '';
    return sel.toString().replace(/ +\n/g, '\n');
  }

  /** The annotation currently selected with the select tool. */
  get selectedAnnotation(): Annotation | null {
    return this.selected;
  }

  selectAnnotation(annotation: Annotation | null): void {
    const prev = this.selected;
    this.selected = annotation;
    if (prev) this.drawSelection(this.views[prev.pageIndex]);
    if (annotation) this.drawSelection(this.views[annotation.pageIndex]);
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

  private drawSelection(v: PageView | undefined): void {
    if (!v) return;
    v.uiLayer.querySelectorAll('.xpdf-sel-box').forEach((n) => n.remove());
    const a = this.selected;
    if (!a || a.pageIndex !== v.page.index) return;
    const box = this.container.ownerDocument.createElement('div');
    box.className = 'xpdf-sel-box';
    this.place(box, a.rect);
    v.uiLayer.appendChild(box);
  }

  // ------------------------------------------------------------------ tools

  /** Switch interaction mode. */
  setTool(tool: ViewerTool, style?: ToolStyle): void {
    this._tool = tool;
    if (style) this.toolStyle = { ...this.toolStyle, ...style };
    this.container.dataset.tool = tool;
    if (tool !== 'select') this.container.ownerDocument.getSelection()?.removeAllRanges();
    this.emit('toolchange', { tool });
  }

  private viewAt(target: EventTarget | null): PageView | undefined {
    const el = (target as HTMLElement | null)?.closest?.('.xpdf-page') as HTMLElement | null;
    if (!el) return undefined;
    return this.views[Number(el.dataset.pageIndex)];
  }

  private toPagePoint(v: PageView, e: { clientX: number; clientY: number }): Point {
    const r = v.el.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(v.page.width, (e.clientX - r.left) / this._zoom)),
      y: Math.max(0, Math.min(v.page.height, (e.clientY - r.top) / this._zoom)),
    };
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
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected) {
        e.preventDefault();
        void this.deleteSelectedAnnotation();
      } else if (e.key === 'Escape') {
        this.selectAnnotation(null);
        this.container.ownerDocument.getSelection()?.removeAllRanges();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        this.zoomIn();
      } else if ((e.ctrlKey || e.metaKey) && e.key === '-') {
        e.preventDefault();
        this.zoomOut();
      }
    };
    c.addEventListener('keydown', onKey);
    this.cleanup.push(() => c.removeEventListener('keydown', onKey));

    const onSelChange = () => {
      if (this._tool !== 'select') return;
      const sel = c.ownerDocument.getSelection();
      if (!sel || !c.contains(sel.anchorNode)) return;
      const v = this.viewAt(sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement ?? null);
      this.emit('selectionchange', { text: this.getSelectedText(), pageIndex: v ? v.page.index : null });
    };
    c.ownerDocument.addEventListener('selectionchange', onSelChange);
    this.cleanup.push(() => c.ownerDocument.removeEventListener('selectionchange', onSelChange));

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement).closest?.('.xpdf-link-layer a') && (this._tool === 'select' || this._tool === 'pan')) return;
      if (this._tool === 'pan') return this.startPan(e);
      const v = this.viewAt(e.target);
      if (!v) return;
      if (this._tool === 'select') return this.startSelect(v, e);
      e.preventDefault();
      this.startTool(v, e);
    };
    c.addEventListener('pointerdown', onDown);
    this.cleanup.push(() => c.removeEventListener('pointerdown', onDown));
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

  /** Select tool: a click without drag selects an annotation under the cursor. */
  private startSelect(v: PageView, e: PointerEvent): void {
    const sx = e.clientX, sy = e.clientY;
    const up = async (ev: PointerEvent) => {
      window.removeEventListener('pointerup', up);
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 3) return;
      const p = this.toPagePoint(v, ev);
      v.annotations ??= await v.page.getAnnotations();
      const hit = [...v.annotations]
        .reverse()
        .find((a) => !['link', 'widget', 'popup'].includes(a.type) && p.x >= a.rect.x && p.x <= a.rect.x + a.rect.width && p.y >= a.rect.y && p.y <= a.rect.y + a.rect.height);
      this.selectAnnotation(hit ?? null);
    };
    window.addEventListener('pointerup', up);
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
              : await page.addFreeText({ x: start.x, y: start.y, width: Math.max(80, text.length * (style.fontSize ?? 14) * 0.55), height: (style.fontSize ?? 14) * 1.6 }, text, {
                  fontSize: style.fontSize,
                  fontColor: style.color ?? '#000000',
                });
          await this.created(v, a);
        })(),
      );
      return;
    }

    const isMarkup = tool === 'highlight' || tool === 'underline' || tool === 'strikeout' || tool === 'squiggly' || tool === 'redact';
    const svg = this.svg(v);
    let points: Point[] = [start];
    let current = start;
    let range: TextRange | null = null;
    let pending = false;
    const draw = async () => {
      const color = this.cssColor(style.color, tool === 'redact' ? '#000' : tool === 'highlight' ? '#ffd400' : '#e53935');
      if (isMarkup) {
        if (pending) return;
        pending = true;
        range = await page.getSelection(start, current);
        pending = false;
        svg.textContent = '';
        for (const r of range?.rects ?? []) {
          const rect = document.createElementNS(SVG_NS, 'rect');
          rect.setAttribute('x', String(r.x * zoom));
          rect.setAttribute('y', String(r.y * zoom));
          rect.setAttribute('width', String(r.width * zoom));
          rect.setAttribute('height', String(r.height * zoom));
          rect.setAttribute('fill', color);
          rect.setAttribute('fill-opacity', tool === 'redact' ? '0.5' : '0.4');
          svg.appendChild(rect);
        }
        return;
      }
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
      } else {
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
      }
    };
    const move = (ev: PointerEvent) => {
      current = this.toPagePoint(v, ev);
      if (tool === 'ink') points.push(current);
      void draw();
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      current = this.toPagePoint(v, ev);
      run(
        (async () => {
          try {
            if (isMarkup) {
              const sel = await page.getSelection(start, current);
              if (!sel || !sel.rects.length || Math.hypot(current.x - start.x, current.y - start.y) < 2) return;
              if (tool === 'redact') {
                await page.redact(sel.rects);
                await this.refresh(page.index);
                return;
              }
              const anns = await page.highlight(sel.rects, { style: tool, color: style.color, opacity: style.opacity, author, contents: sel.text });
              await this.created(v, anns);
            } else if (tool === 'ink') {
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
    points = [start];
  }

  // ------------------------------------------------------------------ teardown

  /** Remove the viewer from the DOM and release resources (closes documents it opened). */
  async destroy(): Promise<void> {
    this.destroyed = true;
    this.cleanup.forEach((f) => f());
    this.resizeObs?.disconnect();
    this.container.classList.remove('xpdf-viewer');
    this.pagesEl.remove();
    if (this._doc && this.ownsDoc) await this._doc.close();
    this._doc = null;
    this.listeners.clear();
  }
}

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
