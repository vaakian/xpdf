/// <reference lib="webworker" />
/**
 * Worker entry: `new Worker(new URL('xpdfjs/worker', import.meta.url), { type: 'module' })`.
 * Hosts a PDFium engine and answers RPC calls from `PDF.useWorker()`.
 */
import { createHost } from './host';
import { transferables, type Request } from './protocol';

declare const self: DedicatedWorkerGlobalScope;
const handle = createHost();

self.onmessage = async (ev: MessageEvent<Request>) => {
  const res = await handle(ev.data);
  self.postMessage(res, res.ok ? transferables(res.value) : []);
};
