# Rendering

```ts
const img = await page.render({ scale: 2 });        // { width, height, data: Uint8ClampedArray (RGBA) }
ctx.putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
```

| Option | Example | Notes |
|---|---|---|
| `scale` | `2` | pixels per point |
| `dpi` | `300` | same as `scale: 300 / 72` |
| `width` / `height` | `{ width: 200 }` | thumbnails; both = fit inside |
| `rotation` | `90` | extra rotation on top of the page's own |
| `region` | `{ x, y, width, height }` | render a tile (points, output orientation) — great for deep zoom |
| `background` | `'transparent'`, `'#f5f5f5'` | |
| `annotations` / `forms` | `false` | hide annotation / form appearance |
| `hideAnnotations` | `[a.id]` | leave out some annotations |
| `grayscale`, `printing`, `noSmoothing` | `true` | |

## Outputs

```ts
await page.toPNG({ dpi: 144 });               // Uint8Array (PNG)
await page.toBlob({ width: 300 });            // Blob image/png → URL.createObjectURL
await page.toBlob({ dpi: 200, type: 'image/jpeg', quality: 0.9 });   // JPEG / WebP in browsers
await page.renderToCanvas(canvas, { scale }); // sizes and fills the canvas
```

## Print

```ts
import { printDocument } from 'xpdfjs';
await printDocument(doc, { pages: [0, 1], dpi: 300 });   // opens the browser's print dialog
```

## Crisp canvases

```ts
const zoom = 1.25;
const dpr = window.devicePixelRatio;
await page.renderToCanvas(canvas, { scale: zoom * dpr });
canvas.style.width = `${page.width * zoom}px`;
canvas.style.height = `${page.height * zoom}px`;
```

## Tiles

```ts
// 512×512 px tile at 4× zoom whose top-left is at (100pt, 200pt)
const tile = await page.render({ scale: 4, region: { x: 100, y: 200, width: 128, height: 128 } });
```
