import { describe, expect, it } from 'vitest';
import { PDF } from '../src';
import { fixture } from './helpers';

const sizes = (doc: { pages: readonly { width: number }[] }) => doc.pages.map((p) => Math.round(p.width));

describe('page structure', () => {
  it('adds, moves, deletes pages with stable page objects', async () => {
    const doc = await PDF.create();
    const a = await doc.addPage({ width: 100, height: 100 });
    const b = await doc.addPage({ width: 200, height: 100 });
    const c = await doc.addPage({ width: 300, height: 100, at: 0 });
    expect(sizes(doc)).toEqual([300, 100, 200]);
    expect([c.index, a.index, b.index]).toEqual([0, 1, 2]);
    await b.moveTo(0);
    expect(sizes(doc)).toEqual([200, 300, 100]);
    expect(b.index).toBe(0);
    await doc.deletePages(c);
    expect(sizes(doc)).toEqual([200, 100]);
    expect(() => c.render()).toThrow();
    await doc.reorderPages([1, 0]);
    expect(sizes(doc)).toEqual([100, 200]);
    const bytes = await doc.save();
    const re = await PDF.open(bytes);
    expect(sizes(re)).toEqual([100, 200]);
    await re.close();
    await doc.close();
  });

  it('rotates pages', async () => {
    const doc = await PDF.create();
    const p = await doc.addPage({ width: 200, height: 100 });
    await p.rotate(90);
    expect(p.rotation).toBe(90);
    expect([p.width, p.height]).toEqual([100, 200]);
    const img = await p.render();
    expect([img.width, img.height]).toEqual([100, 200]);
    const re = await PDF.open(await doc.save());
    expect(re.getPage(0).rotation).toBe(90);
    await re.close();
    await doc.close();
  });

  it('imports, extracts, splits, merges and n-ups', async () => {
    const src = await PDF.open(fixture('tracemonkey.pdf'));
    const n = src.pageCount;
    const part = await src.extractPages([0, 2]);
    expect(part.pageCount).toBe(2);
    const chunks = await src.split(5);
    expect(chunks.map((d) => d.pageCount).reduce((a, b) => a + b)).toBe(n);
    const merged = await PDF.merge([part, fixture('tracemonkey.pdf')]);
    expect(merged.pageCount).toBe(n + 2);
    const dup = await part.duplicatePage(0);
    expect(part.pageCount).toBe(3);
    expect(dup.index).toBe(1);
    const nup = await src.nUp({ cols: 2, rows: 1 });
    expect(nup.pageCount).toBe(Math.ceil(n / 2));
    expect(nup.getPage(0).width).toBeGreaterThan(nup.getPage(0).height);
    for (const d of [src, part, merged, nup, ...chunks]) await d.close();
  });
});
