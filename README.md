<div align="center">

# xpdf<sub>js</sub>

**A consumer-grade TypeScript PDF toolkit powered by PDFium (WebAssembly).**
Render · select · search · annotate · comment · fill in and sign · redact · rewrite · organise · save, in the browser and in Node.js.

[Documentation](https://vaakian.github.io/xpdf/) · [Live demo](https://vaakian.github.io/xpdf/demo/) · [API spec](./docs/spec.md)

</div>

![demo](./docs/assets/demo.png)

## Why xpdfjs

- **Chrome's PDF engine.** PDFium is the engine that renders PDFs in Chrome, so you get the same fidelity, fonts and forms.
- **One small, consistent API.** It is async, typed, uses plain data, and every geometry value is top-left based in points.
- **Batteries included.** The drop-in `PDFViewer` has text selection, search, annotation tools with handles, comment threads, forms you fill in on the page, in-place text editing, undo and printing.
- **Off the main thread.** `PDF.useWorker()` moves PDFium into a Web Worker with no API changes.
- **Real editing.** Edits write genuine PDF objects: annotations with appearance streams, embedded fonts cut down to the characters used, and AES-256 encryption. Redacted content is gone from the saved file, not covered.

## Install

> **Not on npm yet.** Until the first release, install from GitHub (the package builds itself on install):

```bash
npm i github:vaakian/xpdf      # later: npm i xpdfjs
```

## 30-second tour

```ts
import { PDF } from 'xpdfjs';

const doc = await PDF.open('/report.pdf');            // URL, File, Blob, ArrayBuffer, Uint8Array, path (Node)

// render
const png = await doc.getPage(0).toPNG({ scale: 2 });
await doc.getPage(0).renderToCanvas(canvas, { scale: devicePixelRatio });

// text, selection & search
const text = await doc.getPage(0).getText();
const hits = await doc.search('revenue', { wholeWord: true });
const sel  = await doc.getPage(0).getSelection({ x: 72, y: 100 }, { x: 300, y: 140 });

// annotate
const page = doc.getPage(0);
await page.highlight('important', { color: 'yellow' });
await page.addNote({ x: 500, y: 60 }, 'Check this number');
await page.addInk([[{ x: 10, y: 10 }, { x: 80, y: 40 }]], { color: 'blue' });
await page.addStamp({ x: 400, y: 700, width: 150, height: 50 }, 'Approved');

// edit
await page.replaceText('2023', '2024');
await page.addText('Reviewed', { x: 72, y: 40, fontSize: 14, color: 'green' });
await page.redact('ACME Corp');                         // permanently removes the content
await doc.addWatermark('CONFIDENTIAL');
await doc.addHeaderFooter({ footer: { right: '{page} / {pages}' } });

// any script, in page text, text boxes and form fields
await PDF.addFallbackFont('/fonts/NotoSansSC-Regular.ttf');
await page.addText('你好', { x: 72, y: 60, fontSize: 14 });

// forms
await doc.fillForm({ name: 'Ada Lovelace', subscribe: true });

// pages
await doc.addPage({ size: 'A4' });
await doc.movePage(0, 3);
const merged = await PDF.merge([doc, '/appendix.pdf']);
const scans = await PDF.fromImages([jpgBytes, pngBytes], { size: 'A4' });

// save
const bytes = await doc.save({ encrypt: { userPassword: '', ownerPassword: 's3cret', permissions: { modify: false } } });
await doc.close();
```

## The viewer

```ts
import { PDF, PDFViewer } from 'xpdfjs';

const viewer = new PDFViewer(document.querySelector('#viewer')!, { zoom: 'fit-width' });
await viewer.open('/report.pdf');

viewer.setTool('highlight', { color: '#ffd400' });   // and: select, pan, edit, ink, eraser, text, note, stamp, shapes, redact …
await viewer.find('revenue');                        // highlights every match, viewer.findNext()
viewer.on('selectionchange', ({ text }) => console.log(text));

// every change made through the viewer can be undone, your own included
await viewer.edit('Rotate page', (doc) => doc.getPage(0).rotate(90));
await viewer.undo();
```

Only the pages in view are rendered. Text selection is computed from PDFium's own glyph boxes and drawn on canvas. There is no invisible text layer, so the selection never drifts from the glyphs, and the native context menu still works on it.

| | |
|---|---|
| Reading | One page or two side by side, fit width or page, pinch and Ctrl/⌘ + wheel zoom, sharp at any zoom, light, dark and sepia paper, links, print |
| Annotating | Text markup, pen, eraser, shapes, lines and arrows, text boxes, notes with replies, stamps and images. Move, resize, recolour, copy and paste, duplicate |
| Editing | Click a line to rewrite it, move and resize pictures, redact text or areas |
| Forms | Fields are filled in on the page with the keyboard or the mouse |
| Building a UI | Events for everything, `toClientRect()` and `clientToPage()` for your own overlays, CSS variables, translatable labels |

The [live demo](https://vaakian.github.io/xpdf/demo/) is built on this API, and its code panel shows the call behind everything you do. Its source is in [`demo/`](./demo).

## Use a Web Worker (recommended for apps)

```ts
// Vite
import PdfWorker from 'xpdfjs/worker?worker';
await PDF.useWorker(new PdfWorker());

// other bundlers (standard module-worker pattern; verified with Vite only so far)
await PDF.useWorker(new Worker(new URL('xpdfjs/worker', import.meta.url), { type: 'module' }));
```

## Where does `pdfium.wasm` come from?

- **Node.js:** it is read from `node_modules/@embedpdf/pdfium` automatically.
- **Browsers:** by default it is fetched from jsDelivr, pinned to the exact bundled version. To self-host it:

```ts
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url'; // Vite
await PDF.init({ wasmUrl });                             // or PDF.useWorker(worker, { wasmUrl })
```

## Features

| Area | What you get |
|---|---|
| Rendering | Any scale or DPI, fit to size, tiles (`region`), extra rotation, transparent background, grayscale, print mode, PNG/Blob/canvas output |
| Text | Plain text; char/word/line geometry; caret-accurate hit-testing; drag/word/line selection drawn on canvas; text-in-rect; dehyphenated copy |
| Search | Case and whole-word options, per-line highlight rects, context snippets, incremental document search |
| Navigation | Outline read/write, links (annotations plus URLs detected in text), named destinations, page labels |
| Annotations | Highlight, underline, strikeout, squiggly, note, free text, ink, rectangle, ellipse, line/arrow, polygon, polyline, stamp (named or image), link, caret, redact. Full create/read/update/delete with appearance streams; comment threads; JSON export and import; flatten |
| Forms | Read, fill and create text, checkbox, radio, combo and list fields; read digital signatures; flatten |
| Editing | Replace text in place in its own font; add text with wrapping and alignment, images and vector shapes; change, move or delete objects; extract images; watermark, header and footer |
| Fonts | Load TrueType and OpenType fonts; automatic fallback fonts for scripts the standard fonts lack; only the glyphs used are embedded |
| Redaction | True content removal (text, images, vectors), mark-then-apply workflow |
| Pages | Add, delete, move, reorder, rotate, duplicate, import, extract, split, merge, n-up, crop; images to PDF; page boxes |
| Document | Metadata, language, permissions, encryption (AES-256) and decryption, attachments, structure tree of tagged files, snapshots, incremental save |
| Runtime | Browser (main thread or worker), Node.js ≥ 18, ESM and CJS, full TypeScript types |

## Documentation

- [Getting started](./docs/guide/getting-started.md)
- Guides: [rendering](./docs/guide/rendering.md), [text & search](./docs/guide/text-and-search.md), [annotations](./docs/guide/annotations.md), [editing](./docs/guide/editing.md), [fonts](./docs/guide/fonts.md), [forms](./docs/guide/forms.md), [pages & documents](./docs/guide/pages.md), [viewer](./docs/guide/viewer.md), [worker & bundlers](./docs/guide/worker.md)
- [API specification](./docs/spec.md)

## Development

```bash
npm install
npm test          # vitest (Node)
npm run build     # tsup → dist/
npm run demo      # build + start the demo app (Vite)
npm run docs:dev  # documentation site (VitePress)
npm run e2e:viewer                     # viewer in Chromium (npx playwright install chromium)
npm run e2e -- http://localhost:5173/  # the demo in Chromium, while it is running
```

## License

MIT for xpdfjs. PDFium is Apache-2.0 (Google, Foxit); the WebAssembly build is from [`@embedpdf/pdfium`](https://www.npmjs.com/package/@embedpdf/pdfium) (MIT).
