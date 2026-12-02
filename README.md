<div align="center">

# xpdf<sub>js</sub>

**A consumer-grade TypeScript PDF toolkit powered by PDFium (WebAssembly).**
Render · select · search · annotate · fill forms · redact · rewrite · merge · save — in the browser and in Node.js.

[Documentation](https://vaakian.github.io/xpdf/) · [Live demo](https://vaakian.github.io/xpdf/demo/) · [API spec](./docs/spec.md)

</div>

![demo](./docs/assets/demo.png)

## Why xpdfjs

- **Chrome's PDF engine.** PDFium is the engine that renders PDFs in Chrome, so you get the same fidelity, fonts and forms.
- **One small, consistent API.** It is async, typed, uses plain data, and every geometry value is top-left based in points.
- **Batteries included.** It ships a drop-in `PDFViewer` with native text selection, search and annotation tools.
- **Off the main thread.** `PDF.useWorker()` moves PDFium into a Web Worker with no API changes.
- **Real editing.** Edits write genuine PDF objects: annotations with appearance streams, true redaction, embedded fonts, and AES-256 encryption.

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
await page.addText('Reviewed', { x: 72, y: 40, fontSize: 14, color: 'green' }); // non-Latin text: doc.loadFont(ttf)
await page.redact('ACME Corp');                         // permanently removes the content
await doc.addWatermark('CONFIDENTIAL');

// forms
await doc.fillForm({ name: 'Ada Lovelace', subscribe: true });

// pages
await doc.addPage({ size: 'A4' });
await doc.movePage(0, 3);
const merged = await PDF.merge([doc, '/appendix.pdf']);

// save
const bytes = await doc.save({ encrypt: { userPassword: '', ownerPassword: 's3cret', permissions: { modify: false } } });
await doc.close();
```

## The viewer

```ts
import { PDF, PDFViewer } from 'xpdfjs';

const viewer = new PDFViewer(document.querySelector('#viewer')!, { zoom: 'fit-width' });
await viewer.open('/report.pdf');

viewer.setTool('highlight', { color: '#ffd400' });   // select | pan | highlight | underline | strikeout | ink | rect | ellipse | note | text | redact
await viewer.find('revenue');                        // highlights every match, viewer.findNext()
viewer.on('annotationcreate', ({ annotation }) => console.log(annotation));
```

The viewer virtualizes rendering. Text selection is computed from PDFium's own glyph boxes and drawn directly on canvas; there is no invisible DOM text layer, so selection never drifts from the glyphs. It supports drag (across pages), double- and triple-click, Shift+click, Ctrl/⌘+C and Ctrl/⌘+A. The viewer also handles links, zoom (including Ctrl/⌘ + wheel) and annotation selection and deletion.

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
| Navigation | Outline read/write, links (annotations plus URLs detected in text), page labels |
| Annotations | Highlight, underline, strikeout, squiggly, note, free text, ink, rectangle, ellipse, line/arrow, polygon, polyline, stamp (named or image), link, caret, redact. Full create/read/update/delete with appearance streams; flatten |
| Forms | Read every field; fill text, checkbox, radio, combo and list fields; create text fields and checkboxes; flatten |
| Editing | Add text (any script via embedded fonts), images, rectangles, ellipses and paths; move or delete objects; extract images; watermark; in-place text replacement |
| Redaction | True content removal (text, images, vectors), mark-then-apply workflow |
| Pages | Add, delete, move, reorder, rotate, duplicate, import, extract, split, merge, n-up; page boxes |
| Document | Metadata, language, permissions, encryption (AES-256) and decryption, attachments, incremental save |
| Runtime | Browser (main thread or worker), Node.js ≥ 18, ESM and CJS, full TypeScript types |

## Documentation

- [Getting started](./docs/guide/getting-started.md)
- Guides: [rendering](./docs/guide/rendering.md), [text & search](./docs/guide/text-and-search.md), [annotations](./docs/guide/annotations.md), [editing](./docs/guide/editing.md), [forms](./docs/guide/forms.md), [pages & documents](./docs/guide/pages.md), [viewer](./docs/guide/viewer.md), [worker & bundlers](./docs/guide/worker.md)
- [API specification](./docs/spec.md)

## Development

```bash
npm install
npm test          # vitest (Node)
npm run build     # tsup → dist/
npm run demo      # build + start the demo app (Vite)
npm run docs:dev  # documentation site (VitePress)
```

## License

MIT for xpdfjs. PDFium is Apache-2.0 (Google, Foxit); the WebAssembly build is from [`@embedpdf/pdfium`](https://www.npmjs.com/package/@embedpdf/pdfium) (MIT).
