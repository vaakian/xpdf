# Editing content

## Text

```ts
await page.addText('Hello\nWorld', { x: 72, y: 72, fontSize: 18, color: 'navy', font: 'Helvetica-Bold' });
await page.addText('Rotated', { x: 300, y: 400, rotation: 30, opacity: 0.5 });
```

Standard fonts cover Latin-1. For any other script, embed a TrueType/OpenType font:

```ts
const font = await doc.loadFont(await (await fetch('/NotoSansSC-Regular.ttf')).arrayBuffer());
await page.addText('你好，世界', { x: 72, y: 72, fontSize: 20, font });
```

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
await page.removeObject(objects[5].index);
const { image } = (await page.extractImages())[0];   // RGBA pixels
```

## Rewriting text

```ts
const { replaced } = await page.replaceText('Draft v1', 'Final v2');
await doc.replaceText('2023', '2024', { wholeWord: true });
```

Each match is removed glyph-precisely, then the replacement is drawn at the same
baseline, size, angle and color. The original embedded font is reused when it has the
glyphs. Otherwise `fallbackFont` is used (default Helvetica; pass a `loadFont()` id for
other scripts). Surrounding text is not reflowed.

## Watermarks

```ts
await doc.addWatermark('CONFIDENTIAL', { opacity: 0.15, rotation: 45, fontSize: 72 });
```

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
