import { describe, expect, it } from 'vitest';
import { PDF, PDFDocument } from '../src';
import { createWorkerEngine } from '../src/worker/client';
import { createHost } from '../src/worker/host';
import { transferables } from '../src/worker/protocol';
import { fixture } from './helpers';

/** In-process stand-in for a Web Worker: structured-clones messages like the real thing. */
class FakeWorker extends EventTarget {
  private handle = createHost();
  postMessage(msg: any) {
    const req = structuredClone(msg);
    this.handle(req).then((res) => {
      const t = res.ok ? transferables(res.value) : [];
      const data = structuredClone(res, { transfer: t as any });
      this.dispatchEvent(new MessageEvent('message', { data }));
    });
  }
  terminate() {}
}

describe('worker backend', () => {
  it('runs the same API over RPC', async () => {
    const { engine, ready, terminate } = createWorkerEngine(new FakeWorker() as unknown as Worker);
    await ready;
    const id = await engine.openDocument(fixture('tracemonkey.pdf'), '');
    const doc = new PDFDocument(engine, id, await engine.getPageInfos(id));
    expect(doc.pageCount).toBe(14);
    const img = await doc.getPage(0).render({ scale: 0.2 });
    expect(img.data).toBeInstanceOf(Uint8ClampedArray);
    expect(img.data.length).toBe(img.width * img.height * 4);
    expect((await doc.getPage(0).search('trace')).length).toBeGreaterThan(0);
    await expect(engine.openDocument(new Uint8Array([1, 2, 3]), '')).rejects.toMatchObject({ name: 'PDFError', code: 'FORMAT' });
    await doc.close();
    terminate();
  });

  it('PDF.useWorker switches the global engine', async () => {
    await PDF.useWorker(new FakeWorker() as unknown as Worker);
    const doc = await PDF.open(fixture('tracemonkey.pdf'));
    expect(await doc.getPage(0).getText()).toContain('Trace-based');
    await doc.close();
    await PDF.init(); // back to the in-thread engine
  });
});
