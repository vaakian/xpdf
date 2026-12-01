import type { AsyncEngine } from '../engine';
import type { WasmOptions } from '../engine/loader';
import { PDFError } from '../core/errors';
import type { Request, Response } from './protocol';

/** Wrap a Worker running `xpdfjs/worker` into an async engine. */
export function createWorkerEngine(worker: Worker, options: WasmOptions = {}): { engine: AsyncEngine; ready: Promise<void>; terminate(): void } {
  let seq = 0;
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: unknown) => void }>();
  worker.addEventListener('message', (ev: MessageEvent<Response>) => {
    const res = ev.data;
    const p = pending.get(res.id);
    if (!p) return;
    pending.delete(res.id);
    if (res.ok) p.resolve(res.value);
    else {
      const err = res.error.code ? new PDFError(res.error.code as any, res.error.message) : new Error(res.error.message);
      p.reject(err);
    }
  });
  worker.addEventListener('error', (ev) => {
    for (const p of pending.values()) p.reject(new Error(`xpdfjs worker error: ${(ev as ErrorEvent).message ?? 'unknown'}`));
    pending.clear();
  });
  const send = (msg: Omit<Request, 'id'>): Promise<any> =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      worker.postMessage({ ...msg, id });
    });
  // wasmBinary cannot be shared by reference; copy it
  const wasm: WasmOptions = { ...options, wasmUrl: options.wasmUrl ? String(options.wasmUrl) : undefined };
  const ready = send({ kind: 'init', options: wasm } as any).then(() => undefined);
  const engine = new Proxy({} as AsyncEngine, {
    get(_t, method: string) {
      if (method === 'then') return undefined; // not a thenable
      return (...args: unknown[]) => ready.then(() => send({ kind: 'call', method, args } as any));
    },
  });
  return {
    engine,
    ready,
    terminate() {
      worker.terminate();
      for (const p of pending.values()) p.reject(new PDFError('CLOSED', 'Worker terminated'));
      pending.clear();
    },
  };
}
