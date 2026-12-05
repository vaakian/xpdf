<script setup>
import PdfMotionDemo from '../.vitepress/theme/PdfMotionDemo.vue';
</script>

# Editing content

## Text

```ts
await page.addText('Hello\nWorld', { x: 72, y: 72, fontSize: 18, color: 'navy', font: 'Helvetica-Bold' });
await page.addText('Rotated', { x: 300, y: 400, rotation: 30, opacity: 0.5 });
```

Text wraps and aligns inside `maxWidth`, and can be measured first:

```ts
await page.addText(paragraph, { x: 72, y: 120, maxWidth: 450, align: 'center', lineHeight: 1.5 });
const { width, height, lines } = await doc.measureText(paragraph, { fontSize: 12, maxWidth: 450 });
```

Standard fonts cover Latin-1. For other scripts see [Fonts & languages](./fonts.md).

## Images & vector graphics

```ts
await page.addImage(pngOrJpegBytes, { x: 72, y: 500, width: 200, height: 120 });
await page.drawRect({ x: 50, y: 50, width: 100, height: 40 }, { fill: '#ffeb3b', stroke: 'black', strokeWidth: 1 });
await page.drawEllipse(rect, { fill: 'rgba(0,0,255,.3)' });
await page.drawPath([p1, p2, p3], { stroke: 'red', strokeWidth: 2, close: true });
await page.drawLine(a, b, { stroke: 'gray' });
```

## Existing objects

```ts
const objects = await page.getObjects();      // text runs, paths, images … with bounds
await page.moveObject(objects[3].index, 0, 20);
await page.updateObject(objects[4].index, { bounds: newRect, fill: 'navy', opacity: 0.5 });   // move, scale, recolour
await page.removeObject(objects[5].index);
const { image } = (await page.extractImages())[0];   // RGBA pixels
```

## Rewriting text

<PdfMotionDemo mode="edit" />

```ts
const { replaced } = await page.replaceText('Draft v1', 'Final v2');
await doc.replaceText('2023', '2024', { wholeWord: true });

// or address the text by position, e.g. a line the user clicked
const { lines } = await page.getTextLayout();
await page.replaceTextRange({ start: lines[4].start, length: lines[4].end - lines[4].start }, 'A new line');
```

Each match is removed glyph-precisely, then the replacement is drawn at the same
baseline, size, angle and color. The original embedded font is reused when it has the
glyphs, otherwise a similar standard font or the [fallback font](./fonts.md).

The rest of the line moves to make room, and justified lines stay justified. Paragraphs are not re-wrapped: if the new
text is much longer, the line gets tighter before it grows past the margin.

## Headers, footers & page numbers

```ts
await doc.addHeaderFooter({
  header: { right: '{date}' },
  footer: { left: '{title}', center: '{page} / {pages}' },
  pages: doc.pages.slice(1),      // skip the cover
  fontSize: 9,
});
```

## Watermarks

```ts
await doc.addWatermark('CONFIDENTIAL', { opacity: 0.15, rotation: 45, fontSize: 72 });
```

## Undo

```ts
const before = await doc.snapshot();
await doc.replaceText('draft', 'final');
await doc.restore(before);        // document and page objects stay valid
```

In the viewer, `viewer.edit()` does this for you and adds redo; see [Viewer](./viewer.md#undo-redo).

## Redaction

```ts
await page.redact('Social Security Number');     // query, match/range, or rects
await doc.redactText('ACME Corp');                 // all pages

// review workflow
await page.markForRedaction('salary', { overlayText: 'REDACTED' });
await page.applyRedactions();
```

Redaction **removes** the underlying text, images and vector content, so it is
not just a black box drawn on top.

<PdfMotionDemo mode="redact" />

Save with the default options afterwards. `save({ incremental: true })` appends to the
original file, so the redacted content would still be in it.

## Attachments

```ts
await doc.addAttachment('data.csv', csvString, { description: 'raw data' });
const [att] = await doc.getAttachments();
const bytes = await doc.getAttachmentData(att);
```

## Security

```ts
await doc.save({ encrypt: { userPassword: '', ownerPassword: 'owner', permissions: { copy: false, modify: false } } });
const doc2 = await PDF.open(bytes, { password: 'user' });
await doc2.unlock('owner');
await doc2.save({ removeEncryption: true });
await doc.save({ incremental: true });   // append-only update (keeps signatures valid)
```
