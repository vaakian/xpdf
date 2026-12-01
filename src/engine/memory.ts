import type { PdfiumModule } from './loader';

/** Low level helpers around the Emscripten heap. Never cache heap views: they detach when memory grows. */
export class Memory {
  constructor(private readonly m: PdfiumModule) {}

  get u8(): Uint8Array {
    return (this.m.pdfium as any).HEAPU8 as Uint8Array;
  }

  malloc(size: number): number {
    const ptr = this.m.pdfium.wasmExports.malloc(Math.max(1, size));
    if (!ptr) throw new Error(`PDFium: out of memory (malloc ${size})`);
    return ptr;
  }

  free(ptr: number): void {
    if (ptr) this.m.pdfium.wasmExports.free(ptr);
  }

  /** Run `fn` with a temporary allocation that is freed afterwards. */
  scratch<T>(size: number, fn: (ptr: number) => T): T {
    const ptr = this.malloc(size);
    try {
      return fn(ptr);
    } finally {
      this.free(ptr);
    }
  }

  copyIn(bytes: Uint8Array): number {
    const ptr = this.malloc(bytes.byteLength);
    this.u8.set(bytes, ptr);
    return ptr;
  }

  copyOut(ptr: number, length: number): Uint8Array {
    return this.u8.slice(ptr, ptr + length);
  }

  /** Allocate a NUL-terminated UTF-16LE string (FPDF_WIDESTRING). */
  withWString<T>(value: string, fn: (ptr: number) => T): T {
    const size = (value.length + 1) * 2;
    return this.scratch(size, (ptr) => {
      this.m.pdfium.stringToUTF16(value, ptr, size);
      return fn(ptr);
    });
  }

  /** Allocate a NUL-terminated UTF-8 string. */
  withUtf8<T>(value: string, fn: (ptr: number) => T): T {
    const bytes = new TextEncoder().encode(value);
    return this.scratch(bytes.length + 1, (ptr) => {
      this.u8.set(bytes, ptr);
      this.u8[ptr + bytes.length] = 0;
      return fn(ptr);
    });
  }

  withFloats<T>(values: ArrayLike<number>, fn: (ptr: number) => T): T {
    return this.scratch(values.length * 4, (ptr) => {
      for (let i = 0; i < values.length; i++) this.setF32(ptr + i * 4, values[i]);
      return fn(ptr);
    });
  }

  getF32(ptr: number): number {
    return this.m.pdfium.getValue(ptr, 'float');
  }
  getF64(ptr: number): number {
    return this.m.pdfium.getValue(ptr, 'double');
  }
  getI32(ptr: number): number {
    return this.m.pdfium.getValue(ptr, 'i32');
  }
  getU32(ptr: number): number {
    return this.m.pdfium.getValue(ptr, 'i32') >>> 0;
  }
  setF32(ptr: number, v: number): void {
    this.m.pdfium.setValue(ptr, v, 'float');
  }
  setF64(ptr: number, v: number): void {
    this.m.pdfium.setValue(ptr, v, 'double');
  }
  setI32(ptr: number, v: number): void {
    this.m.pdfium.setValue(ptr, v, 'i32');
  }

  readUtf16(ptr: number, byteLength?: number): string {
    if (byteLength === undefined) return this.m.pdfium.UTF16ToString(ptr);
    const units = Math.floor(byteLength / 2);
    let end = units;
    const view = new Uint16Array(this.u8.buffer, ptr, units);
    for (let i = 0; i < units; i++) {
      if (view[i] === 0) {
        end = i;
        break;
      }
    }
    let s = '';
    for (let i = 0; i < end; i += 4096) s += String.fromCharCode(...view.subarray(i, Math.min(end, i + 4096)));
    return s;
  }

  readUtf8(ptr: number, byteLength?: number): string {
    if (byteLength === undefined) return this.m.pdfium.UTF8ToString(ptr);
    let end = ptr + byteLength;
    const u8 = this.u8;
    for (let i = ptr; i < ptr + byteLength; i++) {
      if (u8[i] === 0) {
        end = i;
        break;
      }
    }
    return new TextDecoder().decode(u8.slice(ptr, end));
  }

  /**
   * Common PDFium pattern: `fn(buffer, bufferLength) -> requiredBytes`.
   * Calls once to measure, then again to fill, and decodes UTF-16LE.
   */
  readWideString(fn: (buf: number, len: number) => number): string {
    const len = fn(0, 0);
    if (!len || len <= 2) return '';
    return this.scratch(len, (ptr) => {
      fn(ptr, len);
      return this.readUtf16(ptr, len);
    });
  }

  /** Like readWideString, but the callback's length argument counts UTF-16 units (e.g. FPDFLink_GetURL). */
  readUtf16Fn(fn: (buf: number, units: number) => number): string {
    const units = fn(0, 0);
    if (!units || units <= 1) return '';
    return this.scratch(units * 2, (ptr) => {
      const w = fn(ptr, units);
      return this.readUtf16(ptr, Math.max(0, w) * 2);
    });
  }

  readByteString(fn: (buf: number, len: number) => number): string {
    const len = fn(0, 0);
    if (!len || len <= 1) return '';
    return this.scratch(len, (ptr) => {
      fn(ptr, len);
      return this.readUtf8(ptr, len);
    });
  }

  readBytes(fn: (buf: number, len: number) => number): Uint8Array {
    const len = fn(0, 0);
    if (!len) return new Uint8Array(0);
    return this.scratch(len, (ptr) => {
      fn(ptr, len);
      return this.copyOut(ptr, len);
    });
  }
}
