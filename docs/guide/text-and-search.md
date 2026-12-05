<script setup>
import PdfMotionDemo from '../.vitepress/theme/PdfMotionDemo.vue';
</script>

# Text, selection & search

## Extraction

```ts
await page.getText();                 // page text
await doc.getText();                  // whole document (pages separated by \n\f\n)
```

## Geometry

```ts
const layout = await page.getTextLayout();
for (const line of layout.lines) {
  console.log(line.text, line.rect, line.fontSize);
  for (const word of line.words) console.log(word.text, word.rect);
}
layout.chars[42];       // { text, rect, fontSize, angle, generated }
layout.lines[0].color;  // also fontName
```

Rects are in page space: multiply by your zoom to draw them.

### Building your own selection UI

The viewer's glyph-accurate helpers are exported:

```ts
import { hitOffset, rangeRects, rangeText, wordRange } from 'xpdfjs';

const a = hitOffset(layout, downPoint)!;   // caret between glyphs
const b = hitOffset(layout, movePoint)!;
const [s, e] = [Math.min(a, b), Math.max(a, b)];
for (const r of rangeRects(layout, s, e)) ctx.fillRect(r.x * zoom, r.y * zoom, r.width * zoom, r.height * zoom);
copy(rangeText(layout, s, e));             // de-hyphenated, \n between lines
```

## Selection

```ts
// like a mouse drag from → to (page space)
const sel = await page.getSelection({ x: 72, y: 120 }, { x: 400, y: 180 });
sel?.text;   // selected text
sel?.rects;  // one rect per line — draw these as the selection highlight

await page.getCharIndexAt({ x: 100, y: 130 });            // hit-test
await page.getTextRange(start, length);                   // text + rects of a range
await page.getTextInRect({ x: 50, y: 50, width: 200, height: 100 }); // marquee
```

## Search

<PdfMotionDemo mode="search" />

```ts
const matches = await doc.search('pdfium', { matchCase: false, wholeWord: true, limit: 100 });
matches[0];
// { pageIndex, start, length, text, rects, context: { before, after } }

// incremental — stop whenever you like
for await (const m of doc.searchIter('invoice', { startPage: 3 })) {
  show(m);
  if (enough) break;
}
```

Turn a match into an annotation directly: `await page.highlight(match)`.

## Links & outline

```ts
const links = await page.getLinks();
// [{ rect, source: 'annotation' | 'text', target: { type: 'url', url } | { type: 'page', pageIndex, x?, y? } }]

const toc = await doc.getOutline();     // [{ title, target, children }]
await doc.getNamedDestinations();       // { 'chapter-2': { type: 'page', pageIndex, y } }
await doc.setOutline([{ title: 'Chapter 1', target: 0, children: [{ title: 'Website', target: 'https://…' }] }]);
```

## Tagged PDFs

```ts
const tree = await page.getStructure();
// [{ type: 'H1', text: 'Introduction', children: [] }, { type: 'Figure', alt: 'Sales by region', children: [] }, …]
```

Tagged documents say what their text *is*: headings, paragraphs, tables, figures with a description. That is the best
source for accessible output or for feeding documents to a language model. Untagged documents return an empty list.
