import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PDF, type PDFDocument } from '../src';
import { fixture, pixel } from './helpers';

async function reopen(doc: PDFDocument) {
  const bytes = await doc.save();
  await doc.close();
  return PDF.open(bytes);
}

describe('annotations', () => {
  it('creates every common type and round-trips through save', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    const page = doc.getPage(0);
    const [hl] = await page.highlight('Trace-based', { color: '#00ff00', contents: 'title', author: 'tester' });
    expect(hl.type).toBe('highlight');
    expect(hl.rects?.length).toBe(1);
    await page.underline('Abstract');
    await page.addNote({ x: 500, y: 50 }, 'Nice paper', { author: 'me' });
    await page.addFreeText({ x: 50, y: 20, width: 200, height: 30 }, 'Hello free text', { fontSize: 14, fontColor: 'red' });
    await page.addInk([[{ x: 10, y: 10 }, { x: 50, y: 60 }, { x: 90, y: 10 }]], { color: 'blue', width: 3 });
    await page.addShape('square', { x: 400, y: 400, width: 100, height: 50 }, { color: 'red', fillColor: 'yellow' });
    await page.addShape('circle', { x: 400, y: 500, width: 60, height: 60 });
    await page.addLine({ x: 100, y: 700 }, { x: 300, y: 720 }, { arrow: true });
    await page.addStamp({ x: 300, y: 300, width: 150, height: 50 }, 'Approved');
    await page.addLink({ x: 0, y: 0, width: 50, height: 20 }, 'https://example.com/');
    await page.addLink({ x: 60, y: 0, width: 50, height: 20 }, { pageIndex: 2 });
    await page.addAnnotation({ type: 'polygon', vertices: [{ x: 200, y: 600 }, { x: 260, y: 600 }, { x: 230, y: 650 }], color: 'purple' });

    const re = await reopen(doc);
    const anns = await re.getPage(0).getAnnotations();
    const byType = (t: string) => anns.filter((a) => a.type === t);
    expect(byType('highlight').length).toBeGreaterThan(0);
    const h = byType('highlight').find((a) => a.id === hl.id)!;
    expect(h.id).toBe(hl.id);
    expect(h.color).toBe('#00ff00');
    expect(h.contents).toBe('title');
    expect(h.author).toBe('tester');
    expect(h.rects![0].x).toBeCloseTo(hl.rects![0].x, 1);
    expect(byType('underline').length).toBeGreaterThan(0);
    expect(byType('note')[0].contents).toBe('Nice paper');
    expect(byType('note')[0].icon).toBe('Comment');
    const ft = byType('freetext')[0];
    expect(ft.contents).toBe('Hello free text');
    expect(ft.fontSize).toBe(14);
    expect(ft.fontColor).toBe('#ff0000');
    const ink = byType('ink')[0];
    expect(ink.inkList![0]).toHaveLength(3);
    expect(ink.inkList![0][1].x).toBeCloseTo(50, 1);
    expect(ink.inkList![0][1].y).toBeCloseTo(60, 1);
    expect(byType('square')[0].fillColor).toBe('#ffff00');
    expect(byType('circle')).toHaveLength(1);
    expect(byType('line')[0].line!.end.x).toBeCloseTo(300, 1);
    expect(byType('stamp')[0].icon).toBe('Approved');
    const links = byType('link');
    expect(links.map((l) => l.target)).toEqual(
      expect.arrayContaining([{ type: 'url', url: 'https://example.com/' }, expect.objectContaining({ type: 'page', pageIndex: 2 })]),
    );
    expect(byType('polygon')[0].vertices).toHaveLength(3);
    const pageLinks = await re.getPage(0).getLinks();
    expect(pageLinks.some((l) => l.target.type === 'url')).toBe(true);
    await re.close();
  });

  it('renders annotation appearances', async () => {
    const doc = await PDF.create();
    const page = await doc.addPage({ width: 200, height: 200 });
    await page.addShape('square', { x: 50, y: 50, width: 100, height: 100 }, { color: '#ff0000', fillColor: '#0000ff', width: 4 });
    const img = await page.render();
    expect(pixel(img, 100, 100)).toEqual([0, 0, 255, 255]);
    const noAnn = await page.render({ annotations: false });
    expect(pixel(noAnn, 100, 100)).toEqual([255, 255, 255, 255]);
    await doc.close();
  });

  it('updates and removes annotations', async () => {
    const doc = await PDF.create();
    const page = await doc.addPage({ width: 300, height: 300 });
    const a = await page.addShape('square', { x: 10, y: 10, width: 50, height: 50 });
    const u = await page.updateAnnotation(a.id, { color: '#123456', contents: 'changed', rect: { x: 100, y: 100, width: 80, height: 40 }, opacity: 0.5 });
    expect(u.color).toBe('#123456');
    expect(u.contents).toBe('changed');
    expect(u.rect.x).toBeCloseTo(100, 0);
    expect(u.opacity).toBeCloseTo(0.5, 1);
    const ink = await page.addInk([[{ x: 1, y: 1 }, { x: 2, y: 2 }]]);
    const ink2 = await page.updateAnnotation(ink.id, { inkList: [[{ x: 5, y: 5 }, { x: 6, y: 6 }, { x: 7, y: 7 }]] });
    expect(ink2.id).toBe(ink.id);
    expect(ink2.inkList![0]).toHaveLength(3);
    expect(await page.removeAnnotation(a.id)).toBe(true);
    expect((await page.getAnnotations()).map((x) => x.id)).toEqual([ink.id]);
    const re = await reopen(doc);
    expect(await re.getPage(0).getAnnotations()).toHaveLength(1);
    await re.close();
  });

  it('flattens annotations into content', async () => {
    const doc = await PDF.create();
    const page = await doc.addPage({ width: 200, height: 200 });
    await page.addShape('square', { x: 50, y: 50, width: 100, height: 100 }, { fillColor: '#0000ff' });
    await doc.flatten();
    expect(await page.getAnnotations()).toHaveLength(0);
    const img = await page.render({ annotations: false });
    expect(pixel(img, 100, 100)).toEqual([0, 0, 255, 255]);
    await doc.close();
  });
});

describe('redaction', () => {
  /** Everything in the file that can be read, unpacked. */
  const contents = (pdf: Uint8Array) =>
    [...Buffer.from(pdf).toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)]
      .map(([, s]) => {
        try {
          return inflateSync(Buffer.from(s, 'latin1')).toString('latin1');
        } catch {
          return s;
        }
      })
      .join('\n');

  it('leaves no trace of redacted text in the file', async () => {
    const doc = await PDF.create();
    const page = await doc.addPage({ width: 300, height: 200 });
    await page.addText('SECRET', { x: 10, y: 10 });
    await page.addText('public', { x: 10, y: 90 });
    const secret = /SECRET|534543524554/i;
    expect(contents(await doc.save())).toMatch(secret);
    await page.redact([{ x: 0, y: 0, width: 300, height: 50 }]);
    expect(contents(await doc.save())).not.toMatch(secret);
    expect(await (await PDF.open(await doc.save())).getPage(0).getText()).toContain('public');
  });

  it('does not keep replaced page contents', async () => {
    const doc = await PDF.create();
    const page = await doc.addPage({ width: 300, height: 200 });
    for (let i = 0; i < 10; i++) await page.drawLine({ x: 0, y: i }, { x: 99, y: i });
    expect(contents(await doc.save()).split('\n').filter((l) => / l/.test(l) && / m/.test(l)).length).toBeLessThanOrEqual(10);
    const locked = await PDF.open(await doc.save({ encrypt: { userPassword: 'a', ownerPassword: 'b' } }), { password: 'a' });
    expect(locked.pageCount).toBe(1);
  });

  it('permanently removes text', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    const page = doc.getPage(0);
    expect(await page.getText()).toContain('Abstract');
    expect(await page.redact('Abstract')).toBeGreaterThan(0);
    expect(await page.getText()).not.toContain('Abstract');
    const re = await reopen(doc);
    expect(await re.getPage(0).getText()).not.toContain('Abstract');
    expect(await re.getPage(0).getText()).toContain('Trace-based');
    await re.close();
  });

  it('marks then applies redactions', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    const page = doc.getPage(0);
    const marks = await page.markForRedaction('Introduction');
    expect(marks[0].type).toBe('redact');
    expect(await page.getText()).toContain('Introduction');
    expect(await page.applyRedactions()).toBe(true);
    expect(await page.getText()).not.toContain('Introduction');
    expect((await page.getAnnotations()).filter((a) => a.type === 'redact')).toHaveLength(0);
    await doc.close();
  });
});

describe('forms', () => {
  it('creates, fills and reads back fields', async () => {
    const doc = await PDF.create();
    const page = await doc.addPage({ width: 400, height: 300 });
    await page.addFormField({ type: 'text', name: 'name', rect: { x: 20, y: 20, width: 200, height: 24 }, value: 'initial' });
    await page.addFormField({ type: 'checkbox', name: 'agree', rect: { x: 20, y: 60, width: 16, height: 16 } });
    let fields = await doc.getFormFields();
    expect(fields.map((f) => [f.name, f.type])).toEqual([
      ['name', 'text'],
      ['agree', 'checkbox'],
    ]);
    expect(fields[0].value).toBe('initial');
    expect(fields[1].checked).toBe(false);
    await doc.fillForm({ name: 'Ada Lovelace', agree: true });
    fields = await doc.getFormFields();
    expect(fields[0].value).toBe('Ada Lovelace');
    expect(fields[1].checked).toBe(true);
    const re = await reopen(doc);
    const f2 = await re.getFormFields();
    expect(f2[0].value).toBe('Ada Lovelace');
    expect(f2[1].checked).toBe(true);
    expect((await re.getInfo()).formType).toBe('acroform');
    await re.close();
  });
});

describe('third-party AcroForms (pdf.js corpus)', () => {
  const P = 'formulier1[0].#subform[0].';
  it('fills combo and list boxes', async () => {
    const doc = await PDF.open(fixture('annotation-choice-widget.pdf'));
    const before = await doc.getFormFields();
    expect(before.map((f) => f.type)).toEqual(['combobox', 'combobox', 'listbox', 'listbox', 'listbox']);
    expect(before[0].options!.find((o) => o.selected)!.label).toBe('Dolor');
    await doc.fillForm({ [P + 'Vervolgkeuzelijst1[0]']: 'Amet', [P + 'Keuzelijst1[0]']: 'Elit' });
    const re = await reopen(doc);
    const f = await re.getFormFields();
    expect(f[0].value).toBe('Amet');
    expect(f[2].value).toBe('Elit');
    await expect(re.setFormField(P + 'Vervolgkeuzelijst1[0]', 'Nope')).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await re.close();
  });

  it('toggles checkboxes and selects radio buttons', async () => {
    const doc = await PDF.open(fixture('annotation-button-widget.pdf'));
    const radios = (await doc.getFormFields()).filter((f) => f.type === 'radio');
    expect(radios[1].widgets.map((w) => w.exportValue)).toEqual(['1', '2']);
    await doc.fillForm({ [P + 'Selectievakje1[0]']: true, [P + 'Selectievakje3[0]']: false, [radios[1].name]: '1' });
    await expect(doc.setFormField(radios[2].name, '1')).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' }); // read-only
    const re = await reopen(doc);
    const f = await re.getFormFields();
    const by = (n: string) => f.find((x) => x.name === P + n)!;
    expect(by('Selectievakje1[0]').checked).toBe(true);
    expect(by('Selectievakje3[0]').checked).toBe(false);
    expect(by('LijstKeuzerondje[1]').value).toBe('1');
    await re.close();
  });
});
