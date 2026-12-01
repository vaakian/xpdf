import { TextEngine } from './text';
import { PDFError } from '../core/errors';
import { parseColor, toHex } from '../core/color';
import { apply, transformRect } from '../core/matrix';
import type {
  Annotation,
  AnnotationFlags,
  AnnotationInput,
  AnnotationPatch,
  AnnotationType,
  FormField,
  FormFieldType,
  LineEnding,
  Point,
  Rect,
} from '../core/types';

const SUBTYPES: AnnotationType[] = [
  'unknown', 'note', 'link', 'freetext', 'line', 'square', 'circle', 'polygon', 'polyline', 'highlight',
  'underline', 'squiggly', 'strikeout', 'stamp', 'caret', 'ink', 'popup', 'fileattachment', 'unknown', 'unknown',
  'widget', 'unknown', 'unknown', 'unknown', 'unknown', 'unknown', 'unknown', 'unknown', 'redact',
];
const subtypeCode = (t: AnnotationType) => SUBTYPES.indexOf(t);

const NAMES = [
  'Comment', 'Key', 'Note', 'Help', 'NewParagraph', 'Paragraph', 'Insert', 'Graph', 'PushPin', 'Paperclip', 'Tag',
  'Speaker', 'Mic', 'Approved', 'Experimental', 'NotApproved', 'AsIs', 'Expired', 'NotForPublicRelease',
  'Confidential', 'Final', 'Sold', 'Departmental', 'ForComment', 'TopSecret', 'Draft', 'ForPublicRelease',
  'Completed', 'Void', 'PreliminaryResults', 'InformationOnly', 'Rejected', 'Witness', 'InitialHere', 'SignHere',
  'Accepted',
];
const LINE_ENDINGS: LineEnding[] = ['None', 'Square', 'Circle', 'Diamond', 'OpenArrow', 'ClosedArrow', 'Butt', 'ROpenArrow', 'RClosedArrow', 'Slash'];

const FLAG_BITS: Record<keyof AnnotationFlags, number> = {
  invisible: 1, hidden: 2, print: 4, noZoom: 8, noRotate: 16, noView: 32, readOnly: 64, locked: 128, lockedContents: 512,
};

const COLOR = { stroke: 0, interior: 1, overlay: 2, text: 3 };
const FIELD_TYPES: FormFieldType[] = ['unknown', 'button', 'checkbox', 'radio', 'combobox', 'listbox', 'text', 'signature'];
const MARKUP = new Set<AnnotationType>(['highlight', 'underline', 'squiggly', 'strikeout', 'redact']);

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const rr = (r: Rect): Rect => ({ x: r3(r.x), y: r3(r.y), width: r3(r.width), height: r3(r.height) });

let idCounter = 0;
function newId(): string {
  const rnd = Math.random().toString(36).slice(2, 10);
  return `xpdf-${Date.now().toString(36)}-${(idCounter++).toString(36)}-${rnd}`;
}

function pdfDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

/** Annotations and interactive forms. */
export class AnnotationEngine extends TextEngine {
  // ---------------------------------------------------------------- helpers

  /** Open an annotation by id; caller must close. Returns 0 if not found. */
  protected findAnnot(pagePtr: number, id: string): number {
    if (id.startsWith('#')) return this.m.EPDFPage_GetAnnotByObjectNumber(pagePtr, Number(id.slice(1)));
    return this.mem.withWString(id, (p) => this.m.EPDFPage_GetAnnotByName(pagePtr, p));
  }

  protected withAnnot<T>(docId: number, index: number, id: string, fn: (annot: number, pagePtr: number) => T): T {
    const p = this.page(docId, index);
    const a = this.findAnnot(p.ptr, id);
    if (!a) throw new PDFError('NOT_FOUND', `Annotation "${id}" not found on page ${index}`);
    try {
      return fn(a, p.ptr);
    } finally {
      this.m.FPDFPage_CloseAnnot(a);
    }
  }

  private getStr(annot: number, key: string): string {
    return this.mem.readWideString((b, l) => this.m.FPDFAnnot_GetStringValue(annot, key, b, l));
  }

  private setStr(annot: number, key: string, value: string): void {
    this.mem.withWString(value, (p) => this.m.FPDFAnnot_SetStringValue(annot, key, p));
  }

  private getColor(annot: number, type: number): string | undefined {
    return this.mem.scratch(12, (b) => {
      if (!this.m.EPDFAnnot_GetColor(annot, type, b, b + 4, b + 8)) return undefined;
      return toHex({ r: this.mem.getI32(b) & 255, g: this.mem.getI32(b + 4) & 255, b: this.mem.getI32(b + 8) & 255 });
    });
  }

  private setColor(annot: number, type: number, color: Parameters<typeof parseColor>[0]): void {
    const c = parseColor(color);
    this.m.EPDFAnnot_SetColor(annot, type, c.r, c.g, c.b);
  }

  private userRect(docId: number, index: number, r: Rect) {
    const { toUser } = this.pageMatrix(docId, index);
    const a = apply(toUser, r.x, r.y);
    const b = apply(toUser, r.x + r.width, r.y + r.height);
    return { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), bottom: Math.min(a.y, b.y), top: Math.max(a.y, b.y) };
  }

  private setRect(docId: number, index: number, annot: number, r: Rect): void {
    const u = this.userRect(docId, index, r);
    this.mem.withFloats([u.left, u.top, u.right, u.bottom], (p) => this.m.FPDFAnnot_SetRect(annot, p));
  }

  private userPoints(docId: number, index: number, pts: Point[]): number[] {
    const { toUser } = this.pageMatrix(docId, index);
    return pts.flatMap((p) => {
      const u = apply(toUser, p.x, p.y);
      return [u.x, u.y];
    });
  }

  private readPoints(docId: number, index: number, ptr: number, count: number): Point[] {
    const { toPage } = this.pageMatrix(docId, index);
    const out: Point[] = [];
    for (let i = 0; i < count; i++) {
      const p = apply(toPage, this.mem.getF32(ptr + i * 8), this.mem.getF32(ptr + i * 8 + 4));
      out.push({ x: r3(p.x), y: r3(p.y) });
    }
    return out;
  }

  private setQuads(docId: number, index: number, annot: number, rects: Rect[]): void {
    const existing = this.m.FPDFAnnot_CountAttachmentPoints(annot);
    rects.forEach((r, i) => {
      const u = this.userRect(docId, index, r);
      // PDF quad order: top-left, top-right, bottom-left, bottom-right
      const q = [u.left, u.top, u.right, u.top, u.left, u.bottom, u.right, u.bottom];
      this.mem.withFloats(q, (p) =>
        i < existing ? this.m.FPDFAnnot_SetAttachmentPoints(annot, i, p) : this.m.FPDFAnnot_AppendAttachmentPoints(annot, p),
      );
    });
  }

  private boundsOf(rects: Rect[], pad = 0): Rect {
    const x = Math.min(...rects.map((r) => r.x)) - pad;
    const y = Math.min(...rects.map((r) => r.y)) - pad;
    const right = Math.max(...rects.map((r) => r.x + r.width)) + pad;
    const bottom = Math.max(...rects.map((r) => r.y + r.height)) + pad;
    return { x, y, width: right - x, height: bottom - y };
  }

  private boundsOfPoints(pts: Point[], pad: number): Rect {
    return this.boundsOf(pts.map((p) => ({ x: p.x, y: p.y, width: 0, height: 0 })), pad);
  }

  private setFlags(annot: number, flags: AnnotationFlags, base = 0): void {
    let v = base;
    for (const [k, bit] of Object.entries(FLAG_BITS)) {
      const on = flags[k as keyof AnnotationFlags];
      if (on === true) v |= bit;
      else if (on === false) v &= ~bit;
    }
    this.m.FPDFAnnot_SetFlags(annot, v);
  }

  // ---------------------------------------------------------------- read

  getAnnotations(docId: number, index: number): Annotation[] {
    const p = this.page(docId, index);
    const n = this.m.FPDFPage_GetAnnotCount(p.ptr);
    const out: Annotation[] = [];
    for (let i = 0; i < n; i++) {
      const a = this.m.FPDFPage_GetAnnot(p.ptr, i);
      if (!a) continue;
      try {
        out.push(this.readAnnot(docId, index, a));
      } finally {
        this.m.FPDFPage_CloseAnnot(a);
      }
    }
    return out;
  }

  getAnnotation(docId: number, index: number, id: string): Annotation {
    return this.withAnnot(docId, index, id, (a) => this.readAnnot(docId, index, a));
  }

  protected readAnnot(docId: number, index: number, a: number): Annotation {
    const d = this.doc(docId);
    const { toPage } = this.pageMatrix(docId, index);
    const type = SUBTYPES[this.m.FPDFAnnot_GetSubtype(a)] ?? 'unknown';
    const nm = this.getStr(a, 'NM');
    const id = nm || `#${this.m.EPDFAnnot_GetObjectNumber(a)}`;
    const rect = this.mem.scratch(16, (b) => {
      if (!this.m.FPDFAnnot_GetRect(a, b)) return { x: 0, y: 0, width: 0, height: 0 };
      const l = this.mem.getF32(b), t = this.mem.getF32(b + 4), r = this.mem.getF32(b + 8), bo = this.mem.getF32(b + 12);
      return rr(transformRect(toPage, l, bo, r, t));
    });
    const rawFlags = this.m.FPDFAnnot_GetFlags(a);
    const flags: AnnotationFlags = {};
    for (const [k, bit] of Object.entries(FLAG_BITS)) if (rawFlags & bit) flags[k as keyof AnnotationFlags] = true;
    const opacity = this.mem.scratch(4, (b) => (this.m.EPDFAnnot_GetOpacity(a, b) ? (this.mem.getI32(b) & 255) / 255 : 1));
    const ann: Annotation = { id, type, pageIndex: index, rect, opacity: r3(opacity), flags };
    const color = this.getColor(a, COLOR.stroke);
    if (color) ann.color = color;
    const fill = this.getColor(a, COLOR.interior);
    if (fill) ann.fillColor = fill;
    const border = this.mem.scratch(12, (b) => (this.m.FPDFAnnot_GetBorder(a, b, b + 4, b + 8) ? this.mem.getF32(b + 8) : undefined));
    if (border !== undefined) ann.borderWidth = r3(border);
    const contents = this.getStr(a, 'Contents');
    if (contents) ann.contents = contents;
    const author = this.getStr(a, 'T');
    if (author) ann.author = author;
    const subject = this.getStr(a, 'Subj');
    if (subject) ann.subject = subject;
    const modified = this.getStr(a, 'M');
    if (modified) ann.modified = modified;
    const created = this.getStr(a, 'CreationDate');
    if (created) ann.created = created;

    if (this.m.FPDFAnnot_HasAttachmentPoints(a)) {
      const count = this.m.FPDFAnnot_CountAttachmentPoints(a);
      const rects: Rect[] = [];
      this.mem.scratch(32, (b) => {
        for (let i = 0; i < count; i++) {
          if (!this.m.FPDFAnnot_GetAttachmentPoints(a, i, b)) continue;
          const xs = [0, 2, 4, 6].map((k) => this.mem.getF32(b + k * 4));
          const ys = [1, 3, 5, 7].map((k) => this.mem.getF32(b + k * 4));
          rects.push(rr(transformRect(toPage, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))));
        }
      });
      if (rects.length) ann.rects = rects;
    }
    if (type === 'ink') {
      const strokes = this.m.FPDFAnnot_GetInkListCount(a);
      const inkList: Point[][] = [];
      for (let s = 0; s < strokes; s++) {
        const cnt = this.m.FPDFAnnot_GetInkListPath(a, s, 0, 0);
        inkList.push(this.mem.scratch(cnt * 8, (b) => (this.m.FPDFAnnot_GetInkListPath(a, s, b, cnt), this.readPoints(docId, index, b, cnt))));
      }
      ann.inkList = inkList;
    }
    if (type === 'line') {
      this.mem.scratch(16, (b) => {
        if (this.m.FPDFAnnot_GetLine(a, b, b + 8)) {
          const [start, end] = this.readPoints(docId, index, b, 2);
          ann.line = { start, end };
        }
      });
    }
    if (type === 'polygon' || type === 'polyline') {
      const cnt = this.m.FPDFAnnot_GetVertices(a, 0, 0);
      if (cnt) ann.vertices = this.mem.scratch(cnt * 8, (b) => (this.m.FPDFAnnot_GetVertices(a, b, cnt), this.readPoints(docId, index, b, cnt)));
    }
    if (type === 'freetext') {
      this.mem.scratch(20, (b) => {
        if (this.m.EPDFAnnot_GetDefaultAppearance(a, b, b + 4, b + 8, b + 12, b + 16)) {
          ann.fontSize = r3(this.mem.getF32(b + 4));
          ann.fontColor = toHex({ r: this.mem.getI32(b + 8) & 255, g: this.mem.getI32(b + 12) & 255, b: this.mem.getI32(b + 16) & 255 });
        }
      });
      const align = this.m.EPDFAnnot_GetTextAlignment(a);
      ann.textAlign = (['left', 'center', 'right'] as const)[align] ?? 'left';
    }
    if (type === 'note' || type === 'stamp') {
      const name = this.m.EPDFAnnot_GetName(a);
      if (name >= 0 && NAMES[name]) ann.icon = NAMES[name];
    }
    if (type === 'link') {
      const link = this.m.FPDFAnnot_GetLink(a);
      if (link) {
        const dest = this.m.FPDFLink_GetDest(d.ptr, link);
        if (dest) ann.target = this.destTarget(docId, dest);
        else {
          const action = this.m.FPDFLink_GetAction(link);
          if (action) ann.target = this.actionTarget(docId, action);
        }
      }
    }
    if (type === 'widget' && d.formHandle) {
      ann.fieldName = this.mem.readWideString((b, l) => this.m.FPDFAnnot_GetFormFieldName(d.formHandle, a, b, l));
    }
    return ann;
  }

  // ---------------------------------------------------------------- create

  addAnnotation(docId: number, index: number, input: AnnotationInput): Annotation {
    const d = this.doc(docId);
    const p = this.page(docId, index);
    const code = subtypeCode(input.type);
    if (code <= 0) throw new PDFError('INVALID_ARGUMENT', `Unsupported annotation type "${input.type}"`);
    const a = this.m.EPDFPage_CreateAnnot(p.ptr, code);
    if (!a) throw new PDFError('OPERATION_FAILED', `Failed to create ${input.type} annotation`);
    const id = input.id ?? newId();
    let ok = false;
    try {
      this.setStr(a, 'NM', id);
      const now = pdfDate();
      this.setStr(a, 'M', now);
      this.setStr(a, 'CreationDate', now);
      if (input.contents !== undefined) this.setStr(a, 'Contents', input.contents);
      if (input.author !== undefined) this.setStr(a, 'T', input.author);
      if (input.subject !== undefined) this.setStr(a, 'Subj', input.subject);
      this.setFlags(a, input.flags ?? {}, 4 /* print */);
      if (input.opacity !== undefined) this.m.EPDFAnnot_SetOpacity(a, Math.round(Math.max(0, Math.min(1, input.opacity)) * 255));
      let skipAppearance = false;

      switch (input.type) {
        case 'highlight':
        case 'underline':
        case 'squiggly':
        case 'strikeout': {
          if (!input.rects?.length) throw new PDFError('INVALID_ARGUMENT', 'rects must not be empty');
          this.setRect(docId, index, a, this.boundsOf(input.rects));
          this.setQuads(docId, index, a, input.rects);
          this.setColor(a, COLOR.stroke, input.color ?? (input.type === 'highlight' ? '#ffeb3b' : '#e53935'));
          break;
        }
        case 'redact': {
          if (!input.rects?.length) throw new PDFError('INVALID_ARGUMENT', 'rects must not be empty');
          this.setRect(docId, index, a, this.boundsOf(input.rects));
          this.setQuads(docId, index, a, input.rects);
          this.setColor(a, COLOR.stroke, input.color ?? '#ff0000');
          this.setColor(a, COLOR.interior, input.fillColor ?? '#000000');
          if (input.overlayText) this.mem.withWString(input.overlayText, (s) => this.m.EPDFAnnot_SetOverlayText(a, s));
          break;
        }
        case 'note': {
          this.setRect(docId, index, a, { x: input.point.x, y: input.point.y, width: 20, height: 20 });
          this.setColor(a, COLOR.stroke, input.color ?? '#ffc107');
          this.m.EPDFAnnot_SetName(a, Math.max(0, NAMES.indexOf(input.icon ?? 'Comment')));
          break;
        }
        case 'freetext': {
          this.setRect(docId, index, a, input.rect);
          this.setStr(a, 'Contents', input.text);
          const fc = parseColor(input.fontColor ?? '#000000');
          this.m.EPDFAnnot_SetDefaultAppearance(a, 4 /* Helvetica */, input.fontSize ?? 12, fc.r, fc.g, fc.b);
          this.m.EPDFAnnot_SetTextAlignment(a, ['left', 'center', 'right'].indexOf(input.textAlign ?? 'left'));
          this.m.EPDFAnnot_SetBorderStyle(a, 1, input.borderWidth ?? 0);
          if (input.color) this.setColor(a, COLOR.interior, input.color);
          break;
        }
        case 'square':
        case 'circle': {
          this.setRect(docId, index, a, input.rect);
          this.setColor(a, COLOR.stroke, input.color ?? '#e53935');
          if (input.fillColor) this.setColor(a, COLOR.interior, input.fillColor);
          this.m.EPDFAnnot_SetBorderStyle(a, 1, input.borderWidth ?? 2);
          break;
        }
        case 'line': {
          const w = input.borderWidth ?? 2;
          this.setRect(docId, index, a, this.boundsOfPoints([input.start, input.end], w * 4 + 2));
          const pts = this.userPoints(docId, index, [input.start, input.end]);
          this.mem.withFloats(pts, (b) => this.m.EPDFAnnot_SetLine(a, b, b + 8));
          this.setColor(a, COLOR.stroke, input.color ?? '#e53935');
          this.m.EPDFAnnot_SetBorderStyle(a, 1, w);
          if (input.lineEndings) {
            this.m.EPDFAnnot_SetLineEndings(a, LINE_ENDINGS.indexOf(input.lineEndings[0]), LINE_ENDINGS.indexOf(input.lineEndings[1]));
          }
          break;
        }
        case 'polygon':
        case 'polyline': {
          const w = input.borderWidth ?? 2;
          if (input.vertices.length < 2) throw new PDFError('INVALID_ARGUMENT', 'At least two vertices are required');
          this.setRect(docId, index, a, this.boundsOfPoints(input.vertices, w + 2));
          const pts = this.userPoints(docId, index, input.vertices);
          this.mem.withFloats(pts, (b) => this.m.EPDFAnnot_SetVertices(a, b, input.vertices.length));
          this.setColor(a, COLOR.stroke, input.color ?? '#e53935');
          if (input.fillColor) this.setColor(a, COLOR.interior, input.fillColor);
          this.m.EPDFAnnot_SetBorderStyle(a, 1, w);
          break;
        }
        case 'ink': {
          const w = input.borderWidth ?? 2;
          const all = input.inkList.flat();
          if (!all.length) throw new PDFError('INVALID_ARGUMENT', 'inkList must not be empty');
          this.setRect(docId, index, a, this.boundsOfPoints(all, w + 2));
          for (const stroke of input.inkList) {
            const pts = this.userPoints(docId, index, stroke);
            this.mem.withFloats(pts, (b) => this.m.FPDFAnnot_AddInkStroke(a, b, stroke.length));
          }
          this.setColor(a, COLOR.stroke, input.color ?? '#1e88e5');
          this.m.EPDFAnnot_SetBorderStyle(a, 1, w);
          break;
        }
        case 'stamp': {
          this.setRect(docId, index, a, input.rect);
          this.m.EPDFAnnot_SetName(a, Math.max(0, NAMES.indexOf(input.icon ?? 'Draft')));
          if (input.color) this.setColor(a, COLOR.stroke, input.color);
          if (input.image) {
            this.appendImage(docId, index, p.ptr, a, input.rect, input.image);
            skipAppearance = true;
          } else {
            const label = input.icon ?? 'Draft';
            const color = toHex(parseColor(input.color ?? (/^(Approved|Final|Completed|Accepted)$/.test(label) ? '#2e7d32' : '#c62828')));
            if (!input.color) this.setColor(a, COLOR.stroke, color);
            skipAppearance = this.stampAppearance(docId, index, a, input.rect, label, color);
          }
          break;
        }
        case 'link': {
          this.setRect(docId, index, a, input.rect);
          this.m.EPDFAnnot_SetBorderStyle(a, 1, 0);
          if (input.url) {
            if (!this.mem.withUtf8(input.url, (u) => this.m.FPDFAnnot_SetURI(a, u))) throw new PDFError('OPERATION_FAILED', 'Failed to set link URI');
          } else if (input.pageIndex !== undefined) {
            this.checkIndex(d, input.pageIndex);
            const target = this.page(docId, input.pageIndex);
            const top = this.toUser(docId, input.pageIndex, 0, 0);
            const dest = this.m.EPDFDest_CreateXYZ(target.ptr, true, top.x, true, top.y, false, 0);
            const action = dest ? this.m.EPDFAction_CreateGoTo(d.ptr, dest) : 0;
            if (!action || !this.m.EPDFAnnot_SetAction(a, action)) throw new PDFError('OPERATION_FAILED', 'Failed to set link destination');
          } else throw new PDFError('INVALID_ARGUMENT', 'link requires url or pageIndex');
          skipAppearance = true;
          break;
        }
        case 'caret': {
          this.setRect(docId, index, a, input.rect);
          this.setColor(a, COLOR.stroke, input.color ?? '#1e88e5');
          break;
        }
      }
      if (!skipAppearance) this.m.EPDFAnnot_GenerateAppearance(a);
      ok = true;
      return this.readAnnot(docId, index, a);
    } finally {
      this.m.FPDFPage_CloseAnnot(a);
      if (!ok) this.removeAnnotation(docId, index, id);
      else this.invalidatePage(docId, index);
    }
  }

  private appendImage(docId: number, index: number, pagePtr: number, annot: number, rect: Rect, bytes: Uint8Array): void {
    const d = this.doc(docId);
    const obj = this.m.FPDFPageObj_NewImageObj(d.ptr);
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    if (!isPng && !isJpeg) throw new PDFError('INVALID_ARGUMENT', 'Stamp image must be PNG or JPEG');
    const ptr = this.mem.copyIn(bytes);
    try {
      const ok = isPng
        ? this.m.EPDFImageObj_SetPng(pagePtr, 0, obj, ptr, bytes.byteLength)
        : this.m.EPDFImageObj_SetJpeg(pagePtr, 0, obj, ptr, bytes.byteLength);
      if (!ok) {
        this.m.FPDFPageObj_Destroy(obj);
        throw new PDFError('OPERATION_FAILED', 'Failed to decode stamp image');
      }
    } finally {
      this.mem.free(ptr);
    }
    const u = this.userRect(docId, index, rect);
    this.m.FPDFImageObj_SetMatrix(obj, u.right - u.left, 0, 0, u.top - u.bottom, u.left, u.bottom);
    if (!this.m.FPDFAnnot_AppendObject(annot, obj)) {
      this.m.FPDFPageObj_Destroy(obj);
      throw new PDFError('OPERATION_FAILED', 'Failed to attach stamp image');
    }
  }

  // ---------------------------------------------------------------- update / delete

  updateAnnotation(docId: number, index: number, id: string, patch: AnnotationPatch): Annotation {
    const current = this.getAnnotation(docId, index, id);
    if ((patch.rects && MARKUP.has(current.type)) || (patch.inkList && current.type === 'ink')) {
      // Geometry lists cannot be shrunk in place: recreate the annotation with the same id.
      const input = this.toInput(current, patch);
      this.removeAnnotation(docId, index, id);
      return this.addAnnotation(docId, index, input);
    }
    const res = this.withAnnot(docId, index, id, (a) => {
      if (patch.contents !== undefined) this.setStr(a, 'Contents', patch.contents);
      if (patch.text !== undefined) this.setStr(a, 'Contents', patch.text);
      if (patch.author !== undefined) this.setStr(a, 'T', patch.author);
      if (patch.subject !== undefined) this.setStr(a, 'Subj', patch.subject);
      if (patch.color !== undefined) this.setColor(a, COLOR.stroke, patch.color);
      if (patch.fillColor === null) this.m.EPDFAnnot_ClearColor(a, COLOR.interior);
      else if (patch.fillColor !== undefined) this.setColor(a, COLOR.interior, patch.fillColor);
      if (patch.opacity !== undefined) this.m.EPDFAnnot_SetOpacity(a, Math.round(Math.max(0, Math.min(1, patch.opacity)) * 255));
      if (patch.borderWidth !== undefined) this.m.EPDFAnnot_SetBorderStyle(a, 1, patch.borderWidth);
      if (patch.flags) this.setFlags(a, patch.flags, this.m.FPDFAnnot_GetFlags(a));
      if (patch.fontSize !== undefined || patch.fontColor !== undefined) {
        const fc = parseColor(patch.fontColor ?? current.fontColor ?? '#000000');
        this.m.EPDFAnnot_SetDefaultAppearance(a, 4, patch.fontSize ?? current.fontSize ?? 12, fc.r, fc.g, fc.b);
      }
      if (patch.rect) {
        if (current.rects && MARKUP.has(current.type)) {
          // translate quads together with the rect
          const dx = patch.rect.x - current.rect.x;
          const dy = patch.rect.y - current.rect.y;
          this.setQuads(docId, index, a, current.rects.map((r) => ({ ...r, x: r.x + dx, y: r.y + dy })));
        }
        this.setRect(docId, index, a, patch.rect);
      }
      this.setStr(a, 'M', pdfDate());
      if (current.type !== 'link' && !(current.type === 'stamp' && this.m.FPDFAnnot_GetObjectCount(a) > 0)) {
        this.m.EPDFAnnot_GenerateAppearance(a);
      }
      return this.readAnnot(docId, index, a);
    });
    this.invalidatePage(docId, index);
    return res;
  }

  private toInput(a: Annotation, patch: AnnotationPatch): AnnotationInput {
    const base = {
      id: a.id.startsWith('#') ? undefined : a.id,
      color: patch.color ?? a.color,
      opacity: patch.opacity ?? a.opacity,
      contents: patch.contents ?? a.contents,
      author: patch.author ?? a.author,
      subject: patch.subject ?? a.subject,
      flags: { ...a.flags, ...patch.flags },
    };
    if (a.type === 'ink') return { ...base, type: 'ink', inkList: patch.inkList ?? a.inkList ?? [], borderWidth: patch.borderWidth ?? a.borderWidth };
    if (a.type === 'redact') return { ...base, type: 'redact', rects: patch.rects ?? a.rects ?? [], fillColor: patch.fillColor ?? a.fillColor };
    return { ...base, type: a.type as 'highlight', rects: patch.rects ?? a.rects ?? [] };
  }

  removeAnnotation(docId: number, index: number, id: string): boolean {
    const p = this.page(docId, index);
    const ok = id.startsWith('#')
      ? this.m.EPDFPage_RemoveAnnotByObjectNumber(p.ptr, Number(id.slice(1)))
      : this.mem.withWString(id, (s) => this.m.EPDFPage_RemoveAnnotByName(p.ptr, s));
    this.invalidatePage(docId, index);
    return !!ok;
  }

  /** Bake annotations (and form fields) into page content. */
  flattenPage(docId: number, index: number, forPrint = false): void {
    const d = this.doc(docId);
    const p = this.page(docId, index);
    const r = this.m.FPDFPage_Flatten(p.ptr, forPrint ? 1 : 0);
    if (r === 0) throw new PDFError('OPERATION_FAILED', 'Failed to flatten page');
    // Flatten requires re-loading the page.
    this.closePage(d, index);
  }

  // ---------------------------------------------------------------- redaction

  /** Apply all redact annotations on the page: permanently removes covered content. */
  applyRedactions(docId: number, index: number): boolean {
    const p = this.page(docId, index);
    const ok = this.m.EPDFPage_ApplyRedactions(p.ptr);
    if (ok) this.m.FPDFPage_GenerateContent(p.ptr);
    this.invalidatePage(docId, index);
    return !!ok;
  }

  /** Permanently remove text/images/paths under the given page-space rects, painting black boxes (optional). */
  redactRects(docId: number, index: number, rects: Rect[], options: { fill?: boolean } = {}): boolean {
    const p = this.page(docId, index);
    if (!rects.length) return false;
    const floats: number[] = [];
    for (const r of rects) {
      const u = this.userRect(docId, index, r);
      floats.push(u.left, u.bottom, u.right, u.bottom, u.right, u.top, u.left, u.top);
    }
    const ok = this.mem.withFloats(floats, (b) => this.m.EPDFText_RedactInQuads(p.ptr, b, rects.length, true, false));
    if (ok) this.m.FPDFPage_GenerateContent(p.ptr);
    this.invalidatePage(docId, index);
    if (ok && options.fill !== false) this.paintBoxes(docId, index, rects, '#000000');
    return !!ok;
  }

  /** Overridden by the editing engine to draw filled rectangles into page content. */
  protected paintBoxes(_docId: number, _index: number, _rects: Rect[], _color: string): void {}

  /** Overridden by the editing engine to draw a labelled stamp appearance. */
  protected stampAppearance(_docId: number, _index: number, _annot: number, _rect: Rect, _label: string, _color: string): boolean {
    return false;
  }

  // ---------------------------------------------------------------- forms

  getFormFields(docId: number): FormField[] {
    const d = this.doc(docId);
    const fh = d.formHandle;
    if (!fh) return [];
    const fields = new Map<string, FormField>();
    const n = this.pageCount(d);
    for (let pi = 0; pi < n; pi++) {
      const p = this.page(docId, pi);
      const count = this.m.FPDFPage_GetAnnotCount(p.ptr);
      for (let i = 0; i < count; i++) {
        const a = this.m.FPDFPage_GetAnnot(p.ptr, i);
        if (!a) continue;
        try {
          if (this.m.FPDFAnnot_GetSubtype(a) !== 20) continue;
          const info = this.readAnnot(docId, pi, a);
          const name = info.fieldName ?? '';
          const type = FIELD_TYPES[this.m.FPDFAnnot_GetFormFieldType(fh, a)] ?? 'unknown';
          const ff = this.m.FPDFAnnot_GetFormFieldFlags(fh, a);
          let field = fields.get(name);
          if (!field) {
            field = {
              name,
              type,
              value: this.mem.readWideString((b, l) => this.m.FPDFAnnot_GetFormFieldValue(fh, a, b, l)),
              readOnly: (ff & 1) !== 0,
              required: (ff & 2) !== 0,
              widgets: [],
            };
            if (type === 'text') {
              field.multiline = (ff & 4096) !== 0;
              field.password = (ff & 8192) !== 0;
            }
            if (type === 'combobox' || type === 'listbox') {
              const oc = this.m.FPDFAnnot_GetOptionCount(fh, a);
              field.options = [];
              for (let k = 0; k < oc; k++) {
                field.options.push({
                  label: this.mem.readWideString((b, l) => this.m.FPDFAnnot_GetOptionLabel(fh, a, k, b, l)),
                  selected: this.m.FPDFAnnot_IsOptionSelected(fh, a, k),
                });
              }
            }
            fields.set(name, field);
          }
          if (type === 'checkbox' || type === 'radio') {
            const checked = this.m.FPDFAnnot_IsChecked(fh, a);
            if (checked) {
              field.checked = true;
              field.exportValue = this.mem.readWideString((b, l) => this.m.FPDFAnnot_GetFormFieldExportValue(fh, a, b, l));
            } else field.checked ??= false;
          }
          const widget: FormField['widgets'][number] = { pageIndex: pi, rect: info.rect, annotationId: info.id };
          if (type === 'checkbox' || type === 'radio') {
            widget.exportValue = this.mem.readWideString((b, l) => this.m.FPDFAnnot_GetFormFieldExportValue(fh, a, b, l)) || undefined;
          }
          field.widgets.push(widget);
        } finally {
          this.m.FPDFPage_CloseAnnot(a);
        }
      }
    }
    return [...fields.values()];
  }

  /**
   * Set a field value. Text/choice fields take a string; checkboxes take a boolean;
   * radio groups take the export value of the button to select.
   */
  setFormFieldValue(docId: number, name: string, value: string | boolean): void {
    const d = this.doc(docId);
    const fh = d.formHandle;
    const field = this.getFormFields(docId).find((f) => f.name === name);
    if (!field || !fh) throw new PDFError('NOT_FOUND', `Form field "${name}" not found`);
    if (field.readOnly) throw new PDFError('INVALID_ARGUMENT', `Form field "${name}" is read-only`);
    // Toggle a checkbox / radio widget the way a keyboard user would: focus + space.
    const click = (w: FormField['widgets'][number]) => {
      this.withAnnot(docId, w.pageIndex, w.annotationId, (a, pagePtr) => {
        this.m.FORM_SetFocusedAnnot(fh, a);
        this.m.FORM_OnChar(fh, pagePtr, 32, 0);
        this.m.FORM_ForceToKillFocus(fh);
      });
    };
    const w0 = field.widgets[0];
    switch (field.type) {
      case 'checkbox': {
        const want = typeof value === 'boolean' ? value : value !== '' && value !== 'Off';
        if (!!field.checked !== want) click(w0);
        break;
      }
      case 'radio': {
        const target = this.withEachWidget(docId, field, (a) =>
          this.mem.readWideString((b, l) => this.m.FPDFAnnot_GetFormFieldExportValue(fh, a, b, l)) === String(value),
        );
        if (!target) throw new PDFError('INVALID_ARGUMENT', `Radio group "${name}" has no option "${value}"`);
        click(target);
        break;
      }
      case 'combobox':
      case 'listbox': {
        const idx = field.options?.findIndex((o) => o.label === String(value)) ?? -1;
        if (idx < 0) throw new PDFError('INVALID_ARGUMENT', `Field "${name}" has no option "${value}"`);
        this.withAnnot(docId, w0.pageIndex, w0.annotationId, (a, pagePtr) => {
          this.m.FORM_SetFocusedAnnot(fh, a);
          this.m.FORM_SetIndexSelected(fh, pagePtr, idx, true);
          this.m.FORM_ForceToKillFocus(fh);
        });
        break;
      }
      case 'text': {
        for (const w of field.widgets) {
          this.withAnnot(docId, w.pageIndex, w.annotationId, (a) => {
            this.mem.withWString(String(value), (s) => this.m.EPDFAnnot_SetFormFieldValue(fh, a, s));
            this.m.EPDFAnnot_GenerateFormFieldAP(a);
          });
        }
        break;
      }
      default:
        throw new PDFError('UNSUPPORTED', `Cannot set value of ${field.type} field`);
    }
    for (const w of field.widgets) this.invalidatePage(docId, w.pageIndex);
  }

  private withEachWidget(docId: number, field: FormField, pred: (a: number) => boolean): FormField['widgets'][number] | undefined {
    for (const w of field.widgets) {
      if (this.withAnnot(docId, w.pageIndex, w.annotationId, (a) => pred(a))) return w;
    }
    return undefined;
  }

  /** Create a new text or checkbox field. */
  addFormField(
    docId: number,
    index: number,
    input: { type: 'text' | 'checkbox'; name: string; rect: Rect; value?: string | boolean; fontSize?: number },
  ): FormField {
    const d = this.doc(docId);
    const p = this.page(docId, index);
    const typeCode = input.type === 'text' ? 6 : 2;
    const a = this.mem.withWString(input.name, (n) => this.m.EPDFPage_CreateFormField(p.ptr, d.formHandle, typeCode, n));
    if (!a) throw new PDFError('OPERATION_FAILED', 'Failed to create form field');
    try {
      this.setStr(a, 'NM', newId());
      this.setRect(docId, index, a, input.rect);
      this.m.FPDFAnnot_SetFlags(a, 4);
      if (input.type === 'text') {
        this.m.EPDFAnnot_SetDefaultAppearance(a, 4, input.fontSize ?? 0, 0, 0, 0);
        if (input.value !== undefined) this.mem.withWString(String(input.value), (s) => this.m.EPDFAnnot_SetFormFieldValue(d.formHandle, a, s));
      }
      this.m.EPDFAnnot_GenerateFormFieldAP(a);
    } finally {
      this.m.FPDFPage_CloseAnnot(a);
    }
    // Reload the page so the interactive form layer picks up the new widget.
    this.m.FPDFPage_GenerateContent(p.ptr);
    this.closePage(d, index);
    if (input.type === 'checkbox' && input.value === true) this.setFormFieldValue(docId, input.name, true);
    return this.getFormFields(docId).find((f) => f.name === input.name)!;
  }
}
