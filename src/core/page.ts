import type { AsyncEngine } from '../engine';
import type { PDFDocument } from './document';
import { PDFError } from './errors';
import type {
  AddTextOptions,
  DrawOptions,
  PageObject,
  ReplaceTextResult,
  StandardFont,
  Annotation,
  AnnotationInput,
  AnnotationPatch,
  ColorInput,
  FormField,
  FormFieldInput,
  PageObjectPatch,
  StructureElement,
  NoteIcon,
  StampName,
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
    if (this._deleted) throw new PDFError('PAGE', 'Page has been deleted');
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

  /** Render to an image `Blob`: PNG everywhere; JPEG and WebP in browsers. */
  async toBlob(options: RenderOptions & { type?: 'image/png' | 'image/jpeg' | 'image/webp'; quality?: number } = {}): Promise<Blob> {
    const { type = 'image/png', quality } = options;
    if (type !== 'image/png') {
      if (typeof document === 'undefined') throw new PDFError('UNSUPPORTED', `${type} output needs a browser`);
      const canvas = document.createElement('canvas');
      await this.renderToCanvas(canvas, options);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, quality));
      if (!blob) throw new PDFError('OPERATION_FAILED', `Failed to encode ${type}`);
      return blob;
    }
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

  /**
   * Logical structure of a tagged PDF (headings, paragraphs, tables, figures with alt text) in reading order.
   * Empty when the document is not tagged.
   */
  getStructure(): Promise<StructureElement[]> {
    this._check();
    return this.engine.getStructure(this.docId, this.index);
  }

  /** Hyperlinks: link annotations plus URLs detected in the text. */
  getLinks(): Promise<PageLink[]> {
    this._check();
    return this.engine.getLinks(this.docId, this.index);
  }

  // ------------------------------------------------------------------ annotations

  /** All annotations on this page (including links and form widgets). */
  getAnnotations(): Promise<Annotation[]> {
    this._check();
    return this.engine.getAnnotations(this.docId, this.index);
  }

  /** Read one annotation by id. */
  getAnnotation(id: string): Promise<Annotation> {
    this._check();
    return this.engine.getAnnotation(this.docId, this.index, id);
  }

  /** Render a single annotation on a transparent background. `rect` is the area the image covers. */
  renderAnnotation(id: string, options: { scale?: number } = {}): Promise<RenderedImage & { rect: Rect }> {
    this._check();
    return this.engine.renderAnnotation(this.docId, this.index, id, options.scale ?? 1);
  }

  /** The annotation's artwork as a single-page vector PDF (usable as a stamp `image`), or `null` if it has none. */
  getAnnotationAppearance(id: string): Promise<Uint8Array | null> {
    this._check();
    return this.engine.getAnnotationAppearance(this.docId, this.index, id);
  }

  /** Create any kind of annotation. Returns it as stored in the document. */
  addAnnotation(input: AnnotationInput): Promise<Annotation> {
    this._check();
    return this.engine.addAnnotation(this.docId, this.index, input);
  }

  /** Change properties of an existing annotation. */
  updateAnnotation(id: string, patch: AnnotationPatch): Promise<Annotation> {
    this._check();
    return this.engine.updateAnnotation(this.docId, this.index, id, patch);
  }

  /** Delete an annotation. Resolves to `false` if it did not exist. */
  removeAnnotation(id: string | Annotation): Promise<boolean> {
    this._check();
    return this.engine.removeAnnotation(this.docId, this.index, typeof id === 'string' ? id : id.id);
  }

  /**
   * Highlight text. Accepts a search query (all matches on the page are highlighted),
   * a {@link TextRange}/{@link SearchMatch}, or raw rects.
   * @example await page.highlight('important', { color: 'yellow' });
   */
  async highlight(
    what: string | { rects: Rect[] } | Rect[],
    options: { color?: ColorInput; opacity?: number; contents?: string; author?: string; style?: 'highlight' | 'underline' | 'strikeout' | 'squiggly' } = {},
  ): Promise<Annotation[]> {
    const groups = await this._rectGroups(what);
    const out: Annotation[] = [];
    for (const rects of groups) {
      out.push(await this.addAnnotation({ type: options.style ?? 'highlight', rects, color: options.color, opacity: options.opacity, contents: options.contents, author: options.author }));
    }
    return out;
  }

  /** Underline text (query, range or rects). */
  underline(what: string | { rects: Rect[] } | Rect[], options: { color?: ColorInput; contents?: string } = {}): Promise<Annotation[]> {
    return this.highlight(what, { ...options, style: 'underline' });
  }

  /** Strike out text (query, range or rects). */
  strikeout(what: string | { rects: Rect[] } | Rect[], options: { color?: ColorInput; contents?: string } = {}): Promise<Annotation[]> {
    return this.highlight(what, { ...options, style: 'strikeout' });
  }

  /** @internal */
  async _rectGroups(what: string | { rects: Rect[] } | Rect[]): Promise<Rect[][]> {
    if (typeof what === 'string') return (await this.search(what)).map((m) => m.rects);
    if (Array.isArray(what)) return what.length ? [what] : [];
    return what.rects.length ? [what.rects] : [];
  }

  /** Add a sticky note (comment) at a point. */
  addNote(point: Point, text: string, options: { color?: ColorInput; author?: string; icon?: NoteIcon } = {}): Promise<Annotation> {
    return this.addAnnotation({ type: 'note', point, contents: text, ...options });
  }

  /** Reply to an annotation. Replies form a thread (`annotation.inReplyTo`) and are not drawn on the page. */
  async reply(to: string | Annotation, text: string, options: { author?: string } = {}): Promise<Annotation> {
    const parent = typeof to === 'string' ? await this.getAnnotation(to) : to;
    return this.addAnnotation({ type: 'note', point: { x: parent.rect.x, y: parent.rect.y }, contents: text, inReplyTo: parent.id, ...options });
  }

  /** Add a text box. */
  addFreeText(
    rect: Rect,
    text: string,
    options: { fontSize?: number; fontColor?: ColorInput; backgroundColor?: ColorInput; textAlign?: 'left' | 'center' | 'right'; borderWidth?: number } = {},
  ): Promise<Annotation> {
    const { backgroundColor, ...rest } = options;
    return this.addAnnotation({ type: 'freetext', rect, text, color: backgroundColor, ...rest });
  }

  /** Add a freehand drawing. Each stroke is a list of page-space points. */
  addInk(strokes: Point[][], options: { color?: ColorInput; width?: number; opacity?: number } = {}): Promise<Annotation> {
    return this.addAnnotation({ type: 'ink', inkList: strokes, color: options.color, borderWidth: options.width, opacity: options.opacity });
  }

  /** Add a rectangle or ellipse. */
  addShape(
    shape: 'square' | 'circle',
    rect: Rect,
    options: { color?: ColorInput; fillColor?: ColorInput; width?: number; opacity?: number } = {},
  ): Promise<Annotation> {
    return this.addAnnotation({ type: shape, rect, color: options.color, fillColor: options.fillColor, borderWidth: options.width, opacity: options.opacity });
  }

  /** Add a line or arrow. */
  addLine(start: Point, end: Point, options: { color?: ColorInput; width?: number; arrow?: boolean } = {}): Promise<Annotation> {
    return this.addAnnotation({
      type: 'line',
      start,
      end,
      color: options.color,
      borderWidth: options.width,
      lineEndings: options.arrow ? ['None', 'OpenArrow'] : undefined,
    });
  }

  /** Add a stamp — a standard one (`Approved`, `Draft`, …) or your own PNG, JPEG or single-page PDF artwork. */
  addStamp(rect: Rect, stamp: StampName | Uint8Array = 'Approved'): Promise<Annotation> {
    return this.addAnnotation(typeof stamp === 'string' ? { type: 'stamp', rect, icon: stamp } : { type: 'stamp', rect, image: stamp });
  }

  /** Add a clickable link to a URL or to another page. */
  addLink(rect: Rect, target: string | { pageIndex: number }): Promise<Annotation> {
    return this.addAnnotation(typeof target === 'string' ? { type: 'link', rect, url: target } : { type: 'link', rect, pageIndex: target.pageIndex });
  }

  /** Bake annotations and form fields into the page content so they can no longer be edited. */
  async flatten(options: { forPrint?: boolean } = {}): Promise<void> {
    this._check();
    await this.engine.flattenPage(this.docId, this.index, options.forPrint ?? false);
  }

  // ------------------------------------------------------------------ redaction

  /**
   * **Permanently** remove all content (text, images, vector graphics) under the
   * given areas and paint them black. Accepts a search query, a text range or rects.
   * @example await page.redact('Confidential');
   */
  async redact(what: string | { rects: Rect[] } | Rect[], options: { fill?: boolean } = {}): Promise<number> {
    this._check();
    const groups = await this._rectGroups(what);
    const rects = groups.flat();
    if (!rects.length) return 0;
    await this.engine.redactRects(this.docId, this.index, rects, options);
    return groups.length;
  }

  /** Mark areas for redaction (reviewable `redact` annotations). Call {@link applyRedactions} to burn them in. */
  async markForRedaction(what: string | { rects: Rect[] } | Rect[], options: { overlayText?: string } = {}): Promise<Annotation[]> {
    const out: Annotation[] = [];
    for (const rects of await this._rectGroups(what)) out.push(await this.addAnnotation({ type: 'redact', rects, ...options }));
    return out;
  }

  /** Apply all redaction marks on this page. */
  applyRedactions(): Promise<boolean> {
    this._check();
    return this.engine.applyRedactions(this.docId, this.index);
  }

  // ------------------------------------------------------------------ forms

  /** Form fields that have a widget on this page. */
  getFormFields(): Promise<FormField[]> {
    this._check();
    return this.engine.getFormFields(this.docId, this.index);
  }

  /**
   * Add a form field: `text`, `checkbox`, `radio`, `combobox` or `listbox`.
   * @example await page.addFormField({ type: 'combobox', name: 'plan', rect, options: ['Free', 'Pro'], value: 'Pro' });
   */
  addFormField(input: FormFieldInput): Promise<FormField> {
    this._check();
    return this.engine.addFormField(this.docId, this.index, input);
  }

  // ------------------------------------------------------------------ content editing

  /** Content objects (text runs, paths, images…) in z-order. */
  getObjects(): Promise<PageObject[]> {
    this._check();
    return this.engine.getObjects(this.docId, this.index);
  }

  /** Delete a content object by index (see {@link getObjects}). */
  removeObject(objectIndex: number): Promise<void> {
    this._check();
    return this.engine.removeObject(this.docId, this.index, objectIndex);
  }

  /** Move a content object by (dx, dy) points. */
  moveObject(objectIndex: number, dx: number, dy: number): Promise<void> {
    this._check();
    return this.engine.moveObject(this.docId, this.index, objectIndex, dx, dy);
  }

  /** Move, scale or recolour a content object. */
  updateObject(objectIndex: number, patch: PageObjectPatch): Promise<void> {
    this._check();
    return this.engine.updateObject(this.docId, this.index, objectIndex, patch);
  }

  /** Decode an image object to RGBA pixels. */
  extractImage(objectIndex: number): Promise<RenderedImage> {
    this._check();
    return this.engine.extractImage(this.docId, this.index, objectIndex);
  }

  /** Decode every image on the page. */
  async extractImages(): Promise<{ object: PageObject; image: RenderedImage }[]> {
    const objects = (await this.getObjects()).filter((o) => o.type === 'image');
    const out: { object: PageObject; image: RenderedImage }[] = [];
    for (const object of objects) out.push({ object, image: await this.extractImage(object.index) });
    return out;
  }

  /**
   * Draw text into the page content. Multi-line strings are supported; `maxWidth` wraps and `align` aligns.
   * Use `doc.loadFont(ttfBytes)` for non-Latin scripts.
   * @example await page.addText('Hello', { x: 72, y: 72, fontSize: 24, color: 'navy' });
   */
  addText(text: string, options: AddTextOptions): Promise<number> {
    this._check();
    return this.engine.addText(this.docId, this.index, text, options);
  }

  /** Draw a PNG or JPEG image into `rect`. */
  addImage(image: Uint8Array | ArrayBuffer, rect: Rect, options: { opacity?: number } = {}): Promise<number> {
    this._check();
    const bytes = image instanceof Uint8Array ? image : new Uint8Array(image);
    return this.engine.addImage(this.docId, this.index, bytes, rect, options.opacity);
  }

  /** Draw a rectangle. */
  drawRect(rect: Rect, options: DrawOptions = {}): Promise<number> {
    this._check();
    return this.engine.addRect(this.docId, this.index, rect, options);
  }

  /** Draw an ellipse inscribed in `rect`. */
  drawEllipse(rect: Rect, options: DrawOptions = {}): Promise<number> {
    this._check();
    return this.engine.addEllipse(this.docId, this.index, rect, options);
  }

  /** Draw a polyline (or polygon when `close` is true). */
  drawPath(points: Point[], options: DrawOptions & { close?: boolean } = {}): Promise<number> {
    this._check();
    return this.engine.addPath(this.docId, this.index, points, options.close ?? false, options);
  }

  /** Draw a straight line. */
  drawLine(from: Point, to: Point, options: Omit<DrawOptions, 'fill'> = {}): Promise<number> {
    return this.drawPath([from, to], { stroke: '#000000', ...options });
  }

  /** Add a diagonal text watermark centred on the page. */
  addWatermark(
    text: string,
    options: { fontSize?: number; color?: ColorInput; opacity?: number; rotation?: number; font?: StandardFont | number } = {},
  ): Promise<void> {
    this._check();
    return this.engine.addWatermark(this.docId, this.index, text, options);
  }

  /**
   * Rewrite text. Each occurrence of `search` is removed glyph-precisely and `replacement`
   * is drawn at the same baseline, size, angle and colour — in the original embedded font
   * when it has the required glyphs, otherwise in `fallbackFont` (default Helvetica; pass a
   * `doc.loadFont()` id for CJK). The rest of the line is re-spaced to make room.
   */
  replaceText(
    search: string,
    replacement: string,
    options: { matchCase?: boolean; wholeWord?: boolean; fallbackFont?: StandardFont | number } = {},
  ): Promise<ReplaceTextResult> {
    this._check();
    return this.engine.replaceText(this.docId, this.index, search, replacement, options);
  }

  /**
   * Rewrite a character range of {@link getTextLayout} in place (same rules as {@link replaceText}).
   * An empty string deletes the text.
   */
  replaceTextRange(range: { start: number; length: number }, replacement: string, options: { fallbackFont?: StandardFont | number } = {}): Promise<ReplaceTextResult> {
    this._check();
    return this.engine.replaceTextRange(this.docId, this.index, range.start, range.length, replacement, options);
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

  /** Crop the page to an area given in page space. Content outside is hidden, not removed (use {@link redact} for that). */
  async crop(rect: Rect): Promise<void> {
    const a = await this.toPdfPoint({ x: rect.x, y: rect.y });
    const b = await this.toPdfPoint({ x: rect.x + rect.width, y: rect.y + rect.height });
    if (!(rect.width > 0 && rect.height > 0)) throw new PDFError('INVALID_ARGUMENT', 'Crop area must not be empty');
    await this.setBox('crop', { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), bottom: Math.min(a.y, b.y), top: Math.max(a.y, b.y) });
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
