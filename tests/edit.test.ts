import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PDF, type PDFDocument } from '../src';
import { fixture, pixel } from './helpers';

async function reopen(doc: PDFDocument) {
  const bytes = await doc.save();
  await doc.close();
  return PDF.open(bytes);
}

describe('content editing', () => {
  it('adds text that is extractable and positioned top-left', async () => {
    const doc = await PDF.create();
    const page = await doc.addPage({ width: 300, height: 200 });
    await page.addText('Hello xpdf\nSecond line', { x: 20, y: 30, fontSize: 20, color: '#ff0000' });
    const re = await reopen(doc);
    const p = re.getPage(0);
    expect((await p.getText()).replace(/\r/g, '')).toBe('Hello xpdf\nSecond line');
    const line = (await p.getTextLayout()).lines[0];
    expect(line.rect.x).toBeGreaterThan(18);
    expect(line.rect.x).toBeLessThan(24);
    expect(line.rect.y).toBeGreaterThan(25);
    expect(line.rect.y).toBeLessThan(40);
    const objs = await p.getObjects();
    expect(objs[0]).toMatchObject({ type: 'text', text: 'Hello xpdf', fontSize: 20, fillColor: '#ff0000' });
    await re.close();
  });

  it('adds upright text on rotated pages', async () => {
    const doc = await PDF.create();
    const page = await doc.addPage({ width: 300, height: 200 });
    await page.rotate(90);
    await page.addText('Rotated', { x: 20, y: 30, fontSize: 20 });
    const w = (await page.getTextLayout()).lines[0];
    expect(w.text).toBe('Rotated');
    expect(w.rect.width).toBeGreaterThan(w.rect.height); // horizontal on screen
    expect(w.rect.x).toBeCloseTo(20, -1);
    await doc.close();
  });

  it('draws shapes and images', async () => {
    const doc = await PDF.create();
    const page = await doc.addPage({ width: 200, height: 200 });
    await page.drawRect({ x: 10, y: 10, width: 50, height: 50 }, { fill: '#00ff00' });
    await page.drawEllipse({ x: 100, y: 100, width: 80, height: 80 }, { fill: 'blue', stroke: 'black', strokeWidth: 2 });
    await page.drawLine({ x: 0, y: 190 }, { x: 200, y: 190 }, { stroke: 'red', strokeWidth: 4 });
    const png = await page.toPNG({ scale: 0.1 });
    await page.addImage(png, { x: 120, y: 10, width: 60, height: 60 });
    let img = await page.render();
    expect(pixel(img, 35, 35)).toEqual([0, 255, 0, 255]);
    expect(pixel(img, 140, 140)).toEqual([0, 0, 255, 255]);
    expect(pixel(img, 100, 190).slice(0, 3)).toEqual([255, 0, 0]);
    const objs = await page.getObjects();
    expect(objs.map((o) => o.type)).toEqual(['path', 'path', 'path', 'image']);
    expect(objs[3].imageSize).toEqual({ width: 20, height: 20 });
    const extracted = await page.extractImage(3);
    expect(extracted.width).toBe(20);
    await page.moveObject(0, 0, 100);
    img = await page.render();
    expect(pixel(img, 35, 135)).toEqual([0, 255, 0, 255]);
    await page.removeObject(0);
    expect((await page.getObjects()).length).toBe(3);
    await doc.close();
  });

  it('replaces text in an existing PDF with subset fonts', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    const page = doc.getPage(0);
    const r = await page.replaceText('Specialization', 'Inference');
    expect(r.replaced).toBeGreaterThan(0);
    const text = await page.getText();
    expect(text).toContain('Inference');
    expect(text).not.toContain('Specialization');
    // characters unlikely in the subset font trigger the fallback font
    const r2 = await page.replaceText('Abstract', 'Résumé §42');
    expect(await page.getText()).toContain('Type ');
    expect(r2.replaced).toBe(1);
    expect(await page.getText()).toContain('Résumé §42');
    const re = await reopen(doc);
    expect(await re.getPage(0).getText()).toContain('Résumé §42');
    await re.close();
  });

  it('adds a watermark and paints redaction boxes', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    await doc.addWatermark('CONFIDENTIAL', { pages: [0] });
    expect(await doc.getPage(0).getText()).toContain('CONFIDENTIAL');
    const [hit] = await doc.getPage(1).search('JavaScript');
    await doc.getPage(1).redact([hit.rects[0]]);
    const img = await doc.getPage(1).render();
    const r = hit.rects[0];
    expect(pixel(img, Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2))).toEqual([0, 0, 0, 255]);
    await doc.close();
  });

  it.skipIf(!existsSync('/System/Library/Fonts/Supplemental/Arial Unicode.ttf'))('embeds a custom font for CJK text', async () => {
    const doc = await PDF.create();
    const page = await doc.addPage({ width: 300, height: 100 });
    const font = await doc.loadFont(readFileSync('/System/Library/Fonts/Supplemental/Arial Unicode.ttf'));
    await page.addText('你好，世界 — Привет', { x: 10, y: 10, fontSize: 18, font });
    const re = await reopen(doc);
    expect(await re.getPage(0).getText()).toBe('你好，世界 — Привет');
    await re.close();
  });
});

describe('attachments & outline', () => {
  it('adds, reads and removes attachments', async () => {
    const doc = await PDF.create();
    await doc.addPage();
    await doc.addAttachment('notes.txt', 'hello attachment', { description: 'notes' });
    const re = await reopen(doc);
    const list = await re.getAttachments();
    expect(list).toEqual([{ index: 0, name: 'notes.txt', size: 16, description: 'notes' }]);
    expect(new TextDecoder().decode(await re.getAttachmentData(0))).toBe('hello attachment');
    expect(await re.removeAttachment(0)).toBe(true);
    expect(await re.getAttachments()).toEqual([]);
    await re.close();
  });

  it('writes an outline', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    await doc.setOutline([
      { title: 'Intro', target: 0, children: [{ title: 'Website', target: 'https://example.com/' }] },
      { title: 'Évaluation', target: 3 },
    ]);
    const re = await reopen(doc);
    const outline = await re.getOutline();
    expect(outline.map((o) => o.title)).toEqual(['Intro', 'Évaluation']);
    expect(outline[0].target).toMatchObject({ type: 'page', pageIndex: 0 });
    expect(outline[1].target).toMatchObject({ type: 'page', pageIndex: 3 });
    expect(outline[0].children[0]).toMatchObject({ title: 'Website', target: { type: 'url', url: 'https://example.com/' } });
    await re.close();
  });
});
