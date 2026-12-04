/**
 * Pure text-geometry helpers shared by the engine (`page.getSelection`) and the viewer.
 *
 * Everything works on a {@link TextLayout} (PDFium's per-character boxes), so hit-testing and
 * selection rectangles line up exactly with the rendered glyphs — no DOM measurement involved.
 *
 * Offsets are *caret boundaries*: offset `i` sits before `chars[i]`; a range `[start, end)`
 * covers `chars[start..end-1]`.
 */
import type { Point, Rect, TextChar, TextLayout, TextLine } from './types';

interface PreparedLine {
  line: TextLine;
  /** Indices of characters that have a box (excludes synthesized line breaks). */
  visible: number[];
  /** Unit vector of the reading direction in page space. */
  ux: number;
  uy: number;
  /** Reading direction is mostly vertical (rotated pages / vertical text). */
  vertical: boolean;
}

interface Prepared {
  lines: PreparedLine[];
  /** line index for each char */
  lineOf: Int32Array;
}

const cache = new WeakMap<TextLayout, Prepared>();

const hasBox = (c: TextChar) => (c.rect.width > 0 || c.rect.height > 0) && c.text !== '\r' && c.text !== '\n';
const cx = (r: Rect) => r.x + r.width / 2;
const cy = (r: Rect) => r.y + r.height / 2;

function prepare(layout: TextLayout): Prepared {
  let p = cache.get(layout);
  if (p) return p;
  const lineOf = new Int32Array(layout.chars.length).fill(-1);
  const lines: PreparedLine[] = layout.lines.map((line, li) => {
    const visible: number[] = [];
    for (let i = line.start; i < line.end; i++) {
      lineOf[i] = li;
      if (hasBox(layout.chars[i])) visible.push(i);
    }
    let ux = 1;
    let uy = 0;
    if (visible.length >= 2) {
      const a = layout.chars[visible[0]].rect;
      const b = layout.chars[visible[visible.length - 1]].rect;
      const dx = cx(b) - cx(a);
      const dy = cy(b) - cy(a);
      const len = Math.hypot(dx, dy);
      if (len > 0.01) {
        ux = dx / len;
        uy = dy / len;
      }
    } else if (visible.length === 1) {
      const ang = ((layout.chars[visible[0]].angle % 360) + 360) % 360;
      const t = (ang * Math.PI) / 180;
      ux = Math.cos(t);
      uy = Math.sin(t);
    }
    return { line, visible, ux, uy, vertical: Math.abs(uy) > Math.abs(ux) };
  });
  p = { lines, lineOf };
  cache.set(layout, p);
  return p;
}

/** Distance from a point to a rect along x and y (0 when inside). */
function outside(r: Rect, p: Point): { dx: number; dy: number } {
  const dx = p.x < r.x ? r.x - p.x : p.x > r.x + r.width ? p.x - r.x - r.width : 0;
  const dy = p.y < r.y ? r.y - p.y : p.y > r.y + r.height ? p.y - r.y - r.height : 0;
  return { dx, dy };
}

function nearestLine(prep: Prepared, p: Point): PreparedLine | null {
  let best: PreparedLine | null = null;
  let bestScore = Infinity;
  for (const pl of prep.lines) {
    if (!pl.visible.length) continue;
    const { dx, dy } = outside(pl.line.rect, p);
    // distance across lines weighs more than along the line
    const score = pl.vertical ? dx * 3 + dy : dy * 3 + dx;
    if (score < bestScore) {
      bestScore = score;
      best = pl;
      if (score === 0) break;
    }
  }
  return best;
}

/**
 * Caret offset nearest to a page-space point: picks the closest line, then the boundary
 * between the two characters whose centres surround the point along the reading direction.
 * Returns `null` when the page has no text.
 */
export function hitOffset(layout: TextLayout, p: Point): number | null {
  const prep = prepare(layout);
  const pl = nearestLine(prep, p);
  if (!pl) return null;
  const { ux, uy } = pl;
  const proj = (x: number, y: number) => x * ux + y * uy;
  const pp = proj(p.x, p.y);
  const farEdge = (r: Rect) => Math.max(proj(r.x, r.y), proj(r.x + r.width, r.y), proj(r.x, r.y + r.height), proj(r.x + r.width, r.y + r.height));
  let prev = -1;
  for (const i of pl.visible) {
    const r = layout.chars[i].rect;
    if (pp < proj(cx(r), cy(r))) {
      // Between two glyphs separated by a gap (e.g. a synthesized space): stay glued to the
      // previous glyph until the pointer passes its far edge.
      if (prev >= 0 && i > prev + 1 && pp <= farEdge(layout.chars[prev].rect)) return prev + 1;
      return i;
    }
    prev = i;
  }
  return pl.visible[pl.visible.length - 1] + 1;
}

/** Index of the character whose box contains the point (± tolerance), or -1. */
export function charAt(layout: TextLayout, p: Point, tolerance = 1): number {
  const prep = prepare(layout);
  for (const pl of prep.lines) {
    const { dx, dy } = outside(pl.line.rect, p);
    if (dx > tolerance || dy > tolerance) continue;
    for (const i of pl.visible) {
      const o = outside(layout.chars[i].rect, p);
      if (o.dx <= tolerance && o.dy <= tolerance) return i;
    }
  }
  return -1;
}

/** Whether a point is over text (line box ± tolerance) — used for the I-beam cursor. */
export function isOverText(layout: TextLayout, p: Point, tolerance = 2): boolean {
  for (const pl of prepare(layout).lines) {
    if (!pl.visible.length) continue;
    const { dx, dy } = outside(pl.line.rect, p);
    if (dx <= tolerance && dy <= tolerance) return true;
  }
  return false;
}

/** Whether the line containing an offset runs up or down the page. */
export function isVertical(layout: TextLayout, offset: number): boolean {
  const { lines, lineOf } = prepare(layout);
  return !!lines[lineOf[Math.min(offset, lineOf.length - 1)]]?.vertical;
}

/** One highlight rectangle per line fragment of `[start, end)`, aligned to the line box. */
export function rangeRects(layout: TextLayout, start: number, end: number): Rect[] {
  if (end <= start) return [];
  const out: Rect[] = [];
  for (const pl of prepare(layout).lines) {
    if (pl.line.end <= start || pl.line.start >= end) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of pl.visible) {
      if (i < start || i >= end) continue;
      const r = layout.chars[i].rect;
      x0 = Math.min(x0, r.x);
      y0 = Math.min(y0, r.y);
      x1 = Math.max(x1, r.x + r.width);
      y1 = Math.max(y1, r.y + r.height);
    }
    if (x0 === Infinity) continue;
    const lr = pl.line.rect;
    // stretch across the full line height so mixed font sizes produce one even band
    if (pl.vertical) {
      x0 = Math.min(x0, lr.x);
      x1 = Math.max(x1, lr.x + lr.width);
    } else {
      y0 = Math.min(y0, lr.y);
      y1 = Math.max(y1, lr.y + lr.height);
    }
    out.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }
  return out;
}

/** Text of `[start, end)` with line breaks normalised to `\n`. */
export function rangeText(layout: TextLayout, start: number, end: number): string {
  const chars = layout.chars;
  const { lineOf } = prepare(layout);
  const stop = Math.min(chars.length, end);
  let s = '';
  for (let i = Math.max(0, start); i < stop; i++) {
    const c = chars[i];
    if (c.hyphen) {
      // "com-" + "pile" on the next line -> "compile" when the selection continues there
      let j = i + 1;
      while (j < stop && (chars[j].text === '\r' || chars[j].text === '\n')) j++;
      if (j < stop && lineOf[j] !== lineOf[i]) {
        i = j - 1;
        continue;
      }
    }
    s += c.text;
  }
  return s.replace(/\r\n?/g, '\n');
}

const WORD = /[\p{L}\p{N}\p{M}_'’-]/u;

/** `[start, end)` of the word containing character `index` (or just that char if it is not a word char). */
export function wordRange(layout: TextLayout, index: number): [number, number] {
  const chars = layout.chars;
  if (index < 0 || index >= chars.length) return [index, index];
  if (!WORD.test(chars[index].text)) return [index, index + 1];
  let s = index;
  let e = index + 1;
  while (s > 0 && WORD.test(chars[s - 1].text)) s--;
  while (e < chars.length && WORD.test(chars[e].text)) e++;
  return [s, e];
}

/** `[start, end)` of the line containing character `index` (without the trailing line break). */
export function lineRange(layout: TextLayout, index: number): [number, number] {
  const prep = prepare(layout);
  const li = prep.lineOf[Math.max(0, Math.min(prep.lineOf.length - 1, index))];
  const pl = prep.lines[li];
  if (!pl || !pl.visible.length) return [index, index];
  return [pl.visible[0], pl.visible[pl.visible.length - 1] + 1];
}
