import type { OpenOptions } from './types';

/** Anything that can be opened as a PDF. */
export type PDFSource = string | URL | ArrayBuffer | ArrayBufferView | Blob | Response;

/** Import a Node built-in without letting bundlers try to resolve it. */
const nodeImport = (name: string): Promise<any> => import(/* @vite-ignore */ /* webpackIgnore: true */ name);

const isNode = typeof process !== 'undefined' && !!(process as any).versions?.node && typeof (globalThis as any).window === 'undefined';

/** Read a PDF source into bytes. Strings are treated as URLs (or file paths in Node.js). */
export async function readSource(src: PDFSource, options: OpenOptions = {}): Promise<Uint8Array> {
  if (src instanceof Uint8Array) return src;
  if (ArrayBuffer.isView(src)) return new Uint8Array(src.buffer, src.byteOffset, src.byteLength);
  if (src instanceof ArrayBuffer) return new Uint8Array(src);
  if (typeof Blob !== 'undefined' && src instanceof Blob) return new Uint8Array(await src.arrayBuffer());
  if (typeof Response !== 'undefined' && src instanceof Response) return readBody(src, options);
  const s = String(src);
  if (isNode && !/^(https?|data|blob):/i.test(s)) {
    const { readFile } = await nodeImport('node:fs/promises');
    const { fileURLToPath } = await nodeImport('node:url');
    return new Uint8Array(await readFile(s.startsWith('file:') ? fileURLToPath(s) : s));
  }
  const res = await fetch(s, { ...options.fetch, signal: options.signal ?? options.fetch?.signal });
  if (!res.ok) throw new Error(`Failed to fetch ${s}: HTTP ${res.status}`);
  return readBody(res, options);
}

async function readBody(res: Response, { onProgress, signal }: OpenOptions): Promise<Uint8Array> {
  if (!onProgress || !res.body) return new Uint8Array(await res.arrayBuffer());
  // Content-Length counts compressed bytes when the response is encoded
  const length = res.headers.get('content-encoding') ? 0 : Number(res.headers.get('content-length'));
  const total = length > 0 ? length : undefined;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    if (signal?.aborted) {
      void reader.cancel();
      throw signal.reason;
    }
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress({ loaded, total });
  }
  const out = new Uint8Array(loaded);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}
