import { markupColor, parseColor, toHex } from '../core/color';
import type { Annotation, AnnotationInput, AnnotationPatch, Rect } from '../core/types';

export type MarkupInput = Extract<AnnotationInput, { type: 'highlight' | 'underline' | 'squiggly' | 'strikeout' }>;

export interface MarkupPlan {
  /** What is left to mark. Empty when existing annotations already cover all of it. */
  rects: Rect[];
  remove: Annotation[];
  update: { a: Annotation; patch: AnnotationPatch }[];
  /** Annotations that stay and show the new mark in their place. */
  kept: Annotation[];
}

/** Rects seen along the reading direction (`at`, `size`) and across it, from line to line. */
const axes = (vertical: boolean) => {
  const [at, size, crossAt, crossSize] = vertical ? (['y', 'height', 'x', 'width'] as const) : (['x', 'width', 'y', 'height'] as const);
  const shared = (a: Rect, b: Rect, p: 'x' | 'y', s: 'width' | 'height') => Math.min(a[p] + a[s], b[p] + b[s]) - Math.max(a[p], b[p]);
  const along = (a: Rect, b: Rect) => shared(a, b, at, size) > 0.1;
  const across = (a: Rect, b: Rect) => shared(a, b, crossAt, crossSize);
  // the bands of neighbouring lines often overlap a little
  const sameLine = (a: Rect, b: Rect) => across(a, b) >= Math.min(a[crossSize], b[crossSize]) / 2;

  /** Cut `cuts` out of `rects`, line by line. Pieces shorter than `min` line heights are dropped. */
  const subtract = (rects: Rect[], cuts: Rect[], min: number): Rect[] =>
    cuts.reduce(
      (list, c) =>
        list.flatMap((r) => {
          if (!along(r, c) || !sameLine(r, c)) return [r];
          const [start, end] = [r[at], r[at] + r[size]];
          return [[start, c[at]], [c[at] + c[size], end]].filter(([s, e]) => e - s > min * r[crossSize]).map(([s, e]) => ({ ...r, [at]: s, [size]: e - s }));
        }),
      rects,
    );

  /** Make `r` end where the bands of the lines before and after it begin. */
  const fit = (r: Rect, others: Rect[]): Rect =>
    others.reduce((b, o) => {
      const d = across(b, o);
      if (d <= 0 || !along(b, o) || sameLine(b, o)) return b;
      return { ...b, [crossAt]: o[crossAt] < b[crossAt] ? b[crossAt] + d : b[crossAt], [crossSize]: b[crossSize] - d };
    }, r);

  return { subtract, fit };
};

/**
 * How to mark up text that may already be marked: the new mark takes the place of what it covers, as if one had
 * erased first. Annotations with comments and those made by other software are never deleted, they change colour.
 */
export function planMarkup(input: MarkupInput, all: Annotation[], vertical: boolean): MarkupPlan {
  const { subtract, fit } = axes(vertical);
  const color = toHex(parseColor(input.color ?? markupColor(input.type)));
  const opacity = input.opacity ?? 1;
  const plan: MarkupPlan = { rects: input.rects, remove: [], update: [], kept: [] };
  const around: Rect[] = [];
  for (const a of all) {
    const { flags } = a;
    if (a.type !== input.type || !a.rects || a.inReplyTo || flags.hidden || flags.noView || flags.locked || flags.readOnly) continue;
    // a leftover as narrow as a space is not worth keeping
    const rest = subtract(a.rects, input.rects, 0.3);
    if (rest.length === a.rects.length && rest.every((r, i) => r === a.rects![i])) {
      around.push(...a.rects);
      continue;
    }
    const same = a.color === color && Math.abs(a.opacity - opacity) < 0.01;
    const precious = !!a.contents || a.id.startsWith('#') || all.some((r) => r.inReplyTo === a.id);
    if (rest.length ? same && input.contents === undefined : precious) {
      if (!same) plan.update.push({ a, patch: { color, opacity } });
      plan.kept.push(a);
      plan.rects = subtract(plan.rects, a.rects, 0.05);
      around.push(...a.rects);
    } else if (rest.length) {
      plan.update.push({ a, patch: { rects: rest } });
      around.push(...rest);
    } else plan.remove.push(a);
  }
  // lines are drawn relative to the band of the text, only highlights fill it
  if (input.type === 'highlight') plan.rects = plan.rects.map((r) => fit(r, around));
  return plan;
}
