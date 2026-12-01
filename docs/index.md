---
layout: home
hero:
  name: xpdfjs
  text: PDF, the easy way.
  tagline: Render, select, search, annotate, fill, redact, rewrite and save PDFs — in the browser and Node.js. Powered by PDFium (WebAssembly).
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
  - title: Chrome-grade rendering
    details: The same PDFium engine Chrome uses — fonts, transparency, forms and annotations render faithfully.
  - title: Drop-in viewer
    details: Virtualized pages, native text selection, search highlighting, links, zoom and annotation tools.
  - title: Real editing
    details: Annotations with appearance streams, true redaction, text replacement, embedded fonts, images, watermarks.
  - title: Forms & security
    details: Read and fill AcroForms, create fields, flatten; AES-256 encryption, permissions, incremental saves.
  - title: Pages & documents
    details: Merge, split, reorder, rotate, import, n-up, metadata, outline and attachments.
  - title: Off the main thread
    details: One call moves PDFium into a Web Worker. Same API, zero-copy transfers, typed end to end.
---

```ts
import { PDF } from 'xpdfjs';

const doc = await PDF.open(file);
await doc.getPage(0).highlight('important');
await doc.getPage(0).redact('ACME Corp');
const bytes = await doc.save();
```

![demo](./assets/demo.png)
