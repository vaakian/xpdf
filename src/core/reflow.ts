/** A piece of a text line, measured along the reading direction. */
export interface LineItem {
  /** Current position of the piece. */
  start: number;
  /** Space it takes up now. */
  width: number;
  /** Space it needs (differs from `width` for rewritten text). */
  newWidth: number;
}

/** Word spaces are never tightened below this fraction of their size. */
const MIN_GAP = 0.82;

/**
 * Re-space a line after some of its pieces changed width. The first piece keeps its position.
 *
 * Small changes are absorbed by the word spaces so the line keeps its length (justified text stays justified);
 * a much shorter line closes up; a longer one first grows into `room` (free space after the line), then
 * tightens its spaces, and only then condenses the glyphs.
 */
export function reflowLine(items: LineItem[], room: number): { starts: number[]; scale: number } {
  if (!items.length) return { starts: [], scale: 1 };
  const last = items[items.length - 1];
  const avail = last.start + last.width - items[0].start;
  const content = items.reduce((s, i) => s + i.newWidth, 0);
  // deleted pieces take the space after them along
  const gaps = items.slice(1).map((it, i) => (items[i].newWidth === 0 ? 0 : Math.max(0, it.start - items[i].start - items[i].width)));
  const gapSum = gaps.reduce((s, g) => s + g, 0);
  const max = avail + Math.max(0, room);

  let gapScale = 1;
  let scale = 1;
  const fit = gapSum > 0 ? (avail - content) / gapSum : 0;
  if (gapSum > 0 && fit >= MIN_GAP && fit <= 1.45) gapScale = fit;
  else if (content + gapSum > max) {
    gapScale = gapSum > 0 ? Math.max(MIN_GAP, (max - content) / gapSum) : 1;
    const total = content + gapSum * gapScale;
    if (total > max && total > 0) {
      scale = max / total;
      gapScale *= scale;
    }
  }
  const starts: number[] = [];
  let x = items[0].start;
  items.forEach((it, i) => {
    starts.push(x);
    x += it.newWidth * scale + (gaps[i] ?? 0) * gapScale;
  });
  return { starts, scale };
}
