import { describe, expect, it } from 'vitest';
import { PDF, type PDFPage, type Rect } from '../src';
import { fixture } from './helpers';

/** fraction of dark pixels inside rect in a scale-1 render */
async function inkIn(page: PDFPage, rect: Rect): Promise<number> {
  const img = await page.render({ scale: 2 });
  let dark = 0, total = 0;
  for (let y = Math.floor(rect.y * 2); y < (rect.y + rect.height) * 2; y++)
    for (let x = Math.floor(rect.x * 2); x < (rect.x + rect.width) * 2; x++) {
      const i = (y * img.width + x) * 4;
      total++;
      if (img.data[i] < 128) dark++;
    }
  return dark / Math.max(1, total);
}

describe('text', () => {
  it('extracts page text and layout', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    const page = doc.getPage(0);
    const text = await page.getText();
    expect(text).toContain('Trace-based Just-in-Time Type Specialization');
    const layout = await page.getTextLayout();
    expect([...layout.text].length).toBe(layout.chars.length);
    expect(layout.lines.length).toBeGreaterThan(50);
    const title = layout.lines.find((l) => l.text.startsWith('Trace-based'))!;
    expect(title).toBeTruthy();
    expect(title.words[0].text).toBe('Trace-based');
    expect(title.rect.y).toBeLessThan(120); // near the top: top-left origin
    expect(title.fontSize).toBeGreaterThan(12);
    expect(await inkIn(page, title.words[0].rect)).toBeGreaterThan(0.15);
    await doc.close();
  });

  it('maps geometry correctly on rotated and cropped pages', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    const page = doc.getPage(0);
    await page.rotate(90);
    const word = (await page.getTextLayout()).lines.find((l) => l.text.startsWith('Trace-based'))!.words[0];
    expect(word.rect.height).toBeGreaterThan(word.rect.width); // vertical now
    expect(await inkIn(page, word.rect)).toBeGreaterThan(0.15);
    await page.setRotation(0);
    await page.setBox('crop', { left: 50, bottom: 300, right: 562, top: 742 });
    expect(Math.round(page.width)).toBe(512);
    const w2 = (await page.getTextLayout()).lines.find((l) => l.text.startsWith('Trace-based'))!.words[0];
    expect(await inkIn(page, w2.rect)).toBeGreaterThan(0.15);
    const back = await page.toPdfPoint({ x: 0, y: 0 });
    expect(back.x).toBeCloseTo(50, 1);
    expect(back.y).toBeCloseTo(742, 1);
    await doc.close();
  });

  it('selects text between points and in a rect', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    const page = doc.getPage(0);
    const title = (await page.getTextLayout()).lines.find((l) => l.text.startsWith('Trace-based'))!;
    const w = title.words;
    const sel = await page.getSelection(
      { x: w[0].rect.x + 1, y: w[0].rect.y + w[0].rect.height / 2 },
      { x: w[2].rect.x + w[2].rect.width - 1, y: w[2].rect.y + w[2].rect.height / 2 },
    );
    expect(sel?.text).toBe('Trace-based Just-in-Time Type');
    expect(sel?.rects.length).toBe(1);
    const idx = await page.getCharIndexAt({ x: w[0].rect.x + 2, y: w[0].rect.y + w[0].rect.height / 2 });
    expect(idx).toBe(w[0].start);
    const inRect = await page.getTextInRect(title.rect);
    expect(inRect).toContain('Specialization');
    await doc.close();
  });

  it('searches a page and the whole document', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    const hits = await doc.getPage(0).search('trace');
    expect(hits.length).toBeGreaterThan(3);
    expect(hits[0].text.toLowerCase()).toBe('trace');
    expect(hits[0].rects.length).toBeGreaterThan(0);
    const cs = await doc.getPage(0).search('trace', { matchCase: true });
    expect(cs.length).toBeLessThan(hits.length);
    const all = await doc.search('TraceMonkey', { limit: 5 });
    expect(all.length).toBe(5);
    expect(all[0].context.after.length).toBeGreaterThan(0);
    const every = await doc.search('JavaScript');
    expect(new Set(every.map((m) => m.pageIndex)).size).toBeGreaterThan(3);
    await doc.close();
  });

  it('reads links and outline without throwing', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    const links = await doc.getPage(0).getLinks();
    expect(Array.isArray(links)).toBe(true);
    expect(Array.isArray(await doc.getOutline())).toBe(true);
    await doc.close();
  });
});
