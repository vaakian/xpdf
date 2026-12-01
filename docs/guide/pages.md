# Pages & documents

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

await p.setBox('crop', { left: 36, bottom: 36, right: 576, top: 756 });
```

`PDFPage` objects stay valid across these operations; `page.index` updates.

## Metadata

```ts
await doc.setMetadata({ title: 'Report', author: 'Ada', keywords: 'q3,finance' });
await doc.getMetadata();
await doc.getInfo();     // version, permissions, encryption, form type, tagged, language
```
