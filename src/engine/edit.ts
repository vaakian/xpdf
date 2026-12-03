import { RewriteEngine } from './rewrite';
import { PDFError } from '../core/errors';
import type { Attachment, OutlineInput, Rect } from '../core/types';

/** Redaction boxes, stamp artwork, attachments and outline editing. */
export class EditEngine extends RewriteEngine {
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
    const probe = this.newTextObj(docId, 'Helvetica-Bold', base, words);
    this.mem.withWString(words, (s) => this.m.FPDFText_SetText(probe, s));
    this.setMatrix(probe, [1, 0, 0, 1, 0, 0]);
    const w = this.mem.scratch(16, (b) => (this.m.FPDFPageObj_GetBounds(probe, b, b + 4, b + 8, b + 12), this.mem.getF32(b + 8) - this.mem.getF32(b)));
    this.m.FPDFPageObj_Destroy(probe);
    const size = w > inner.width * 0.88 ? (base * inner.width * 0.88) / w : base;
    const tw = (w * size) / base;
    const obj = this.newTextObj(docId, 'Helvetica-Bold', size, words);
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
