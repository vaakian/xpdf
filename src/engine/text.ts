import { PagesEngine } from './pages';
import { apply, transformRect } from '../core/matrix';
import { hitOffset, rangeRects, rangeText } from '../core/text-geometry';
import type {
  LinkTarget,
  OutlineItem,
  PageLink,
  Point,
  Rect,
  SearchMatch,
  SearchOptions,
  TextChar,
  TextLayout,
  TextLine,
  TextRange,
  TextWord,
} from '../core/types';

const WS = /\s/;

function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const roundRect = (r: Rect): Rect => ({ x: r3(r.x), y: r3(r.y), width: r3(r.width), height: r3(r.height) });

/** Text extraction, geometry, selection, search, links and outline. */
export class TextEngine extends PagesEngine {
  getPageText(docId: number, index: number): string {
    const tp = this.textPage(docId, index);
    const n = this.m.FPDFText_CountChars(tp);
    if (n <= 0) return '';
    return this.mem.scratch((n + 1) * 2, (buf) => {
      const written = this.m.FPDFText_GetText(tp, 0, n, buf);
      return this.mem.readUtf16(buf, Math.max(0, written - 1) * 2).replace(/\u0002/g, '-');
    });
  }

  getCharCount(docId: number, index: number): number {
    return this.m.FPDFText_CountChars(this.textPage(docId, index));
  }

  getTextLayout(docId: number, index: number): TextLayout {
    const tp = this.textPage(docId, index);
    const { toPage } = this.pageMatrix(docId, index);
    const n = this.m.FPDFText_CountChars(tp);
    const chars: TextChar[] = [];
    let text = '';
    this.mem.scratch(24, (box) => {
      for (let i = 0; i < n; i++) {
        const cp = this.m.FPDFText_GetUnicode(tp, i);
        // PDFium reports end-of-line hyphens as U+0002
        const hyphen = cp === 2 || this.m.FPDFText_IsHyphen(tp, i) === 1;
        const ch = hyphen ? '-' : cp ? String.fromCodePoint(cp) : '';
        let rect: Rect = { x: 0, y: 0, width: 0, height: 0 };
        if (this.m.FPDFText_GetLooseCharBox(tp, i, box)) {
          const l = this.mem.getF32(box), t = this.mem.getF32(box + 4), r = this.mem.getF32(box + 8), b = this.mem.getF32(box + 12);
          rect = roundRect(transformRect(toPage, l, b, r, t));
        }
        chars.push({
          text: ch,
          rect,
          fontSize: r3(this.glyphSize(tp, i, box)),
          angle: r3((this.m.FPDFText_GetCharAngle(tp, i) * 180) / Math.PI),
          generated: this.m.FPDFText_IsGenerated(tp, i) === 1,
          ...(hyphen ? { hyphen: true } : {}),
        });
        text += ch;
      }
    });
    const rotation = (this.m.FPDFPage_GetRotation(this.page(docId, index).ptr) & 3) * 90;
    const lines = groupLines(chars, rotation);
    for (const line of lines) Object.assign(line, this.lineStyle(tp, chars, line));
    return { text, chars, lines };
  }

  /** Displayed font size: PDFium reports the `Tf` operand, which many producers leave at 1 and scale by the text matrix. */
  private glyphSize(tp: number, i: number, buf: number): number {
    const size = this.m.FPDFText_GetFontSize(tp, i);
    if (!this.m.FPDFText_GetMatrix(tp, i, buf)) return size;
    const k = Math.hypot(this.mem.getF32(buf + 8), this.mem.getF32(buf + 12));
    return k > 0 ? size * k : size;
  }

  /** Font and colour of a line's first visible glyph. */
  private lineStyle(tp: number, chars: TextChar[], line: TextLine): Pick<TextLine, 'fontName' | 'color'> {
    let i = line.start;
    while (i < line.end - 1 && (chars[i].generated || WS.test(chars[i].text))) i++;
    const fontName = this.mem.readByteString((b, l) => this.m.FPDFText_GetFontInfo(tp, i, b, l, 0));
    const color = this.mem.scratch(16, (b) =>
      this.m.FPDFText_GetFillColor(tp, i, b, b + 4, b + 8, b + 12)
        ? '#' + [0, 4, 8].map((k) => (this.mem.getU32(b + k) & 255).toString(16).padStart(2, '0')).join('')
        : undefined,
    );
    return { ...(fontName ? { fontName } : {}), ...(color ? { color } : {}) };
  }

  /** Character index nearest to a page-space point, or -1. */
  getCharIndexAt(docId: number, index: number, x: number, y: number, tolerance = 4): number {
    const tp = this.textPage(docId, index);
    const u = this.toUser(docId, index, x, y);
    return this.m.FPDFText_GetCharIndexAtPos(tp, u.x, u.y, tolerance, tolerance);
  }

  /** Text and per-line highlight rectangles of a character range. */
  getTextRange(docId: number, index: number, start: number, length: number): TextRange {
    const tp = this.textPage(docId, index);
    const n = this.m.FPDFText_CountChars(tp);
    const s = Math.max(0, Math.min(n, start));
    const len = Math.max(0, Math.min(n - s, length));
    const text =
      len === 0
        ? ''
        : this.mem.scratch((len + 1) * 2, (buf) => {
            const w = this.m.FPDFText_GetText(tp, s, len, buf);
            return this.mem.readUtf16(buf, Math.max(0, w - 1) * 2).replace(/\u0002/g, '-');
          });
    return { pageIndex: index, start: s, length: len, text, rects: len ? this.rangeRects(docId, index, tp, s, len) : [] };
  }

  private rangeRects(docId: number, index: number, tp: number, start: number, len: number): Rect[] {
    const { toPage } = this.pageMatrix(docId, index);
    const count = this.m.FPDFText_CountRects(tp, start, len);
    const rects: Rect[] = [];
    this.mem.scratch(32, (b) => {
      for (let i = 0; i < count; i++) {
        if (!this.m.FPDFText_GetRect(tp, i, b, b + 8, b + 16, b + 24)) continue;
        const l = this.mem.getF64(b), t = this.mem.getF64(b + 8), r = this.mem.getF64(b + 16), bo = this.mem.getF64(b + 24);
        rects.push(roundRect(transformRect(toPage, l, bo, r, t)));
      }
    });
    return rects;
  }

  /** Selection between two page-space points (like a mouse drag). */
  getSelection(docId: number, index: number, from: Point, to: Point): TextRange | null {
    const layout = this.getTextLayout(docId, index);
    const a = hitOffset(layout, from);
    const b = hitOffset(layout, to);
    if (a === null || b === null) return null;
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    return { pageIndex: index, start, length: end - start, text: rangeText(layout, start, end), rects: rangeRects(layout, start, end).map(roundRect) };
  }

  /** Text inside a page-space rectangle. */
  getTextInRect(docId: number, index: number, rect: Rect): string {
    const tp = this.textPage(docId, index);
    const { toUser } = this.pageMatrix(docId, index);
    const p1 = apply(toUser, rect.x, rect.y);
    const p2 = apply(toUser, rect.x + rect.width, rect.y + rect.height);
    const left = Math.min(p1.x, p2.x), right = Math.max(p1.x, p2.x);
    const top = Math.max(p1.y, p2.y), bottom = Math.min(p1.y, p2.y);
    const n = this.m.FPDFText_GetBoundedText(tp, left, top, right, bottom, 0, 0);
    if (n <= 0) return '';
    return this.mem.scratch((n + 1) * 2, (buf) => {
      const w = this.m.FPDFText_GetBoundedText(tp, left, top, right, bottom, buf, n + 1);
      return this.mem.readUtf16(buf, w * 2);
    });
  }

  searchPage(docId: number, index: number, query: string, opts: SearchOptions = {}): SearchMatch[] {
    if (!query) return [];
    const tp = this.textPage(docId, index);
    const flags = (opts.matchCase ? 1 : 0) | (opts.wholeWord ? 2 : 0);
    const ctxLen = opts.contextLength ?? 30;
    const limit = opts.limit ?? Infinity;
    const out: SearchMatch[] = [];
    let pageText: string | null = null;
    this.mem.withWString(query, (q) => {
      const h = this.m.FPDFText_FindStart(tp, q, flags, 0);
      if (!h) return;
      try {
        while (out.length < limit && this.m.FPDFText_FindNext(h)) {
          const start = this.m.FPDFText_GetSchResultIndex(h);
          const length = this.m.FPDFText_GetSchCount(h);
          const range = this.getTextRange(docId, index, start, length);
          pageText ??= this.getPageText(docId, index);
          const before = pageText.slice(Math.max(0, start - ctxLen), start).replace(/\s+/g, ' ');
          const after = pageText.slice(start + length, start + length + ctxLen).replace(/\s+/g, ' ');
          out.push({ ...range, context: { before, after } });
        }
      } finally {
        this.m.FPDFText_FindClose(h);
      }
    });
    return out;
  }

  // ---------------------------------------------------------------- links

  getLinks(docId: number, index: number): PageLink[] {
    const d = this.doc(docId);
    const p = this.page(docId, index);
    const { toPage } = this.pageMatrix(docId, index);
    const links: PageLink[] = [];
    this.mem.scratch(32, (b) => {
      this.mem.setI32(b, 0);
      while (this.m.FPDFLink_Enumerate(p.ptr, b, b + 4)) {
        const link = this.mem.getU32(b + 4);
        if (!this.m.FPDFLink_GetAnnotRect(link, b + 8)) continue;
        const l = this.mem.getF32(b + 8), t = this.mem.getF32(b + 12), r = this.mem.getF32(b + 16), bo = this.mem.getF32(b + 20);
        const rect = roundRect(transformRect(toPage, l, bo, r, t));
        let target: LinkTarget = { type: 'unknown' };
        const dest = this.m.FPDFLink_GetDest(d.ptr, link);
        if (dest) target = this.destTarget(docId, dest);
        else {
          const action = this.m.FPDFLink_GetAction(link);
          if (action) target = this.actionTarget(docId, action);
        }
        links.push({ rect, target, source: 'annotation' });
      }
    });
    // URLs detected in text
    const tp = this.textPage(docId, index);
    const wl = this.m.FPDFLink_LoadWebLinks(tp);
    if (wl) {
      try {
        const count = this.m.FPDFLink_CountWebLinks(wl);
        this.mem.scratch(32, (b) => {
          for (let i = 0; i < count; i++) {
            const url = this.mem.readUtf16Fn((buf, len) => this.m.FPDFLink_GetURL(wl, i, buf, len));
            const rc = this.m.FPDFLink_CountRects(wl, i);
            for (let j = 0; j < rc; j++) {
              if (!this.m.FPDFLink_GetRect(wl, i, j, b, b + 8, b + 16, b + 24)) continue;
              const l = this.mem.getF64(b), t = this.mem.getF64(b + 8), r = this.mem.getF64(b + 16), bo = this.mem.getF64(b + 24);
              const rect = roundRect(transformRect(toPage, l, bo, r, t));
              if (!links.some((x) => x.source === 'annotation' && overlaps(x.rect, rect))) {
                links.push({ rect, target: { type: 'url', url }, source: 'text' });
              }
            }
          }
        });
      } finally {
        this.m.FPDFLink_CloseWebLinks(wl);
      }
    }
    return links;
  }

  /** @internal */
  destTarget(docId: number, dest: number): LinkTarget {
    const d = this.doc(docId);
    const pageIndex = this.m.FPDFDest_GetDestPageIndex(d.ptr, dest);
    if (pageIndex < 0) return { type: 'unknown' };
    const target: LinkTarget & { type: 'page' } = { type: 'page', pageIndex };
    this.mem.scratch(24, (b) => {
      if (this.m.FPDFDest_GetLocationInPage(dest, b, b + 4, b + 8, b + 12, b + 16, b + 20)) {
        const hasX = this.mem.getI32(b), hasY = this.mem.getI32(b + 4), hasZ = this.mem.getI32(b + 8);
        const x = this.mem.getF32(b + 12), y = this.mem.getF32(b + 16), z = this.mem.getF32(b + 20);
        if (hasX || hasY) {
          try {
            const pt = this.toPage(docId, pageIndex, hasX ? x : 0, hasY ? y : 0);
            if (hasX) target.x = r3(pt.x);
            if (hasY) target.y = r3(pt.y);
          } catch {
            /* page might not exist */
          }
        }
        if (hasZ && z) target.zoom = z;
      }
    });
    return target;
  }

  /** @internal */
  actionTarget(docId: number, action: number): LinkTarget {
    const d = this.doc(docId);
    const type = this.m.FPDFAction_GetType(action);
    if (type === 1) {
      const dest = this.m.FPDFAction_GetDest(d.ptr, action);
      return dest ? this.destTarget(docId, dest) : { type: 'unknown' };
    }
    if (type === 3) {
      const url = this.mem.readByteString((b, l) => this.m.FPDFAction_GetURIPath(d.ptr, action, b, l));
      return { type: 'url', url };
    }
    if (type === 2 || type === 4) {
      const path = this.mem.readByteString((b, l) => this.m.FPDFAction_GetFilePath(action, b, l));
      return { type: 'file', path };
    }
    return { type: 'unknown' };
  }

  // ---------------------------------------------------------------- outline

  getOutline(docId: number): OutlineItem[] {
    const d = this.doc(docId);
    const seen = new Set<number>();
    const walk = (parent: number, depth: number): OutlineItem[] => {
      const items: OutlineItem[] = [];
      if (depth > 64) return items;
      let child = this.m.FPDFBookmark_GetFirstChild(d.ptr, parent);
      while (child && !seen.has(child)) {
        seen.add(child);
        const title = this.mem.readWideString((b, l) => this.m.FPDFBookmark_GetTitle(child, b, l));
        let target: LinkTarget | null = null;
        const dest = this.m.FPDFBookmark_GetDest(d.ptr, child);
        if (dest) target = this.destTarget(docId, dest);
        else {
          const action = this.m.FPDFBookmark_GetAction(child);
          if (action) target = this.actionTarget(docId, action);
        }
        items.push({ title, target, children: walk(child, depth + 1) });
        child = this.m.FPDFBookmark_GetNextSibling(d.ptr, child);
      }
      return items;
    };
    return walk(0, 0);
  }

}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Group characters into lines and words using PDFium's generated line breaks plus geometry. */
export function groupLines(chars: TextChar[], pageRotation = 0): TextLine[] {
  const vertical = (c: TextChar) => {
    const a = (((c.angle + pageRotation) % 180) + 180) % 180;
    return a > 45 && a < 135;
  };
  const lines: TextLine[] = [];
  let cur: { start: number; idx: number[] } | null = null;
  const flush = (end: number) => {
    if (!cur) return;
    const idx = cur.idx.filter((i) => chars[i].rect.width > 0 || chars[i].rect.height > 0);
    if (idx.length) {
      const words: TextWord[] = [];
      let w: number[] = [];
      const pushWord = () => {
        const vis = w.filter((i) => chars[i].rect.width > 0 || chars[i].rect.height > 0);
        if (vis.length) {
          words.push({
            text: w.map((i) => chars[i].text).join(''),
            start: w[0],
            end: w[w.length - 1] + 1,
            rect: roundRect(vis.map((i) => chars[i].rect).reduce(union)),
          });
        }
        w = [];
      };
      for (let i = cur.start; i < end; i++) {
        if (WS.test(chars[i].text)) pushWord();
        else w.push(i);
      }
      pushWord();
      const text = chars
        .slice(cur.start, end)
        .map((c) => c.text)
        .join('')
        .replace(/[\r\n]+$/, '');
      const sizes = idx.map((i) => chars[i].fontSize).sort((a, b) => a - b);
      lines.push({
        text,
        start: cur.start,
        end,
        rect: roundRect(idx.map((i) => chars[i].rect).reduce(union)),
        fontSize: sizes[sizes.length >> 1],
        words,
      });
    }
    cur = null;
  };
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (c.text === '\r' || c.text === '\n') {
      if (cur) cur.idx.push(i);
      // CRLF: keep both in the same line
      if (c.text === '\r' && chars[i + 1]?.text === '\n') continue;
      flush(i + 1);
      continue;
    }
    if (cur && c.rect.height > 0) {
      const last = [...cur.idx].reverse().find((j) => chars[j].rect.height > 0);
      if (last !== undefined) {
        const a = chars[last].rect;
        const b = c.rect;
        const v = vertical(c);
        const midA = v ? a.x + a.width / 2 : a.y + a.height / 2;
        const midB = v ? b.x + b.width / 2 : b.y + b.height / 2;
        const extent = v ? Math.max(a.width, b.width) : Math.max(a.height, b.height);
        if (Math.abs(midA - midB) > extent * 0.6 || v !== vertical(chars[last])) flush(i);
      }
    }
    if (!cur) cur = { start: i, idx: [] };
    cur.idx.push(i);
  }
  flush(chars.length);
  return lines;
}
