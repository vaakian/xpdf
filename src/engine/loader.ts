import { init, DEFAULT_PDFIUM_WASM_URL, type WrappedPdfiumModule } from '@embedpdf/pdfium';

export type PdfiumModule = WrappedPdfiumModule;

/** Options controlling how the PDFium WebAssembly binary is located. */
export interface WasmOptions {
  /** URL of `pdfium.wasm`. Defaults to the jsDelivr CDN copy that matches the bundled glue code (browser) or the local package file (Node.js). */
  wasmUrl?: string | URL;
  /** Raw bytes of `pdfium.wasm`. Takes precedence over `wasmUrl`. */
  wasmBinary?: ArrayBuffer | Uint8Array;
}

/** URL of the PDFium wasm binary that matches the bundled `@embedpdf/pdfium` version. */
export const PDFIUM_WASM_CDN_URL: string = DEFAULT_PDFIUM_WASM_URL;

/** Import a Node built-in without letting bundlers try to resolve it. */
const nodeImport = (name: string): Promise<any> => import(/* @vite-ignore */ /* webpackIgnore: true */ name);

const isNode =
  typeof process !== 'undefined' && !!(process as any).versions?.node && typeof (globalThis as any).window === 'undefined';

async function loadNodeWasm(): Promise<Uint8Array> {
  const { createRequire } = await nodeImport('node:module');
  const { readFile } = await nodeImport('node:fs/promises');
  const base = typeof __filename !== 'undefined' ? __filename : import.meta.url;
  const require = createRequire(base);
  const path = require.resolve('@embedpdf/pdfium/pdfium.wasm');
  return new Uint8Array(await readFile(path));
}

async function fetchBinary(url: string | URL): Promise<ArrayBuffer> {
  const u = String(url);
  if (isNode && (u.startsWith('file:') || u.startsWith('/') || /^[A-Za-z]:\\/.test(u))) {
    const { readFile } = await nodeImport('node:fs/promises');
    const { fileURLToPath } = await nodeImport('node:url');
    const buf = await readFile(u.startsWith('file:') ? fileURLToPath(u) : u);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  }
  const res = await fetch(u);
  if (!res.ok) throw new Error(`Failed to fetch pdfium.wasm from ${u}: HTTP ${res.status}`);
  return res.arrayBuffer();
}

/** Instantiate a fresh PDFium module. */
export async function loadPdfium(options: WasmOptions = {}): Promise<PdfiumModule> {
  let binary: ArrayBuffer | Uint8Array;
  if (options.wasmBinary) binary = options.wasmBinary;
  else if (options.wasmUrl) binary = await fetchBinary(options.wasmUrl);
  else if (isNode) binary = await loadNodeWasm();
  else binary = await fetchBinary(DEFAULT_PDFIUM_WASM_URL);
  const wasmBinary = binary instanceof Uint8Array ? new Uint8Array(binary).buffer : binary;
  const module = await init({ wasmBinary } as any);
  module.PDFiumExt_Init();
  return module;
}
