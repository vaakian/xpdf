import type { PdfiumModule } from './loader';
import { Memory } from './memory';
import { SystemFonts } from './system-fonts';
import { PDFError, lastErrorCode } from '../core/errors';
import { parseColor } from '../core/color';
import { apply, invert, type Matrix } from '../core/matrix';
import type {
  DocumentInfo,
  FallbackFont,
  Metadata,
  PageBoxName,
  PageInfo,
  PdfBox,
  Permissions,
  RenderOptions,
  RenderedImage,
  Rotation,
  SaveOptions,
} from '../core/types';

export interface PageCtx {
  ptr: number;
  text: number;
  /** user space -> page space (top-left, points) */
  toPage: Matrix | null;
  /** page space -> user space */
  toUser: Matrix | null;
}

export interface DocCtx {
  id: number;
  ptr: number;
  bufPtr: number;
  /** Size of the file the document was loaded from. */
  size: number;
  /** Password that opens the bytes returned by `save()`. */
  password: string;
  pages: Map<number, PageCtx>;
  formInfo: number;
  formHandle: number;
}

const STANDARD_META_KEYS = ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate'];

const RENDER = {
  ANNOT: 0x01,
  LCD_TEXT: 0x02,
  GRAYSCALE: 0x08,
  REVERSE_BYTE_ORDER: 0x10,
  PRINTING: 0x800,
  NO_SMOOTHTEXT: 0x1000,
  NO_SMOOTHIMAGE: 0x2000,
  NO_SMOOTHPATH: 0x4000,
};

/**
 * Synchronous, handle-based PDFium engine. Every public method takes plain,
 * structured-clone-friendly arguments and returns plain data so the engine can
 * run on the main thread or inside a Web Worker behind an RPC bridge.
 */
export class EngineCore {
  readonly mem: Memory;
  protected docs = new Map<number, DocCtx>();
  private nextId = 1;

  protected readonly systemFonts: SystemFonts;

  constructor(readonly m: PdfiumModule) {
    this.mem = new Memory(m);
    this.systemFonts = new SystemFonts(m, this.mem);
  }

  addFallbackFont(font: FallbackFont): void {
    this.systemFonts.add(font);
  }

  // ---------------------------------------------------------------- internals

  protected doc(id: number): DocCtx {
    const d = this.docs.get(id);
    if (!d) throw new PDFError('CLOSED', 'Document is closed');
    return d;
  }

  protected pageCount(d: DocCtx): number {
    return this.m.FPDF_GetPageCount(d.ptr);
  }

  protected checkIndex(d: DocCtx, index: number): void {
    const n = this.pageCount(d);
    if (!Number.isInteger(index) || index < 0 || index >= n) {
      throw new PDFError('PAGE', `Page index ${index} out of range (0..${n - 1})`);
    }
  }

  protected page(docId: number, index: number): PageCtx {
    const d = this.doc(docId);
    let p = d.pages.get(index);
    if (p) return p;
    this.checkIndex(d, index);
    const ptr = this.m.FPDF_LoadPage(d.ptr, index);
    if (!ptr) throw new PDFError('PAGE', `Failed to load page ${index}`);
    if (d.formHandle) {
      this.m.FORM_OnAfterLoadPage(ptr, d.formHandle);
      this.m.FORM_DoPageAAction(ptr, d.formHandle, 0);
    }
    p = { ptr, text: 0, toPage: null, toUser: null };
    d.pages.set(index, p);
    return p;
  }

  protected textPage(docId: number, index: number): number {
    const p = this.page(docId, index);
    if (!p.text) {
      p.text = this.m.FPDFText_LoadPage(p.ptr);
      if (!p.text) throw new PDFError('OPERATION_FAILED', `Failed to load text of page ${index}`);
    }
    return p.text;
  }

  /** Drop cached text page & geometry (after content edits). */
  protected invalidatePage(docId: number, index: number): void {
    const p = this.doc(docId).pages.get(index);
    if (!p) return;
    if (p.text) this.m.FPDFText_ClosePage(p.text);
    p.text = 0;
    p.toPage = p.toUser = null;
  }

  protected closePage(d: DocCtx, index: number): void {
    const p = d.pages.get(index);
    if (!p) return;
    if (p.text) this.m.FPDFText_ClosePage(p.text);
    if (d.formHandle) this.m.FORM_OnBeforeClosePage(p.ptr, d.formHandle);
    this.m.FPDF_ClosePage(p.ptr);
    d.pages.delete(index);
  }

  /** Close every loaded page (required after page-structure changes because indices shift). */
  protected closeAllPages(d: DocCtx): void {
    for (const index of [...d.pages.keys()]) this.closePage(d, index);
  }

  /** user -> page-space matrix, derived from PDFium's own page transform (handles /Rotate and box offsets). */
  protected pageMatrix(docId: number, index: number): { toPage: Matrix; toUser: Matrix } {
    const p = this.page(docId, index);
    if (p.toPage && p.toUser) return { toPage: p.toPage, toUser: p.toUser };
    const W = this.m.FPDF_GetPageWidthF(p.ptr);
    const H = this.m.FPDF_GetPageHeightF(p.ptr);
    const K = 1024;
    const sw = Math.max(1, Math.round(W * K));
    const sh = Math.max(1, Math.round(H * K));
    const D = 1024;
    const pts = this.mem.scratch(8, (buf) => {
      const map = (x: number, y: number) => {
        this.m.FPDF_PageToDevice(p.ptr, 0, 0, sw, sh, 0, x, y, buf, buf + 4);
        return { x: this.mem.getI32(buf) / (sw / W), y: this.mem.getI32(buf + 4) / (sh / H) };
      };
      return [map(0, 0), map(D, 0), map(0, D)];
    });
    const [o, px, py] = pts;
    const toPage: Matrix = [
      (px.x - o.x) / D,
      (px.y - o.y) / D,
      (py.x - o.x) / D,
      (py.y - o.y) / D,
      o.x,
      o.y,
    ].map((v) => Math.round(v * 1e4) / 1e4) as Matrix;
    p.toPage = toPage;
    p.toUser = invert(toPage);
    return { toPage, toUser: p.toUser };
  }

  /** Convert a point from page space (top-left) to PDF user space. */
  toUser(docId: number, index: number, x: number, y: number) {
    return apply(this.pageMatrix(docId, index).toUser, x, y);
  }

  /** Convert a point from PDF user space to page space (top-left). */
  toPage(docId: number, index: number, x: number, y: number) {
    return apply(this.pageMatrix(docId, index).toPage, x, y);
  }

  private initForms(d: DocCtx): void {
    d.formInfo = this.m.PDFiumExt_OpenFormFillInfo();
    d.formHandle = this.m.PDFiumExt_InitFormFillEnvironment(d.ptr, d.formInfo);
  }

  /** Re-create the form environment so PDFium re-reads the field tree. */
  protected resetForms(d: DocCtx): void {
    this.closeAllPages(d);
    this.exitForms(d);
    this.initForms(d);
  }

  private exitForms(d: DocCtx): void {
    if (!d.formHandle) return;
    this.m.PDFiumExt_ExitFormFillEnvironment(d.formHandle);
    this.m.PDFiumExt_CloseFormFillInfo(d.formInfo);
    d.formHandle = d.formInfo = 0;
  }

  /** Register an externally created document handle. */
  protected adopt(ptr: number): number {
    return this.register(ptr, 0);
  }

  private register(ptr: number, bufPtr: number, size = 0, password = ''): number {
    const id = this.nextId++;
    const d: DocCtx = { id, ptr, bufPtr, size, password, pages: new Map(), formInfo: 0, formHandle: 0 };
    this.docs.set(id, d);
    this.initForms(d);
    return id;
  }

  // ---------------------------------------------------------------- lifecycle

  openDocument(bytes: Uint8Array, password = ''): number {
    const { ptr, bufPtr } = this.load(bytes, password);
    return this.register(ptr, bufPtr, bytes.byteLength, password);
  }

  private load(bytes: Uint8Array, password: string): { ptr: number; bufPtr: number } {
    // The buffer must stay alive for the lifetime of the document.
    const bufPtr = this.mem.copyIn(bytes);
    const ptr = this.m.FPDF_LoadMemDocument(bufPtr, bytes.byteLength, password);
    if (!ptr) {
      const err = this.m.FPDF_GetLastError();
      this.mem.free(bufPtr);
      const code = lastErrorCode(err);
      const msg =
        code === 'PASSWORD'
          ? password
            ? 'Incorrect password'
            : 'This document is password protected'
          : code === 'FORMAT'
            ? 'Not a valid PDF file'
            : `Failed to open document (error ${err})`;
      throw new PDFError(code, msg);
    }
    return { ptr, bufPtr };
  }

  /** Replace a document's content with previously saved bytes; the id (and loaded fonts) stay valid. */
  restoreDocument(docId: number, bytes: Uint8Array, password = ''): void {
    const d = this.doc(docId);
    const { ptr, bufPtr } = this.load(bytes, password); // throws before anything is torn down
    this.beforeRestore(d);
    this.unload(d);
    Object.assign(d, { ptr, bufPtr, size: bytes.byteLength, password });
    this.initForms(d);
  }

  /** Serialize the current state for {@link restoreDocument}. */
  snapshotDocument(docId: number): { bytes: Uint8Array; password: string } {
    const d = this.doc(docId);
    this.settle(d);
    return { bytes: this.write(d.ptr), password: d.password };
  }

  createDocument(): number {
    const ptr = this.m.FPDF_CreateNewDocument();
    if (!ptr) throw new PDFError('OPERATION_FAILED', 'Failed to create document');
    return this.register(ptr, 0);
  }

  closeDocument(docId: number): void {
    const d = this.docs.get(docId);
    if (!d) return;
    this.beforeClose(d);
    this.unload(d);
    this.docs.delete(docId);
  }

  private unload(d: DocCtx): void {
    this.closeAllPages(d);
    this.exitForms(d);
    this.m.FPDF_CloseDocument(d.ptr);
    this.mem.free(d.bufPtr);
  }

  /** Hook for subclasses: release handles tied to the native document before it is swapped. */
  protected beforeRestore(_d: DocCtx): void {}

  /** Hook for subclasses to release per-document resources. */
  protected beforeClose(_d: DocCtx): void {}

  closeAll(): void {
    for (const id of [...this.docs.keys()]) this.closeDocument(id);
  }

  // ---------------------------------------------------------------- document info

  getDocumentInfo(docId: number): DocumentInfo {
    const d = this.doc(docId);
    const version = this.mem.scratch(4, (p) => (this.m.FPDF_GetFileVersion(d.ptr, p) ? this.mem.getI32(p) : 0));
    const raw = this.m.FPDF_GetDocPermissions(d.ptr) >>> 0;
    const bit = (n: number) => (raw & (1 << (n - 1))) !== 0;
    const permissions: Permissions = {
      print: bit(3),
      modify: bit(4),
      copy: bit(5),
      annotate: bit(6),
      fillForms: bit(9),
      extractForAccessibility: bit(10),
      assemble: bit(11),
      printHighQuality: bit(12),
      raw,
    };
    const formType = (['none', 'acroform', 'xfa-full', 'xfa-foreground'] as const)[this.m.FPDF_GetFormType(d.ptr)] ?? 'none';
    const language = this.mem.readWideString((b, l) => this.m.FPDFCatalog_GetLanguage(d.ptr, b, l)) || undefined;
    return {
      pageCount: this.pageCount(d),
      version,
      isEncrypted: this.m.EPDF_IsEncrypted(d.ptr),
      securityHandlerRevision: this.m.FPDF_GetSecurityHandlerRevision(d.ptr),
      permissions,
      formType,
      isTagged: this.m.FPDFCatalog_IsTagged(d.ptr),
      language,
    };
  }

  getMetadata(docId: number): Metadata {
    const d = this.doc(docId);
    const keys = new Set(STANDARD_META_KEYS);
    const count = this.m.EPDF_GetMetaKeyCount(d.ptr, false);
    for (let i = 0; i < count; i++) {
      const name = this.mem.readByteString((b, l) => this.m.EPDF_GetMetaKeyName(d.ptr, i, false, b, l));
      if (name) keys.add(name);
    }
    const out: Metadata = {};
    for (const key of keys) {
      const value = this.mem.readWideString((b, l) => this.m.FPDF_GetMetaText(d.ptr, key, b, l));
      if (value) out[metaKeyToProp(key)] = value;
    }
    return out;
  }

  setMetadata(docId: number, meta: Metadata): void {
    const d = this.doc(docId);
    for (const [prop, value] of Object.entries(meta)) {
      const key = propToMetaKey(prop);
      const ok =
        value === undefined || value === null
          ? this.m.EPDF_SetMetaText(d.ptr, key, 0)
          : this.mem.withWString(String(value), (p) => this.m.EPDF_SetMetaText(d.ptr, key, p));
      if (!ok) throw new PDFError('OPERATION_FAILED', `Failed to set metadata "${key}"`);
    }
  }

  setLanguage(docId: number, lang: string): void {
    const d = this.doc(docId);
    if (!this.mem.withWString(lang, (p) => this.m.FPDFCatalog_SetLanguage(d.ptr, p))) {
      throw new PDFError('OPERATION_FAILED', 'Failed to set document language');
    }
  }

  // ---------------------------------------------------------------- pages

  getPageInfos(docId: number): PageInfo[] {
    const d = this.doc(docId);
    const n = this.pageCount(d);
    const out: PageInfo[] = [];
    this.mem.scratch(16, (buf) => {
      for (let i = 0; i < n; i++) out.push(this.readPageInfo(d, i, buf));
    });
    return out;
  }

  getPageInfo(docId: number, index: number): PageInfo {
    const d = this.doc(docId);
    this.checkIndex(d, index);
    return this.mem.scratch(16, (buf) => this.readPageInfo(d, index, buf));
  }

  private readPageInfo(d: DocCtx, i: number, buf: number): PageInfo {
    let width: number;
    let height: number;
    let rotation: Rotation;
    const loaded = d.pages.get(i);
    if (loaded) {
      width = this.m.FPDF_GetPageWidthF(loaded.ptr);
      height = this.m.FPDF_GetPageHeightF(loaded.ptr);
      rotation = (((this.m.FPDFPage_GetRotation(loaded.ptr) & 3) * 90) as Rotation);
    } else {
      this.m.FPDF_GetPageSizeByIndexF(d.ptr, i, buf);
      width = this.mem.getF32(buf);
      height = this.mem.getF32(buf + 4);
      const r = this.m.EPDF_GetPageRotationByIndex(d.ptr, i);
      rotation = ((((r % 4) + 4) % 4) * 90) as Rotation;
    }
    const label = this.mem.readWideString((b, l) => this.m.FPDF_GetPageLabel(d.ptr, i, b, l)) || undefined;
    return { index: i, width, height, rotation, label };
  }

  getPageBox(docId: number, index: number, box: PageBoxName): PdfBox | null {
    const p = this.page(docId, index);
    const fn = {
      media: this.m.FPDFPage_GetMediaBox,
      crop: this.m.FPDFPage_GetCropBox,
      bleed: this.m.FPDFPage_GetBleedBox,
      trim: this.m.FPDFPage_GetTrimBox,
      art: this.m.FPDFPage_GetArtBox,
    }[box];
    return this.mem.scratch(16, (b) => {
      if (!fn(p.ptr, b, b + 4, b + 8, b + 12)) return null;
      return { left: this.mem.getF32(b), bottom: this.mem.getF32(b + 4), right: this.mem.getF32(b + 8), top: this.mem.getF32(b + 12) };
    });
  }

  setPageBox(docId: number, index: number, box: PageBoxName, value: PdfBox): void {
    const p = this.page(docId, index);
    const fn = {
      media: this.m.FPDFPage_SetMediaBox,
      crop: this.m.FPDFPage_SetCropBox,
      bleed: this.m.FPDFPage_SetBleedBox,
      trim: this.m.FPDFPage_SetTrimBox,
      art: this.m.FPDFPage_SetArtBox,
    }[box];
    fn(p.ptr, value.left, value.bottom, value.right, value.top);
    this.reloadPage(docId, index);
  }

  /** Close and re-open a page so PDFium recomputes its geometry. */
  protected reloadPage(docId: number, index: number): void {
    const d = this.doc(docId);
    this.closePage(d, index);
  }

  // ---------------------------------------------------------------- rendering

  renderPage(docId: number, index: number, opts: RenderOptions = {}): RenderedImage {
    const d = this.doc(docId);
    const p = this.page(docId, index);
    const W = this.m.FPDF_GetPageWidthF(p.ptr);
    const H = this.m.FPDF_GetPageHeightF(p.ptr);
    const rot = normalizeRotation(opts.rotation ?? 0);
    const swap = rot % 180 !== 0;
    const ow = swap ? H : W; // output-orientation size in points
    const oh = swap ? W : H;
    let scale = opts.scale ?? 1;
    if (opts.dpi) scale = opts.dpi / 72;
    const rw = opts.region?.width ?? ow;
    const rh = opts.region?.height ?? oh;
    if (opts.width && opts.height) scale = Math.min(opts.width / rw, opts.height / rh);
    else if (opts.width) scale = opts.width / rw;
    else if (opts.height) scale = opts.height / rh;
    if (!(scale > 0) || !Number.isFinite(scale)) throw new PDFError('INVALID_ARGUMENT', `Invalid render scale ${scale}`);

    const fullW = Math.max(1, Math.round(ow * scale));
    const fullH = Math.max(1, Math.round(oh * scale));
    const startX = opts.region ? -Math.round(opts.region.x * scale) : 0;
    const startY = opts.region ? -Math.round(opts.region.y * scale) : 0;
    const bw = opts.region ? Math.max(1, Math.round(opts.region.width * scale)) : fullW;
    const bh = opts.region ? Math.max(1, Math.round(opts.region.height * scale)) : fullH;
    if (bw * bh > 16384 * 16384) throw new PDFError('INVALID_ARGUMENT', `Render target too large (${bw}x${bh})`);

    const restore = opts.hideAnnotations?.length ? this.hideAnnots(docId, index, opts.hideAnnotations) : undefined;
    const stride = bw * 4;
    const size = stride * bh;
    const buf = this.mem.malloc(size);
    const bmp = this.m.FPDFBitmap_CreateEx(bw, bh, 4 /* BGRA */, buf, stride);
    try {
      let fill = 0xffffffff;
      if (opts.background === 'transparent') fill = 0;
      else if (opts.background !== undefined) {
        const c = parseColor(opts.background);
        // Bitmap is filled in BGRA memory order; FillRect takes 0xAARRGGBB, we render with REVERSE_BYTE_ORDER
        // so swap R and B to obtain RGBA in memory.
        fill = ((Math.round(c.a * 255) << 24) | (c.b << 16) | (c.g << 8) | c.r) >>> 0;
      }
      this.m.FPDFBitmap_FillRect(bmp, 0, 0, bw, bh, fill);
      let flags = RENDER.REVERSE_BYTE_ORDER;
      if (opts.annotations !== false) flags |= RENDER.ANNOT;
      if (opts.grayscale) flags |= RENDER.GRAYSCALE;
      if (opts.printing) flags |= RENDER.PRINTING;
      if (opts.noSmoothing) flags |= RENDER.NO_SMOOTHTEXT | RENDER.NO_SMOOTHIMAGE | RENDER.NO_SMOOTHPATH;
      const r = rot / 90;
      // FPDF_RenderPageBitmap's size is in the *output* orientation.
      this.m.FPDF_RenderPageBitmap(bmp, p.ptr, startX, startY, fullW, fullH, r, flags);
      if (opts.forms !== false && opts.annotations !== false && d.formHandle) {
        this.m.FPDF_FFLDraw(d.formHandle, bmp, p.ptr, startX, startY, fullW, fullH, r, flags);
      }
      const data = new Uint8ClampedArray(this.mem.u8.buffer.slice(buf, buf + size));
      return { width: bw, height: bh, data };
    } finally {
      this.m.FPDFBitmap_Destroy(bmp);
      this.mem.free(buf);
      restore?.();
    }
  }

  /** Temporarily hide annotations while rendering. Returns a function restoring their flags. */
  protected hideAnnots(_docId: number, _index: number, _ids: string[]): () => void {
    return () => undefined;
  }

  /** Encode RGBA pixels as PNG using PDFium's encoder. */
  encodePNG(image: RenderedImage): Uint8Array {
    const { width, height, data } = image;
    const inPtr = this.mem.copyIn(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    try {
      return this.mem.scratch(4, (out) => {
        this.mem.setI32(out, 0);
        // (rgba, width, height, stride, compressionLevel 0-9, uint8_t** out) -> byte length; buffer is malloc'd.
        const len = this.m.EPDF_PNG_EncodeRGBA(inPtr, width, height, width * 4, 6, out);
        const ptr = this.mem.getU32(out);
        if (!len || !ptr) throw new PDFError('OPERATION_FAILED', 'PNG encoding failed');
        const bytes = this.mem.copyOut(ptr, len);
        this.mem.free(ptr);
        return bytes;
      });
    } finally {
      this.mem.free(inPtr);
    }
  }

  renderPagePNG(docId: number, index: number, opts: RenderOptions = {}): Uint8Array {
    return this.encodePNG(this.renderPage(docId, index, opts));
  }

  // ---------------------------------------------------------------- saving

  /** Commit pending content-stream edits for every loaded page. Overridden by subclasses. */
  protected flushEdits(_d: DocCtx): void {}

  private settle(d: DocCtx): void {
    if (d.formHandle) this.m.FORM_ForceToKillFocus(d.formHandle);
    this.flushEdits(d);
  }

  save(docId: number, opts: SaveOptions = {}): Uint8Array {
    const d = this.doc(docId);
    this.settle(d);
    if (opts.encrypt) {
      const { userPassword, ownerPassword, permissions } = opts.encrypt;
      const ok = this.m.EPDF_SetEncryption(d.ptr, userPassword, ownerPassword, permissionBits(permissions));
      if (!ok) throw new PDFError('SECURITY', 'Failed to apply encryption');
      d.password = ownerPassword || userPassword;
    } else if (opts.removeEncryption) {
      if (!this.m.EPDF_RemoveEncryption(d.ptr)) throw new PDFError('SECURITY', 'Failed to remove encryption (owner access required)');
      d.password = '';
    }
    const bytes = this.write(d.ptr, opts.incremental, opts.version);
    return opts.incremental ? bytes : this.compact(bytes, d.password, opts.version);
  }

  private write(ptr: number, incremental?: boolean, version?: number): Uint8Array {
    const writer = this.m.PDFiumExt_OpenFileWriter();
    try {
      // FPDF_INCREMENTAL = 1, FPDF_NO_INCREMENTAL = 2
      const flags = incremental ? 1 : 2;
      const ok = version ? this.m.FPDF_SaveWithVersion(ptr, writer, flags, version) : this.m.FPDF_SaveAsCopy(ptr, writer, flags);
      if (!ok) throw new PDFError('OPERATION_FAILED', 'Failed to save document');
      const size = this.m.PDFiumExt_GetFileWriterSize(writer);
      return this.mem.scratch(size, (buf) => {
        this.m.PDFiumExt_GetFileWriterData(writer, buf, size);
        return this.mem.copyOut(buf, size);
      });
    } finally {
      this.m.PDFiumExt_CloseFileWriter(writer);
    }
  }

  /**
   * PDFium writes every object made since the file was opened, including replaced page contents (and with them, text that
   * was redacted later). It does leave out unused objects of the file it read, so a second pass removes them.
   */
  private compact(bytes: Uint8Array, password: string, version?: number): Uint8Array {
    const { ptr, bufPtr } = this.load(bytes, password);
    try {
      return this.write(ptr, false, version);
    } finally {
      this.m.FPDF_CloseDocument(ptr);
      this.mem.free(bufPtr);
    }
  }

  unlockOwner(docId: number, ownerPassword: string): boolean {
    return this.m.EPDF_UnlockOwnerPermissions(this.doc(docId).ptr, ownerPassword);
  }
}

export function normalizeRotation(r: number): Rotation {
  const n = ((Math.round(r / 90) % 4) + 4) % 4;
  return (n * 90) as Rotation;
}

function permissionBits(p: Partial<Omit<Permissions, 'raw'>> = {}): number {
  const allow = (v: boolean | undefined) => v !== false;
  let bits = 0xfffff0c0; // reserved bits must be 1
  const set = (n: number, v: boolean | undefined) => {
    if (allow(v)) bits |= 1 << (n - 1);
    else bits &= ~(1 << (n - 1));
  };
  set(3, p.print);
  set(4, p.modify);
  set(5, p.copy);
  set(6, p.annotate);
  set(9, p.fillForms);
  set(10, p.extractForAccessibility);
  set(11, p.assemble);
  set(12, p.printHighQuality);
  return bits >>> 0;
}

function metaKeyToProp(key: string): string {
  return STANDARD_META_KEYS.includes(key) ? key[0].toLowerCase() + key.slice(1) : key;
}

function propToMetaKey(prop: string): string {
  const std = STANDARD_META_KEYS.find((k) => k.toLowerCase() === prop.toLowerCase());
  return std ?? prop;
}
