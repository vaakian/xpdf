<script setup>
import PdfMotionDemo from '../.vitepress/theme/PdfMotionDemo.vue';
</script>

# Annotations

All annotations are real PDF annotations with generated appearance streams, so
they look the same in Acrobat, Chrome, Preview, etc.

## Shortcuts

<PdfMotionDemo mode="highlight" />

```ts
await page.highlight('important');                          // every match on the page
await page.highlight(match, { color: '#a5d6a7', contents: 'Agree' });
await page.underline(rects);  await page.strikeout('typo');
await page.addNote({ x: 520, y: 40 }, 'Looks good', { author: 'Ada' });
await page.addFreeText({ x: 72, y: 72, width: 220, height: 30 }, 'Hello', { fontSize: 16, fontColor: 'red' });
await page.addInk([[p1, p2, p3], [p4, p5]], { color: 'blue', width: 3 });
await page.addShape('square', rect, { color: 'red', fillColor: 'yellow' });
await page.addShape('circle', rect);
await page.addLine(start, end, { arrow: true });
await page.addStamp(rect, 'Approved');                       // or PNG, JPEG or (vector) PDF bytes
await page.addLink(rect, 'https://example.com');            // or { pageIndex: 3 }
```

## Generic API

```ts
const a = await page.addAnnotation({ type: 'polygon', vertices: [...], color: 'purple', fillColor: '#e1bee7' });
await page.updateAnnotation(a.id, { color: 'green', contents: 'updated', rect: newRect });
await page.removeAnnotation(a.id);
const all = await page.getAnnotations();   // includes links & form widgets
```

Each `Annotation` has a stable `id` (its `/NM`), `type`, `rect`, colors, `opacity`,
`contents`, `author`, dates and type-specific geometry (`rects`, `inkList`, `line`, `vertices`).

Duplicate or move an annotation elsewhere with `annotationToInput`:

```ts
import { annotationToInput } from 'xpdfjs';
const input = annotationToInput(a);
if (input) await otherPage.addAnnotation({ ...input, id: undefined });
```

## Comment threads

```ts
const note = await page.addNote({ x: 520, y: 40 }, 'Is this right?', { author: 'Ada' });
await page.reply(note, 'Yes, checked.', { author: 'Grace' });

const thread = (await page.getAnnotations()).filter((a) => a.inReplyTo === note.id);
```

## Store them outside the PDF

Export and import as JSON, for example to keep comments in your database or to merge the comments of several people:

```ts
const items = await doc.exportAnnotations();          // JSON-safe, includes stamp artwork
await fetch('/api/comments', { method: 'POST', body: JSON.stringify(items) });

await doc.importAnnotations(items);                   // same ids are replaced, so importing twice is fine
```

## Pictures of annotations

```ts
const { rect, width, height, data } = await page.renderAnnotation(a.id, { scale: 2 });   // on a transparent background
const pdf = await page.getAnnotationAppearance(a.id);                                    // vector artwork, usable as a stamp
await page.render({ hideAnnotations: [a.id] });                                          // the page without it
```

## Flatten

```ts
await page.flatten();   // bake annotations + form fields into page content
await doc.flatten();
```
