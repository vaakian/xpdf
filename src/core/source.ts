/** Anything that can be opened as a PDF. */
export type PDFSource = string | URL | ArrayBuffer | ArrayBufferView | Blob | Response;

/** Import a Node built-in without letting bundlers try to resolve it. */
const nodeImport = (name: string): Promise<any> => import(/* @vite-ignore */ /* webpackIgnore: true */ name);

const isNode = typeof process !== 'undefined' && !!(process as any).versions?.node && typeof (globalThis as any).window === 'undefined';

/** Read a PDF source into bytes. Strings are treated as URLs (or file paths in Node.js). */
export async function readSource(src: PDFSource): Promise<Uint8Array> {
  if (src instanceof Uint8Array) return src;
  if (ArrayBuffer.isView(src)) return new Uint8Array(src.buffer, src.byteOffset, src.byteLength);
  if (src instanceof ArrayBuffer) return new Uint8Array(src);
  if (typeof Blob !== 'undefined' && src instanceof Blob) return new Uint8Array(await src.arrayBuffer());
  if (typeof Response !== 'undefined' && src instanceof Response) return new Uint8Array(await src.arrayBuffer());
  const s = String(src);
  if (isNode && !/^(https?|data|blob):/i.test(s)) {
    const { readFile } = await nodeImport('node:fs/promises');
    const { fileURLToPath } = await nodeImport('node:url');
    return new Uint8Array(await readFile(s.startsWith('file:') ? fileURLToPath(s) : s));
  }
  const res = await fetch(s);
  if (!res.ok) throw new Error(`Failed to fetch ${s}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
