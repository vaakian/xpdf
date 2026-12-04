# Viewer

`PDFViewer` is a complete, framework-agnostic viewer. Give it an element with a
size and it does the rest.

```html
<div id="viewer" style="height: 100vh"></div>
```

```ts
import { PDFViewer } from 'xpdfjs';

const viewer = new PDFViewer(document.getElementById('viewer')!, {
  zoom: 'fit-width',
  author: 'Ada',
});
await viewer.open(file);
```

The viewer brings the page interactions; buttons and menus are yours. Everything below works from a toolbar you build.
The [demo](https://vaakian.github.io/xpdf/demo/) is a complete example: every call it makes shows up in its code panel, and the
[source](https://github.com/vaakian/xpdf/tree/main/demo/src) is plain TypeScript without a framework.

## Navigation & zoom

```ts
viewer.goToPage(4);
viewer.nextPage(); viewer.prevPage();
viewer.setZoom(1.5); viewer.setZoom('fit-page'); viewer.zoomIn();
viewer.setSpread('cover');            // book view: 1, 2-3, 4-5 …
viewer.setPageTheme('dark');          // on screen only
viewer.on('pagechange', ({ pageIndex }) => …);
```

Ctrl/⌘ + wheel and pinching zoom at the pointer. Pages stay sharp at any zoom: when a page gets too large for one
bitmap, the visible part is rendered separately.

## Search

```ts
const total = await viewer.find('pdfium');
viewer.findNext(); viewer.findPrevious(); viewer.clearFind();
viewer.on('searchchange', ({ current, total, match }) => …);

// a result list
viewer.searchMatches.map((m, i) => button(m.context.before, m.text, m.context.after, () => viewer.goToMatch(i)));
```

## Tools

```ts
viewer.setTool('highlight', { color: '#ffd400' });
viewer.setTool('arrow', { color: '#e53935', width: 3 });
viewer.setToolStyle({ color: 'navy' });     // change the style of the current tool
```

`select pan edit highlight underline strikeout squiggly ink eraser rect ellipse line arrow text note stamp redact redact-area`
— see the [reference](../spec.md#_7-2-tools) for what each one does and which style it uses.

Marking text that is already marked replaces the old mark instead of piling up: another colour takes over its part, the
same colour only fills the gaps. Highlights with comments are never deleted, they change colour.
`viewer.markSelection('highlight', { color, overlap: 'stack' })` puts one on top of the other.

With the select tool, annotations can be dragged, resized, nudged with the arrow keys, duplicated and deleted.
Double-click a text box to change its text, or anything else to comment on it. Notes open with one click.

A signature or logo is a stamp:

```ts
viewer.setTool('stamp', { stamp: { image: pngBytes, width: 160, height: 60 } });
```

## Undo & redo

Everything readers do on the page can be undone with Ctrl/⌘+Z. Your own buttons get the same for free when they go
through the viewer:

```ts
await viewer.createAnnotation(0, { type: 'stamp', rect, icon: 'Approved' });
await viewer.updateAnnotation(viewer.selectedAnnotation!, { color: 'red' });
await viewer.setFormField('email', 'ada@example.com');

// any document API call, as one step. If it throws, nothing is changed.
await viewer.edit('Delete page', (doc) => doc.deletePages(viewer.currentPage));
await viewer.edit('Watermark', (doc) => doc.addWatermark('DRAFT'));

viewer.on('historychange', ({ canUndo, undoLabel }) => {
  undoButton.disabled = !canUndo;
  undoButton.title = undoLabel ? `Undo ${undoLabel}` : 'Undo';
});
undoButton.onclick = () => viewer.undo();
```

## Forms

Form fields can be filled in right on the page: text, checkboxes, radio buttons and lists. Tab moves between them.

```ts
viewer.on('formchange', ({ name, value }) => …);
await viewer.document!.getFormValues();     // { name: 'Ada', agree: true }
```

## Editing the page content

The `edit` tool turns text lines and images into editable objects. Click a line, type, press Enter: the line is
rewritten in its own font where possible, and the words after the change move over.

```ts
viewer.setTool('edit');
```

## Saving & printing

```ts
await viewer.flush();                       // finish text that is still being typed
const bytes = await viewer.document!.save();

await viewer.print();
```

`documentchange` fires after every change, which is what an autosave needs:

```ts
viewer.on('documentchange', debounce(save, 1000));
```

## Your own UI on the page

`toClientRect` says where something is on screen. A toolbar that follows the text selection:

```ts
const place = () => {
  const range = viewer.getSelection()?.ranges[0];
  bar.hidden = !range;
  if (!range) return;
  const r = viewer.toClientRect(range.pageIndex, range.rects[0]);
  bar.style.translate = `${r.left}px ${r.top - 44}px`;
};
viewer.on('selectionchange', place);
viewer.on('scroll', place);
bar.querySelector('.mark')!.onclick = () => viewer.markSelection('highlight', { color: '#ffd400' });
```

`clientToPage(x, y)` is the way back, for example to find out where a file was dropped.

## Text selection

Selection is computed from PDFium's glyph boxes and drawn on a canvas overlay. There is no invisible DOM
text layer, so the highlight always sits exactly on the glyphs, at any zoom and on rotated pages.

| Gesture | Result |
|---|---|
| drag | select (works across pages; auto-scrolls at the edges) |
| double-click / triple-click | word / line |
| Shift+click | extend the selection |
| right-click (Ctrl+click on macOS) | the browser's own text menu for the selection: Copy, Search, Look Up… |
| Ctrl/⌘+C · Ctrl/⌘+A · Esc | copy · select page · clear |

```ts
viewer.on('selectionchange', ({ text, selection }) => console.log(text, selection?.ranges));
viewer.getSelectedText();
await viewer.copySelection();
await viewer.selectText(match.pageIndex, match.start, match.start + match.length);
viewer.clearSelection();

new PDFViewer(el, { selectionColor: 'rgba(255, 120, 0, .35)' });   // or textSelection: false
```

Right-clicking a word outside the selection selects it on macOS; on other platforms it clears the selection.
To show your own menu instead, handle the standard event:

```ts
el.addEventListener('contextmenu', (e) => {
  if (!viewer.getSelectedText()) return;
  e.preventDefault();
  showMyMenu(e.clientX, e.clientY);
});
```

## Changes made outside the viewer

If you change the document directly, without `viewer.edit()`, tell the viewer to show it. Such changes are not part of
the undo history.

```ts
await viewer.document!.getPage(0).addStamp(rect, 'Approved');
await viewer.refresh(0);

await viewer.document!.addPage();
viewer.reload();    // page structure changed
```

## Styling

Override CSS variables or classes:

```css
#viewer {
  --xpdf-bg: #2b2b2b;          /* around the pages */
  --xpdf-accent: #0a6cff;      /* handles, focus, form fields */
  --xpdf-page-shadow: none;
  --xpdf-card-bg: #232326;     /* comment card */
  --xpdf-card-text: #f4f4f5;
}
```

The built-in texts can be translated:

```ts
new PDFViewer(el, { labels: { comment: '添加批注…', reply: '回复…', done: '完成', delete: '删除' } });
```

## React example

```tsx
function PdfView({ src }: { src: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewer = new PDFViewer(ref.current!);
    viewer.open(src);
    return () => void viewer.destroy();
  }, [src]);
  return <div ref={ref} style={{ height: '100%' }} />;
}
```
