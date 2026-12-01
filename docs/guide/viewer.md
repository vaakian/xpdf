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

With the `select` tool, users select text natively, and clicking an annotation
selects it (Delete removes it). `viewer.getSelectedText()` returns the current
selection.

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
