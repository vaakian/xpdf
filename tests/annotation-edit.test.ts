import { beforeEach, describe, expect, it } from 'vitest';
import { PDF, type PDFDocument, type PDFPage } from '../src';
import { pixel } from './helpers';

const dark = (img: { width: number; height: number; data: Uint8ClampedArray }) => {
  // bounding box of non-white, non-transparent pixels
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      if (img.data[i + 3] > 20 && Math.min(img.data[i], img.data[i + 1], img.data[i + 2]) < 200) {
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      }
    }
  return { x0, y0, x1, y1 };
};

describe('annotation geometry, artwork and threads', () => {
  let doc: PDFDocument;
  let page: PDFPage;
  beforeEach(async () => {
    doc = await PDF.create();
    page = await doc.addPage({ width: 200, height: 200 });
  });

  it('moves and scales point-based shapes through rect', async () => {
    const ink = await page.addInk([[{ x: 20, y: 20 }, { x: 60, y: 40 }]], { width: 2, color: '#000000' });
    const r = ink.rect;
    const moved = await page.updateAnnotation(ink.id, { rect: { x: r.x + 50, y: r.y + 30, width: r.width * 2, height: r.height * 2 } });
    expect(moved.id).toBe(ink.id);
    expect(moved.inkList![0][0].x).toBeCloseTo(r.x + 50 + (20 - r.x) * 2, 1);
    const box = dark(await page.render());
    expect(box.x0).toBeGreaterThan(70);
    expect(box.x1).toBeLessThan(r.x + 50 + r.width * 2 + 1);

    const line = await page.addLine({ x: 10, y: 100 }, { x: 50, y: 100 }, { arrow: true });
    expect(line.lineEndings).toEqual(['None', 'OpenArrow']);
    const l2 = await page.updateAnnotation(line.id, { rect: { ...line.rect, x: line.rect.x + 20 } });
    expect(l2.line!.start.x).toBeCloseTo(30, 1);
    const l3 = await page.updateAnnotation(line.id, { line: { start: { x: 5, y: 150 }, end: { x: 90, y: 180 } } });
    expect(l3.line).toEqual({ start: { x: 5, y: 150 }, end: { x: 90, y: 180 } });

    const poly = await page.addAnnotation({ type: 'polygon', vertices: [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 20, y: 30 }] });
    const p2 = await page.updateAnnotation(poly.id, { vertices: [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 20, y: 30 }, { x: 5, y: 20 }] });
    expect(p2.vertices).toHaveLength(4);
  });

  it('scales image stamps with their rect', async () => {
    const art = await PDF.create();
    const png = await (await art.addPage({ width: 10, height: 10 })).toPNG({ background: '#ff0000' });
    const s = await page.addStamp({ x: 10, y: 10, width: 20, height: 20 }, png);
    await page.updateAnnotation(s.id, { rect: { x: 100, y: 100, width: 60, height: 40 } });
    const img = await page.render();
    expect(pixel(img, 20, 20)).toEqual([255, 255, 255, 255]);
    expect(pixel(img, 105, 105)).toEqual([255, 0, 0, 255]);
    expect(pixel(img, 155, 135)).toEqual([255, 0, 0, 255]);
  });

  it('uses PDF artwork for stamps and exports artwork', async () => {
    const art = await PDF.create();
    await (await art.addPage({ width: 50, height: 50 })).drawEllipse({ x: 0, y: 0, width: 50, height: 50 }, { fill: '#0000ff' });
    const s = await page.addStamp({ x: 50, y: 50, width: 100, height: 100 }, await art.save());
    const img = await page.render();
    expect(pixel(img, 100, 100)).toEqual([0, 0, 255, 255]);
    expect(pixel(img, 54, 54)).toEqual([255, 255, 255, 255]);
    const pdf = await PDF.open((await page.getAnnotationAppearance(s.id))!);
    expect(pixel(await pdf.getPage(0).render({ width: 50 }), 25, 25)).toEqual([0, 0, 255, 255]);
  });

  it('renders single annotations and hides them from the page', async () => {
    const a = await page.addShape('square', { x: 40, y: 60, width: 50, height: 30 }, { color: '#ff0000', fillColor: '#00ff00', width: 2 });
    const img = await page.renderAnnotation(a.id, { scale: 2 });
    expect(img.rect).toEqual(a.rect);
    expect([img.width, img.height]).toEqual([100, 60]);
    expect(pixel(img, 50, 30)).toEqual([0, 255, 0, 255]);
    const hidden = await page.render({ hideAnnotations: [a.id] });
    expect(pixel(hidden, 65, 75)).toEqual([255, 255, 255, 255]);
    expect(pixel(await page.render(), 65, 75)).toEqual([0, 255, 0, 255]);
    expect((await page.getAnnotation(a.id)).flags.hidden).toBeUndefined();
  });

  it('threads replies without drawing them', async () => {
    const note = await page.addNote({ x: 20, y: 20 }, 'Is this right?', { author: 'Ada' });
    const before = await page.render();
    const reply = await page.reply(note, 'Yes', { author: 'Grace' });
    expect(reply).toMatchObject({ inReplyTo: note.id, contents: 'Yes', author: 'Grace' });
    expect((await page.render()).data).toEqual(before.data);
    const re = await PDF.open(await doc.save());
    expect((await re.getAnnotations()).find((a) => a.contents === 'Yes')?.inReplyTo).toBe(note.id);
    await page.updateAnnotation(reply.id, { contents: 'No' });
    expect((await page.render()).data).toEqual(before.data);
    await expect(page.reply('nope', 'x')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('exports and imports annotations as JSON', async () => {
    const art = await PDF.create();
    const png = await (await art.addPage({ width: 10, height: 10 })).toPNG({ background: '#ff0000' });
    const hl = await page.addAnnotation({ type: 'highlight', rects: [{ x: 10, y: 10, width: 50, height: 12 }], color: '#ffee00', contents: 'hi' });
    await page.reply(hl, 'a reply');
    await page.addFreeText({ x: 10, y: 40, width: 100, height: 20 }, 'Text', { fontSize: 14, fontColor: '#0000ff' });
    await page.addLine({ x: 10, y: 80 }, { x: 60, y: 90 }, { arrow: true, color: '#008800' });
    await page.addShape('circle', { x: 100, y: 100, width: 40, height: 40 }, { color: '#ff00ff', fillColor: '#ffff00', width: 3 });
    await page.addInk([[{ x: 5, y: 150 }, { x: 20, y: 160 }, { x: 40, y: 150 }]], { color: '#123456' });
    await page.addStamp({ x: 150, y: 10, width: 30, height: 30 }, png);
    await page.addStamp({ x: 100, y: 160, width: 80, height: 30 }, 'Approved');
    const json = JSON.stringify(await doc.exportAnnotations());

    const other = await PDF.create();
    await other.addPage({ width: 200, height: 200 });
    const back = await other.importAnnotations(JSON.parse(json));
    expect(back).toHaveLength(8);
    const a = await page.render({ scale: 2 });
    const b = await other.getPage(0).render({ scale: 2 });
    const diff = a.data.reduce((n, v, i) => n + (Math.abs(v - b.data[i]) > 40 ? 1 : 0), 0);
    expect(diff / a.data.length).toBeLessThan(0.001);
    await other.importAnnotations(JSON.parse(json)); // same ids: replaced, not duplicated
    expect(await other.getAnnotations()).toHaveLength(8);
  });
});
