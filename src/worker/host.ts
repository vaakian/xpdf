import { PdfiumEngine } from '../engine';
import { loadPdfium } from '../engine/loader';
import type { Request, Response } from './protocol';

/** Create a request handler hosting a PDFium engine (used inside the worker). */
export function createHost(): (req: Request) => Promise<Response> {
  let engine: Promise<PdfiumEngine> | null = null;
  return async (req) => {
    try {
      if (req.kind === 'init') {
        engine ??= loadPdfium(req.options).then((m) => new PdfiumEngine(m));
        await engine;
        return { id: req.id, ok: true, value: true };
      }
      engine ??= loadPdfium({}).then((m) => new PdfiumEngine(m));
      const e = (await engine) as any;
      if (typeof e[req.method] !== 'function' || req.method.startsWith('_') || req.method === 'constructor') {
        throw new Error(`Unknown method ${req.method}`);
      }
      return { id: req.id, ok: true, value: e[req.method](...req.args) };
    } catch (err: any) {
      return { id: req.id, ok: false, error: { name: err?.name ?? 'Error', message: err?.message ?? String(err), code: err?.code } };
    }
  };
}
