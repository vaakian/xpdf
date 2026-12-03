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
