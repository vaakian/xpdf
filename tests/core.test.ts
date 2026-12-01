import { describe, expect, it } from 'vitest';
import { PDF, PDFError } from '../src';
import { fixture, pixel } from './helpers';

describe('core', () => {
  it('opens a document and reads page info', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    expect(doc.pageCount).toBe(14);
    const p = doc.getPage(0);
    expect(p.width).toBeCloseTo(612, 0);
    expect(p.height).toBeCloseTo(792, 0);
    expect(doc.getPage(-1).index).toBe(13);
    const info = await doc.getInfo();
    expect(info.version).toBeGreaterThan(10);
    expect(info.isEncrypted).toBe(false);
    expect(info.permissions.print).toBe(true);
    await doc.close();
    expect(() => doc.getPage(0)).toThrow(PDFError);
  });

  it('rejects garbage with a FORMAT error', async () => {
    await expect(PDF.open(new Uint8Array([1, 2, 3, 4]))).rejects.toMatchObject({ code: 'FORMAT' });
  });

  it('renders RGBA pixels at a given scale', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    const img = await doc.getPage(0).render({ scale: 0.5 });
    expect(img.width).toBe(306);
    expect(img.height).toBe(396);
    expect(img.data.length).toBe(306 * 396 * 4);
    expect(pixel(img, 0, 0)).toEqual([255, 255, 255, 255]);
    // there is dark text somewhere
    let dark = 0;
    for (let i = 0; i < img.data.length; i += 4) if (img.data[i] < 128) dark++;
    expect(dark).toBeGreaterThan(500);
    const w = await doc.getPage(0).render({ width: 100 });
    expect(w.width).toBe(100);
    const rot = await doc.getPage(0).render({ scale: 0.5, rotation: 90 });
    expect([rot.width, rot.height]).toEqual([396, 306]);
    const tile = await doc.getPage(0).render({ scale: 2, region: { x: 100, y: 100, width: 50, height: 25 } });
    expect([tile.width, tile.height]).toEqual([100, 50]);
    await doc.close();
  });

  it('honours background color in RGBA byte order', async () => {
    const doc = await PDF.create();
    await doc.addPage({ width: 100, height: 100 });
    const img = await doc.getPage(0).render({ background: '#ff8000' });
    expect(pixel(img, 50, 50)).toEqual([255, 128, 0, 255]);
    const t = await doc.getPage(0).render({ background: 'transparent' });
    expect(pixel(t, 50, 50)[3]).toBe(0);
    await doc.close();
  });

  it('encodes PNG', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    const png = await doc.getPage(0).toPNG({ scale: 0.25 });
    expect(Array.from(png.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    await doc.close();
  });

  it('round-trips metadata through save', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    await doc.setMetadata({ title: 'Hello 世界', author: 'xpdf', custom: 'yes' });
    const bytes = await doc.save();
    await doc.close();
    const re = await PDF.open(bytes);
    const meta = await re.getMetadata();
    expect(meta.title).toBe('Hello 世界');
    expect(meta.author).toBe('xpdf');
    expect(meta.custom).toBe('yes');
    expect(re.pageCount).toBe(14);
    await re.close();
  });

  it('encrypts and requires a password', async () => {
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    const bytes = await doc.save({ encrypt: { userPassword: 'user', ownerPassword: 'owner', permissions: { copy: false } } });
    await doc.close();
    await expect(PDF.open(bytes)).rejects.toMatchObject({ code: 'PASSWORD' });
    await expect(PDF.open(bytes, { password: 'nope' })).rejects.toMatchObject({ code: 'PASSWORD' });
    const re = await PDF.open(bytes, { password: 'user' });
    const info = await re.getInfo();
    expect(info.isEncrypted).toBe(true);
    expect(info.securityHandlerRevision).toBe(6); // AES-256 (PDF 2.0 / ISO 32000-2)
    expect(info.permissions.copy).toBe(false);
    expect(info.permissions.print).toBe(true);
    expect(await re.unlock('owner')).toBe(true);
    const plain = await re.save({ removeEncryption: true });
    await re.close();
    const again = await PDF.open(plain);
    expect((await again.getInfo()).isEncrypted).toBe(false);
    await again.close();
  });

  it('saves incrementally (original bytes preserved) and with a given version', async () => {
    const original = fixture('tracemonkey.pdf');
    const doc = await PDF.open(original);
    await doc.setMetadata({ title: 'incremental' });
    const inc = await doc.save({ incremental: true });
    expect(inc.length).toBeGreaterThan(original.length);
    expect(Buffer.from(inc.subarray(0, original.length)).equals(Buffer.from(original))).toBe(true);
    const v = await doc.save({ version: 17 });
    expect(new TextDecoder().decode(v.subarray(0, 8))).toBe('%PDF-1.7');
    await doc.close();
    const re = await PDF.open(inc);
    expect((await re.getMetadata()).title).toBe('incremental');
    await re.close();
  });
});

