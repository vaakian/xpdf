import type { WasmOptions } from '../engine/loader';

export type Request =
  | { id: number; kind: 'init'; options: WasmOptions }
  | { id: number; kind: 'call'; method: string; args: unknown[] };

export type Response =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: { name: string; message: string; code?: string } };

/** Collect ArrayBuffers that can be transferred (zero-copy) from a result value. */
export function transferables(value: unknown, out: Transferable[] = [], depth = 0): Transferable[] {
  if (!value || typeof value !== 'object' || depth > 3) return out;
  if (ArrayBuffer.isView(value)) {
    if (value.buffer instanceof ArrayBuffer && value.byteOffset === 0 && value.byteLength === value.buffer.byteLength && !out.includes(value.buffer)) {
      out.push(value.buffer);
    }
    return out;
  }
  if (Array.isArray(value)) {
    if (value.length < 64) for (const v of value) transferables(v, out, depth + 1);
    return out;
  }
  for (const v of Object.values(value)) transferables(v, out, depth + 1);
  return out;
}
