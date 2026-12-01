import type { AsyncEngine } from '../engine';
import { PDFError } from './errors';
import { PDFPage } from './page';
import type { Attachment, ColorInput, OutlineInput, ReplaceTextResult, StandardFont, DocumentInfo, FormField, Metadata, OutlineItem, PageInfo, SaveOptions, SearchMatch, SearchOptions } from './types';

export type PageRef = PDFPage | number;

/** Common paper sizes in points. */
export const PageSizes = {
  A3: { width: 841.89, height: 1190.55 },
  A4: { width: 595.28, height: 841.89 },
  A5: { width: 419.53, height: 595.28 },
  Letter: { width: 612, height: 792 },
  Legal: { width: 612, height: 1008 },
  Tabloid: { width: 792, height: 1224 },
} as const;

export interface AddPageOptions {
  /** Width in points. Default: A4 width (or `size`). */
  width?: number;
  /** Height in points. */
  height?: number;
  /** A named paper size. */
  size?: keyof typeof PageSizes;
  landscape?: boolean;
  /** Insert position. Default: end of document. */
  at?: number;
}

export interface ImportPagesOptions {
  /** Source page indices (or page objects) to copy. Default: all. */
  pages?: PageRef[];
  /** Insert position in this document. Default: end. */
  at?: number;
}

/**
 * An open PDF document. Obtain one with {@link PDF.open} or {@link PDF.create}.
 * Always call {@link PDFDocument.close} (or use `await using`) when done to free WebAssembly memory.
 */
export class PDFDocument {
  /** @internal */
  readonly _engine: AsyncEngine;
  /** @internal */
  readonly _id: number;
  /** @internal */
  _pages: PDFPage[];
  private _closed = false;

  /** @internal */
  constructor(engine: AsyncEngine, id: number, infos: PageInfo[]) {
    this._engine = engine;
    this._id = id;
    this._pages = infos.map((info) => new PDFPage(this, info));
  }

  /** @internal */
  _check(): void {
    if (this._closed) throw new PDFError('CLOSED', 'Document is closed');
  }

  /** @internal Re-sync page objects with the engine after structural changes. */
  async _syncPages(order?: PDFPage[]): Promise<void> {
    const infos = await this._engine.getPageInfos(this._id);
    const pages = order ?? this._pages;
    if (pages.length !== infos.length) throw new Error('internal: page list out of sync');
    pages.forEach((p, i) => (p._info = infos[i]));
    this._pages = pages;
  }

  get closed(): boolean {
    return this._closed;
  }

  /** Number of pages. */
  get pageCount(): number {
    return this._pages.length;
  }

  /** All pages, in order. */
  get pages(): readonly PDFPage[] {
    return this._pages;
  }

  /** Get a page by zero-based index. Negative indices count from the end. */
  getPage(index: number): PDFPage {
    this._check();
    const i = index < 0 ? this._pages.length + index : index;
    const page = this._pages[i];
    if (!page) throw new PDFError('PAGE', `Page index ${index} out of range (0..${this._pages.length - 1})`);
    return page;
  }

  [Symbol.iterator](): Iterator<PDFPage> {
    return this._pages[Symbol.iterator]();
  }

  /** @internal */
  _index(ref: PageRef): number {
    if (typeof ref === 'number') return this.getPage(ref).index;
    if (ref.document !== this) throw new PDFError('INVALID_ARGUMENT', 'Page belongs to another document');
    ref._check();
    return ref.index;
  }

  // ------------------------------------------------------------------ page structure

  /** Insert a blank page. Returns the new page. */
  async addPage(options: AddPageOptions = {}): Promise<PDFPage> {
    this._check();
    const base = options.size ? PageSizes[options.size] : PageSizes.A4;
    let width = options.width ?? base.width;
    let height = options.height ?? base.height;
    if (options.landscape && height > width) [width, height] = [height, width];
    const at = Math.max(0, Math.min(this._pages.length, options.at ?? this._pages.length));
    await this._engine.newPage(this._id, at, width, height);
    const page = new PDFPage(this, { index: at, width, height, rotation: 0 });
    const order = [...this._pages];
    order.splice(at, 0, page);
    await this._syncPages(order);
    return page;
  }

  /** Delete one or more pages. Deleted page objects become unusable. */
  async deletePages(...pages: PageRef[]): Promise<void> {
    this._check();
    const indices = [...new Set(pages.map((p) => this._index(p)))];
    await this._engine.deletePages(this._id, indices);
    const removed = new Set(indices.map((i) => this._pages[i]));
    removed.forEach((p) => (p._deleted = true));
    await this._syncPages(this._pages.filter((p) => !removed.has(p)));
  }

  /** Move a page to a new position (index in the resulting document). */
  async movePage(page: PageRef, to: number): Promise<void> {
    await this.movePages([page], to);
  }

  /** Move several pages (kept in the given order) so they start at `to`. */
  async movePages(pages: PageRef[], to: number): Promise<void> {
    this._check();
    const indices = pages.map((p) => this._index(p));
    const moving = indices.map((i) => this._pages[i]);
    const rest = this._pages.filter((p) => !moving.includes(p));
    const dest = Math.max(0, Math.min(rest.length, to));
    await this._engine.movePages(this._id, indices, dest);
    rest.splice(dest, 0, ...moving);
    await this._syncPages(rest);
  }

  /** Reorder all pages. `order[i]` is the current index of the page that should end up at position `i`. */
  async reorderPages(order: number[]): Promise<void> {
    if (order.length !== this._pages.length || new Set(order).size !== order.length) {
      throw new PDFError('INVALID_ARGUMENT', 'order must be a permutation of all page indices');
    }
    await this.movePages(order, 0);
  }

  /** Copy pages from another document into this one. Returns the new pages. */
  async importPages(source: PDFDocument, options: ImportPagesOptions = {}): Promise<PDFPage[]> {
    this._check();
    source._check();
    if (source._engine !== this._engine) throw new PDFError('INVALID_ARGUMENT', 'Documents belong to different engines');
    const indices = options.pages?.map((p) => source._index(p));
    const count = indices?.length ?? source.pageCount;
    const at = Math.max(0, Math.min(this._pages.length, options.at ?? this._pages.length));
    await this._engine.importPages(this._id, source._id, indices, at);
    const added = Array.from({ length: count }, () => new PDFPage(this, { index: 0, width: 0, height: 0, rotation: 0 }));
    const order = [...this._pages];
    order.splice(at, 0, ...added);
    await this._syncPages(order);
    return added;
  }

  /** Duplicate a page within this document; the copy is inserted right after it (or at `at`). */
  async duplicatePage(page: PageRef, at?: number): Promise<PDFPage> {
    const index = this._index(page);
    const [copy] = await this.importPages(this, { pages: [index], at: at ?? index + 1 });
    return copy;
  }

  /** Create a new document containing copies of the given pages (split / extract). */
  async extractPages(pages: PageRef[]): Promise<PDFDocument> {
    this._check();
    const id = await this._engine.extractPages(this._id, pages.map((p) => this._index(p)));
    return new PDFDocument(this._engine, id, await this._engine.getPageInfos(id));
  }

  /** Split the document into chunks of `size` pages. */
  async split(size = 1): Promise<PDFDocument[]> {
    const out: PDFDocument[] = [];
    for (let i = 0; i < this._pages.length; i += size) {
      out.push(await this.extractPages(this._pages.slice(i, i + size).map((p) => p.index)));
    }
    return out;
  }

  /** Create an n-up document (several pages per sheet), e.g. `{ cols: 2, rows: 1 }` for 2-up. */
  async nUp(options: { cols: number; rows: number; width?: number; height?: number }): Promise<PDFDocument> {
    this._check();
    const landscape = options.cols > options.rows;
    const width = options.width ?? (landscape ? PageSizes.A4.height : PageSizes.A4.width);
    const height = options.height ?? (landscape ? PageSizes.A4.width : PageSizes.A4.height);
    const id = await this._engine.nUp(this._id, width, height, options.cols, options.rows);
    return new PDFDocument(this._engine, id, await this._engine.getPageInfos(id));
  }

  /** Rotate pages by a multiple of 90° (relative to their current rotation). */
  async rotatePages(pages: PageRef[], degrees: number): Promise<void> {
    for (const p of pages) {
      const page = typeof p === 'number' ? this.getPage(p) : p;
      await page.rotate(degrees);
    }
  }

  // ------------------------------------------------------------------ text & navigation

  /** Plain text of the whole document; pages are separated by `separator` (default form feed + newline). */
  async getText(separator = '\n\f\n'): Promise<string> {
    this._check();
    const parts: string[] = [];
    for (const p of this._pages) parts.push(await p.getText());
    return parts.join(separator);
  }

  /**
   * Search the whole document.
   * @example const hits = await doc.search('pdfium', { matchCase: false });
   */
  async search(query: string, options: SearchOptions = {}): Promise<SearchMatch[]> {
    const out: SearchMatch[] = [];
    for await (const m of this.searchIter(query, options)) out.push(m);
    return out;
  }

  /** Incremental search: yields matches page by page (good for big documents and cancellable UIs). */
  async *searchIter(query: string, options: SearchOptions & { startPage?: number } = {}): AsyncGenerator<SearchMatch> {
    this._check();
    const limit = options.limit ?? Infinity;
    let found = 0;
    const n = this._pages.length;
    const first = options.startPage ?? 0;
    for (let k = 0; k < n && found < limit; k++) {
      const page = this._pages[(first + k) % n];
      const matches = await page.search(query, { ...options, limit: limit - found });
      for (const m of matches) {
        found++;
        yield m;
      }
    }
  }

  /** The document outline (bookmarks / table of contents). */
  getOutline(): Promise<OutlineItem[]> {
    this._check();
    return this._engine.getOutline(this._id);
  }

  // ------------------------------------------------------------------ forms

  /** All AcroForm fields with their values and widget positions. */
  getFormFields(): Promise<FormField[]> {
    this._check();
    return this._engine.getFormFields(this._id);
  }

  /** Set one field. Strings for text/choice/radio fields, booleans for checkboxes. */
  setFormField(name: string, value: string | boolean): Promise<void> {
    this._check();
    return this._engine.setFormFieldValue(this._id, name, value);
  }

  /**
   * Fill many fields at once.
   * @example await doc.fillForm({ name: 'Ada', subscribe: true, country: 'UK' });
   */
  async fillForm(values: Record<string, string | boolean>): Promise<void> {
    for (const [name, value] of Object.entries(values)) await this.setFormField(name, value);
  }

  /** Flatten every page: annotations and form fields become static content. */
  async flatten(options: { forPrint?: boolean } = {}): Promise<void> {
    for (const p of this._pages) await p.flatten(options);
  }

  // ------------------------------------------------------------------ editing

  /**
   * Embed a TrueType/OpenType font for `page.addText` (needed for CJK, Cyrillic, emoji, …).
   * @returns a font id to pass as `font` option.
   */
  loadFont(data: Uint8Array | ArrayBuffer): Promise<number> {
    this._check();
    return this._engine.loadFont(this._id, data instanceof Uint8Array ? data : new Uint8Array(data));
  }

  /** Watermark every page (or the given ones). */
  async addWatermark(
    text: string,
    options: { fontSize?: number; color?: ColorInput; opacity?: number; rotation?: number; font?: StandardFont | number; pages?: PageRef[] } = {},
  ): Promise<void> {
    const pages = options.pages ? options.pages.map((p) => this.getPage(this._index(p))) : this._pages;
    for (const p of pages) await p.addWatermark(text, options);
  }

  /** Replace text on every page. */
  async replaceText(
    search: string,
    replacement: string,
    options: { matchCase?: boolean; wholeWord?: boolean; fallbackFont?: StandardFont | number } = {},
  ): Promise<ReplaceTextResult> {
    const total: ReplaceTextResult = { replaced: 0, skipped: 0 };
    for (const p of this._pages) {
      const r = await p.replaceText(search, replacement, options);
      total.replaced += r.replaced;
      total.skipped += r.skipped;
    }
    return total;
  }

  /** Redact (permanently remove) every occurrence of `query` in the document. Returns the number of occurrences. */
  async redactText(query: string): Promise<number> {
    let n = 0;
    for (const p of this._pages) n += await p.redact(query);
    return n;
  }

  // ------------------------------------------------------------------ attachments & outline

  /** Embedded files. */
  getAttachments(): Promise<Attachment[]> {
    this._check();
    return this._engine.getAttachments(this._id);
  }

  /** Read an embedded file's bytes. */
  getAttachmentData(attachment: number | Attachment): Promise<Uint8Array> {
    this._check();
    return this._engine.getAttachmentData(this._id, typeof attachment === 'number' ? attachment : attachment.index);
  }

  /** Embed a file. */
  addAttachment(name: string, data: Uint8Array | ArrayBuffer | string, options: { description?: string } = {}): Promise<void> {
    this._check();
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data);
    return this._engine.addAttachment(this._id, name, bytes, options.description);
  }

  /** Remove an embedded file. */
  removeAttachment(attachment: number | Attachment): Promise<boolean> {
    this._check();
    return this._engine.removeAttachment(this._id, typeof attachment === 'number' ? attachment : attachment.index);
  }

  /**
   * Replace the outline (bookmarks).
   * @example await doc.setOutline([{ title: 'Intro', target: 0, children: [{ title: 'Web', target: 'https://…' }] }]);
   */
  setOutline(items: OutlineInput[]): Promise<void> {
    this._check();
    return this._engine.setOutline(this._id, items);
  }

  /** Document-level information: version, permissions, encryption, form type… */
  getInfo(): Promise<DocumentInfo> {
    this._check();
    return this._engine.getDocumentInfo(this._id);
  }

  /** Read the Info dictionary (title, author, …). */
  getMetadata(): Promise<Metadata> {
    this._check();
    return this._engine.getMetadata(this._id);
  }

  /** Update metadata. Keys set to `undefined`/`null` are removed. Changes are written on {@link save}. */
  setMetadata(meta: Metadata): Promise<void> {
    this._check();
    return this._engine.setMetadata(this._id, meta);
  }

  /** Set the document's natural language, e.g. `"en-US"`. */
  setLanguage(lang: string): Promise<void> {
    this._check();
    return this._engine.setLanguage(this._id, lang);
  }

  /** Unlock owner permissions of an encrypted document opened with the user password. */
  unlock(ownerPassword: string): Promise<boolean> {
    this._check();
    return this._engine.unlockOwner(this._id, ownerPassword);
  }

  /** Serialize the document (including all edits) to PDF bytes. */
  save(options: SaveOptions = {}): Promise<Uint8Array> {
    this._check();
    return this._engine.save(this._id, options);
  }

  /** Save into a `Blob` (`application/pdf`). */
  async toBlob(options: SaveOptions = {}): Promise<Blob> {
    const bytes = await this.save(options);
    return new Blob([bytes as BlobPart], { type: 'application/pdf' });
  }

  /** Release all native resources. The document and its pages cannot be used afterwards. */
  async close(): Promise<void> {
    if (this._closed) return;
    this._closed = true;
    await this._engine.closeDocument(this._id);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }
}
