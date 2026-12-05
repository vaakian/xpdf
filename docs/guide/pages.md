<script setup>
import PdfMotionDemo from '../.vitepress/theme/PdfMotionDemo.vue';
</script>

# Pages & documents

<PdfMotionDemo mode="reorder" />

```ts
const doc = await PDF.create();
const p = await doc.addPage({ size: 'A4' });             // 'A3' | 'A4' | 'A5' | 'Letter' | 'Legal' | 'Tabloid'
await doc.addPage({ width: 400, height: 300, at: 0 });
await doc.addPage({ size: 'Letter', landscape: true });

await doc.movePage(p, 0);
await doc.reorderPages([2, 0, 1]);
await doc.deletePages(0, 2);
await p.rotate(90);
const copy = await doc.duplicatePage(p);

await doc.importPages(otherDoc, { pages: [0, 1], at: 0 });
const part = await doc.extractPages([0, 4, 5]);           // new document
const chunks = await doc.split(10);                       // 10-page documents
const merged = await PDF.merge([fileA, fileB, docC]);
const handout = await doc.nUp({ cols: 2, rows: 2 });      // 4 pages per sheet

await p.crop({ x: 36, y: 36, width: 540, height: 720 });  // page space; setBox() gives access to all raw boxes
```

`PDFPage` objects stay valid across these operations; `page.index` updates.

## Images to PDF

```ts
const album = await PDF.fromImages(input.files);                            // pages as large as the images
const scans = await PDF.fromImages(files, { size: 'A4', margin: 24 });      // centred on paper
```

## Metadata

```ts
await doc.setMetadata({ title: 'Report', author: 'Ada', keywords: 'q3,finance' });
await doc.getMetadata();
await doc.getInfo();     // version, permissions, encryption, form type, tagged, language
```
