import { beforeEach, describe, expect, it } from 'vitest';
import { PDF, PageSizes, type PDFDocument, type PDFPage } from '../src';
import { fixture, pixel, rawPdf, stream } from './helpers';

const hasInk = (img: { data: Uint8ClampedArray }) => img.data.some((v, i) => i % 4 !== 3 && v < 200);

describe('snapshot / restore', () => {
  it('undoes edits, page removal and insertion while objects stay valid', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    const [p0, p1, p2] = doc.pages;
    const snap = await doc.snapshot();
    expect(snap.byteLength).toBeGreaterThan(10_000);
    await p0.redact('Trace-based');
    await p1.delete();
    const added = await doc.addPage({ at: 0 });
    expect(doc.pageCount).toBe(14);
    await doc.restore(snap);
    expect(doc.pageCount).toBe(14);
    expect(doc.getPage(1)).toBe(p1);
    expect(p2.index).toBe(2);
    expect(await p0.getText()).toContain('Trace-based');
    expect(await p1.getText()).not.toBe('');
    expect(() => added.getText()).toThrow(/deleted/);
    await doc.close();
  });

  it('keeps encryption and loaded font ids working', async () => {
    const src = await PDF.create();
    await (await src.addPage()).addText('secret', { x: 50, y: 50 });
    const doc = await PDF.open(await src.save({ encrypt: { userPassword: 'u', ownerPassword: 'o' } }), { password: 'o' });
    const snap = await doc.snapshot();
    await doc.getPage(0).addText('more', { x: 50, y: 90 });
    await doc.restore(snap);
    expect((await doc.getText()).trim()).toBe('secret');
    await expect(PDF.open(await doc.save())).rejects.toMatchObject({ code: 'PASSWORD' });
    await doc.close();
    // encrypting on save changes the password later snapshots need
    await src.save({ encrypt: { userPassword: 'x', ownerPassword: 'y' } });
    await src.restore(await src.snapshot());
    expect((await src.getText()).trim()).toBe('secret');
    await src.close();
  });
});

describe('text layout', () => {
  let doc: PDFDocument;
  let page: PDFPage;
  beforeEach(async () => {
    doc = await PDF.create();
    page = await doc.addPage({ width: 300, height: 300 });
  });

  it('measures and wraps', async () => {
    const one = await doc.measureText('Hello', { fontSize: 10 });
    expect(one.width).toBeCloseTo(22.78, 1); // Helvetica AFM widths
    expect(one.lines).toEqual(['Hello']);
    const text = 'The quick brown fox jumps over the lazy dog';
    const m = await doc.measureText(text, { fontSize: 12, maxWidth: 100 });
    expect(m.lines.length).toBeGreaterThan(2);
    expect(m.lines.join(' ')).toBe(text);
    expect(m.width).toBeLessThanOrEqual(100);
    expect(m.height).toBeCloseTo(m.lines.length * 12 * 1.2);
    const long = await doc.measureText('Donaudampfschifffahrt', { maxWidth: 40 });
    expect(long.lines.length).toBeGreaterThan(1);
    expect(long.lines.join('')).toBe('Donaudampfschifffahrt');
    expect((await doc.measureText('a\n\nb')).lines).toEqual(['a', '', 'b']);
  });

  it('aligns wrapped text inside its box', async () => {
    await page.addText('right', { x: 50, y: 50, maxWidth: 200, align: 'right' });
    await page.addText('mid', { x: 50, y: 100, maxWidth: 200, align: 'center' });
    await page.addText('anchor', { x: 150, y: 150, align: 'center' });
    const [r, m, a] = (await page.getTextLayout()).lines.map((l) => l.rect);
    expect(r.x + r.width).toBeCloseTo(250, 0);
    expect(m.x + m.width / 2).toBeCloseTo(150, 0);
    expect(a.x + a.width / 2).toBeCloseTo(150, 0);
  });

  it('rewrites a character range', async () => {
    await page.addText('Total: 100 EUR', { x: 40, y: 40, font: 'Times-Bold', fontSize: 16, color: '#112233' });
    const { text } = await page.getTextLayout();
    const start = text.indexOf('100');
    expect(await page.replaceTextRange({ start, length: 3 }, '250')).toEqual({ replaced: 1, skipped: 0 });
    expect((await page.getText()).replace(/\s+/g, ' ').trim()).toBe('Total: 250 EUR');
    const obj = (await page.getObjects()).find((o) => o.text?.trim() === '250')!;
    expect(obj).toMatchObject({ fontName: 'Times-Bold', fillColor: '#112233' });
    await page.replaceTextRange({ start: 0, length: 5 }, '');
    expect(await page.getText()).not.toContain('Total');
  });

  it('keeps the size of text that is scaled by its matrix', async () => {
    const i = await page.addText('Scaled text here', { x: 20, y: 100, fontSize: 5 });
    const b = (await page.getObjects())[i].bounds;
    await page.updateObject(i, { bounds: { x: 20, y: 100, width: b.width * 4, height: b.height * 4 } });
    const before = (await page.getTextLayout()).lines[0];
    expect(before.fontSize).toBeCloseTo(20, 1);
    await page.replaceText('text', 'word');
    const after = (await page.getTextLayout()).lines[0];
    expect(after.text.trim()).toBe('Scaled word here');
    expect(after.fontSize).toBeCloseTo(20, 1);
    expect(after.words[1].rect.height).toBeCloseTo(before.words[1].rect.height, 0);
    expect(after.words[2].rect.x).toBeGreaterThan(after.words[1].rect.x + after.words[1].rect.width);
  });

  it('reflows rewritten lines: extraction equals a plain string replacement, nothing overlaps', async () => {
    const src = await PDF.open(fixture('tracemonkey.pdf'));
    const p = src.getPage(0);
    const norm = (s: string) => s.replace(/\s+/g, ' ');
    const before = await p.getText();
    const right = (await p.getTextLayout()).lines.find((l) => l.text.startsWith('Dynamic languages such as JavaScript are'))!.rect;
    await p.replaceText('JavaScript', 'ECMAScript');
    expect(norm(await p.getText())).toBe(norm(before).replaceAll('JavaScript', 'ECMAScript'));
    const line = (await p.getTextLayout()).lines.find((l) => l.text.startsWith('Dynamic languages such as ECMAScript are'))!;
    expect(line.rect.x + line.rect.width).toBeCloseTo(right.x + right.width, 0); // still justified
    for (let i = 1; i < line.words.length; i++) {
      const [a, b] = [line.words[i - 1].rect, line.words[i].rect];
      expect(b.x).toBeGreaterThan(a.x + a.width - 0.5);
    }
    await src.close();
  });

  it('prints headers and footers', async () => {
    await doc.addPage({ width: 300, height: 300 });
    await doc.setMetadata({ title: 'Report' });
    await doc.addHeaderFooter({ header: { left: '{title}' }, footer: { right: '{page} / {pages}' } });
    expect((await doc.pages[1].getText()).replace(/\s+/g, ' ').trim()).toBe('Report 2 / 2');
    const line = (await page.getTextLayout()).lines.find((l) => l.text.includes('1 / 2'))!;
    expect(line.rect.x + line.rect.width).toBeCloseTo(264, 0);
    await doc.addHeaderFooter({ footer: { center: 'A-{page}' }, startAt: 7, pages: [1] });
    expect(await doc.pages[1].getText()).toContain('A-7');
  });

  it('updates objects', async () => {
    const i = await page.drawRect({ x: 10, y: 20, width: 40, height: 20 }, { fill: '#ff0000' });
    await page.updateObject(i, { bounds: { x: 100, y: 200, width: 80, height: 60 }, fill: '#0000ff' });
    expect((await page.getObjects())[i]).toMatchObject({ fillColor: '#0000ff', bounds: { x: 100, y: 200, width: 80, height: 60 } });
    const img = await page.render();
    expect(pixel(img, 140, 230)).toEqual([0, 0, 255, 255]);
    expect(pixel(img, 30, 30)).toEqual([255, 255, 255, 255]);
    await page.updateObject(i, { opacity: 0.5 });
    expect(pixel(await page.render(), 140, 230)[0]).toBeGreaterThan(100);
  });

  it('crops in page space, also on rotated pages', async () => {
    await page.drawRect({ x: 100, y: 50, width: 50, height: 50 }, { fill: '#00ff00' });
    await page.rotate(90);
    // the square is now at x = 300 - 50 - 50, y = 100
    await page.crop({ x: 200, y: 100, width: 50, height: 50 });
    expect(page.size).toEqual({ width: 50, height: 50 });
    const img = await page.render();
    expect(pixel(img, 5, 5)).toEqual([0, 255, 0, 255]);
    expect(pixel(img, 45, 45)).toEqual([0, 255, 0, 255]);
  });
});

describe('creating documents from images', () => {
  it('sizes pages to the image or to paper', async () => {
    const src = await PDF.create();
    const png = await (await src.addPage({ width: 200, height: 100 })).toPNG();
    const fit = await PDF.fromImages([png, png], { dpi: 72 });
    expect(fit.pageCount).toBe(2);
    expect(fit.getPage(0).size).toEqual({ width: 200, height: 100 });
    const paper = await PDF.fromImages([png], { size: 'A4', margin: 20 });
    expect(paper.getPage(0).width).toBeCloseTo(PageSizes.A4.height, 1);
    expect((await paper.getPage(0).getObjects())[0].bounds.x).toBeCloseTo(20, 0);
    await expect(PDF.fromImages([new Uint8Array([1, 2, 3, 4])])).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    const image = await fit.getPage(0).extractImage(0);
    expect(Array.from((await PDF.encodePNG(image)).slice(1, 4))).toEqual([0x50, 0x4e, 0x47]);
  });
});

describe('download options', () => {
  it('reports progress and aborts', async () => {
    const bytes = fixture('annotation-choice-widget.pdf');
    const res = () => new Response(bytes, { headers: { 'content-length': String(bytes.length) } });
    const seen: number[] = [];
    const doc = await PDF.open(res(), {
      onProgress: ({ loaded, total }) => {
        expect(total).toBe(bytes.length);
        seen.push(loaded);
      },
    });
    expect(seen.at(-1)).toBe(bytes.length);
    await doc.close();
    await expect(PDF.open(res(), { onProgress: () => undefined, signal: AbortSignal.abort() })).rejects.toThrow(/abort/i);
  });
});

describe('inspection', () => {
  it('reads digital signatures and detects later changes', async () => {
    const build = (end: number) =>
      rawPdf([
        '<</Type/Catalog/Pages 2 0 R/AcroForm<</SigFlags 3/Fields[4 0 R]>>>>',
        '<</Type/Pages/Kids[3 0 R]/Count 1>>',
        '<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]/Annots[4 0 R]>>',
        '<</Type/Annot/Subtype/Widget/FT/Sig/T(sig)/Rect[0 0 0 0]/P 3 0 R/V 5 0 R>>',
        `<</Type/Sig/Filter/Adobe.PPKLite/SubFilter/adbe.pkcs7.detached/Contents<30820102>/Reason(Approval)/M(D:20260102030405Z)/ByteRange[0 100 200 ${String(end).padEnd(6)}]>>`,
      ]);
    const size = build(0).length;
    const doc = await PDF.open(build(size - 200));
    const [sig, ...rest] = await doc.getSignatures();
    expect(rest).toEqual([]);
    expect(sig).toMatchObject({ subFilter: 'adbe.pkcs7.detached', reason: 'Approval', time: 'D:20260102030405Z', coversDocument: true });
    expect(sig.byteRange).toEqual([[0, 100], [200, size - 200]]);
    expect(Array.from(sig.contents)).toEqual([0x30, 0x82, 0x01, 0x02]);
    const changed = await PDF.open(Uint8Array.from([...build(size - 200), 10, 10]));
    expect((await changed.getSignatures())[0].coversDocument).toBe(false);
    expect(await (await PDF.create()).getSignatures()).toEqual([]);
  });

  it('reads the structure tree of tagged pages', async () => {
    const content = '/H1 <</MCID 0>> BDC BT /F1 20 Tf 10 70 Td (Title) Tj ET EMC /P <</MCID 1>> BDC BT /F1 10 Tf 10 40 Td (Body text) Tj ET EMC';
    const doc = await PDF.open(
      rawPdf([
        '<</Type/Catalog/Pages 2 0 R/MarkInfo<</Marked true>>/StructTreeRoot 6 0 R/Lang(en)>>',
        '<</Type/Pages/Kids[3 0 R]/Count 1>>',
        '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/StructParents 0/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
        stream(content),
        '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
        '<</Type/StructTreeRoot/K 7 0 R/ParentTree<</Nums[0[8 0 R 9 0 R]]>>>>',
        '<</Type/StructElem/S/Document/P 6 0 R/K[8 0 R 9 0 R 10 0 R]>>',
        '<</Type/StructElem/S/H1/P 7 0 R/Pg 3 0 R/K 0/T(Heading)>>',
        '<</Type/StructElem/S/P/P 7 0 R/Pg 3 0 R/K 1>>',
        '<</Type/StructElem/S/Figure/P 7 0 R/Pg 3 0 R/Alt(A chart)>>',
      ]),
    );
    expect((await doc.getInfo()).isTagged).toBe(true);
    const [root] = await doc.getPage(0).getStructure();
    expect(root.type).toBe('Document');
    expect(root.children.slice(0, 2)).toEqual([
      { type: 'H1', title: 'Heading', text: 'Title', children: [] },
      { type: 'P', text: 'Body text', children: [] },
    ]);
    expect(await (await PDF.open(fixture('tracemonkey.pdf'))).getPage(0).getStructure()).toEqual([]);
  });

  it('lists named destinations', async () => {
    const doc = await PDF.open(
      rawPdf([
        '<</Type/Catalog/Pages 2 0 R/Dests<</intro[3 0 R/XYZ 0 80 0]>>>>',
        '<</Type/Pages/Kids[3 0 R]/Count 1>>',
        '<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]>>',
      ]),
    );
    expect(await doc.getNamedDestinations()).toMatchObject({ intro: { type: 'page', pageIndex: 0, y: 20 } });
  });
});

describe('forms: creating every field type', () => {
  it('round-trips values, options and constraints', async () => {
    const doc = await PDF.create();
    const page = await doc.addPage({ width: 300, height: 300 });
    const radio = await page.addFormField({
      type: 'radio',
      name: 'plan',
      value: 'pro',
      borderColor: '#888',
      buttons: [
        { value: 'free', rect: { x: 10, y: 10, width: 20, height: 20 } },
        { value: 'pro', rect: { x: 40, y: 10, width: 20, height: 20 } },
      ],
    });
    expect(radio.widgets.map((w) => w.exportValue)).toEqual(['free', 'pro']);
    await page.addFormField({ type: 'combobox', name: 'country', rect: { x: 10, y: 40, width: 100, height: 20 }, options: ['Norway', '日本'], value: 'Norway' });
    await page.addFormField({ type: 'listbox', name: 'size', rect: { x: 10, y: 70, width: 100, height: 50 }, options: ['S', 'M'], value: 'M', fontSize: 9 });
    await page.addFormField({ type: 'text', name: 'bio', rect: { x: 10, y: 130, width: 100, height: 50 }, multiline: true, maxLength: 80, required: true, fontSize: 11 });
    await page.addFormField({ type: 'checkbox', name: 'ok', rect: { x: 10, y: 190, width: 15, height: 15 }, value: true });
    await page.addFormField({ type: 'text', name: 'id', rect: { x: 10, y: 220, width: 100, height: 20 }, value: 'X-1', readOnly: true });
    await expect(page.addFormField({ type: 'checkbox', name: 'ok', rect: { x: 0, y: 0, width: 9, height: 9 } })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });

    const re = await PDF.open(await doc.save());
    const values = { plan: 'pro', country: 'Norway', size: 'M', bio: '', ok: true, id: 'X-1' };
    expect(await re.getFormValues()).toEqual(values);
    const fields = Object.fromEntries((await re.getPage(0).getFormFields()).map((f) => [f.name, f]));
    expect(fields.bio).toMatchObject({ multiline: true, maxLength: 80, required: true, fontSize: 11 });
    expect(fields.id.readOnly).toBe(true);
    expect(fields.country.options?.map((o) => o.label)).toEqual(['Norway', '日本']);
    await re.fillForm({ plan: 'free', country: '日本', size: 'S', bio: 'hi', ok: false });
    expect(await re.getFormValues()).toEqual({ ...values, plan: 'free', country: '日本', size: 'S', bio: 'hi', ok: false });
    // text fields show what was filled in, also after a second change
    const bio = async () => re.getPage(0).render({ region: { x: 12, y: 132, width: 90, height: 20 }, scale: 2 });
    const first = await bio();
    expect(hasInk(first)).toBe(true);
    await re.setFormField('bio', 'one\ntwo');
    expect((await re.getFormValues()).bio).toBe('one\ntwo');
    expect((await bio()).data).not.toEqual(first.data);
    await expect(re.setFormField('id', 'no')).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    // the combo box shows its value
    const img = await doc.getPage(0).render({ region: { x: 12, y: 42, width: 60, height: 16 }, scale: 2 });
    expect(hasInk(img)).toBe(true);
  });
});
