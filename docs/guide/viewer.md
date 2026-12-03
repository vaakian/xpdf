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

## Navigation & zoom

```ts
viewer.goToPage(4);
viewer.nextPage(); viewer.prevPage();
viewer.setZoom(1.5); viewer.setZoom('fit-page'); viewer.zoomIn();
viewer.on('pagechange', ({ pageIndex }) => …);
```

Ctrl/⌘ + mouse wheel zooms, and Ctrl/⌘ +/− works when the viewer has focus.

## Search

```ts
const total = await viewer.find('pdfium');
viewer.findNext(); viewer.findPrevious(); viewer.clearFind();
viewer.on('searchchange', ({ current, total, match }) => …);
```

## Tools

```ts
viewer.setTool('highlight', { color: '#ffd400' });
// select | pan | highlight | underline | strikeout | squiggly | ink | rect | ellipse | note | text | redact | redact-area
viewer.on('annotationcreate', ({ annotation }) => save(annotation));
```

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

Clicking an annotation (without dragging) selects it, and Delete removes it.

## Editing through the document API

The viewer exposes the `PDFDocument` it shows. After changing content, ask it to
re-render:

```ts
await viewer.document!.getPage(0).addStamp(rect, 'Approved');
await viewer.refresh(0);

await viewer.document!.addPage();
viewer.reload();    // page structure changed
```

## Styling

Override CSS variables or classes:

```css
#viewer { --xpdf-bg: #2b2b2b; --xpdf-gap: 24px; }
.xpdf-search-layer div.current { background: rgba(0, 200, 120, .5); }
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
