import { EngineCore, normalizeRotation } from './engine';
import { PDFError } from '../core/errors';

/** Page-structure operations: insert, delete, move, rotate, import, n-up. */
export class PagesEngine extends EngineCore {
  newPage(docId: number, index: number, width: number, height: number): void {
    const d = this.doc(docId);
    const n = this.pageCount(d);
    const at = Math.max(0, Math.min(n, index));
    if (!(width > 0 && height > 0)) throw new PDFError('INVALID_ARGUMENT', 'Page size must be positive');
    this.flushEdits(d);
    this.closeAllPages(d);
    const ptr = this.m.FPDFPage_New(d.ptr, at, width, height);
    if (!ptr) throw new PDFError('OPERATION_FAILED', 'Failed to create page');
    this.m.FPDF_ClosePage(ptr);
  }

  deletePages(docId: number, indices: number[]): void {
    const d = this.doc(docId);
    indices.forEach((i) => this.checkIndex(d, i));
    this.flushEdits(d);
    this.closeAllPages(d);
    for (const i of [...new Set(indices)].sort((a, b) => b - a)) this.m.FPDFPage_Delete(d.ptr, i);
  }

  /** Move pages (in the given order) so that they start at `destIndex` in the resulting document. */
  movePages(docId: number, indices: number[], destIndex: number): void {
    const d = this.doc(docId);
    indices.forEach((i) => this.checkIndex(d, i));
    this.flushEdits(d);
    this.closeAllPages(d);
    const ok = this.mem.scratch(indices.length * 4, (ptr) => {
      indices.forEach((v, i) => this.mem.setI32(ptr + i * 4, v));
      return this.m.FPDF_MovePages(d.ptr, ptr, indices.length, destIndex);
    });
    if (!ok) throw new PDFError('INVALID_ARGUMENT', 'Failed to move pages');
  }

  setPageRotation(docId: number, index: number, rotation: number): void {
    const p = this.page(docId, index);
    this.m.FPDFPage_SetRotation(p.ptr, normalizeRotation(rotation) / 90);
    this.reloadPage(docId, index);
  }

  /** Copy pages from `srcDocId` into `destDocId` at `at`. `indices` undefined = all pages. */
  importPages(destDocId: number, srcDocId: number, indices: number[] | undefined, at: number): void {
    const dst = this.doc(destDocId);
    const src = this.doc(srcDocId);
    this.flushEdits(src);
    this.flushEdits(dst);
    this.closeAllPages(dst);
    const pos = Math.max(0, Math.min(this.pageCount(dst), at));
    let ok: boolean;
    if (!indices) ok = this.m.FPDF_ImportPagesByIndex(dst.ptr, src.ptr, 0, 0, pos);
    else {
      indices.forEach((i) => this.checkIndex(src, i));
      ok = this.mem.scratch(indices.length * 4, (ptr) => {
        indices.forEach((v, i) => this.mem.setI32(ptr + i * 4, v));
        return this.m.FPDF_ImportPagesByIndex(dst.ptr, src.ptr, ptr, indices.length, pos);
      });
    }
    if (!ok) throw new PDFError('OPERATION_FAILED', 'Failed to import pages');
  }

  /** Create a new document with `cols × rows` source pages laid out on each output page. Returns the new doc id. */
  nUp(srcDocId: number, width: number, height: number, cols: number, rows: number): number {
    const src = this.doc(srcDocId);
    this.flushEdits(src);
    const ptr = this.m.FPDF_ImportNPagesToOne(src.ptr, width, height, cols, rows);
    if (!ptr) throw new PDFError('OPERATION_FAILED', 'Failed to build n-up document');
    return this.adopt(ptr);
  }

  /** New document containing a copy of the given pages. */
  extractPages(srcDocId: number, indices: number[]): number {
    const id = this.createDocument();
    this.importPages(id, srcDocId, indices, 0);
    const src = this.doc(srcDocId);
    this.m.FPDF_CopyViewerPreferences(this.doc(id).ptr, src.ptr);
    return id;
  }
}
