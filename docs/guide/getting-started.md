# Getting started

## Install

```bash
npm i github:vaakian/xpdf   # not published to npm yet; later: npm i xpdfjs
```

xpdfjs ships ESM and CommonJS builds plus TypeScript declarations. The PDFium
WebAssembly binary (~4.6 MB, ~2 MB gzipped) comes from the `@embedpdf/pdfium`
dependency.

## Open, render, save

```ts
import { PDF } from 'xpdfjs';

const doc = await PDF.open(file);           // File | Blob | ArrayBuffer | Uint8Array | URL string | Response
console.log(doc.pageCount, await doc.getMetadata());

const page = doc.getPage(0);
console.log(page.width, page.height);       // points (1/72 in), as displayed

const canvas = document.querySelector('canvas')!;
await page.renderToCanvas(canvas, { scale: 1.5 * devicePixelRatio });
canvas.style.width = `${page.width * 1.5}px`;

const bytes = await doc.save();             // Uint8Array of the (edited) PDF
await doc.close();                          // free WebAssembly memory
```

## Node.js

```ts
import { PDF } from 'xpdfjs';
import { writeFile } from 'node:fs/promises';

const doc = await PDF.open('./input.pdf');  // file path
await writeFile('page1.png', await doc.getPage(0).toPNG({ dpi: 150 }));
console.log(await doc.getText());
await doc.close();
```

CommonJS works too: `const { PDF } = require('xpdfjs')`.

## Coordinates in one sentence

Every point and rect is in **page space**: PDF points, origin at the top-left of
the page as displayed, y pointing down. Multiply by your render scale to get pixels.

## Passwords & errors

```ts
import { PDF, PDFError } from 'xpdfjs';

try {
  await PDF.open(bytes);
} catch (e) {
  if (e instanceof PDFError && e.code === 'PASSWORD') {
    const doc = await PDF.open(bytes, { password: prompt('Password?') ?? '' });
  }
}
```

## Large downloads

```ts
const abort = new AbortController();
const doc = await PDF.open(url, {
  onProgress: ({ loaded, total }) => bar.update(loaded, total),
  signal: abort.signal,
  fetch: { headers: { Authorization: `Bearer ${token}` } },
});
```

## Cleaning up

Documents hold WebAssembly memory until closed. With TypeScript 5.2+ you can use
explicit resource management:

```ts
await using doc = await PDF.open(url);
```

Showing Chinese, Japanese or Korean documents? Read [Fonts & languages](./fonts.md) first.

Next: [Rendering](./rendering.md) · [Text & search](./text-and-search.md) · [Viewer](./viewer.md)
