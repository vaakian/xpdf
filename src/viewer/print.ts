import type { PDFDocument, PageRef } from '../core/document';

export interface PrintOptions {
  /** Pages to print. Default: all. */
  pages?: PageRef[];
  /** Resolution. Default 200. */
  dpi?: number;
  /** Called after each rendered page; useful for long documents. */
  onProgress?: (done: number, total: number) => void;
}

/**
 * Open the browser's print dialog for a document. Pages are rendered in print mode and printed from a hidden frame
 * with matching paper sizes. Resolves when the dialog was closed (or opened, in browsers that don't report closing).
 */
export async function printDocument(doc: PDFDocument, options: PrintOptions = {}): Promise<void> {
  const pages = options.pages ? options.pages.map((p) => (typeof p === 'number' ? doc.getPage(p) : p)) : [...doc.pages];
  if (!pages.length) return;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  const urls: string[] = [];
  const cleanup = () => {
    urls.forEach((u) => URL.revokeObjectURL(u));
    frame.remove();
  };
  try {
    const css: string[] = [];
    const body: string[] = [];
    for (const [i, page] of pages.entries()) {
      const blob = await page.toBlob({ dpi: options.dpi ?? 200, printing: true, type: 'image/jpeg', quality: 0.92 });
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const [w, h] = [page.width, page.height].map((v) => v.toFixed(2));
      css.push(`@page p${i}{size:${w}pt ${h}pt;margin:0}.p${i}{page:p${i};width:${w}pt;height:${h}pt}`);
      body.push(`<img class="p${i}" src="${url}">`);
      options.onProgress?.(i + 1, pages.length);
    }
    document.body.appendChild(frame);
    const d = frame.contentDocument!;
    d.open();
    d.write(`<!doctype html><style>html,body{margin:0}img{display:block;break-after:page;break-inside:avoid}img:last-child{break-after:auto}${css.join('')}</style>${body.join('')}`);
    d.close();
    await Promise.all([...d.images].map((img) => img.decode().catch(() => undefined)));
    const win = frame.contentWindow!;
    const closed = new Promise<void>((resolve) => win.addEventListener('afterprint', () => resolve(), { once: true }));
    win.focus();
    win.print();
    // print() blocks until the dialog closes in most browsers; the rest fire `afterprint` (never, at worst)
    await Promise.race([closed, new Promise((r) => setTimeout(r, 60_000))]);
  } finally {
    cleanup();
  }
}
