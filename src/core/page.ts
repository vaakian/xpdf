import type { AsyncEngine } from '../engine';
import type { PDFDocument } from './document';
import type {
  PageBoxName,
  PageInfo,
  PageLink,
  PdfBox,
  Point,
  Rect,
  RenderOptions,
  RenderedImage,
  Rotation,
  SearchMatch,
  SearchOptions,
  TextLayout,
  TextRange,
} from './types';

/**
 * A page of a {@link PDFDocument}. Page objects are stable: they keep pointing
 * at the same page even when pages are inserted, moved or deleted around them
 * (check {@link PDFPage.index} for its current position).
 */
export class PDFPage {
  /** @internal */
  _info: PageInfo;
  /** @internal */
  _deleted = false;

  /** @internal */
  constructor(
    readonly document: PDFDocument,
    info: PageInfo,
  ) {
    this._info = info;
  }

  /** @internal */
  protected get engine(): AsyncEngine {
    return this.document._engine;
  }
  /** @internal */
  protected get docId(): number {
    return this.document._id;
  }

  /** Zero-based position of the page in the document. */
  get index(): number {
    return this._info.index;
  }
  /** One-based page number. */
  get number(): number {
    return this._info.index + 1;
  }
  /** Displayed width in points (1/72 in), after the page's rotation. */
  get width(): number {
    return this._info.width;
  }
  /** Displayed height in points, after the page's rotation. */
  get height(): number {
    return this._info.height;
  }
  get size(): { width: number; height: number } {
    return { width: this._info.width, height: this._info.height };
  }
  /** The page's own rotation (/Rotate). */
  get rotation(): Rotation {
    return this._info.rotation;
  }
  /** Page label (e.g. "iv" or "A-1") if the document defines one. */
  get label(): string | undefined {
    return this._info.label;
  }

  /** @internal */
  _check(): void {
    this.document._check();
    if (this._deleted) throw new Error('Page has been deleted');
  }

  /** @internal Refresh cached size/rotation after an edit. */
  async _refresh(): Promise<void> {
    this._info = await this.engine.getPageInfo(this.docId, this.index);
  }

  // ------------------------------------------------------------------ render

  /**
   * Render the page to RGBA pixels.
   * @example const img = await page.render({ scale: 2 }); ctx.putImageData(new ImageData(img.data, img.width), 0, 0);
   */
  render(options: RenderOptions = {}): Promise<RenderedImage> {
    this._check();
    return this.engine.renderPage(this.docId, this.index, options);
  }

  /** Render the page and encode it as a PNG file. */
  toPNG(options: RenderOptions = {}): Promise<Uint8Array> {
    this._check();
    return this.engine.renderPagePNG(this.docId, this.index, options);
  }

  /**
   * Render into a `<canvas>` (or `OffscreenCanvas`). The canvas is resized to the
   * rendered size. Pass `devicePixelRatio`-aware scale for crisp output, e.g.
   * `{ scale: zoom * devicePixelRatio }`.
   */
  async renderToCanvas(canvas: HTMLCanvasElement | OffscreenCanvas, options: RenderOptions = {}): Promise<RenderedImage> {
    const img = await this.render(options);
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = (canvas as HTMLCanvasElement).getContext('2d') as CanvasRenderingContext2D | null;
    if (!ctx) throw new Error('2D canvas context unavailable');
    ctx.putImageData(new ImageData(img.data as any, img.width, img.height), 0, 0);
    return img;
  }

  /** Render to a `Blob` (browser) — PNG encoded. */
  async toBlob(options: RenderOptions = {}): Promise<Blob> {
    const png = await this.toPNG(options);
    return new Blob([png as BlobPart], { type: 'image/png' });
  }

  // ------------------------------------------------------------------ text

  /** Plain text of the page. */
  getText(): Promise<string> {
    this._check();
    return this.engine.getPageText(this.docId, this.index);
  }

  /** Characters, words and lines with their rectangles — the building block for a selectable text layer. */
  getTextLayout(): Promise<TextLayout> {
    this._check();
    return this.engine.getTextLayout(this.docId, this.index);
  }

  /** Index of the character at (or near) a page-space point, or `-1`. */
  getCharIndexAt(point: Point, tolerance = 4): Promise<number> {
    this._check();
    return this.engine.getCharIndexAt(this.docId, this.index, point.x, point.y, tolerance);
  }

  /** Text and highlight rects of a character range. */
  getTextRange(start: number, length: number): Promise<TextRange> {
    this._check();
    return this.engine.getTextRange(this.docId, this.index, start, length);
  }

  /** Select text between two page-space points (e.g. mouse-down and mouse-up positions). */
  getSelection(from: Point, to: Point): Promise<TextRange | null> {
    this._check();
    return this.engine.getSelection(this.docId, this.index, from, to);
  }

  /** Text contained in a page-space rectangle (marquee selection). */
  getTextInRect(rect: Rect): Promise<string> {
    this._check();
    return this.engine.getTextInRect(this.docId, this.index, rect);
  }

  /** Find all occurrences of `query` on this page. */
  search(query: string, options: SearchOptions = {}): Promise<SearchMatch[]> {
    this._check();
    return this.engine.searchPage(this.docId, this.index, query, options);
  }

  /** Hyperlinks: link annotations plus URLs detected in the text. */
  getLinks(): Promise<PageLink[]> {
    this._check();
    return this.engine.getLinks(this.docId, this.index);
  }

  // ------------------------------------------------------------------ structure

  /** Set the page's absolute rotation. */
  async setRotation(rotation: Rotation): Promise<void> {
    this._check();
    await this.engine.setPageRotation(this.docId, this.index, rotation);
    await this._refresh();
  }

  /** Rotate the page relative to its current rotation (e.g. `90` = clockwise quarter turn). */
  rotate(degrees: number): Promise<void> {
    return this.setRotation((((this.rotation + degrees) % 360) + 360) % 360 as Rotation);
  }

  /** Delete this page from its document. */
  delete(): Promise<void> {
    return this.document.deletePages(this);
  }

  /** Move this page to a new index. */
  moveTo(index: number): Promise<void> {
    return this.document.movePage(this, index);
  }

  // ------------------------------------------------------------------ geometry

  /** Read a raw page box (in PDF user space, origin bottom-left). */
  getBox(box: PageBoxName = 'crop'): Promise<PdfBox | null> {
    this._check();
    return this.engine.getPageBox(this.docId, this.index, box);
  }

  /** Set a page box (in PDF user space). Setting `crop` crops the visible page. */
  async setBox(box: PageBoxName, value: PdfBox): Promise<void> {
    this._check();
    await this.engine.setPageBox(this.docId, this.index, box, value);
    await this._refresh();
  }

  /** Convert a point from page space (top-left origin) into raw PDF user space. */
  toPdfPoint(point: Point): Promise<Point> {
    this._check();
    return this.engine.toUser(this.docId, this.index, point.x, point.y);
  }

  /** Convert a point from raw PDF user space into page space (top-left origin). */
  fromPdfPoint(point: Point): Promise<Point> {
    this._check();
    return this.engine.toPage(this.docId, this.index, point.x, point.y);
  }
}
