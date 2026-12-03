import { AnnotationEngine } from './annotations';
import type { DocCtx } from './engine';
import { PDFError } from '../core/errors';
import { parseColor } from '../core/color';
import { apply, transformRect, type Matrix } from '../core/matrix';
import { textArtwork } from '../core/text-art';
import { TrueTypeFont } from '../core/truetype';
import type {
  AddTextOptions,
  Annotation,
  ColorInput,
  DrawOptions,
  MeasureTextOptions,
  PageObject,
  PageObjectPatch,
  PageObjectType,
  Point,
  Rect,
  RenderedImage,
  StandardFont,
  TextMetrics,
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
  font: TrueTypeFont | null;
  data: Uint8Array;
  /** What has been embedded so far. `chars` is null when the whole font was. */
  parts: { handle: number; buf: number; chars: Set<string> | null }[];
}

/** Everything but the characters the 14 standard fonts can draw. */
const NON_LATIN = /[^\x00-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/;

/** Split into pieces a line may break between: words (with their trailing space) and single CJK characters. */
const BREAKS = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef\u3000-\u30ff][\u3001\u3002\uff0c\uff01\uff1f\uff1b\uff1a\u300d\uff09]*|[^\s\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]+\s*|\s+/gu;

function wrap(text: string, max: number, width: (s: string) => number): { lines: string[]; widths: number[] } {
  const lines: string[] = [];
  for (const para of text.split(/\r\n?|\n/)) {
    if (max === Infinity) {
      lines.push(para);
      continue;
    }
    let line = '';
    for (let piece of para.match(BREAKS) ?? []) {
      if (line && width(line + piece.trimEnd()) > max) {
        lines.push(line.trimEnd());
        line = '';
      }
      // a single piece wider than the box: break inside the word
      while (!line && [...piece].length > 1 && width(piece.trimEnd()) > max) {
        const cps = [...piece];
        let n = cps.length - 1;
        while (n > 1 && width(cps.slice(0, n).join('')) > max) n--;
        lines.push(cps.slice(0, n).join(''));
        piece = cps.slice(n).join('');
      }
      line += piece;
    }
    lines.push(line.trimEnd());
  }
  return { lines, widths: lines.map(width) };
}

/** Page content: objects, fonts, text, images and vector paths. */
export class ContentEngine extends AnnotationEngine {
  private fonts = new Map<number, Map<number, FontEntry>>();
  private nextFont = 1;

  protected override beforeClose(d: DocCtx): void {
    this.releaseFonts(d);
    this.fonts.delete(d.id);
    super.beforeClose(d);
  }

  protected override beforeRestore(d: DocCtx): void {
    this.releaseFonts(d); // font ids stay valid: they are loaded into the new document on demand
    super.beforeRestore(d);
  }

  private releaseFonts(d: DocCtx): void {
    for (const key of [...this.glyphCache.keys()]) if (key.startsWith(`${d.id}:`)) this.glyphCache.delete(key);
    this.fonts.get(d.id)?.forEach((f) => {
      for (const p of f.parts) {
        this.m.FPDFFont_Close(p.handle);
        this.mem.free(p.buf);
      }
      f.parts = [];
    });
  }

  /** Commit content changes of a page. */
  protected commit(docId: number, index: number): void {
    const p = this.page(docId, index);
    if (!this.m.FPDFPage_GenerateContent(p.ptr)) throw new PDFError('OPERATION_FAILED', 'Failed to regenerate page content');
    this.invalidatePage(docId, index);
  }

  protected setMatrix(obj: number, m: Matrix): void {
    this.mem.withFloats(m, (p) => this.m.FPDFPageObj_SetMatrix(obj, p));
  }

  protected applyColors(obj: number, opts: DrawOptions): void {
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

  /** Load a TrueType/OpenType font for use with `addText`. Returns a font id. Only the glyphs that get used are embedded. */
  loadFont(docId: number, data: Uint8Array, options: { index?: number } = {}): number {
    const d = this.doc(docId);
    let font: TrueTypeFont | null = null;
    try {
      font = new TrueTypeFont(data, options.index);
    } catch {
      /* PDFium may still accept it */
    }
    const entry: FontEntry = { font: font?.canSubset ? font : null, data, parts: [] };
    if (!entry.font) this.embed(d, entry, null);
    return this.registerFont(docId, entry);
  }

  private registerFont(docId: number, entry: FontEntry): number {
    const id = this.nextFont++;
    let map = this.fonts.get(docId);
    if (!map) this.fonts.set(docId, (map = new Map()));
    map.set(id, entry);
    return id;
  }

  private embed(d: DocCtx, entry: FontEntry, chars: Set<string> | null): number {
    // six letters, different for every subset
    const tag = Array.from({ length: 6 }, (_, i) => String.fromCharCode(65 + (Math.floor(this.nextSubset / 26 ** i) % 26))).join('');
    const bytes = chars && entry.font ? (this.nextSubset++, entry.font.subset(chars, tag).data) : entry.data;
    const buf = this.mem.copyIn(bytes);
    const handle = this.m.FPDFText_LoadFont(d.ptr, buf, bytes.byteLength, 2 /* TrueType */, true);
    if (!handle) {
      this.mem.free(buf);
      throw new PDFError('INVALID_ARGUMENT', 'Failed to load font (TrueType/OpenType expected)');
    }
    entry.parts.push({ handle, buf, chars });
    return handle;
  }
  private nextSubset = Math.floor(Math.random() * 26 ** 6);

  private fontHandle(docId: number, id: number, text: string): number {
    const entry = this.fonts.get(docId)?.get(id);
    if (!entry) throw new PDFError('INVALID_ARGUMENT', `Unknown font id ${id}`);
    const chars = new Set(text);
    const known = entry.parts.find((p) => !p.chars || [...chars].every((c) => p.chars!.has(c)));
    if (known) return known.handle;
    // short texts often come in series: a small earlier subset is worth repeating to keep their number down
    const last = entry.parts[entry.parts.length - 1]?.chars;
    if (last && last.size <= Math.max(64, chars.size)) last.forEach((c) => chars.add(c));
    return this.embed(this.doc(docId), entry, entry.font ? chars : null);
  }

  /** The font to write `text` with: text the standard fonts lack goes to a fallback font, if there is one. */
  protected fontFor(docId: number, font: StandardFont | number | undefined, text: string): StandardFont | number {
    const name = font ?? 'Helvetica';
    if (typeof name === 'number' || !NON_LATIN.test(text)) return name;
    const f = this.systemFonts.forText(text, /Bold/.test(name) ? 700 : 400, /Italic|Oblique/.test(name));
    if (!f) return name;
    const map = this.fonts.get(docId);
    for (const [id, e] of map ?? []) if (e.data === f.data) return id;
    return this.registerFont(docId, { font: f.font.canSubset ? f.font : null, data: f.data, parts: [] });
  }

  protected override drawTextBox(annot: number, a: Annotation): boolean {
    const text = a.contents ?? '';
    const f = a.type === 'freetext' && NON_LATIN.test(text) ? this.systemFonts.forText(text) : null;
    if (!f?.font.canSubset) return false;
    const { width, height } = a.rect;
    const border = a.borderWidth ?? 0;
    const size = a.fontSize ?? 12;
    const pad = border + 2;
    const color = parseColor(a.fontColor ?? '#000000');
    const inner = Math.max(1, width - pad * 2);
    const { lines } = wrap(text, inner, (s) => f.font.width(s, size));
    const art = textArtwork({
      width,
      height,
      font: f.font,
      fontSize: size,
      color,
      opacity: a.opacity,
      background: a.color ? parseColor(a.color) : undefined,
      border: border ? { color, width: border } : undefined,
      lines: lines.map((line, i) => {
        const slack = inner - f.font.width(line, size);
        return { text: line, x: pad + (a.textAlign === 'center' ? slack / 2 : a.textAlign === 'right' ? slack : 0), y: pad + size * (0.88 + 1.2 * i) };
      }),
    });
    this.setAppearanceFromPdf(annot, art);
    return true;
  }

  protected newTextObj(docId: number, font: StandardFont | number | undefined, size: number, text: string): number {
    const d = this.doc(docId);
    const f = this.fontFor(docId, font, text);
    const obj = typeof f === 'number' ? this.m.FPDFPageObj_CreateTextObj(d.ptr, this.fontHandle(docId, f, text), size) : this.m.FPDFPageObj_NewTextObj(d.ptr, f, size);
    if (!obj) throw new PDFError('OPERATION_FAILED', 'Failed to create text object');
    return obj;
  }

  /** Advance width of a string in points. */
  protected advance(font: number, text: string, size: number): number {
    return this.mem.scratch(4, (buf) => {
      let w = 0;
      for (const ch of text) if (this.m.FPDFFont_GetGlyphWidth(font, ch.codePointAt(0)!, size, buf)) w += this.mem.getF32(buf);
      return w;
    });
  }

  /** Measure (and optionally wrap) text set in a standard or loaded font. */
  measureText(docId: number, text: string, opts: MeasureTextOptions = {}): TextMetrics {
    return this.layoutText(docId, text, opts).metrics;
  }

  private layoutText(docId: number, text: string, opts: MeasureTextOptions): { metrics: TextMetrics; widths: number[] } {
    const size = opts.fontSize ?? 12;
    const id = this.fontFor(docId, opts.font, text);
    const own = typeof id === 'number' ? this.fonts.get(docId)?.get(id)?.font : null;
    // reading the metrics ourselves avoids embedding a font just to measure
    const probe = own ? 0 : this.newTextObj(docId, id, size, text);
    try {
      const font = own ? 0 : this.m.FPDFTextObj_GetFont(probe);
      const width = (s: string) => (own ? own.width(s, size) : this.advance(font, s, size));
      const { lines, widths } = wrap(text, opts.maxWidth ?? Infinity, width);
      const metrics = { width: r3(Math.max(0, ...widths)), height: r3(lines.length * size * (opts.lineHeight ?? 1.2)), lines };
      return { metrics, widths };
    } finally {
      if (probe) this.m.FPDFPageObj_Destroy(probe);
    }
  }

  /** Glyph space -> user space matrix for text whose top-left is at (x, y) in page space. */
  protected textMatrix(docId: number, index: number, x: number, y: number, ascent: number, rotation = 0): Matrix {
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
          if (this.m.FPDFTextObj_GetFontSize(obj, b + 16)) {
            const size = this.mem.getF32(b + 16);
            const k = this.m.FPDFPageObj_GetMatrix(obj, b) ? Math.hypot(this.mem.getF32(b + 8), this.mem.getF32(b + 12)) : 1;
            o.fontSize = r3(size * (k || 1));
          }
          const font = this.m.FPDFTextObj_GetFont(obj);
          if (font) o.fontName = this.fontName(font);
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

  protected fontName(font: number): string {
    return font ? this.mem.readByteString((buf, len) => this.m.FPDFFont_GetBaseFontName(font, buf, len)) : '';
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

  /** Change an object's geometry or colours. */
  updateObject(docId: number, index: number, objIndex: number, patch: PageObjectPatch): void {
    const obj = this.obj(docId, index, objIndex);
    if (patch.bounds) {
      const { toPage, toUser } = this.pageMatrix(docId, index);
      const from = this.mem.scratch(16, (b) => {
        this.m.FPDFPageObj_GetBounds(obj, b, b + 4, b + 8, b + 12);
        return transformRect(toPage, this.mem.getF32(b), this.mem.getF32(b + 4), this.mem.getF32(b + 8), this.mem.getF32(b + 12));
      });
      const to = patch.bounds;
      const sx = from.width > 0 ? to.width / from.width : 1;
      const sy = from.height > 0 ? to.height / from.height : 1;
      if (!(sx > 0 && sy > 0)) throw new PDFError('INVALID_ARGUMENT', 'bounds must have a positive size');
      // scale + translate in page space, expressed in user space
      const M = mul(toUser, mul([sx, 0, 0, sy, to.x - from.x * sx, to.y - from.y * sy], toPage));
      this.m.FPDFPageObj_Transform(obj, M[0], M[1], M[2], M[3], M[4], M[5]);
    }
    const { fill, stroke, strokeWidth, opacity } = patch;
    if (fill !== undefined || opacity !== undefined) this.recolor(obj, 'Fill', fill, opacity);
    if (stroke !== undefined || (opacity !== undefined && this.m.FPDFPageObj_GetType(obj) === 2)) this.recolor(obj, 'Stroke', stroke, opacity);
    if (strokeWidth !== undefined) this.m.FPDFPageObj_SetStrokeWidth(obj, strokeWidth);
    this.commit(docId, index);
  }

  private recolor(obj: number, which: 'Fill' | 'Stroke', color: ColorInput | undefined, opacity: number | undefined): void {
    this.mem.scratch(16, (b) => {
      const has = this.m[`FPDFPageObj_Get${which}Color`](obj, b, b + 4, b + 8, b + 12);
      const [r, g, bl, a] = has ? [0, 4, 8, 12].map((k) => this.mem.getU32(b + k) & 255) : [0, 0, 0, 255];
      const c = color === undefined ? { r, g, b: bl, a: a / 255 } : parseColor(color);
      this.m[`FPDFPageObj_Set${which}Color`](obj, c.r, c.g, c.b, Math.round((opacity ?? c.a) * 255));
    });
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
    const { metrics, widths } = this.layoutText(docId, text, opts);
    const { lines } = metrics;
    const font = this.fontFor(docId, opts.font, text);
    // embed one subset for the whole text
    if (typeof font === 'number') this.fontHandle(docId, font, lines.join(''));
    const lh = size * (opts.lineHeight ?? 1.2);
    const t = ((opts.rotation ?? 0) * Math.PI) / 180;
    let first = -1;
    lines.forEach((line, i) => {
      if (!line && lines.length > 1) return; // blank line
      const slack = (opts.maxWidth ?? 0) - widths[i];
      const shift = opts.align === 'center' ? slack / 2 : opts.align === 'right' ? slack : 0;
      const obj = this.newTextObj(docId, font, size, line);
      if (!this.mem.withWString(line, (s) => this.m.FPDFText_SetText(obj, s))) {
        this.m.FPDFPageObj_Destroy(obj);
        throw new PDFError('OPERATION_FAILED', 'Failed to set text');
      }
      // successive lines go "down" in the rotated frame
      const x = opts.x + Math.sin(t) * lh * i + Math.cos(t) * shift;
      const y = opts.y + Math.cos(t) * lh * i - Math.sin(t) * shift;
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
  protected buildPath(docId: number, index: number, points: Point[], close: boolean, opts: DrawOptions): number {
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
    const obj = this.newTextObj(docId, opts.font ?? 'Helvetica-Bold', size, text);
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
  protected fontCanRender(docId: number, index: number, font: number, text: string): boolean {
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
    /** What a character looks like; empty when nothing is drawn. */
    const draw = (ch: string): string => {
      const obj = make(ch);
      const bmp = this.m.FPDFTextObj_GetRenderedBitmap(d.ptr, p.ptr, obj, 1);
      this.m.FPDFPageObj_Destroy(obj);
      if (!bmp) return '';
      const img = this.bitmapToRGBA(bmp);
      this.m.FPDFBitmap_Destroy(bmp);
      const alpha = img.data.filter((_, i) => i % 4 === 3);
      return alpha.some((v) => v > 0) ? `${img.width}:${alpha.join()}` : '';
    };
    // many fonts draw a box for characters they lack
    let box: string | undefined;
    const missing = () => (box ??= draw('\ue7f3'));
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
          const look = draw(ch);
          ok = !!look && look !== missing();
        }
        cache.set(ch, ok);
      }
      if (!ok) return false;
    }
    return true;
  }
}
