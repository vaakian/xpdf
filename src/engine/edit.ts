import { AnnotationEngine } from './annotations';
import type { DocCtx } from './engine';
import { PDFError } from '../core/errors';
import { parseColor } from '../core/color';
import { apply, transformRect, type Matrix } from '../core/matrix';
import type {
  AddTextOptions,
  Attachment,
  ColorInput,
  DrawOptions,
  OutlineInput,
  PageObject,
  PageObjectType,
  Point,
  Rect,
  RenderedImage,
  ReplaceTextResult,
  StandardFont,
} from '../core/types';

const OBJ_TYPES: PageObjectType[] = ['unknown', 'text', 'path', 'image', 'shading', 'form'];
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const rr = (r: Rect): Rect => ({ x: r3(r.x), y: r3(r.y), width: r3(r.width), height: r3(r.height) });

/** m1 ∘ m2 (apply m2 first). */
function mul(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

interface FontEntry {
  handle: number;
  buf: number;
}

/** Content editing: page objects, text, images, vector paths, text replacement, attachments, outline. */
export class EditEngine extends AnnotationEngine {
  private fonts = new Map<number, Map<number, FontEntry>>();
  private nextFont = 1;

  protected override beforeClose(d: DocCtx): void {
    for (const key of [...this.glyphCache.keys()]) if (key.startsWith(`${d.id}:`)) this.glyphCache.delete(key);
    const fonts = this.fonts.get(d.id);
    if (fonts) {
      for (const f of fonts.values()) {
        this.m.FPDFFont_Close(f.handle);
        this.mem.free(f.buf);
      }
      this.fonts.delete(d.id);
    }
    super.beforeClose(d);
  }

  /** Commit content changes of a page. */
  protected commit(docId: number, index: number): void {
    const p = this.page(docId, index);
    if (!this.m.FPDFPage_GenerateContent(p.ptr)) throw new PDFError('OPERATION_FAILED', 'Failed to regenerate page content');
    this.invalidatePage(docId, index);
  }

  private setMatrix(obj: number, m: Matrix): void {
    this.mem.withFloats(m, (p) => this.m.FPDFPageObj_SetMatrix(obj, p));
  }

  private applyColors(obj: number, opts: DrawOptions): void {
    const alpha = Math.round(Math.max(0, Math.min(1, opts.opacity ?? 1)) * 255);
    if (opts.fill) {
      const c = parseColor(opts.fill);
      this.m.FPDFPageObj_SetFillColor(obj, c.r, c.g, c.b, Math.round(c.a * alpha));
    }
    if (opts.stroke) {
      const c = parseColor(opts.stroke);
      this.m.FPDFPageObj_SetStrokeColor(obj, c.r, c.g, c.b, Math.round(c.a * alpha));
      this.m.FPDFPageObj_SetStrokeWidth(obj, opts.strokeWidth ?? 1);
    }
  }

  // ---------------------------------------------------------------- fonts

  /** Load a TrueType/OpenType font for use with `addText`. Returns a font id. */
  loadFont(docId: number, data: Uint8Array, options: { cid?: boolean } = {}): number {
    const d = this.doc(docId);
    const buf = this.mem.copyIn(data);
    const handle = this.m.FPDFText_LoadFont(d.ptr, buf, data.byteLength, 2 /* TrueType */, options.cid ?? true);
    if (!handle) {
      this.mem.free(buf);
      throw new PDFError('INVALID_ARGUMENT', 'Failed to load font (TrueType/OpenType expected)');
    }
    const id = this.nextFont++;
    let map = this.fonts.get(docId);
    if (!map) this.fonts.set(docId, (map = new Map()));
    map.set(id, { handle, buf });
    return id;
  }

  private newTextObj(docId: number, font: StandardFont | number | undefined, size: number): number {
    const d = this.doc(docId);
    let obj: number;
    if (typeof font === 'number') {
      const f = this.fonts.get(docId)?.get(font);
      if (!f) throw new PDFError('INVALID_ARGUMENT', `Unknown font id ${font}`);
      obj = this.m.FPDFPageObj_CreateTextObj(d.ptr, f.handle, size);
    } else obj = this.m.FPDFPageObj_NewTextObj(d.ptr, font ?? 'Helvetica', size);
    if (!obj) throw new PDFError('OPERATION_FAILED', 'Failed to create text object');
    return obj;
  }

  /** Glyph space -> user space matrix for text whose top-left is at (x, y) in page space. */
  private textMatrix(docId: number, index: number, x: number, y: number, ascent: number, rotation = 0): Matrix {
    const t = (rotation * Math.PI) / 180;
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    // In display space: glyph x-axis -> (cos, -sin), glyph up -> (-sin, -cos); baseline is `ascent` below the top.
    const bx = x + sin * ascent;
    const by = y + cos * ascent;
    const G: Matrix = [cos, -sin, -sin, -cos, bx, by];
    return mul(this.pageMatrix(docId, index).toUser, G);
  }

  // ---------------------------------------------------------------- objects

  getObjects(docId: number, index: number): PageObject[] {
    const p = this.page(docId, index);
    const tp = this.textPage(docId, index);
    const { toPage } = this.pageMatrix(docId, index);
    const n = this.m.FPDFPage_CountObjects(p.ptr);
    const out: PageObject[] = [];
    this.mem.scratch(32, (b) => {
      for (let i = 0; i < n; i++) {
        const obj = this.m.FPDFPage_GetObject(p.ptr, i);
        const type = OBJ_TYPES[this.m.FPDFPageObj_GetType(obj)] ?? 'unknown';
        this.m.FPDFPageObj_GetBounds(obj, b, b + 4, b + 8, b + 12);
        const bounds = rr(transformRect(toPage, this.mem.getF32(b), this.mem.getF32(b + 4), this.mem.getF32(b + 8), this.mem.getF32(b + 12)));
        const o: PageObject = { index: i, type, bounds };
        const color = (fn: typeof this.m.FPDFPageObj_GetFillColor) =>
          fn(obj, b, b + 4, b + 8, b + 12)
            ? '#' + [0, 4, 8].map((k) => (this.mem.getU32(b + k) & 255).toString(16).padStart(2, '0')).join('')
            : undefined;
        if (type === 'text') {
          o.text = this.mem.readWideString((buf, len) => this.m.FPDFTextObj_GetText(obj, tp, buf, len));
          if (this.m.FPDFTextObj_GetFontSize(obj, b + 16)) o.fontSize = r3(this.mem.getF32(b + 16));
          const font = this.m.FPDFTextObj_GetFont(obj);
          if (font) o.fontName = this.mem.readByteString((buf, len) => this.m.FPDFFont_GetBaseFontName(font, buf, len));
          o.fillColor = color(this.m.FPDFPageObj_GetFillColor);
        } else if (type === 'path') {
          o.fillColor = color(this.m.FPDFPageObj_GetFillColor);
          o.strokeColor = color(this.m.FPDFPageObj_GetStrokeColor);
        } else if (type === 'image') {
          if (this.m.FPDFImageObj_GetImagePixelSize(obj, b + 16, b + 20)) {
            o.imageSize = { width: this.mem.getU32(b + 16), height: this.mem.getU32(b + 20) };
          }
        }
        out.push(o);
      }
    });
    return out;
  }

  private obj(docId: number, index: number, objIndex: number): number {
    const p = this.page(docId, index);
    const obj = this.m.FPDFPage_GetObject(p.ptr, objIndex);
    if (!obj) throw new PDFError('NOT_FOUND', `Page object ${objIndex} not found`);
    return obj;
  }

  removeObject(docId: number, index: number, objIndex: number): void {
    const p = this.page(docId, index);
    const obj = this.obj(docId, index, objIndex);
    if (!this.m.FPDFPage_RemoveObject(p.ptr, obj)) throw new PDFError('OPERATION_FAILED', 'Failed to remove object');
    this.m.FPDFPageObj_Destroy(obj);
    this.commit(docId, index);
  }

  /** Translate an object by (dx, dy) page-space points. */
  moveObject(docId: number, index: number, objIndex: number, dx: number, dy: number): void {
    const obj = this.obj(docId, index, objIndex);
    const { toUser } = this.pageMatrix(docId, index);
    const ux = toUser[0] * dx + toUser[2] * dy;
    const uy = toUser[1] * dx + toUser[3] * dy;
    this.m.FPDFPageObj_Transform(obj, 1, 0, 0, 1, ux, uy);
    this.commit(docId, index);
  }

  /** Render a single image object to RGBA pixels. */
  extractImage(docId: number, index: number, objIndex: number): RenderedImage {
    const d = this.doc(docId);
    const p = this.page(docId, index);
    const obj = this.obj(docId, index, objIndex);
    if (this.m.FPDFPageObj_GetType(obj) !== 3) throw new PDFError('INVALID_ARGUMENT', 'Object is not an image');
    // Native resolution first; fall back to a rendered bitmap (applies masks / unusual colour spaces).
    const bmp = this.m.FPDFImageObj_GetBitmap(obj) || this.m.FPDFImageObj_GetRenderedBitmap(d.ptr, p.ptr, obj);
    if (!bmp) throw new PDFError('OPERATION_FAILED', 'Failed to decode image');
    try {
      return this.bitmapToRGBA(bmp);
    } finally {
      this.m.FPDFBitmap_Destroy(bmp);
    }
  }

  private bitmapToRGBA(bmp: number): RenderedImage {
    const w = this.m.FPDFBitmap_GetWidth(bmp);
    const h = this.m.FPDFBitmap_GetHeight(bmp);
    const stride = this.m.FPDFBitmap_GetStride(bmp);
    const fmt = this.m.FPDFBitmap_GetFormat(bmp); // 1 gray, 2 BGR, 3 BGRx, 4 BGRA
    const buf = this.m.FPDFBitmap_GetBuffer(bmp);
    const src = this.mem.u8;
    const out = new Uint8ClampedArray(w * h * 4);
    const bpp = fmt === 1 ? 1 : fmt === 2 ? 3 : 4;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = buf + y * stride + x * bpp;
        const o = (y * w + x) * 4;
        if (bpp === 1) out[o] = out[o + 1] = out[o + 2] = src[s];
        else {
          out[o] = src[s + 2];
          out[o + 1] = src[s + 1];
          out[o + 2] = src[s];
        }
        out[o + 3] = fmt === 4 ? src[s + 3] : 255;
      }
    }
    return { width: w, height: h, data: out };
  }

  // ---------------------------------------------------------------- add content

  addText(docId: number, index: number, text: string, opts: AddTextOptions): number {
    const p = this.page(docId, index);
    parseColor(opts.color ?? '#000000'); // validate before creating objects
    const size = opts.fontSize ?? 12;
    const lines = text.split(/\r?\n/);
    const lh = size * (opts.lineHeight ?? 1.2);
    const t = ((opts.rotation ?? 0) * Math.PI) / 180;
    let first = -1;
    lines.forEach((line, i) => {
      const obj = this.newTextObj(docId, opts.font, size);
      if (!this.mem.withWString(line, (s) => this.m.FPDFText_SetText(obj, s))) {
        this.m.FPDFPageObj_Destroy(obj);
        throw new PDFError('OPERATION_FAILED', 'Failed to set text');
      }
      // successive lines go "down" in the rotated frame
      const x = opts.x + Math.sin(t) * lh * i;
      const y = opts.y + Math.cos(t) * lh * i;
      this.setMatrix(obj, this.textMatrix(docId, index, x, y, size * 0.8, opts.rotation));
      this.applyColors(obj, { fill: opts.color ?? '#000000', opacity: opts.opacity });
      this.m.FPDFPage_InsertObject(p.ptr, obj);
      if (first < 0) first = this.m.FPDFPage_CountObjects(p.ptr) - 1;
    });
    this.commit(docId, index);
    return first;
  }

  addImage(docId: number, index: number, bytes: Uint8Array, rect: Rect, opacity?: number): number {
    const d = this.doc(docId);
    const p = this.page(docId, index);
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    if (!isPng && !isJpeg) throw new PDFError('INVALID_ARGUMENT', 'Image must be PNG or JPEG');
    const obj = this.m.FPDFPageObj_NewImageObj(d.ptr);
    const ptr = this.mem.copyIn(bytes);
    try {
      const ok = isPng
        ? this.m.EPDFImageObj_SetPng(p.ptr, 0, obj, ptr, bytes.byteLength)
        : this.m.EPDFImageObj_SetJpeg(p.ptr, 0, obj, ptr, bytes.byteLength);
      if (!ok) {
        this.m.FPDFPageObj_Destroy(obj);
        throw new PDFError('INVALID_ARGUMENT', 'Failed to decode image');
      }
    } finally {
      this.mem.free(ptr);
    }
    const G: Matrix = [rect.width, 0, 0, -rect.height, rect.x, rect.y + rect.height];
    this.setMatrix(obj, mul(this.pageMatrix(docId, index).toUser, G));
    if (opacity !== undefined && opacity < 1) this.m.FPDFPageObj_SetFillColor(obj, 0, 0, 0, Math.round(opacity * 255));
    this.m.FPDFPage_InsertObject(p.ptr, obj);
    this.commit(docId, index);
    return this.m.FPDFPage_CountObjects(p.ptr) - 1;
  }

  /** Build a path object from page-space points (straight segments). */
  private buildPath(docId: number, index: number, points: Point[], close: boolean, opts: DrawOptions): number {
    const { toUser } = this.pageMatrix(docId, index);
    const u = points.map((pt) => apply(toUser, pt.x, pt.y));
    const path = this.m.FPDFPageObj_CreateNewPath(u[0].x, u[0].y);
    for (let i = 1; i < u.length; i++) this.m.FPDFPath_LineTo(path, u[i].x, u[i].y);
    if (close) this.m.FPDFPath_Close(path);
    this.finishPath(path, opts);
    return path;
  }

  private finishPath(path: number, opts: DrawOptions): void {
    const fill = opts.fill !== undefined && opts.fill !== null;
    const stroke = opts.stroke !== undefined && opts.stroke !== null;
    this.m.FPDFPath_SetDrawMode(path, fill ? 2 : 0, stroke || !fill);
    this.applyColors(path, { ...opts, stroke: stroke ? opts.stroke : fill ? null : '#000000' });
  }

  addPath(docId: number, index: number, points: Point[], close: boolean, opts: DrawOptions): number {
    if (points.length < 2) throw new PDFError('INVALID_ARGUMENT', 'A path needs at least two points');
    const p = this.page(docId, index);
    this.m.FPDFPage_InsertObject(p.ptr, this.buildPath(docId, index, points, close, opts));
    this.commit(docId, index);
    return this.m.FPDFPage_CountObjects(p.ptr) - 1;
  }

  addRect(docId: number, index: number, rect: Rect, opts: DrawOptions): number {
    const { x, y, width: w, height: h } = rect;
    return this.addPath(docId, index, [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], true, opts);
  }

  addEllipse(docId: number, index: number, rect: Rect, opts: DrawOptions): number {
    const p = this.page(docId, index);
    const { toUser } = this.pageMatrix(docId, index);
    const k = 0.5522847498;
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const rx = rect.width / 2;
    const ry = rect.height / 2;
    const U = (x: number, y: number) => apply(toUser, x, y);
    const s = U(cx + rx, cy);
    const path = this.m.FPDFPageObj_CreateNewPath(s.x, s.y);
    const seg = (pts: [number, number][]) => {
      const [a, b, c] = pts.map(([x, y]) => U(x, y));
      this.m.FPDFPath_BezierTo(path, a.x, a.y, b.x, b.y, c.x, c.y);
    };
    seg([[cx + rx, cy + k * ry], [cx + k * rx, cy + ry], [cx, cy + ry]]);
    seg([[cx - k * rx, cy + ry], [cx - rx, cy + k * ry], [cx - rx, cy]]);
    seg([[cx - rx, cy - k * ry], [cx - k * rx, cy - ry], [cx, cy - ry]]);
    seg([[cx + k * rx, cy - ry], [cx + rx, cy - k * ry], [cx + rx, cy]]);
    this.m.FPDFPath_Close(path);
    this.finishPath(path, opts);
    this.m.FPDFPage_InsertObject(p.ptr, path);
    this.commit(docId, index);
    return this.m.FPDFPage_CountObjects(p.ptr) - 1;
  }

  /** Large rotated text centred on the page. */
  addWatermark(
    docId: number,
    index: number,
    text: string,
    opts: { fontSize?: number; color?: ColorInput; opacity?: number; rotation?: number; font?: StandardFont | number },
  ): void {
    const p = this.page(docId, index);
    const size = opts.fontSize ?? 48;
    const obj = this.newTextObj(docId, opts.font ?? 'Helvetica-Bold', size);
    this.mem.withWString(text, (s) => this.m.FPDFText_SetText(obj, s));
    // measure unrotated width
    this.setMatrix(obj, [1, 0, 0, 1, 0, 0]);
    const width = this.mem.scratch(16, (b) => (this.m.FPDFPageObj_GetBounds(obj, b, b + 4, b + 8, b + 12), this.mem.getF32(b + 8) - this.mem.getF32(b)));
    const W = this.m.FPDF_GetPageWidthF(p.ptr);
    const H = this.m.FPDF_GetPageHeightF(p.ptr);
    const rot = opts.rotation ?? 45;
    const t = (rot * Math.PI) / 180;
    const ux = Math.cos(t), uy = -Math.sin(t); // glyph x-axis in display space
    const vx = -Math.sin(t), vy = -Math.cos(t); // glyph up in display space
    const capH = size * 0.35;
    const ox = W / 2 - ux * (width / 2) - vx * capH;
    const oy = H / 2 - uy * (width / 2) - vy * capH;
    const G: Matrix = [ux, uy, vx, vy, ox, oy];
    this.setMatrix(obj, mul(this.pageMatrix(docId, index).toUser, G));
    this.applyColors(obj, { fill: opts.color ?? '#ff0000', opacity: opts.opacity ?? 0.25 });
    this.m.FPDFPage_InsertObject(p.ptr, obj);
    this.commit(docId, index);
  }

  // ---------------------------------------------------------------- text replacement

  /** Cache: font handle -> char -> renderable? */
  private glyphCache = new Map<string, Map<string, boolean>>();

  private objWidth(obj: number): number {
    return this.mem.scratch(16, (q) => (this.m.FPDFPageObj_GetBounds(obj, q, q + 4, q + 8, q + 12), this.mem.getF32(q + 8) - this.mem.getF32(q)));
  }

  /** Whether `font` can visibly render every character of `text` (subset fonts often cannot). */
  private fontCanRender(docId: number, index: number, font: number, text: string): boolean {
    const d = this.doc(docId);
    const p = this.page(docId, index);
    const key = `${docId}:${font}`;
    let cache = this.glyphCache.get(key);
    if (!cache) this.glyphCache.set(key, (cache = new Map()));
    const make = (str: string) => {
      const obj = this.m.FPDFPageObj_CreateTextObj(d.ptr, font, 20);
      this.mem.withWString(str, (s) => this.m.FPDFText_SetText(obj, s));
      return obj;
    };
    for (const ch of new Set(text)) {
      let ok = cache.get(ch);
      if (ok === undefined) {
        if (/\s/.test(ch)) {
          // a usable space must advance the pen
          const a = make('x' + ch + 'x');
          const b = make('xx');
          ok = this.objWidth(a) - this.objWidth(b) > 2;
          this.m.FPDFPageObj_Destroy(a);
          this.m.FPDFPageObj_Destroy(b);
        } else {
          const obj = make(ch);
          const bmp = this.m.FPDFTextObj_GetRenderedBitmap(d.ptr, p.ptr, obj, 1);
          ok = false;
          if (bmp) {
            const img = this.bitmapToRGBA(bmp);
            for (let i = 3; i < img.data.length; i += 4) {
              if (img.data[i] > 0) {
                ok = true;
                break;
              }
            }
            this.m.FPDFBitmap_Destroy(bmp);
          }
          this.m.FPDFPageObj_Destroy(obj);
        }
        cache.set(ch, ok);
      }
      if (!ok) return false;
    }
    return true;
  }

  /**
   * Rewrite text: every occurrence of `search` is removed (glyph-precise redaction) and
   * `replacement` is drawn at the same baseline, size, angle and colour — reusing the
   * original embedded font when it contains the needed glyphs, else `fallbackFont`.
   * Surrounding text is not reflowed.
   */
  replaceText(
    docId: number,
    index: number,
    search: string,
    replacement: string,
    opts: { matchCase?: boolean; wholeWord?: boolean; fallbackFont?: StandardFont | number } = {},
  ): ReplaceTextResult {
    if (!search) return { replaced: 0, skipped: 0 };
    const d = this.doc(docId);
    const p = this.page(docId, index);
    const matches = this.searchPage(docId, index, search, { matchCase: opts.matchCase, wholeWord: opts.wholeWord });
    if (!matches.length) return { replaced: 0, skipped: 0 };
    const tp = this.textPage(docId, index);
    const { toUser } = this.pageMatrix(docId, index);
    const created: number[] = [];
    const quads: number[] = [];
    let skipped = 0;
    this.mem.scratch(32, (b) => {
      for (const m of matches) {
        // first non-generated character carries the run's style
        let i = m.start;
        while (i < m.start + m.length - 1 && this.m.FPDFText_IsGenerated(tp, i) === 1) i++;
        if (!this.m.FPDFText_GetCharOrigin(tp, i, b, b + 8)) {
          skipped++;
          continue;
        }
        const ox = this.mem.getF64(b);
        const oy = this.mem.getF64(b + 8);
        const size = this.m.FPDFText_GetFontSize(tp, i) || 12;
        const angle = this.m.FPDFText_GetCharAngle(tp, i) || 0;
        const color = this.m.FPDFText_GetFillColor(tp, i, b + 16, b + 20, b + 24, b + 28)
          ? { r: this.mem.getU32(b + 16), g: this.mem.getU32(b + 20), b: this.mem.getU32(b + 24), a: this.mem.getU32(b + 28) / 255 }
          : { r: 0, g: 0, b: 0, a: 1 };
        const src = this.m.FPDFText_GetTextObject(tp, i);
        const font = src ? this.m.FPDFTextObj_GetFont(src) : 0;
        let obj = 0;
        if (font && this.fontCanRender(docId, index, font, replacement)) obj = this.m.FPDFPageObj_CreateTextObj(d.ptr, font, size);
        if (!obj) obj = this.newTextObj(docId, opts.fallbackFont ?? 'Helvetica', size);
        this.mem.withWString(replacement, (s) => this.m.FPDFText_SetText(obj, s));
        // PDFium reports the angle clockwise in user space
        const c = Math.cos(angle);
        const sn = Math.sin(angle);
        this.setMatrix(obj, [c, -sn, sn, c, ox, oy].map((v) => (Math.abs(v) < 1e-9 ? 0 : v)) as Matrix);
        this.applyColors(obj, { fill: color });
        created.push(obj);
        // shrink the removal area a little so neighbouring glyphs survive
        for (const r of m.rects) {
          const ix = Math.min(0.4, r.width * 0.1);
          const iy = r.height * 0.2;
          const a = apply(toUser, r.x + ix, r.y + iy);
          const z = apply(toUser, r.x + r.width - ix, r.y + r.height - iy);
          const left = Math.min(a.x, z.x), right = Math.max(a.x, z.x), bottom = Math.min(a.y, z.y), top = Math.max(a.y, z.y);
          quads.push(left, bottom, right, bottom, right, top, left, top);
        }
      }
    });
    if (quads.length) this.mem.withFloats(quads, (q) => this.m.EPDFText_RedactInQuads(p.ptr, q, quads.length / 8, true, false));
    for (const obj of created) this.m.FPDFPage_InsertObject(p.ptr, obj);
    this.commit(docId, index);
    return { replaced: created.length, skipped };
  }

  // ---------------------------------------------------------------- hooks used by annotations / redaction

  protected override paintBoxes(docId: number, index: number, rects: Rect[], color: string): void {
    const p = this.page(docId, index);
    for (const r of rects) {
      const { x, y, width: w, height: h } = r;
      this.m.FPDFPage_InsertObject(p.ptr, this.buildPath(docId, index, [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], true, { fill: color }));
    }
    this.commit(docId, index);
  }

  protected override stampAppearance(docId: number, index: number, annot: number, rect: Rect, label: string, color: string): boolean {
    const inset = Math.min(rect.width, rect.height) * 0.06;
    const inner = { x: rect.x + inset, y: rect.y + inset, width: rect.width - 2 * inset, height: rect.height - 2 * inset };
    const border = this.buildPath(
      docId,
      index,
      [
        { x: inner.x, y: inner.y },
        { x: inner.x + inner.width, y: inner.y },
        { x: inner.x + inner.width, y: inner.y + inner.height },
        { x: inner.x, y: inner.y + inner.height },
      ],
      true,
      { stroke: color, strokeWidth: Math.max(1.5, inset * 0.8) },
    );
    if (!this.m.FPDFAnnot_AppendObject(annot, border)) return false;
    const words = label.replace(/([a-z])([A-Z])/g, '$1 $2').toUpperCase();
    const base = inner.height * 0.55;
    const probe = this.newTextObj(docId, 'Helvetica-Bold', base);
    this.mem.withWString(words, (s) => this.m.FPDFText_SetText(probe, s));
    this.setMatrix(probe, [1, 0, 0, 1, 0, 0]);
    const w = this.mem.scratch(16, (b) => (this.m.FPDFPageObj_GetBounds(probe, b, b + 4, b + 8, b + 12), this.mem.getF32(b + 8) - this.mem.getF32(b)));
    this.m.FPDFPageObj_Destroy(probe);
    const size = w > inner.width * 0.88 ? (base * inner.width * 0.88) / w : base;
    const tw = (w * size) / base;
    const obj = this.newTextObj(docId, 'Helvetica-Bold', size);
    this.mem.withWString(words, (s) => this.m.FPDFText_SetText(obj, s));
    const x = inner.x + (inner.width - tw) / 2;
    const y = inner.y + (inner.height - size * 0.72) / 2;
    this.setMatrix(obj, this.textMatrix(docId, index, x, y, size * 0.72, 0));
    this.applyColors(obj, { fill: color });
    return !!this.m.FPDFAnnot_AppendObject(annot, obj);
  }

  // ---------------------------------------------------------------- attachments

  getAttachments(docId: number): Attachment[] {
    const d = this.doc(docId);
    const n = this.m.FPDFDoc_GetAttachmentCount(d.ptr);
    const out: Attachment[] = [];
    for (let i = 0; i < n; i++) {
      const a = this.m.FPDFDoc_GetAttachment(d.ptr, i);
      if (!a) continue;
      const name = this.mem.readWideString((b, l) => this.m.FPDFAttachment_GetName(a, b, l));
      const size = this.mem.scratch(4, (b) => (this.m.FPDFAttachment_GetFile(a, 0, 0, b) ? this.mem.getU32(b) : 0));
      const description = this.mem.readWideString((b, l) => this.m.FPDFAttachment_GetStringValue(a, 'Desc', b, l)) || undefined;
      out.push({ index: i, name, size, description });
    }
    return out;
  }

  getAttachmentData(docId: number, attIndex: number): Uint8Array {
    const d = this.doc(docId);
    const a = this.m.FPDFDoc_GetAttachment(d.ptr, attIndex);
    if (!a) throw new PDFError('NOT_FOUND', `Attachment ${attIndex} not found`);
    return this.mem.scratch(4, (len) => {
      if (!this.m.FPDFAttachment_GetFile(a, 0, 0, len)) throw new PDFError('OPERATION_FAILED', 'Failed to read attachment');
      const size = this.mem.getU32(len);
      return this.mem.scratch(size, (buf) => {
        this.m.FPDFAttachment_GetFile(a, buf, size, len);
        return this.mem.copyOut(buf, size);
      });
    });
  }

  addAttachment(docId: number, name: string, data: Uint8Array, description?: string): void {
    const d = this.doc(docId);
    const a = this.mem.withWString(name, (s) => this.m.FPDFDoc_AddAttachment(d.ptr, s));
    if (!a) throw new PDFError('OPERATION_FAILED', `Failed to add attachment "${name}" (duplicate name?)`);
    const ptr = this.mem.copyIn(data.byteLength ? data : new Uint8Array(1));
    try {
      if (!this.m.FPDFAttachment_SetFile(a, d.ptr, ptr, data.byteLength)) throw new PDFError('OPERATION_FAILED', 'Failed to set attachment data');
    } finally {
      this.mem.free(ptr);
    }
    if (description) this.mem.withWString(description, (s) => this.m.FPDFAttachment_SetStringValue(a, 'Desc', s));
  }

  removeAttachment(docId: number, attIndex: number): boolean {
    return this.m.FPDFDoc_DeleteAttachment(this.doc(docId).ptr, attIndex);
  }

  // ---------------------------------------------------------------- outline editing

  setOutline(docId: number, items: OutlineInput[]): void {
    const d = this.doc(docId);
    if (!this.m.EPDFBookmark_Clear(d.ptr)) throw new PDFError('OPERATION_FAILED', 'Failed to clear outline');
    const build = (parent: number, list: OutlineInput[]) => {
      for (const item of list) {
        const bm = this.mem.withWString(item.title, (s) => this.m.EPDFBookmark_AppendChild(d.ptr, parent, s));
        if (!bm) throw new PDFError('OPERATION_FAILED', `Failed to create bookmark "${item.title}"`);
        if (typeof item.target === 'number') {
          const page = this.page(docId, item.target);
          const top = this.toUser(docId, item.target, 0, 0);
          const dest = this.m.EPDFDest_CreateXYZ(page.ptr, true, top.x, true, top.y, false, 0);
          if (!dest || !this.m.EPDFBookmark_SetDest(d.ptr, bm, dest)) throw new PDFError('OPERATION_FAILED', 'Failed to set bookmark destination');
        } else if (typeof item.target === 'string') {
          const action = this.m.EPDFAction_CreateURI(d.ptr, item.target);
          if (!action || !this.m.EPDFBookmark_SetAction(d.ptr, bm, action)) throw new PDFError('OPERATION_FAILED', 'Failed to set bookmark URL');
        }
        if (item.children?.length) build(bm, item.children);
      }
    };
    build(0, items);
  }
}
