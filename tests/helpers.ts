import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));
export const pixel = (img: { width: number; data: Uint8ClampedArray }, x: number, y: number) => {
  const i = (y * img.width + x) * 4;
  return Array.from(img.data.slice(i, i + 4));
};
