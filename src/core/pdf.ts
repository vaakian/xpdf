import type { AsyncEngine } from '../engine';
import type { WasmOptions } from '../engine/loader';
import { PDFDocument, PageSizes } from './document';
import { embeddableImage } from './images';
import { readSource, type PDFSource } from './source';
import { createWorkerEngine } from '../worker/client';
import type { FallbackFont, OpenOptions, RenderedImage } from './types';

export interface InitOptions extends WasmOptions {}

let enginePromise: Promise<AsyncEngine> | null = null;
let initOptions: InitOptions = {};

/** @internal */
export function getEngine(): Promise<AsyncEngine> {
  if (!enginePromise) {
    // Loaded lazily so apps using the worker backend never pull PDFium into the main bundle.
    enginePromise = Promise.all([import('../engine'), import('../engine/loader')]).then(async ([e, l]) =>
      e.asyncEngine(new e.PdfiumEngine(await l.loadPdfium(initOptions))),
    );
    enginePromise.catch(() => (enginePromise = null));
  }
  return enginePromise;
}

/** @internal Replace the engine (used by the worker backend). */
export function setEngine(engine: Promise<AsyncEngine> | AsyncEngine): void {
  enginePromise = Promise.resolve(engine);
}

async function wrap(engine: AsyncEngine, id: number): Promise<PDFDocument> {
  const infos = await engine.getPageInfos(id);
  return new PDFDocument(engine, id, infos);
}

/**
 * Entry point.
 *
 * @example
 * ```ts
 * import { PDF } from 'xpdfjs';
 * const doc = await PDF.open('/file.pdf');
 * const png = await doc.getPage(0).toPNG({ scale: 2 });
 * ```
 */
export const PDF = {
  /**
   * Configure where the PDFium WebAssembly binary is loaded from. Optional — call before any other API.
   * In browsers the default is the jsDelivr CDN; in Node.js the file is read from `node_modules`.
   */
  async init(options: InitOptions = {}): Promise<void> {
    initOptions = options;
    enginePromise = null;
    await getEngine();
  },

  /**
   * Run PDFium inside a Web Worker so rendering never blocks the UI thread. Call once before `open()`.
   * The API stays exactly the same.
   * @example
   * PDF.useWorker(new Worker(new URL('xpdfjs/worker', import.meta.url), { type: 'module' }));
   */
  async useWorker(worker: Worker, options: InitOptions = {}): Promise<void> {
    const { engine, ready } = createWorkerEngine(worker, { ...initOptions, ...options });
    setEngine(ready.then(() => engine));
    await ready;
  },

  /**
   * Provide a font for text whose font is not embedded in the PDF. PDFium brings substitutes for Latin text only, so
   * Chinese, Japanese or Korean text without embedded fonts stays blank until you add one.
   * Applies to documents opened afterwards.
   * @example await PDF.addFallbackFont('/fonts/NotoSansSC-Regular.otf', { scripts: ['chinese-simplified'] });
   */
  async addFallbackFont(source: PDFSource, options: Omit<FallbackFont, 'data'> = {}): Promise<void> {
    const [engine, data] = await Promise.all([getEngine(), readSource(source)]);
    await engine.addFallbackFont({ ...options, data });
  },

  /** Open a PDF from a URL, file path (Node.js), `File`/`Blob`, `ArrayBuffer`, `Uint8Array` or `Response`. */
  async open(source: PDFSource, options: OpenOptions = {}): Promise<PDFDocument> {
    const [engine, bytes] = await Promise.all([getEngine(), readSource(source, options)]);
    const id = await engine.openDocument(bytes, options.password ?? '');
    return wrap(engine, id);
  },

  /**
   * Merge several documents/sources into a new document.
   * @example const merged = await PDF.merge([fileA, fileB, await PDF.open(urlC)]);
   */
  async merge(sources: Array<PDFSource | PDFDocument>): Promise<PDFDocument> {
    const out = await PDF.create();
    for (const src of sources) {
      if (src instanceof PDFDocument) await out.importPages(src);
      else {
        const doc = await PDF.open(src);
        try {
          await out.importPages(doc);
        } finally {
          await doc.close();
        }
      }
    }
    return out;
  },

  /**
   * Build a document with one image per page. PNG and JPEG work everywhere; browsers also accept
   * everything they can decode (WebP, AVIF, GIF…).
   * @example const doc = await PDF.fromImages(input.files, { size: 'A4', margin: 24 });
   */
  async fromImages(
    images: Iterable<PDFSource>,
    options: {
      /** `'fit'` (default) sizes each page to its image; a paper name centres the image on that paper. */
      size?: 'fit' | keyof typeof PageSizes;
      margin?: number;
      /** Image resolution used by `'fit'`. Default 96. */
      dpi?: number;
    } = {},
  ): Promise<PDFDocument> {
    const { size = 'fit', margin = 0, dpi = 96 } = options;
    const doc = await PDF.create();
    try {
      for (const src of images) {
        const { bytes, size: px } = await embeddableImage(await readSource(src));
        let width = (px.width * 72) / dpi;
        let height = (px.height * 72) / dpi;
        let pw = width + margin * 2;
        let ph = height + margin * 2;
        if (size !== 'fit') {
          const paper = PageSizes[size];
          [pw, ph] = px.width > px.height ? [paper.height, paper.width] : [paper.width, paper.height];
          const k = Math.min((pw - margin * 2) / width, (ph - margin * 2) / height);
          width *= k;
          height *= k;
        }
        const page = await doc.addPage({ width: pw, height: ph });
        await page.addImage(bytes, { x: (pw - width) / 2, y: (ph - height) / 2, width, height });
      }
      return doc;
    } catch (e) {
      await doc.close();
      throw e;
    }
  },

  /** Encode RGBA pixels (from `page.render()` or `page.extractImage()`) as a PNG file. */
  async encodePNG(image: RenderedImage): Promise<Uint8Array> {
    return (await getEngine()).encodePNG(image);
  },

  /** Create a new, empty document. Add pages with `doc.addPage()`. */
  async create(): Promise<PDFDocument> {
    const engine = await getEngine();
    return wrap(engine, await engine.createDocument());
  },
};
