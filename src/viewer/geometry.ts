import type { Annotation, Point, Rect } from '../core/types';

export const MARKUP_TYPES = new Set(['highlight', 'underline', 'strikeout', 'squiggly', 'redact']);
const RESIZABLE = new Set(['square', 'circle', 'freetext', 'stamp', 'ink', 'polygon', 'polyline']);

/** What direct manipulation an annotation supports. */
export function manipulation(a: Annotation): 'none' | 'move' | 'resize' | 'line' {
  if (a.flags.locked || a.flags.readOnly) return 'none';
  if (a.type === 'line' && a.line) return 'line';
  if (a.type === 'note') return 'move';
  return RESIZABLE.has(a.type) ? 'resize' : 'none';
}

export const contains = (r: Rect, p: Point, pad = 0) => p.x >= r.x - pad && p.x <= r.x + r.width + pad && p.y >= r.y - pad && p.y <= r.y + r.height + pad;

export function rectOf(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

const nearPath = (p: Point, pts: Point[], tol: number) => pts.some((b, i) => segmentDistance(p, pts[Math.max(0, i - 1)], b) <= tol);

/** Whether a point hits the visible part of an annotation: strokes and borders, not the empty inside of a frame. */
export function hitsAnnotation(a: Annotation, p: Point, tol: number): boolean {
  if (['link', 'widget', 'popup'].includes(a.type) || a.inReplyTo || a.flags.hidden || a.flags.noView) return false;
  const reach = tol + (a.borderWidth ?? 1) / 2;
  switch (a.type) {
    case 'ink':
      return !!a.inkList?.some((s) => nearPath(p, s, reach));
    case 'line':
      return a.line ? nearPath(p, [a.line.start, a.line.end], reach) : contains(a.rect, p);
    case 'polyline':
      return nearPath(p, a.vertices ?? [], reach);
    case 'polygon':
      if (!a.vertices?.length || a.fillColor) return contains(a.rect, p);
      return nearPath(p, [...a.vertices, a.vertices[0]], reach);
    case 'square':
    case 'circle': {
      if (!contains(a.rect, p, tol)) return false;
      if (a.fillColor) return true;
      const r = a.rect;
      if (a.type === 'square') return !contains(r, p, -reach - 1);
      const [rx, ry] = [r.width / 2, r.height / 2];
      const d = Math.hypot((p.x - r.x - rx) / rx, (p.y - r.y - ry) / ry);
      return Math.abs(d - 1) * Math.min(rx, ry) <= reach + 1;
    }
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
    case 'redact':
      return (a.rects ?? [a.rect]).some((r) => contains(r, p, 1));
    default:
      return contains(a.rect, p);
  }
}

/** Drop points closer than `tol` to keep ink annotations small. */
export function simplify(points: Point[], tol: number): Point[] {
  const out: Point[] = [points[0]];
  for (const p of points.slice(1)) {
    const last = out[out.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) >= tol) out.push(p);
  }
  if (out.length === 1 && points.length > 1) out.push(points[points.length - 1]);
  return out;
}

/** Turn pointer samples into a smooth stroke: averaging removes jitter, Catmull-Rom interpolation the corners. */
export function smoothStroke(points: Point[], step: number): Point[] {
  if (points.length < 3) return points;
  const avg = points.map((p, i) => {
    if (i === 0 || i === points.length - 1) return p;
    const [a, b] = [points[i - 1], points[i + 1]];
    return { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 };
  });
  const out: Point[] = [avg[0]];
  for (let i = 0; i < avg.length - 1; i++) {
    const p0 = avg[Math.max(0, i - 1)], p1 = avg[i], p2 = avg[i + 1], p3 = avg[Math.min(avg.length - 1, i + 2)];
    const n = Math.max(1, Math.min(16, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / step)));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) });
    }
  }
  return out;
}

/**
 * Smallest edit that turns `from` into `to`, widened to whole words so a word never mixes two fonts.
 * Offsets count code points. Returns null when nothing changed.
 */
export function wordDiff(from: string, to: string): { start: number; length: number; text: string } | null {
  if (from === to) return null;
  const a = [...from];
  const b = [...to];
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const word = (c: string | undefined) => c !== undefined && !/\s/.test(c);
  while (s > 0 && word(a[s - 1])) s--;
  while (e > 0 && word(a[a.length - e])) e--;
  // a pure insertion between words has nothing to replace: take the neighbouring word along
  if (a.length - e - s === 0) {
    if (s > 0) {
      while (s > 0 && !word(a[s - 1])) s--;
      while (s > 0 && word(a[s - 1])) s--;
    } else {
      while (e > 0 && !word(a[a.length - e])) e--;
      while (e > 0 && word(a[a.length - e])) e--;
    }
  }
  return { start: s, length: a.length - e - s, text: b.slice(s, b.length - e).join('') };
}
