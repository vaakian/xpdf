import { describe, expect, it } from 'vitest';
import { PDF, charAt, hitOffset, isOverText, lineRange, rangeRects, rangeText, wordRange, type TextLayout } from '../src';
import { fixture } from './helpers';

async function layoutOf(rotate = 0): Promise<TextLayout> {
  const doc = await PDF.open(fixture('tracemonkey.pdf'));
  if (rotate) await doc.getPage(0).rotate(rotate);
  const l = await doc.getPage(0).getTextLayout();
  await doc.close();
  return l;
}

const title = (l: TextLayout) => l.lines.find((x) => x.text.startsWith('Trace-based'))!;
const mid = (r: { x: number; y: number; width: number; height: number }) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

describe('text geometry (glyph-accurate selection)', () => {
  it('maps points to caret offsets between glyphs', async () => {
    const l = await layoutOf();
    const w = title(l).words[0]; // "Trace-based"
    const first = l.chars[w.start].rect;
    // left half of the first glyph -> before it; right half -> after it
    expect(hitOffset(l, { x: first.x + first.width * 0.25, y: mid(first).y })).toBe(w.start);
    expect(hitOffset(l, { x: first.x + first.width * 0.75, y: mid(first).y })).toBe(w.start + 1);
    // far left of the line snaps to its start, far right to its end
    expect(hitOffset(l, { x: 0, y: mid(first).y })).toBe(title(l).start);
    const last = title(l).words.at(-1)!;
    expect(hitOffset(l, { x: 611, y: mid(first).y })).toBe(last.end);
  });

  it('selects exactly the dragged glyphs with one band per line', async () => {
    const l = await layoutOf();
    const t = title(l);
    const [w0, , w2] = t.words;
    const a = hitOffset(l, { x: l.chars[w0.start].rect.x + 0.5, y: mid(w0.rect).y })!;
    const b = hitOffset(l, { x: w2.rect.x + w2.rect.width - 0.5, y: mid(w2.rect).y })!;
    expect(rangeText(l, a, b)).toBe('Trace-based Just-in-Time Type');
    const rects = rangeRects(l, a, b);
    expect(rects).toHaveLength(1);
    // the band hugs the glyphs horizontally and spans the line vertically
    expect(rects[0].x).toBeCloseTo(w0.rect.x, 1);
    expect(rects[0].x + rects[0].width).toBeCloseTo(w2.rect.x + w2.rect.width, 1);
    expect(rects[0].y).toBeCloseTo(t.rect.y, 1);
    expect(rects[0].height).toBeCloseTo(t.rect.height, 1);
  });

  it('spans multiple lines in reading order', async () => {
    const l = await layoutOf();
    const i = l.lines.findIndex((x) => x.text.startsWith('Trace-based'));
    const s = l.lines[i].start;
    const e = l.lines[i + 1].end;
    expect(rangeRects(l, s, e)).toHaveLength(2);
    expect(rangeText(l, s, e)).toMatch(/^Trace-based .*Dynamic\nLanguages/);
  });

  it('expands words and lines, and detects text under the cursor', async () => {
    const l = await layoutOf();
    const w = title(l).words[1]; // Just-in-Time
    expect(rangeText(l, ...wordRange(l, w.start + 2))).toBe('Just-in-Time');
    expect(rangeText(l, ...lineRange(l, w.start))).toBe(title(l).text.trim());
    expect(charAt(l, mid(l.chars[w.start].rect))).toBe(w.start);
    expect(isOverText(l, mid(w.rect))).toBe(true);
    expect(isOverText(l, { x: 5, y: 5 })).toBe(false);
  });

  it('works on rotated pages (vertical reading direction)', async () => {
    const l = await layoutOf(90);
    const t = title(l);
    const [w0] = t.words;
    expect(w0.rect.height).toBeGreaterThan(w0.rect.width);
    const c0 = l.chars[w0.start].rect;
    const cEnd = l.chars[w0.end - 1].rect;
    const a = hitOffset(l, { x: mid(c0).x, y: c0.y + c0.height * 0.2 })!;
    const b = hitOffset(l, { x: mid(cEnd).x, y: cEnd.y + cEnd.height * 0.8 })!;
    expect(rangeText(l, Math.min(a, b), Math.max(a, b))).toBe('Trace-based');
  });

  it('joins words hyphenated across line breaks when copying', async () => {
    const l = await layoutOf();
    const i = l.lines.findIndex((x) => x.text.startsWith('Dynamic languages'));
    const text = rangeText(l, l.lines[i].start, l.lines[i + 1].end);
    expect(text).toContain('more difficult to compile than');
    expect(l.chars.some((c) => c.hyphen && c.text === '-')).toBe(true);
    expect(rangeText(l, l.lines[i].start, l.lines[i].end)).toMatch(/com-$/); // hyphen kept at a selection edge
  });
});
