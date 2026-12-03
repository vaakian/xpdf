import { afterAll, describe, expect, it } from 'vitest';
import { PDF } from '../src';
import { TrueTypeFont } from '../src/core/truetype';
import { blockFont, pixel, rawPdf, stream } from './helpers';

const CHARS = ' abc中文字体你好';
const ink = (img: { data: Uint8ClampedArray }) => img.data.filter((v, i) => i % 4 === 0 && v < 100).length;

describe('TrueType subsets', () => {
  it('keeps only what is used', () => {
    const font = new TrueTypeFont(blockFont(CHARS));
    expect(font.has('中文 a')).toBe(true);
    expect(font.has('中x')).toBe(false);
    expect(font.width('中 a', 20)).toBe(60);
    const { data, gids } = font.subset('好a好', 'ABCDEF');
    expect([...gids]).toEqual([[0x61, 1], [0x597d, 2]]);
    const small = new TrueTypeFont(data);
    expect(small.has('a好')).toBe(true);
    expect(small.has('b')).toBe(false);
    expect(small.width('好', 10)).toBe(10);
  });

  it('reads fonts from Node buffers without touching them', () => {
    const plain = blockFont(CHARS);
    const pooled = Buffer.concat([Buffer.alloc(8), plain]).subarray(8);
    expect(new TrueTypeFont(pooled).subset('a好', 'ABCDEF').data).toEqual(new TrueTypeFont(plain).subset('a好', 'ABCDEF').data);
    expect(new Uint8Array(pooled)).toEqual(new Uint8Array(plain));
  });
});

describe('fallback fonts', () => {
  afterAll(() => PDF.init());

  /** Text in a font that is not embedded. */
  const missing = (font: string) =>
    rawPdf([
      '<</Type/Catalog/Pages 2 0 R>>',
      '<</Type/Pages/Kids[3 0 R]/Count 1>>',
      '<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 40]/Resources<</Font<</F 5 0 R>>>>/Contents 4 0 R>>',
      stream('BT /F 20 Tf 10 10 Td <4e2d6587> Tj ET'),
      `<</Type/Font/Subtype/Type0/BaseFont/${font}/Encoding/UniGB-UCS2-H/DescendantFonts[6 0 R]>>`,
      `<</Type/Font/Subtype/CIDFontType2/BaseFont/${font}/CIDSystemInfo<</Registry(Adobe)/Ordering(GB1)/Supplement 2>>/DW 1000/FontDescriptor 7 0 R>>`,
      `<</Type/FontDescriptor/FontName/${font}/Flags 6/FontBBox[0 -200 1000 900]/ItalicAngle 0/Ascent 880/Descent -120/CapHeight 700/StemV 80>>`,
    ]);

  it('draws text whose font is not in the file', async () => {
    await PDF.init();
    const before = await PDF.open(missing('SimSun'));
    expect(ink(await before.getPage(0).render())).toBe(0);
    await PDF.addFallbackFont(blockFont(CHARS), { scripts: ['chinese-simplified'] });
    const doc = await PDF.open(missing('KaiTi'));
    expect(await doc.getPage(0).getText()).toBe('中文');
    expect(pixel(await doc.getPage(0).render(), 20, 22)).toEqual([0, 0, 0, 255]);
  });

  it('writes text the standard fonts lack, embedding only the glyphs used', async () => {
    await PDF.init();
    await PDF.addFallbackFont(blockFont(CHARS));
    const doc = await PDF.create();
    const page = await doc.addPage({ width: 200, height: 200 });
    await page.addText('你好 abc', { x: 10, y: 10, fontSize: 20 });
    const box = await page.addFreeText({ x: 10, y: 60, width: 100, height: 40 }, 'abc', { fontSize: 20 });
    await page.updateAnnotation(box.id, { text: '中文' });
    await page.addFormField({ type: 'text', name: 'f', rect: { x: 10, y: 120, width: 100, height: 24 }, fontSize: 16 });
    await doc.setFormField('f', '文字');
    expect((await doc.measureText('你好', { fontSize: 20 })).width).toBe(40);

    const re = await PDF.open(await doc.save());
    const p = re.getPage(0);
    expect(await p.getText()).toContain('你好 abc');
    const img = await p.render();
    for (const [x, y] of [[20, 18], [40, 18], [24, 72], [44, 72], [20, 132]]) expect(pixel(img, x, y)).toEqual([0, 0, 0, 255]);
  });
});
