import { PDF } from '../core/pdf';
import { PDFDocument, type PageRef } from '../core/document';
import { PDFError } from '../core/errors';
import type { PDFPage } from '../core/page';
import type { PDFSource } from '../core/source';
import { charAt, hitOffset, isOverText, isVertical, lineRange, rangeRects, rangeText, wordRange } from '../core/text-geometry';
import type { Annotation, AnnotationInput, AnnotationPatch, ColorInput, OpenOptions, Point, Rect, SearchMatch, SearchOptions, TextLayout } from '../core/types';
import { AnnotationLayer, annotationLabel } from './annotations';
import { ContentEditor } from './content-editor';
import { drag } from './drag';
import { DEFAULT_LABELS, type ViewerLabels } from './editors';
import { FormLayer } from './forms';
import { contains, manipulation, MARKUP_TYPES } from './geometry';
import { History, type HistoryState } from './history';
import { printDocument, type PrintOptions } from './print';
import { injectStyles } from './styles';
import { cssColor, Tools } from './tools';
import { Transformer } from './transformer';
import type { PagePosition, PageTheme, PageView, SpreadMode, TextPosition, ToolStyle, ViewerEvents, ViewerOptions, ViewerSelection, ViewerTool, ZoomMode } from './types';

type Handler<T> = (ev: T) => void;

interface SelectionState {
  anchor: TextPosition;
  focus: TextPosition;
  /** Colour override while a markup tool is dragging. */
  color?: string;
}

const MARKUP_TOOLS = new Set<ViewerTool>(['highlight', 'underline', 'strikeout', 'squiggly', 'redact']);
const MARKUP_LABELS = { highlight: 'Highlight', underline: 'Underline', strikeout: 'Strikethrough', squiggly: 'Squiggly underline', redact: 'Redact' };
export type MarkupStyle = keyof typeof MARKUP_LABELS;
/** Largest page bitmap; beyond it the visible part is drawn as a separate sharp tile. */
const MAX_PIXELS = 12_000_000;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 16;

const cmp = (a: TextPosition, b: TextPosition) => a.pageIndex - b.pageIndex || a.offset - b.offset;
const clampZoom = (z: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));

/**
 * A complete, framework-agnostic PDF viewer: virtualized rendering, canvas-drawn text selection, search
 * highlighting, links, form filling, annotation tools and in-place editing of the page content — with undo.
 *
 * @example
 * const viewer = new PDFViewer(document.getElementById('viewer')!);
 * await viewer.open('/file.pdf');
 * viewer.setTool('highlight');
 */
export class PDFViewer {
  readonly container: HTMLElement;
  readonly options: Required<Omit<ViewerOptions, 'author' | 'requestText' | 'openUrl' | 'labels'>> & ViewerOptions;
  readonly labels: ViewerLabels;
  /** Style used by the drawing tools. Change it with {@link setToolStyle}. */
  toolStyle: ToolStyle = { color: undefined, width: 2, opacity: 1, fontSize: 14 };

  /** @internal */ _views: PageView[] = [];
  /** @internal */ readonly _overlay: HTMLDivElement;
  /** @internal */ readonly _history = new History(() => this._emit('historychange', this.history));
  /** @internal */ readonly _transformer = new Transformer(this);
  /** @internal */ readonly _annotations = new AnnotationLayer(this);
  /** @internal Finishes the open text editor or comment card. */ _editing: (() => void) | null = null;
  /** @internal Cancels the drag in progress. */ _gesture: (() => void) | null = null;
  private readonly forms = new FormLayer(this);
  private readonly tools = new Tools(this);
  private readonly content = new ContentEditor(this);

  private pagesEl: HTMLDivElement;
  private _doc: PDFDocument | null = null;
  private ownsDoc = false;
  private hasForms = false;
  private _zoom = 1;
  private zoomMode: ZoomMode;
  private _tool: ViewerTool = 'select';
  private _current = 0;
  private listeners = new Map<string, Set<Handler<any>>>();
  private pumping: Promise<void> | null = null;
  private scrollRaf = 0;
  private detailTimer: ReturnType<typeof setTimeout> | undefined;
  private resizeObs: ResizeObserver | null = null;
  private search: { query: string; options: SearchOptions; matches: SearchMatch[]; index: number } | null = null;
  private sel: SelectionState | null = null;
  /** Pages whose highlight canvas currently shows something. */
  private painted = new Set<number>();
  /** Invisible DOM copy of the selected text, placed under the pointer for the native context menu. */
  private menuProxy: HTMLDivElement | null = null;
  private cleanup: (() => void)[] = [];
  private destroyed = false;
  /** Multi-click tracking (pointerdown's `detail` is unreliable across browsers). */
  private lastClick = { t: 0, x: 0, y: 0, count: 0 };
  /** A long press started a text selection: the finger must not scroll. */
  private touchSelecting = false;

  constructor(container: HTMLElement, options: ViewerOptions = {}) {
    const d = container.ownerDocument;
    injectStyles(d);
    this.container = container;
    this.options = {
      zoom: 'fit-width',
      spread: 'none',
      gap: 16,
      textSelection: true,
      selectionColor: 'rgba(0, 110, 255, 0.32)',
      formFilling: true,
      pageTheme: 'light',
      stickyTools: false,
      maxPixelRatio: 2,
      overscan: 1,
      ...options,
    };
    this.labels = { ...DEFAULT_LABELS, ...options.labels };
    this.zoomMode = this.options.zoom;
    container.classList.add('xpdf-viewer');
    container.tabIndex = container.tabIndex >= 0 ? container.tabIndex : 0;
    container.style.setProperty('--xpdf-gap', `${this.options.gap}px`);
    container.dataset.tool = this._tool;
    container.dataset.pageTheme = this.options.pageTheme;
    this.pagesEl = d.createElement('div');
    this.pagesEl.className = 'xpdf-pages';
    this._overlay = d.createElement('div');
    this._overlay.className = 'xpdf-overlay';
    container.append(this.pagesEl, this._overlay);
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

  /** @internal */
  _emit<K extends keyof ViewerEvents>(event: K, data: ViewerEvents[K]): void {
    this.listeners.get(event)?.forEach((h) => {
      try {
        h(data);
      } catch (e) {
        console.error(e);
      }
    });
  }

  /** @internal Report an error of a user action. */
  _fail(error: unknown): void {
    if (this.listeners.get('error')?.size) this._emit('error', { error });
    else console.error(error);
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

  get spread(): SpreadMode {
    return this.options.spread;
  }

  /**
   * Open a document (URL, File, bytes…) or display an already-open {@link PDFDocument}.
   * Documents opened by the viewer are closed when another one is opened or on {@link destroy}.
   */
  async open(source: PDFSource | PDFDocument, options: OpenOptions = {}): Promise<PDFDocument> {
    const doc = source instanceof PDFDocument ? source : await PDF.open(source, options);
    const { formType } = await doc.getInfo();
    if (this._doc && this._doc !== doc) {
      await this.flush();
      if (this.ownsDoc) await this._doc.close();
    }
    this.setSelection(null);
    this.selectAnnotation(null);
    this.setSearch(null);
    this.content.reset();
    this._doc = doc;
    this.ownsDoc = !(source instanceof PDFDocument);
    this.hasForms = formType !== 'none';
    this._history.clear();
    this._current = 0;
    this.layout();
    this.container.scrollTop = 0;
    this._emit('load', { document: doc });
    this._emit('pagechange', { pageIndex: 0 });
    return doc;
  }

  /** Rebuild the page list (call after adding / removing / moving / rotating pages yourself; {@link edit} does it for you). */
  reload(): void {
    this.setSelection(null);
    for (const v of this._views) this.invalidate(v, true);
    this.layout();
    if (this._doc) this._emit('load', { document: this._doc });
  }

  private layout(): void {
    const doc = this._doc;
    const d = this.container.ownerDocument;
    this.removeMenuProxy();
    this._transformer.hide();
    this.painted.forEach((i) => this._views[i]?.hl?.remove());
    this.painted.clear();
    const known = new Map(this._views.map((v) => [v.page, v]));
    this._views = (doc?.pages ?? []).map((page) => known.get(page) ?? this.createView(page));
    for (const v of this._views) {
      v.hl = null;
      v.el.dataset.pageIndex = String(v.page.index);
      // a rotated page must not show its old picture stretched
      if (v.canvas && Math.abs(v.canvas.width / v.canvas.height - v.page.width / v.page.height) > 0.02) this.evict(v);
    }
    const rows: PageView[][] = [];
    const { spread } = this.options;
    this._views.forEach((v, i) => {
      const second = spread === 'two' ? i % 2 === 1 : spread === 'cover' && i > 0 && i % 2 === 0;
      if (second) rows[rows.length - 1].push(v);
      else rows.push([v]);
    });
    this.rows = rows;
    this.applyZoom(this.computeZoom(this.zoomMode));
    this.pagesEl.replaceChildren(
      ...rows.map((row) => {
        const el = d.createElement('div');
        el.className = 'xpdf-row';
        el.append(...row.map((v) => v.el));
        return el;
      }),
    );
    this._current = Math.max(0, Math.min(this._current, this._views.length - 1));
    this.updateVisible();
    this.repaintAll();
  }
  private rows: PageView[][] = [];

  private createView(page: PDFPage): PageView {
    const d = this.container.ownerDocument;
    const el = d.createElement('div');
    el.className = 'xpdf-page';
    el.setAttribute('role', 'region');
    const layer = (cls: string) => {
      const l = d.createElement('div');
      l.className = `xpdf-layer ${cls}`;
      el.appendChild(l);
      return l;
    };
    return {
      page,
      el,
      canvas: null,
      renderScale: 0,
      renderedZoom: 0,
      detail: null,
      hl: null,
      linkLayer: layer('xpdf-link-layer'),
      formLayer: layer('xpdf-form-layer'),
      uiLayer: layer('xpdf-ui-layer'),
      rev: 0,
      dirty: false,
      layersBuilt: false,
      hidden: new Set(),
      annotations: null,
      layout: null,
      layoutPromise: null,
    };
  }

  /** @internal */
  _page(index: number): PDFPage {
    if (!this._doc) throw new PDFError('CLOSED', 'No document is open');
    return this._doc.getPage(index);
  }

  // ------------------------------------------------------------------ zoom & navigation

  private computeZoom(mode: ZoomMode): number {
    if (typeof mode === 'number') return clampZoom(mode);
    if (!this._views.length) return 1;
    const { gap } = this.options;
    const width = (row: PageView[]) => row.reduce((s, v) => s + v.page.width, 0);
    const cols = Math.max(...this.rows.map((r) => r.length));
    const availW = Math.max(100, this.container.clientWidth - gap * (cols + 1) - 2);
    const availH = Math.max(100, this.container.clientHeight - gap * 2);
    const fw = availW / Math.max(...this.rows.map(width));
    if (mode === 'fit-width') return clampZoom(fw);
    const row = this.rows.find((r) => r.some((v) => v.page.index === this._current)) ?? this.rows[0];
    return clampZoom(Math.min(fw, availH / Math.max(...row.map((v) => v.page.height))));
  }

  private applyZoom(zoom: number): void {
    this._zoom = zoom;
    this.pagesEl.style.setProperty('--xpdf-z', String(zoom));
    for (const v of this._views) {
      v.el.style.width = `${Math.floor(v.page.width * zoom)}px`;
      v.el.style.height = `${Math.floor(v.page.height * zoom)}px`;
    }
  }

  /**
   * Set zoom: a factor (1 = 100%), `'fit-width'` or `'fit-page'`.
   * The point at `anchor` (client coordinates, default: the centre of the viewer) stays where it is.
   */
  setZoom(zoom: ZoomMode, anchor?: { clientX: number; clientY: number }): void {
    this.zoomMode = zoom;
    const next = this.computeZoom(zoom);
    if (Math.abs(next - this._zoom) < 1e-4) return;
    this._editing?.();
    const c = this.container;
    const box = c.getBoundingClientRect();
    const at = anchor ?? { clientX: box.left + c.clientWidth / 2, clientY: box.top + c.clientHeight / 2 };
    const v = this.viewNear(at.clientX, at.clientY);
    const p = v && this._toPagePoint(v, at, false);
    this.applyZoom(next);
    if (v && p) {
      const r = v.el.getBoundingClientRect();
      c.scrollLeft += r.left + p.x * next - at.clientX;
      c.scrollTop += r.top + p.y * next - at.clientY;
    }
    this._transformer.update();
    this.repaintAll();
    this._emit('zoomchange', { zoom: next });
    this.updateVisible();
  }

  zoomIn(step = 1.25): void {
    this.setZoom(clampZoom(this._zoom * step));
  }

  zoomOut(step = 1.25): void {
    this.setZoom(clampZoom(this._zoom / step));
  }

  /** Show pages side by side. */
  setSpread(spread: SpreadMode): void {
    if (spread === this.options.spread) return;
    const page = this._current;
    this.options.spread = spread;
    this.layout();
    this.goToPage(page);
    this._emit('zoomchange', { zoom: this._zoom });
  }

  /** Change how page colours are shown on screen. */
  setPageTheme(theme: PageTheme): void {
    this.options.pageTheme = theme;
    this.container.dataset.pageTheme = theme;
  }

  /** Scroll to a page; optionally to a point (page space) on it. */
  goToPage(index: number, point?: Partial<Point>, behavior: ScrollBehavior = 'auto'): void {
    const v = this._views[Math.max(0, Math.min(this._views.length - 1, index))];
    if (!v) return;
    const top = v.el.offsetTop + (point?.y ?? 0) * this._zoom - (point?.y !== undefined ? 40 : this.options.gap);
    const left = point?.x !== undefined ? v.el.offsetLeft + point.x * this._zoom - 40 : this.container.scrollLeft;
    this.container.scrollTo({ top, left, behavior });
  }

  nextPage(): void {
    const row = this.rows.findIndex((r) => r.some((v) => v.page.index === this._current));
    this.goToPage(this.rows[Math.min(this.rows.length - 1, row + 1)]?.[0].page.index ?? 0);
  }

  prevPage(): void {
    const row = this.rows.findIndex((r) => r.some((v) => v.page.index === this._current));
    this.goToPage(this.rows[Math.max(0, row - 1)]?.[0].page.index ?? 0);
  }

  /** Scroll an area of a page into view, if it is not already. */
  reveal(pageIndex: number, rect: Rect, behavior: ScrollBehavior = 'auto'): void {
    const v = this._views[pageIndex];
    if (!v) return;
    const c = this.container;
    const z = this._zoom;
    const x = v.el.offsetLeft + rect.x * z;
    const y = v.el.offsetTop + rect.y * z;
    const to: ScrollToOptions = {};
    if (y < c.scrollTop + 40 || y + Math.min(rect.height * z, c.clientHeight / 2) > c.scrollTop + c.clientHeight - 40) to.top = y - c.clientHeight / 3;
    if (x < c.scrollLeft || x + Math.min(rect.width * z, c.clientWidth / 2) > c.scrollLeft + c.clientWidth) to.left = x - 40;
    if (to.top !== undefined || to.left !== undefined) c.scrollTo({ ...to, behavior });
  }

  /** Where an area of a page is on screen, for placing your own UI next to it. */
  toClientRect(pageIndex: number, rect: Rect): DOMRect {
    const r = this._views[pageIndex]?.el.getBoundingClientRect() ?? { left: 0, top: 0 };
    const z = this._zoom;
    return new DOMRect(r.left + rect.x * z, r.top + rect.y * z, rect.width * z, rect.height * z);
  }

  /** The page and page-space point under a client position, e.g. of a drop event. */
  clientToPage(clientX: number, clientY: number): PagePosition | null {
    for (const v of this._views) {
      const r = v.el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return { pageIndex: v.page.index, point: this._toPagePoint(v, { clientX, clientY }) };
      }
    }
    return null;
  }

  // ------------------------------------------------------------------ rendering

  /** Distance of a page from the middle of the viewport; `Infinity` when it need not be rendered. */
  private distance(v: PageView, reach: number): number {
    const c = this.container;
    const y0 = v.el.offsetTop;
    const y1 = y0 + v.el.offsetHeight;
    if (y1 < c.scrollTop - reach || y0 > c.scrollTop + c.clientHeight + reach) return Infinity;
    const mid = c.scrollTop + c.clientHeight / 3;
    return mid < y0 ? y0 - mid : mid > y1 ? mid - y1 : 0;
  }

  private updateVisible(): void {
    if (!this._doc || this.destroyed) return;
    const over = this.container.clientHeight * this.options.overscan;
    let current = this._current;
    let best = Infinity;
    for (const v of this._views) {
      const d = this.distance(v, over * 3);
      if (d < best) {
        best = d;
        current = v.page.index;
      }
      if (d === Infinity && v.canvas) this.evict(v);
    }
    if (current !== this._current) {
      this._current = current;
      this._emit('pagechange', { pageIndex: current });
    }
    void this.pump();
    clearTimeout(this.detailTimer);
    this.detailTimer = setTimeout(() => void this.renderDetails().catch((e) => this._fail(e)), 120);
  }

  private evict(v: PageView): void {
    v.canvas?.remove();
    v.detail?.remove();
    v.canvas = v.detail = null;
    v.renderedZoom = v.renderScale = 0;
  }

  /** Render what is stale, the page in the middle of the screen first. */
  private pump(): Promise<void> {
    return (this.pumping ??= (async () => {
      for (;;) {
        if (this.destroyed || !this._doc || this._doc.closed) break;
        const over = this.container.clientHeight * this.options.overscan;
        let next: PageView | undefined;
        let best = Infinity;
        for (const v of this._views) {
          if (!v.dirty && v.renderedZoom === this._zoom) continue;
          const d = this.distance(v, over);
          if (d < best) {
            best = d;
            next = v;
          }
        }
        if (!next) break;
        try {
          await this.renderView(next);
        } catch (error) {
          // don't try again until something changes
          next.dirty = false;
          next.renderedZoom = this._zoom;
          if (!this._doc?.closed && !next.page._deleted) this._emit('error', { error });
        }
      }
    })().finally(() => (this.pumping = null)));
  }

  /** @internal */
  _pixelRatio(): number {
    return Math.min(this.options.maxPixelRatio, globalThis.devicePixelRatio || 1);
  }

  private async renderView(v: PageView): Promise<void> {
    const zoom = this._zoom;
    const { rev } = v;
    const full = zoom * this._pixelRatio();
    const scale = Math.min(full, Math.sqrt(MAX_PIXELS / (v.page.width * v.page.height)));
    // the picture at another zoom level may already be as good as it gets
    if (v.dirty || !v.canvas || Math.abs(v.renderScale - scale) > 1e-6) {
      const img = await v.page.render({ scale, hideAnnotations: v.hidden.size ? [...v.hidden] : undefined });
      if (rev !== v.rev) return;
      const canvas = this.toCanvas(img, 'xpdf-canvas');
      canvas.setAttribute('role', 'img');
      if (v.canvas) v.canvas.replaceWith(canvas);
      else v.el.insertBefore(canvas, v.el.firstChild);
      v.canvas = canvas;
      v.renderScale = scale;
      v.detail?.remove();
      v.detail = null;
    }
    v.renderedZoom = zoom;
    v.dirty = false;
    if (!v.layersBuilt) {
      v.layersBuilt = true;
      await this.buildLinkLayer(v);
      if (this.hasForms && this.options.formFilling) await this.forms.build(v);
    }
    // prefetch what hovering and selecting need, so feedback is instant
    if (this.options.textSelection) void this._ensureLayout(v).catch(() => undefined);
    void this._annotations.list(v).catch(() => undefined);
    this._emit('pagerender', { pageIndex: v.page.index });
    if (scale < full) this.updateDetailsSoon();
  }

  private toCanvas(img: { width: number; height: number; data: Uint8ClampedArray }, cls: string): HTMLCanvasElement {
    const canvas = this.container.ownerDocument.createElement('canvas');
    canvas.className = cls;
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext('2d')!.putImageData(new ImageData(img.data as any, img.width, img.height), 0, 0);
    return canvas;
  }

  private updateDetailsSoon(): void {
    clearTimeout(this.detailTimer);
    this.detailTimer = setTimeout(() => void this.renderDetails().catch((e) => this._fail(e)), 30);
  }

  /** At high zoom, cover the visible part of pages that are too large for one bitmap with a sharp tile. */
  private async renderDetails(): Promise<void> {
    const c = this.container;
    const zoom = this._zoom;
    const scale = zoom * this._pixelRatio();
    for (const v of this._views) {
      if (!v.canvas || v.dirty || v.renderedZoom !== zoom) continue;
      if (v.renderScale > scale * 0.99) {
        v.detail?.remove();
        v.detail = null;
        continue;
      }
      const margin = 200;
      const x0 = Math.max(0, c.scrollLeft - v.el.offsetLeft - margin) / zoom;
      const y0 = Math.max(0, c.scrollTop - v.el.offsetTop - margin) / zoom;
      const x1 = Math.min(v.page.width, (c.scrollLeft + c.clientWidth - v.el.offsetLeft + margin) / zoom);
      const y1 = Math.min(v.page.height, (c.scrollTop + c.clientHeight - v.el.offsetTop + margin) / zoom);
      if (x1 <= x0 || y1 <= y0) continue;
      const region = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
      const key = [zoom, ...Object.values(region).map((n) => Math.round(n))].join();
      if (v.detail?.dataset.key === key) continue;
      const { rev } = v;
      const img = await v.page.render({ scale, region, hideAnnotations: v.hidden.size ? [...v.hidden] : undefined });
      if (rev !== v.rev || zoom !== this._zoom || !v.canvas) return;
      const canvas = this.toCanvas(img, 'xpdf-detail');
      canvas.dataset.key = key;
      this._place(canvas, region);
      v.detail?.remove();
      v.canvas.after(canvas);
      v.detail = canvas;
    }
  }

  /** @internal */
  _ensureLayout(v: PageView): Promise<TextLayout> {
    if (v.layout) return Promise.resolve(v.layout);
    if (!v.layoutPromise) {
      const p: Promise<TextLayout> = v.page.getTextLayout().then(
        (l) => {
          if (v.layoutPromise !== p) return this._ensureLayout(v); // the page changed meanwhile
          v.layout = l;
          v.layoutPromise = null;
          v.canvas?.setAttribute('aria-label', l.text);
          return l;
        },
        (e) => {
          if (v.layoutPromise === p) v.layoutPromise = null;
          throw e;
        },
      );
      v.layoutPromise = p;
    }
    return v.layoutPromise;
  }

  private async buildLinkLayer(v: PageView): Promise<void> {
    const links = await v.page.getLinks();
    v.el.setAttribute('aria-label', `${this.labels.page} ${v.page.number}`);
    v.linkLayer.textContent = '';
    for (const link of links) {
      const t = link.target;
      const a = this.container.ownerDocument.createElement('a');
      this._place(a, link.rect);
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
        a.title = `${this.labels.page} ${t.pageIndex + 1}`;
        a.addEventListener('click', (e) => {
          e.preventDefault();
          this.goToPage(t.pageIndex, t.y !== undefined ? { y: t.y } : undefined);
        });
      } else continue;
      a.draggable = false;
      v.linkLayer.appendChild(a);
    }
  }

  /** @internal Position an element inside a page layer. It follows the zoom by itself. */
  _place(el: HTMLElement, r: Rect): void {
    const px = (n: number) => `calc(var(--xpdf-z) * ${+n.toFixed(3)}px)`;
    el.style.left = px(r.x);
    el.style.top = px(r.y);
    el.style.width = px(r.width);
    el.style.height = px(r.height);
  }

  private invalidate(v: PageView, content: boolean): void {
    v.rev++;
    v.dirty = true;
    v.annotations = null;
    if (!content) return;
    v.layersBuilt = false;
    v.layout = null;
    v.layoutPromise = null;
  }

  /** Re-render pages after you modified the document (all pages when omitted). Changes made through the viewer show by themselves. */
  async refresh(pageIndex?: number | number[]): Promise<void> {
    const list = pageIndex === undefined ? this._views : ([] as number[]).concat(pageIndex).map((i) => this._views[i]).filter(Boolean);
    await this._redraw(list.map((v) => v.page), true);
    await this._annotations.sync(list.map((v) => v.page));
  }

  private async _redraw(pages: PDFPage[], content: boolean): Promise<void> {
    for (const page of pages) {
      const v = this._views[page.index];
      if (v?.page !== page) continue;
      this.invalidate(v, content);
      if (content && this.sel && this.selectionPages().includes(page.index)) this.clearSelection();
    }
    // a render that started earlier may finish without noticing the new pages
    await this.pump();
    await this.pump();
    if (this._zoom * this._pixelRatio() > 2) this.updateDetailsSoon();
    if (content && this.search) void this.rerunSearch().catch((e) => this._fail(e));
  }

  /** @internal Show changes made to `pages`. `screenOnly`: the document itself is unchanged. */
  async _changed(pages: PDFPage[], content: boolean, screenOnly = false): Promise<void> {
    await this._redraw(pages, content);
    if (screenOnly) return;
    await this._annotations.sync(pages);
    this._emit('documentchange', { pages: pages.map((p) => p.index) });
  }

  // ------------------------------------------------------------------ editing & history

  /** What can be undone and redone. */
  get history(): HistoryState {
    return this._history.state;
  }

  /**
   * Modify the document with undo support. Pages are re-rendered (or added, removed, reordered) afterwards; when `fn`
   * throws, the document goes back to how it was. Inside `fn` use the document API, not viewer methods that edit.
   * @example await viewer.edit('Rotate page', (doc) => doc.getPage(0).rotate(90));
   */
  edit<T>(label: string, fn: (doc: PDFDocument) => Promise<T> | T): Promise<T> {
    return this._edit(label, fn);
  }

  /** @internal */
  _edit<T>(label: string, fn: (doc: PDFDocument) => Promise<T> | T, pages?: PDFPage[]): Promise<T> {
    return this._history.run(async () => {
      const doc = this._doc;
      if (!doc) throw new PDFError('CLOSED', 'No document is open');
      const before = await doc.snapshot();
      let result: T;
      try {
        result = await fn(doc);
      } catch (e) {
        await doc.restore(before);
        await this.sync(pages);
        throw e;
      }
      await this.sync(pages);
      let after: typeof before | null = null;
      this._history.push({
        label,
        bytes: before.byteLength,
        undo: async () => {
          after ??= await doc.snapshot();
          await doc.restore(before);
          await this.sync(pages);
        },
        redo: async () => {
          await doc.restore(after!);
          await this.sync(pages);
        },
      });
      return result;
    });
  }

  /** Bring the views in line with the document. */
  private async sync(pages?: PDFPage[]): Promise<void> {
    const doc = this._doc;
    if (!doc) return;
    this.hasForms = (await doc.getInfo()).formType !== 'none';
    const same =
      doc.pageCount === this._views.length &&
      this._views.every((v, i) => v.page === doc.pages[i] && Math.abs(parseFloat(v.el.style.width) - Math.floor(v.page.width * this._zoom)) < 1 && Math.abs(parseFloat(v.el.style.height) - Math.floor(v.page.height * this._zoom)) < 1);
    if (same) return this._changed(pages ?? [...doc.pages], true);
    this.selectAnnotation(null);
    this.reload();
    await this.pump();
    if (this.search) void this.rerunSearch().catch((e) => this._fail(e));
    this._emit('documentchange', { pages: null });
  }

  /** Undo the last change made through the viewer. Resolves to `false` when there was none. */
  async undo(): Promise<boolean> {
    await this.flush();
    return this._history.undo();
  }

  async redo(): Promise<boolean> {
    await this.flush();
    return this._history.redo();
  }

  /** Finish open text editors and wait until all changes are in the document. Call it before saving. */
  async flush(): Promise<void> {
    this._gesture?.();
    this._editing?.();
    const active = this.container.ownerDocument.activeElement as HTMLElement | null;
    if (active?.classList.contains('xpdf-field')) active.blur();
    // changes of form fields are applied after the focus has moved on
    for (let i = 0; i < 2; i++) await new Promise((r) => setTimeout(r));
    await this._history.run(async () => undefined);
  }

  /** Fill in a form field, with undo. Takes the same values as `doc.setFormField()`. */
  async setFormField(name: string, value: string | boolean): Promise<void> {
    const doc = this._doc;
    if (!doc) throw new PDFError('CLOSED', 'No document is open');
    const field = (await doc.getFormFields()).find((f) => f.name === name);
    if (!field) throw new PDFError('NOT_FOUND', `Form field "${name}" not found`);
    const pages = [...new Set(field.widgets.map((w) => doc.getPage(w.pageIndex)))];
    const old = field.type === 'checkbox' ? !!field.checked : field.value;
    const label = `Fill in ${field.label ?? name}`;
    if (!old && ['radio', 'combobox', 'listbox'].includes(field.type)) {
      // a choice cannot go back to "nothing chosen" through its value
      await this._edit(label, () => doc.setFormField(name, value), pages);
      this._emit('formchange', { name, value });
      return;
    }
    const apply = async (val: string | boolean) => {
      await doc.setFormField(name, val);
      for (const p of pages) if (this._views[p.index]) this._views[p.index].layersBuilt = false;
      await this._changed(pages, false);
      this._emit('formchange', { name, value: val });
    };
    await this._history.run(async () => {
      await apply(value);
      this._history.push({ label, undo: () => apply(old), redo: () => apply(value) });
    });
  }

  /** Open the browser's print dialog. */
  async print(options: PrintOptions = {}): Promise<void> {
    await this.flush();
    if (this._doc) await printDocument(this._doc, options);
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
    const v = this._views[pageIndex];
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
    const dpr = this._pixelRatio();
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
    const doc = this._doc;
    if (!doc || !query) {
      this.clearFind();
      return 0;
    }
    const s = { query, options, matches: [] as SearchMatch[], index: -1 };
    this.searching = s;
    const matches = await doc.search(query, options);
    if (this.searching !== s) return matches.length; // a newer search is running
    const first = matches.findIndex((m) => m.pageIndex >= this._current);
    this.setSearch({ ...s, matches, index: first > 0 ? first : matches.length ? 0 : -1 });
    this.revealMatch();
    return matches.length;
  }
  private searching: object | null = null;

  /** All matches of the current search. */
  get searchMatches(): readonly SearchMatch[] {
    return this.search?.matches ?? [];
  }

  /** Go to the next search match. */
  findNext(): void {
    this.goToMatch((this.search?.index ?? 0) + 1);
  }

  /** Go to the previous search match. */
  findPrevious(): void {
    this.goToMatch((this.search?.index ?? 0) - 1);
  }

  /** Go to a match by its position in {@link searchMatches}. */
  goToMatch(index: number): void {
    const s = this.search;
    if (!s || !s.matches.length) return;
    const prev = s.matches[s.index]?.pageIndex;
    s.index = (index + s.matches.length) % s.matches.length;
    if (prev !== undefined) this.repaint(prev);
    this.repaint(s.matches[s.index].pageIndex);
    this.revealMatch();
  }

  clearFind(): void {
    this.searching = null;
    if (!this.search) return;
    this.setSearch(null);
    this._emit('searchchange', { query: '', total: 0, current: -1, match: null });
  }

  private setSearch(next: PDFViewer['search']): void {
    const pages = new Set([...(this.search?.matches ?? []), ...(next?.matches ?? [])].map((m) => m.pageIndex));
    this.search = next;
    pages.forEach((p) => this.repaint(p));
  }

  /** The text changed: find the matches again without moving the view. */
  private async rerunSearch(): Promise<void> {
    const s = this.search;
    if (!s || !this._doc) return;
    const matches = await this._doc.search(s.query, s.options);
    if (this.search !== s) return;
    const index = Math.min(s.index < 0 ? 0 : s.index, matches.length - 1);
    this.setSearch({ ...s, matches, index });
    this._emit('searchchange', { query: s.query, total: matches.length, current: index, match: matches[index] ?? null });
  }

  private revealMatch(): void {
    const s = this.search;
    if (!s) return;
    const m = s.matches[s.index] ?? null;
    if (m?.rects[0]) this.reveal(m.pageIndex, m.rects[0]);
    this._emit('searchchange', { query: s.query, total: s.matches.length, current: s.index, match: m });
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
    const layout = this._views[pageIndex]?.layout;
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
      const layout = this._views[p]?.layout;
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
    const v = this._views[pageIndex];
    if (!v) return;
    await this._ensureLayout(v);
    this.setSelection({ anchor: { pageIndex, offset: start }, focus: { pageIndex, offset: end } });
  }

  /** Select all text of a page (default: the current page). */
  async selectAll(pageIndex = this._current): Promise<void> {
    const v = this._views[pageIndex];
    if (!v) return;
    const layout = await this._ensureLayout(v);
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

  /**
   * Mark up the selected text, with undo. `redact` removes it for good.
   *
   * Markup of the same style that is already there gives way: it is cut back or removed, and takes on the new look
   * where it carries comments. Pass `overlap: 'stack'` to put the new annotation on top instead.
   *
   * Resolves to the annotations that now mark the text, new ones first (none for `redact`).
   */
  async markSelection(
    style: MarkupStyle = 'highlight',
    options: { color?: ColorInput; opacity?: number; contents?: string; overlap?: 'replace' | 'stack' } = {},
  ): Promise<Annotation[]> {
    const ranges = this.getSelection()?.ranges.filter((r) => r.rects.length) ?? [];
    if (!ranges.length) return [];
    this.setSelection(null);
    if (style === 'redact') {
      const pages = ranges.map((r) => this._page(r.pageIndex));
      await this._edit(
        MARKUP_LABELS.redact,
        async () => {
          for (const [i, r] of ranges.entries()) await pages[i].redact(r.rects);
        },
        pages,
      );
      return [];
    }
    const { color, opacity, contents } = options;
    const items = ranges.map((r) => ({
      page: this._page(r.pageIndex),
      input: { type: style, rects: r.rects, color, opacity, contents, author: this.options.author },
      vertical: isVertical(this._views[r.pageIndex].layout!, r.start),
    }));
    return options.overlap === 'stack' ? this._annotations.create(MARKUP_LABELS[style], items) : this._annotations.mark(MARKUP_LABELS[style], items);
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
    this._emit('selectionchange', {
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
    const p = v && this._toPagePoint(v, e, false);
    const range = v && this.pageRange(v.page.index);
    const inside =
      !!p &&
      !!range &&
      !!v.layout &&
      rangeRects(v.layout, range[0], range[1]).some((r) => contains(r, p));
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
    return this._annotations.selected;
  }

  selectAnnotation(annotation: Annotation | null): void {
    this._annotations.select(annotation);
  }

  /** Add an annotation, with undo. */
  async createAnnotation(pageIndex: number, input: AnnotationInput): Promise<Annotation> {
    return (await this._annotations.create(annotationLabel(input.type), [{ page: this._page(pageIndex), input }]))[0];
  }

  /**
   * Change an annotation, with undo. Pass the same `merge` key for a series of changes that should undo as one,
   * e.g. while a slider moves.
   */
  updateAnnotation(annotation: Annotation, patch: AnnotationPatch, options: { merge?: string } = {}): Promise<Annotation> {
    return this._annotations.update(annotation, patch, options);
  }

  /** Delete an annotation and the replies to it, with undo. */
  removeAnnotation(annotation: Annotation): Promise<void> {
    return this._annotations.remove([annotation]);
  }

  /** Copy an annotation and place the copy next to it. */
  duplicateAnnotation(annotation: Annotation): Promise<Annotation | null> {
    return this._annotations.duplicate(annotation);
  }

  /** Reply to an annotation. */
  replyTo(annotation: Annotation, text: string): Promise<Annotation> {
    return this._annotations.reply(annotation, text);
  }

  /** Delete the selected annotation. */
  async deleteSelectedAnnotation(): Promise<void> {
    if (this.selectedAnnotation) await this.removeAnnotation(this.selectedAnnotation);
  }

  /** Scroll to an annotation, select it and open its editor: the text of a text box, the comment card of anything else. */
  async openAnnotation(annotation: Annotation): Promise<void> {
    this.reveal(annotation.pageIndex, annotation.rect);
    if (annotation.type === 'freetext') return this._annotations.editText(annotation);
    this.selectAnnotation(annotation);
    await this._annotations.openComment(annotation);
  }

  // ------------------------------------------------------------------ tools

  /** Switch interaction mode. */
  setTool(tool: ViewerTool, style?: ToolStyle): void {
    if (tool !== this._tool) {
      this._gesture?.();
      this._editing?.();
      this.content.reset();
      if (tool !== 'select') this.selectAnnotation(null);
      if (tool !== 'select' && tool !== 'pan') this.clearSelection();
    }
    this._tool = tool;
    this.setToolStyle(style ?? {});
    this.container.dataset.tool = tool;
    this.container.style.cursor = '';
    this._emit('toolchange', { tool });
  }

  /** Change the style of the drawing tools; omitted properties stay. */
  setToolStyle(style: ToolStyle): void {
    this.toolStyle = { ...this.toolStyle, ...style };
    this.tools.reset();
  }

  private viewAt(target: EventTarget | null): PageView | undefined {
    const el = (target as HTMLElement | null)?.closest?.('.xpdf-page') as HTMLElement | null;
    if (!el) return undefined;
    return this._views[Number(el.dataset.pageIndex)];
  }

  /** The page under (or nearest to) a client position — used while dragging across pages. */
  private viewNear(clientX: number, clientY: number): PageView | undefined {
    let best: PageView | undefined;
    let bestD = Infinity;
    for (const v of this._views) {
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

  /** @internal */
  _toPagePoint(v: PageView, e: { clientX: number; clientY: number }, clamp = true): Point {
    const r = v.el.getBoundingClientRect();
    const x = (e.clientX - r.left) / this._zoom;
    const y = (e.clientY - r.top) / this._zoom;
    if (!clamp) return { x, y };
    return { x: Math.max(0, Math.min(v.page.width, x)), y: Math.max(0, Math.min(v.page.height, y)) };
  }

  private listen<T extends Event>(target: EventTarget, type: string, handler: (e: T) => void, options?: AddEventListenerOptions): void {
    target.addEventListener(type, handler as EventListener, options);
    this.cleanup.push(() => target.removeEventListener(type, handler as EventListener, options));
  }

  private bindEvents(): void {
    const c = this.container;
    const doc = c.ownerDocument;

    this.listen(
      c,
      'scroll',
      () => {
        if (this.scrollRaf) return;
        this.scrollRaf = requestAnimationFrame(() => {
          this.scrollRaf = 0;
          this.updateVisible();
          this._emit('scroll', { scrollTop: c.scrollTop, scrollLeft: c.scrollLeft });
        });
      },
      { passive: true },
    );

    if (typeof ResizeObserver !== 'undefined') {
      let last = [c.clientWidth, c.clientHeight];
      this.resizeObs = new ResizeObserver(() => {
        const now = [c.clientWidth, c.clientHeight];
        const changed = Math.abs(now[0] - last[0]) > 2 || (this.zoomMode === 'fit-page' && Math.abs(now[1] - last[1]) > 2);
        if (typeof this.zoomMode === 'string' && changed) {
          last = now;
          this.setZoom(this.zoomMode);
        } else this.updateVisible();
      });
      this.resizeObs.observe(c);
    }

    this.listen<WheelEvent>(
      c,
      'wheel',
      (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        // trackpad pinches come as small steps, notches of a mouse wheel as large ones
        this.setZoom(clampZoom(this._zoom * Math.exp(-Math.sign(dy) * (Math.abs(dy) < 60 ? Math.abs(dy) * 0.01 : 0.2))), e);
      },
      { passive: false },
    );
    this.bindPinch();

    this.listen<KeyboardEvent>(c, 'keydown', (e) => this.onKey(e));

    // Ctrl/⌘+C: with no DOM selection Chrome targets <body>, so listen on the document and
    // only answer when the viewer has focus.
    this.listen<ClipboardEvent>(doc, 'copy', (e) => {
      if (!c.contains(doc.activeElement) || isEditable(doc.activeElement)) return;
      const text = this.getSelectedText();
      if (!text || !e.clipboardData) return;
      e.preventDefault();
      e.clipboardData.setData('text/plain', text);
    });

    this.listen<PointerEvent>(c, 'pointermove', (e) => this.onHover(e));
    this.listen<PointerEvent>(c, 'pointerleave', () => this._tool === 'stamp' && this.tools.reset());
    this.listen<PointerEvent>(c, 'pointerdown', (e) => this.onDown(e));
    // keep the browser from starting its own selection inside the viewer
    this.listen(c, 'selectstart', (e) => !isEditable(e.target) && e.preventDefault());
    this.listen<PointerEvent>(c, 'contextmenu', (e) => e.pointerType === 'touch' && !isEditable(e.target) && e.preventDefault());
  }

  /** Two fingers zoom and pan. */
  private bindPinch(): void {
    const c = this.container;
    let start: { dist: number; zoom: number; x: number; y: number } | null = null;
    const read = (t: TouchList) => ({ dist: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY), x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
    this.listen<TouchEvent>(c, 'touchstart', (e) => {
      start = null;
      if (e.touches.length !== 2) return;
      this._gesture?.();
      start = { ...read(e.touches), zoom: this._zoom };
    }, { passive: true });
    this.listen<TouchEvent>(
      c,
      'touchmove',
      (e) => {
        if (this.touchSelecting && e.cancelable) e.preventDefault();
        if (!start || e.touches.length !== 2) return;
        if (e.cancelable) e.preventDefault();
        const now = read(e.touches);
        c.scrollLeft -= now.x - start.x;
        c.scrollTop -= now.y - start.y;
        this.setZoom(clampZoom((start.zoom * now.dist) / start.dist), { clientX: now.x, clientY: now.y });
        start.x = now.x;
        start.y = now.y;
      },
      { passive: false },
    );
    this.listen(c, 'touchend', () => (start = null), { passive: true });
  }

  private onKey(e: KeyboardEvent): void {
    if (isEditable(e.target)) return;
    const run = (p: Promise<unknown>) => void p.catch((error) => this._fail(error));
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const a = this.selectedAnnotation;
    const step = e.shiftKey ? 10 : 1;
    const arrows: Record<string, [number, number]> = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] };
    if (key === 'delete' || key === 'backspace') {
      if (this.content.active) run(this.content.removeSelected());
      else if (a) run(this.deleteSelectedAnnotation());
      else return;
    } else if (arrows[key] && a && !mod && manipulation(a) !== 'none') this._annotations.nudge(...arrows[key]);
    else if (key === 'enter' && a) run(this.openAnnotation(a));
    else if (key === 'escape') {
      if (a || this.sel || this.content.active) {
        this.selectAnnotation(null);
        this.content.reset();
        this.clearSelection();
      } else if (this._tool !== 'select') this.setTool('select');
      else return;
    } else if (!mod) return;
    else if (key === 'z') run(e.shiftKey ? this.redo() : this.undo());
    else if (key === 'y' && !isMac()) run(this.redo());
    else if (key === '=' || key === '+') this.zoomIn();
    else if (key === '-') this.zoomOut();
    else if (key === '0') this.setZoom(1);
    else if (key === 'a' && this.options.textSelection) run(this.selectAll());
    else if (key === 'd' && a) run(this.duplicateAnnotation(a));
    else if (key === 'c' && a && !this.sel) run(this._annotations.copy(a));
    else if (key === 'v') run(this._annotations.paste(this._current));
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  private onHover(e: PointerEvent): void {
    // the menu is closed: stop covering the page, but keep the DOM selection for a pending menu command
    if (!e.buttons && this.menuProxy) this.menuProxy.style.pointerEvents = 'none';
    if (e.buttons || e.pointerType === 'touch') return;
    const c = this.container;
    const v = this.viewAt(e.target);
    if (this._tool === 'stamp') return this.tools.hoverStamp(v, e);
    if (this._tool === 'edit') return this._editing ? undefined : this.content.hover(v, e);
    if (this._tool !== 'select') return;
    const p = v && this._toPagePoint(v, e, false);
    const overLink = (e.target as HTMLElement).closest?.('.xpdf-link-layer a');
    const text = !!v?.layout && !!p && this.options.textSelection && !overLink && isOverText(v.layout, p);
    c.style.cursor = text ? 'text' : '';
    if (!v || !p) return;
    void this._annotations.at(v, p).then(
      (a) => {
        if (a && this._tool === 'select' && (!MARKUP_TYPES.has(a.type) || !text)) c.style.cursor = 'pointer';
      },
      () => undefined,
    );
  }

  private countClicks(e: PointerEvent): number {
    const lc = this.lastClick;
    const now = performance.now();
    const again = now - lc.t < 450 && Math.hypot(e.clientX - lc.x, e.clientY - lc.y) < 6;
    this.lastClick = { t: now, x: e.clientX, y: e.clientY, count: again ? (lc.count % 3) + 1 : 1 };
    return this.lastClick.count;
  }

  private onDown(e: PointerEvent): void {
    const c = this.container;
    const target = e.target as HTMLElement;
    if (isEditable(target) || target.closest?.('.xpdf-card, .xpdf-field')) return;
    const v = this.viewAt(target); // before the proxy (a possible target) is detached
    this.removeMenuProxy();
    if (this._editing) {
      // a click outside only finishes the editor
      this._editing();
      c.focus({ preventScroll: true });
      return e.preventDefault();
    }
    const tool = this._tool;
    // Ctrl+click is a secondary click on macOS
    if (e.pointerType !== 'touch' && (e.button === 2 || (e.button === 0 && e.ctrlKey && isMac()))) {
      c.focus({ preventScroll: true });
      return this.prepareContextMenu(v, e);
    }
    if (e.button === 1 && e.pointerType === 'mouse') {
      e.preventDefault();
      return this.startPan(e);
    }
    if (e.button !== 0 || !e.isPrimary) return;
    const browsing = tool === 'select' || tool === 'pan';
    if (browsing && target.closest?.('.xpdf-link-layer a')) return;
    c.focus({ preventScroll: true });
    const grip = this._transformer.gripAt(e);
    if (grip) {
      e.preventDefault();
      return this._transformer.start(e, grip, this.countClicks(e));
    }
    if (browsing && e.pointerType === 'touch') return v && tool === 'select' ? this.startTouch(v, e) : undefined;
    if (tool === 'pan') return this.startPan(e);
    if (!v) {
      this.clearSelection();
      this.selectAnnotation(null);
      this.content.reset();
      return;
    }
    e.preventDefault(); // no native drag / DOM selection
    const run = (p: Promise<unknown>) => void p.catch((error) => this._fail(error));
    if (tool === 'edit') return run(this.content.start(v, e));
    if (tool === 'select' || MARKUP_TOOLS.has(tool)) return run(this.startTextDrag(v, e));
    this.tools.start(v, e);
  }

  private startPan(e: PointerEvent): void {
    const c = this.container;
    const { clientX: sx, clientY: sy } = e;
    const { scrollLeft, scrollTop } = c;
    c.classList.add('xpdf-panning');
    const stop = () => c.classList.remove('xpdf-panning');
    drag(this, e, {
      move: (ev) => {
        c.scrollLeft = scrollLeft - (ev.clientX - sx);
        c.scrollTop = scrollTop - (ev.clientY - sy);
      },
      up: stop,
      cancel: stop,
    });
  }

  /** One finger scrolls (native); a tap picks an annotation, a long press selects a word and dragging on extends it. */
  private startTouch(v: PageView, e: PointerEvent): void {
    const point = this._toPagePoint(v, e);
    let anchor: [number, number] | null = null;
    let moved = false;
    const stop = () => {
      clearTimeout(timer);
      this.touchSelecting = false;
    };
    const timer = setTimeout(async () => {
      const layout = await this._ensureLayout(v);
      const ch = charAt(layout, point, 6);
      if (ch < 0 || moved) return;
      anchor = wordRange(layout, ch);
      this.touchSelecting = true;
      globalThis.navigator?.vibrate?.(10);
      this.selectAnnotation(null);
      this.setSelection({ anchor: { pageIndex: v.page.index, offset: anchor[0] }, focus: { pageIndex: v.page.index, offset: anchor[1] } }, false);
    }, 420);
    drag(this, e, {
      move: (ev) => {
        if (!anchor) {
          if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 8) {
            moved = true;
            clearTimeout(timer);
          }
          return;
        }
        const pv = this.viewNear(ev.clientX, ev.clientY);
        const off = pv?.layout && hitOffset(pv.layout, this._toPagePoint(pv, ev));
        if (!pv || off === null || off === undefined) return;
        const focus = { pageIndex: pv.page.index, offset: off };
        const back = cmp(focus, { pageIndex: v.page.index, offset: anchor[0] }) < 0;
        this.setSelection({ anchor: { pageIndex: v.page.index, offset: anchor[back ? 1 : 0] }, focus: back || cmp(focus, { pageIndex: v.page.index, offset: anchor[1] }) > 0 ? focus : { pageIndex: v.page.index, offset: anchor[1] } }, false);
      },
      up: () => {
        stop();
        if (anchor) return this.emitSelection();
        if (moved) return;
        this.clearSelection();
        const clicks = this.countClicks(e);
        void this.pick(v, point, clicks).catch((error) => this._fail(error));
      },
      cancel: () => {
        stop();
        if (anchor) this.emitSelection();
      },
    });
  }

  /** Plain click with the select tool. */
  private async pick(v: PageView, p: Point, clicks = 1): Promise<void> {
    const a = await this._annotations.at(v, p);
    if (a && (clicks === 2 || a.type === 'note')) return this.openAnnotation(a);
    this.selectAnnotation(a);
  }

  /**
   * Text selection by dragging (select tool) — also drives the text-markup tools, which turn the
   * selection into highlight / underline / strikeout / squiggly annotations or a redaction.
   * Double-click selects a word, triple-click a line, Shift+click extends.
   */
  private async startTextDrag(v: PageView, e: PointerEvent): Promise<void> {
    const tool = this._tool;
    const markup = MARKUP_TOOLS.has(tool);
    const c = this.container;
    const win = c.ownerDocument.defaultView!;
    const start = this._toPagePoint(v, e);
    const clicks = this.countClicks(e);
    // geometry may still have to be loaded: notice when the button is released before that
    let released = false;
    const early = () => (released = true);
    win.addEventListener('pointerup', early, { once: true });
    const hit = markup ? null : await this._annotations.at(v, start);
    if (!markup && (!this.options.textSelection || (hit && manipulation(hit) !== 'none'))) {
      win.removeEventListener('pointerup', early);
      // grab the annotation right away
      this.setSelection(null);
      if (hit?.id !== this.selectedAnnotation?.id) this.selectAnnotation(hit);
      if (!hit) return;
      if (released) return clicks === 2 || hit.type === 'note' ? this.openAnnotation(hit) : undefined;
      return this._transformer.start(e, 'move', clicks);
    }
    const layout = await this._ensureLayout(v);
    win.removeEventListener('pointerup', early);
    const offset = hitOffset(layout, start);
    const color = markup ? this.markupColor(tool) : undefined;
    const pageIndex = v.page.index;
    const pos = (o: number): TextPosition => ({ pageIndex, offset: o });

    if (!markup && clicks >= 2 && offset !== null) {
      if (hit && clicks === 2) return this.openAnnotation(hit);
      const ch = charAt(layout, start, 2);
      const idx = ch >= 0 ? ch : Math.max(0, offset - 1);
      const [s, en] = clicks === 2 ? wordRange(layout, idx) : lineRange(layout, idx);
      this.selectAnnotation(null);
      return this.setSelection({ anchor: pos(s), focus: pos(en) });
    }

    const extend = e.shiftKey && !markup && this.sel;
    let anchor: TextPosition | null = extend ? this.sel!.anchor : offset === null ? null : pos(offset);
    if (extend) {
      if (offset !== null) this.setSelection({ anchor: anchor!, focus: pos(offset) });
    } else this.setSelection(null);

    let last = { clientX: e.clientX, clientY: e.clientY };
    let dragged = false;
    let raf = 0;
    const update = () => {
      const pv = this.viewNear(last.clientX, last.clientY);
      if (!pv) return;
      if (!pv.layout) {
        void this._ensureLayout(pv).then(() => dragged && update());
        return;
      }
      const off = hitOffset(pv.layout, this._toPagePoint(pv, last));
      if (off === null) return;
      const focus = { pageIndex: pv.page.index, offset: off };
      anchor ??= focus;
      this.setSelection({ anchor, focus, color }, false);
    };
    // auto-scroll when dragging near the container edges
    const autoScroll = () => {
      raf = 0;
      const r = c.getBoundingClientRect();
      const edge = 36;
      let dy = 0;
      if (last.clientY < r.top + edge) dy = -Math.ceil((r.top + edge - last.clientY) / 3);
      else if (last.clientY > r.bottom - edge) dy = Math.ceil((last.clientY - (r.bottom - edge)) / 3);
      if (!dy) return;
      c.scrollTop += dy;
      update();
      raf = requestAnimationFrame(autoScroll);
    };
    const click = () => {
      if (extend) return;
      if (tool === 'select') this.pick(v, start).catch((error) => this._fail(error));
    };
    if (released) return click();
    drag(this, e, {
      move: (ev) => {
        last = { clientX: ev.clientX, clientY: ev.clientY };
        if (!dragged && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
        if (!dragged) this.selectAnnotation(null);
        dragged = true;
        update();
        if (!raf) raf = requestAnimationFrame(autoScroll);
      },
      up: (ev) => {
        cancelAnimationFrame(raf);
        if (!dragged) return click();
        last = { clientX: ev.clientX, clientY: ev.clientY };
        update();
        dragged = false;
        if (markup) {
          const { color: ink, opacity } = this.toolStyle;
          this.markSelection(tool as MarkupStyle, { color: ink, opacity }).catch((error) => this._fail(error));
        } else if (this.sel && cmp(this.sel.anchor, this.sel.focus) === 0) this.setSelection(null);
        else this.emitSelection();
      },
      cancel: () => {
        cancelAnimationFrame(raf);
        dragged = false;
        this.setSelection(null);
      },
    });
  }

  /** Translucent preview of the tool colour. */
  private markupColor(tool: ViewerTool): string {
    const color = cssColor(this.toolStyle.color, tool === 'redact' ? '#000000' : tool === 'highlight' ? '#ffd400' : '#e53935');
    return `color-mix(in srgb, ${color} ${tool === 'redact' ? 50 : 45}%, transparent)`;
  }

  // ------------------------------------------------------------------ teardown

  /** Remove the viewer from the DOM and release resources (closes documents it opened). */
  async destroy(): Promise<void> {
    this._gesture?.();
    this._editing?.();
    this.destroyed = true;
    clearTimeout(this.detailTimer);
    this.removeMenuProxy();
    this.tools.reset();
    this.cleanup.forEach((f) => f());
    this.resizeObs?.disconnect();
    this.container.classList.remove('xpdf-viewer');
    this.pagesEl.remove();
    this._overlay.remove();
    if (this._doc && this.ownsDoc) await this._doc.close();
    this._doc = null;
    this.listeners.clear();
  }
}

const isMac = () => /Mac|iP(hone|ad)/.test(globalThis.navigator?.platform ?? '');
const isEditable = (t: EventTarget | null) => !!t && /^(INPUT|TEXTAREA|SELECT)$/.test((t as HTMLElement).tagName ?? '');
