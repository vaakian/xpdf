# Annotations

All annotations are real PDF annotations with generated appearance streams, so
they look the same in Acrobat, Chrome, Preview, etc.

## Shortcuts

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
await page.addStamp(rect, 'Approved');                       // or PNG/JPEG bytes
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

## Flatten

```ts
await page.flatten();   // bake annotations + form fields into page content
await doc.flatten();
```
