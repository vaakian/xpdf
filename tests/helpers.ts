import { assemble } from '../src/core/truetype';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));
export const pixel = (img: { width: number; data: Uint8ClampedArray }, x: number, y: number) => {
  const i = (y * img.width + x) * 4;
  return Array.from(img.data.slice(i, i + 4));
};

/** Assemble a PDF from raw object bodies (object n = bodies[n - 1]; object 1 is the catalog). */
export function rawPdf(bodies: string[]): Uint8Array {
  let s = '%PDF-1.7\n';
  const offsets = bodies.map((b, i) => {
    const at = s.length;
    s += `${i + 1} 0 obj\n${b}\nendobj\n`;
    return at;
  });
  const xref = s.length;
  s += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  s += `trailer\n<</Root 1 0 R/Size ${bodies.length + 1}>>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
export const stream = (text: string) => `<</Length ${text.length}>>stream\n${text}\nendstream`;

/** A TrueType font that draws every given character as a solid block, 1 em wide. */
export function blockFont(chars: string): Uint8Array {
  const n = [...chars].length;
  const t = (words: number[]) => {
    const b = new Uint8Array(words.length * 2);
    words.forEach((w, i) => new DataView(b.buffer).setUint16(i * 2, w & 0xffff));
    return b;
  };
  const glyph = [1, 100, 0, 900, 800, 3, 0, 0x0101, 0x0101, 100, 800, 0, -800, 0, 0, 800, 0];
  const size = glyph.length * 2;
  const glyf = t(Array.from({ length: n }, () => glyph).flat());
  const sorted = [...chars].map((c, i) => [c.codePointAt(0)!, i + 1]).sort((a, b) => a[0] - b[0]);
  const wide = (v: number) => [v >>> 16, v & 0xffff];
  return assemble(
    new Map([
      ['head', t([1, 0, 1, 0, 0, 0, 0x5f0f, 0x3cf5, 0, 1000, ...Array(8).fill(0), 0, 0, 1000, 800, 0, 8, 2, 1, 0])],
      ['hhea', t([1, 0, 800, -200, 0, 1000, 0, 0, 1000, 1, 0, 0, 0, 0, 0, 0, 0, n + 1])],
      ['maxp', t([1, 0, n + 1, 4, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0])],
      ['hmtx', t([500, 0, ...Array.from({ length: n }, () => [1000, 100]).flat()])],
      ['loca', t([0, ...Array.from({ length: n + 1 }, (_, i) => i * size)].flatMap(wide))],
      ['glyf', glyf],
      ['cmap', t([0, 1, 3, 10, 0, 12, 12, 0, ...wide(16 + n * 12), 0, 0, ...wide(n), ...sorted.flatMap(([c, g]) => [...wide(c), ...wide(c), ...wide(g)])])],
      ['post', t([3, ...Array(15).fill(0)])],
      ['name', t([0, 0, 6])],
    ]),
  );
}
