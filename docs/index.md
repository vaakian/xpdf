---
layout: home
hero:
  name: xpdfjs
  text: PDF, the easy way.
  tagline: Read, annotate, sign, rewrite and reorganise PDFs in the browser and in Node.js, on the engine Chrome uses.
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: Live demo
      link: https://vaakian.github.io/xpdf/demo/
    - theme: alt
      text: API spec
      link: /spec
features:
  - title: The engine in Chrome
    details: PDFium, compiled to WebAssembly. Fonts, transparency, forms and annotations look the way people expect.
  - title: A viewer that is finished
    details: Text selection, search, pens, shapes, comments with replies, in-page forms, undo, two-page layouts and printing.
  - title: Edits that are real
    details: Rewrite a line in its own font, move a picture, redact a name. Redacted content is gone from the saved file.
  - title: Every script
    details: Register a fallback font once. Page text, text boxes and form fields use it, and only the glyphs you need are embedded.
  - title: Pages and documents
    details: Merge, split, reorder, crop and number pages. Turn images into a PDF. Encrypt with AES-256.
  - title: Out of the way
    details: One call moves PDFium into a Web Worker. The API stays the same, and everything is typed.
---

```ts
import { PDF } from 'xpdfjs';

const doc = await PDF.open(file);
await doc.getPage(0).highlight('important');
await doc.getPage(0).redact('ACME Corp');
const bytes = await doc.save();
```

![demo](./assets/demo.png)
