import { EditEngine } from './edit';
import type { LinkTarget, Signature, StructureElement } from '../core/types';

/** Read-only document inspection: digital signatures, logical structure, named destinations. */
export class InspectEngine extends EditEngine {
  getSignatures(docId: number): Signature[] {
    const d = this.doc(docId);
    const n = this.m.FPDF_GetSignatureCount(d.ptr);
    const out: Signature[] = [];
    for (let i = 0; i < n; i++) {
      const s = this.m.FPDF_GetSignatureObject(d.ptr, i);
      if (!s) continue;
      const count = this.m.FPDFSignatureObj_GetByteRange(s, 0, 0);
      const ints = this.mem.scratch(Math.max(4, count * 4), (b) => {
        this.m.FPDFSignatureObj_GetByteRange(s, b, count);
        return Array.from({ length: count }, (_, k) => this.mem.getI32(b + k * 4));
      });
      const byteRange: [number, number][] = [];
      for (let k = 0; k + 1 < ints.length; k += 2) byteRange.push([ints[k], ints[k + 1]]);
      const last = byteRange[byteRange.length - 1];
      const docMDP = this.m.FPDFSignatureObj_GetDocMDPPermission(s);
      out.push({
        index: i,
        subFilter: this.mem.readByteString((b, l) => this.m.FPDFSignatureObj_GetSubFilter(s, b, l)),
        reason: this.mem.readWideString((b, l) => this.m.FPDFSignatureObj_GetReason(s, b, l)) || undefined,
        time: this.mem.readByteString((b, l) => this.m.FPDFSignatureObj_GetTime(s, b, l)) || undefined,
        contents: this.mem.readBytes((b, l) => this.m.FPDFSignatureObj_GetContents(s, b, l)),
        byteRange,
        coversDocument: !!last && byteRange[0][0] === 0 && last[0] + last[1] === d.size,
        docMDP: docMDP >= 1 && docMDP <= 3 ? (docMDP as 1 | 2 | 3) : undefined,
      });
    }
    return out;
  }

  /** Logical structure of a tagged page; empty when the document is not tagged. */
  getStructure(docId: number, index: number): StructureElement[] {
    const p = this.page(docId, index);
    const tree = this.m.FPDF_StructTree_GetForPage(p.ptr);
    if (!tree) return [];
    try {
      // marked content id -> text, from the page's text objects
      const tp = this.textPage(docId, index);
      const texts = new Map<number, string>();
      const count = this.m.FPDFPage_CountObjects(p.ptr);
      for (let i = 0; i < count; i++) {
        const obj = this.m.FPDFPage_GetObject(p.ptr, i);
        if (this.m.FPDFPageObj_GetType(obj) !== 1) continue;
        const id = this.m.FPDFPageObj_GetMarkedContentID(obj);
        if (id < 0) continue;
        const t = this.mem.readWideString((b, l) => this.m.FPDFTextObj_GetText(obj, tp, b, l));
        texts.set(id, (texts.get(id) ?? '') + t);
      }
      const str = (fn: (el: number, b: number, l: number) => number, el: number) => this.mem.readWideString((b, l) => fn(el, b, l)) || undefined;
      const read = (el: number, depth: number): StructureElement => {
        const node: StructureElement = { type: str(this.m.FPDF_StructElement_GetType, el) ?? '', children: [] };
        const title = str(this.m.FPDF_StructElement_GetTitle, el);
        const alt = str(this.m.FPDF_StructElement_GetAltText, el);
        const actualText = str(this.m.FPDF_StructElement_GetActualText, el);
        const lang = str(this.m.FPDF_StructElement_GetLang, el);
        if (title) node.title = title;
        if (alt) node.alt = alt;
        if (actualText) node.actualText = actualText;
        if (lang) node.lang = lang;
        let text = '';
        const ids = this.m.FPDF_StructElement_GetMarkedContentIdCount(el);
        for (let i = 0; i < ids; i++) text += texts.get(this.m.FPDF_StructElement_GetMarkedContentIdAtIndex(el, i)) ?? '';
        if (text.trim()) node.text = text.replace(/\s+/g, ' ').trim();
        const n = depth < 64 ? this.m.FPDF_StructElement_CountChildren(el) : 0;
        for (let i = 0; i < n; i++) {
          const child = this.m.FPDF_StructElement_GetChildAtIndex(el, i);
          if (child) node.children.push(read(child, depth + 1));
        }
        return node;
      };
      const roots: StructureElement[] = [];
      const n = this.m.FPDF_StructTree_CountChildren(tree);
      for (let i = 0; i < n; i++) {
        const el = this.m.FPDF_StructTree_GetChildAtIndex(tree, i);
        if (el) roots.push(read(el, 0));
      }
      return roots;
    } finally {
      this.m.FPDF_StructTree_Close(tree);
    }
  }

  getNamedDestinations(docId: number): Record<string, LinkTarget> {
    const d = this.doc(docId);
    const out: Record<string, LinkTarget> = {};
    const n = this.m.FPDF_CountNamedDests(d.ptr);
    for (let i = 0; i < n; i++) {
      this.mem.scratch(4, (len) => {
        this.mem.setI32(len, 0);
        this.m.FPDF_GetNamedDest(d.ptr, i, 0, len);
        const size = this.mem.getI32(len);
        if (size <= 0) return;
        this.mem.scratch(size, (buf) => {
          const dest = this.m.FPDF_GetNamedDest(d.ptr, i, buf, len);
          if (dest) out[this.mem.readUtf16(buf, size)] = this.destTarget(docId, dest);
        });
      });
    }
    return out;
  }
}
