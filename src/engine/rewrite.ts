import { ContentEngine } from './content';
import { apply, type Matrix } from '../core/matrix';
import { reflowLine, type LineItem } from '../core/reflow';
import type { RGBA, Rect, ReplaceTextResult, StandardFont, TextLine, TextRange } from '../core/types';

/** How one glyph is set: baseline origin and direction (user space), font, size, colour. */
interface GlyphStyle {
  x: number;
  y: number;
  ux: number;
  uy: number;
  size: number;
  font: number;
  /** The text object the glyph belongs to. */
  obj: number;
  color: RGBA;
}

/** A piece of text to draw again: rewritten text, or a word that moves along with it. */
interface Run extends LineItem {
  text: string;
  style: GlyphStyle;
  font: number;
  /** Offset from the line's baseline (superscripts). */
  perp: number;
  /** Set for words that only move; undefined for rewritten text. */
  kept?: { start: number; length: number };
}

const isBlank = (s: string) => /^\s*$/.test(s);

/** The standard font closest to an embedded one, judging by its name. */
export function matchingStandardFont(name: string): StandardFont {
  const bold = /bold|black|heavy|semibold|demi|medi(?!um)|[-_]b\b|cmb/i.test(name);
  const italic = /ital|oblique|[-_]i\b|cmti/i.test(name);
  const pick = (n: StandardFont, b: StandardFont, i: StandardFont, bi: StandardFont) => (bold && italic ? bi : bold ? b : italic ? i : n);
  if (/mono|courier|consol|code|typewriter|cmtt/i.test(name)) return pick('Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique');
  if (!/sans/i.test(name) && /times|serif|roman|nimbusrom|garamond|georgia|cambria|palatino|minion|book|cmr|cmb|cmti/i.test(name)) {
    return pick('Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic');
  }
  return pick('Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique');
}

/** In-place text rewriting with inline reflow. */
export class RewriteEngine extends ContentEngine {
  /**
   * Rewrite text: every occurrence of `search` is removed (glyph-precise redaction) and `replacement` is drawn at the
   * same baseline, size, angle and colour — reusing the original embedded font when it contains the needed glyphs,
   * else `fallbackFont`. The rest of the line is re-spaced to make room.
   */
  replaceText(
    docId: number,
    index: number,
    search: string,
    replacement: string,
    opts: { matchCase?: boolean; wholeWord?: boolean; fallbackFont?: StandardFont | number } = {},
  ): ReplaceTextResult {
    if (!search) return { replaced: 0, skipped: 0 };
    return this.rewrite(docId, index, this.searchPage(docId, index, search, { matchCase: opts.matchCase, wholeWord: opts.wholeWord }), replacement, opts.fallbackFont);
  }

  /** Rewrite a character range (see `getTextLayout`). An empty replacement deletes the text. */
  replaceTextRange(docId: number, index: number, start: number, length: number, replacement: string, opts: { fallbackFont?: StandardFont | number } = {}): ReplaceTextResult {
    return this.rewrite(docId, index, [this.getTextRange(docId, index, start, length)], replacement, opts.fallbackFont);
  }

  private rewrite(docId: number, index: number, matches: TextRange[], replacement: string, fallback?: StandardFont | number): ReplaceTextResult {
    const result: ReplaceTextResult = { replaced: 0, skipped: 0 };
    if (!matches.length) return result;
    const p = this.page(docId, index);
    const { lines } = this.getTextLayout(docId, index);
    const zOrder = new Map<number, number>();
    for (let i = this.m.FPDFPage_CountObjects(p.ptr) - 1; i >= 0; i--) zOrder.set(this.m.FPDFPage_GetObject(p.ptr, i), i);

    const removal: Rect[] = [];
    const created: { obj: number; x: number; y: number; style: GlyphStyle; z: number; firstOnLine: boolean }[] = [];
    const sorted = [...matches].sort((a, b) => a.start - b.start);

    while (sorted.length) {
      // all matches that start on the same line are laid out together
      const line = lines.find((l) => sorted[0].start >= l.start && sorted[0].start < l.end);
      const group = [sorted.shift()!];
      while (line && sorted.length && sorted[0].start < line.end) group.push(sorted.shift()!);
      const usable = group.filter((m) => this.firstStyle(docId, index, m));
      result.replaced += usable.length;
      result.skipped += group.length - usable.length;
      if (!usable.length) continue;
      usable.forEach((m) => removal.push(...m.rects));

      const probes: number[] = [];
      const { runs, movable } = this.collectRuns(docId, index, usable, line, replacement, fallback, probes);
      const room = this.roomAfter(docId, index, lines, line);
      const { starts, scale } = reflowLine(runs, room);
      const origin = runs[0].style;
      let firstOnLine = true;
      runs.forEach((run, i) => {
        if (run.kept) {
          if (!movable) return;
          removal.push(...this.getTextRange(docId, index, run.kept.start, run.kept.length).rects);
        }
        if (!run.text) return;
        let at = starts[i];
        let width = run.newWidth * scale;
        if (!movable) {
          // the rest of the line has to stay: fit the new text into its slot
          at = run.start;
          const next = runs[i + 1];
          width = Math.min(run.newWidth, next ? Math.max(next.start - at - run.style.size * 0.15, run.width) : run.width + room);
        }
        const { style } = run;
        const obj = this.m.FPDFPageObj_CreateTextObj(this.doc(docId).ptr, run.font, style.size);
        // a real space keeps words apart when the text is extracted, however tight the line is
        const spaced = runs[i + 1]?.start > run.start + run.width + run.style.size * 0.05 && !/\s$/.test(run.text) && this.fontCanRender(docId, index, run.font, ' ');
        this.mem.withWString(run.text + (spaced ? ' ' : ''), (s) => this.m.FPDFText_SetText(obj, s));
        // Kept words are set without their original kerning; a slight horizontal scale keeps their exact width.
        const natural = this.advance(run.font, run.text, style.size);
        const k = natural > 0 ? width / natural : 1;
        const sx = k > 0.3 && k < 1.6 ? k : 1;
        const x = origin.x + at * origin.ux - run.perp * origin.uy;
        const y = origin.y + at * origin.uy + run.perp * origin.ux;
        this.setMatrix(obj, [style.ux * sx, style.uy * sx, -style.uy, style.ux, x, y].map((v) => (Math.abs(v) < 1e-9 ? 0 : v)) as Matrix);
        this.applyColors(obj, { fill: style.color });
        created.push({ obj, x, y, style, z: zOrder.get(style.obj) ?? Infinity, firstOnLine });
        firstOnLine = false;
      });
      probes.forEach((o) => this.m.FPDFPageObj_Destroy(o));
    }

    this.removeGlyphs(docId, index, removal);
    // keep reading order: insert the new runs where the old text was, not at the end of the page
    let at = 0;
    for (const c of created) {
      at = c.firstOnLine ? this.zIndexFor(p.ptr, c.x, c.y, c.style, c.z) : at + 1;
      this.m.FPDFPage_InsertObjectAtIndex(p.ptr, c.obj, at);
    }
    this.commit(docId, index);
    return result;
  }

  /** The matches on a line plus every word after the first one. `movable` = all of those words can be drawn again faithfully. */
  private collectRuns(
    docId: number,
    index: number,
    matches: TextRange[],
    line: TextLine | undefined,
    replacement: string,
    fallback: StandardFont | number | undefined,
    probes: number[],
  ): { runs: Run[]; movable: boolean } {
    const tp = this.textPage(docId, index);
    const runs: Run[] = [];
    let movable = true;
    const origin = this.firstStyle(docId, index, matches[0])!;
    const lineEnd = Math.max(line?.end ?? 0, matches[0].start + 1);

    const measure = (from: number, to: number, style: GlyphStyle): Pick<Run, 'start' | 'width' | 'perp'> => {
      const along = (s: GlyphStyle) => (s.x - origin.x) * origin.ux + (s.y - origin.y) * origin.uy;
      let k = to - 1;
      let last = this.glyphStyle(tp, k);
      while (!last && k > from) last = this.glyphStyle(tp, --k);
      const end = last ? along(last) + this.advance(last.font, this.charText(tp, k), last.size) : along(style);
      return { start: along(style), width: Math.max(0, end - along(style)), perp: (style.y - origin.y) * origin.ux - (style.x - origin.x) * origin.uy };
    };

    matches.forEach((m, mi) => {
      const style = this.firstStyle(docId, index, m)!;
      let { font } = style;
      if (replacement && !this.fontCanRender(docId, index, font, replacement)) {
        const probe = this.newTextObj(docId, fallback ?? matchingStandardFont(this.fontName(font)), style.size);
        probes.push(probe);
        font = this.m.FPDFTextObj_GetFont(probe);
      }
      const end = Math.min(m.start + m.length, lineEnd);
      runs.push({ ...measure(m.start, end, style), newWidth: this.advance(font, replacement, style.size), text: replacement, style, font });

      const stop = matches[mi + 1]?.start ?? lineEnd;
      let k = end;
      while (k < stop) {
        const first = this.glyphStyle(tp, k);
        if (!first || isBlank(this.charText(tp, k))) {
          k++;
          continue;
        }
        const from = k;
        let text = '';
        for (; k < stop; k++) {
          const ch = this.charText(tp, k);
          const s = this.glyphStyle(tp, k);
          if (!s || isBlank(ch) || s.font !== first.font || Math.abs(s.size - first.size) > 0.01) break;
          text += ch;
        }
        if (!this.fontCanRender(docId, index, first.font, text)) movable = false;
        const box = measure(from, k, first);
        runs.push({ ...box, newWidth: box.width, text, style: first, font: first.font, kept: { start: from, length: k - from } });
      }
    });
    return { runs, movable };
  }

  private charText(tp: number, i: number): string {
    if (this.m.FPDFText_IsHyphen(tp, i) === 1) return '-';
    const cp = this.m.FPDFText_GetUnicode(tp, i);
    return cp ? String.fromCodePoint(cp) : '';
  }

  /** Style of a real glyph; null for characters PDFium synthesized (spaces, line breaks). */
  private glyphStyle(tp: number, i: number): GlyphStyle | null {
    if (this.m.FPDFText_IsGenerated(tp, i) === 1) return null;
    const obj = this.m.FPDFText_GetTextObject(tp, i);
    const font = obj ? this.m.FPDFTextObj_GetFont(obj) : 0;
    if (!font) return null;
    return this.mem.scratch(32, (b) => {
      if (!this.m.FPDFText_GetCharOrigin(tp, i, b, b + 8)) return null;
      const x = this.mem.getF64(b);
      const y = this.mem.getF64(b + 8);
      const size = this.m.FPDFText_GetFontSize(tp, i) || 12;
      const angle = Math.max(0, this.m.FPDFText_GetCharAngle(tp, i)); // clockwise, in user space
      const color = this.m.FPDFText_GetFillColor(tp, i, b + 16, b + 20, b + 24, b + 28)
        ? { r: this.mem.getU32(b + 16), g: this.mem.getU32(b + 20), b: this.mem.getU32(b + 24), a: this.mem.getU32(b + 28) / 255 }
        : { r: 0, g: 0, b: 0, a: 1 };
      return { x, y, ux: Math.cos(angle), uy: -Math.sin(angle), size, font, obj, color };
    });
  }

  private firstStyle(docId: number, index: number, m: TextRange): GlyphStyle | null {
    const tp = this.textPage(docId, index);
    for (let i = m.start; i < m.start + m.length; i++) {
      const s = this.glyphStyle(tp, i);
      if (s) return s;
    }
    return null;
  }

  /** Free space after a line: up to its column's right edge, or to the page margin when it stands alone. */
  private roomAfter(docId: number, index: number, lines: TextLine[], line: TextLine | undefined): number {
    if (!line) return 0;
    const r = line.rect;
    if (r.height > r.width && line.text.length > 2) return r.height * 0.5; // vertical text: no column detection
    const { width } = this.getPageInfo(docId, index);
    const right = r.x + r.width;
    const near = lines.filter((l) => l !== line && Math.abs(l.rect.y - r.y) < r.height * 8 && Math.abs(l.rect.x - r.x) < line.fontSize * 2.5);
    const column = Math.max(right, ...near.map((l) => l.rect.x + l.rect.width));
    if (near.length >= 2) return column - right;
    const blockers = lines.filter((l) => l.rect.x >= right && l.rect.y < r.y + r.height && l.rect.y + l.rect.height > r.y).map((l) => l.rect.x - line.fontSize);
    return Math.max(0, Math.min(width - Math.min(r.x, 36), ...blockers) - right);
  }

  private removeGlyphs(docId: number, index: number, rects: Rect[]): void {
    if (!rects.length) return;
    const { toUser } = this.pageMatrix(docId, index);
    const quads: number[] = [];
    for (const r of rects) {
      // shrink the area a little so neighbouring glyphs survive
      const ix = Math.min(0.4, r.width * 0.1);
      const a = apply(toUser, r.x + ix, r.y + r.height * 0.2); // stay clear of the previous line's descenders…
      const z = apply(toUser, r.x + r.width - ix, r.y + r.height * 0.9); // …but do reach full stops on the baseline
      const left = Math.min(a.x, z.x), right = Math.max(a.x, z.x), bottom = Math.min(a.y, z.y), top = Math.max(a.y, z.y);
      quads.push(left, bottom, right, bottom, right, top, left, top);
    }
    this.mem.withFloats(quads, (q) => this.m.EPDFText_RedactInQuads(this.page(docId, index).ptr, q, quads.length / 8, true, false));
  }

  /** Index for a new run so that it follows the text to its left on the same baseline. */
  private zIndexFor(pagePtr: number, x: number, y: number, s: GlyphStyle, fallback: number): number {
    const n = this.m.FPDFPage_CountObjects(pagePtr);
    let before = -1;
    let after = -1;
    let dBefore = Infinity;
    let dAfter = s.size * 40;
    this.mem.scratch(24, (b) => {
      for (let i = 0; i < n; i++) {
        const obj = this.m.FPDFPage_GetObject(pagePtr, i);
        if (this.m.FPDFPageObj_GetType(obj) !== 1 || !this.m.FPDFPageObj_GetMatrix(obj, b)) continue;
        const dx = this.mem.getF32(b + 16) - x;
        const dy = this.mem.getF32(b + 20) - y;
        if (Math.abs(dy * s.ux - dx * s.uy) > s.size * 0.3) continue; // another baseline
        const start = dx * s.ux + dy * s.uy;
        if (start > 0.01) {
          if (start < dAfter) [dAfter, after] = [start, i];
          continue;
        }
        this.m.FPDFPageObj_GetBounds(obj, b, b + 4, b + 8, b + 12);
        const [l, bo, r, t] = [0, 4, 8, 12].map((k) => this.mem.getF32(b + k));
        const end = Math.max(...[[l, bo], [r, bo], [l, t], [r, t]].map(([px, py]) => (px - x) * s.ux + (py - y) * s.uy));
        if (end > -s.size * 1.5 && -start < dBefore) [dBefore, before] = [-start, i]; // reaches (close to) our start
      }
    });
    if (before >= 0) return before + 1;
    if (after >= 0) return after;
    return Math.min(fallback, n);
  }
}
