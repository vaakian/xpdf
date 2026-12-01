# Web Worker & bundlers

PDFium is synchronous, so in the default mode large pages block the thread while they
render. In apps, move it to a worker with one line. The API stays the same.

```ts
// Vite
import PdfWorker from 'xpdfjs/worker?worker';
await PDF.useWorker(new PdfWorker());

// Other bundlers: the standard module-worker pattern
await PDF.useWorker(new Worker(new URL('xpdfjs/worker', import.meta.url), { type: 'module' }));
```

::: tip Tested setups
The worker build is tested end-to-end with **Vite** (see `demo/`). Other bundlers that
support `new Worker(new URL(…, import.meta.url))` should work but are not tested yet.
If yours cannot resolve the bare specifier, copy `node_modules/xpdfjs/dist/worker.js`
into your static assets and point `new Worker()` at it.
:::

Call it once, before `PDF.open`. Pixel buffers and PDF bytes come back as
transferred `ArrayBuffer`s, so there are no extra copies.

## Hosting the wasm yourself

By default, browsers fetch `pdfium.wasm` from jsDelivr, pinned to the bundled
version. To serve it yourself:

```ts
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';            // Vite
await PDF.useWorker(new PdfWorker(), { wasmUrl: new URL(wasmUrl, location.href).href });
// main-thread mode:
await PDF.init({ wasmUrl });
```

You can also pass `wasmBinary` (an `ArrayBuffer`) if you already have the bytes.

## Node.js

Nothing to configure. The wasm is read from `node_modules`. Both `import` and
`require` work.
