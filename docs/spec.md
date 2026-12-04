# xpdfjs — API Specification

Version 0.1 · Status: stable draft

This document specifies every public API of `xpdfjs`, its data model, coordinate
system, error model, threading model, and known limitations. The
[guides](./guide/getting-started.md) cover the same features by task.

---

## 1. Architecture

```
┌──────────────────────────────────────────────────────────────┐
│ PDFViewer (DOM)   canvas pages · canvas selection · tools     │
├──────────────────────────────────────────────────────────────┤
│ PDF · PDFDocument · PDFPage      async, plain-data API         │
├───────────────────────────────┬──────────────────────────────┤
│ local engine (same thread)    │ worker engine (RPC, postMessage)│
├───────────────────────────────┴──────────────────────────────┤
│ PdfiumEngine — synchronous, handle-based, serializable I/O    │
├──────────────────────────────────────────────────────────────┤
│ PDFium (C++) compiled to WebAssembly                          │
└──────────────────────────────────────────────────────────────┘
```

* **Every public method that touches PDFium returns a `Promise`.** The same code
  runs against an in-thread engine or a Web Worker (`PDF.useWorker`) without changes.
* All inputs and outputs are **plain, structured-clone-able data** (numbers,
  strings, arrays, `Uint8Array`, `Uint8ClampedArray`). There are no live native
  handles in user land.
* `PDFDocument` and `PDFPage` are thin objects that hold an id. They are cheap to
  keep around.

## 2. Conventions

### 2.1 Coordinate system ("page space")

Unless stated otherwise, every `Point` / `Rect` is in **page space**:

| Property | Value |
|---|---|
| Unit | PDF point (1/72 inch) |
| Origin | **top-left** corner of the page *as displayed* |
| Axes | x → right, y → down |
| Rotation | the page's own `/Rotate` is already applied |
| Crop | the visible (crop) box; origin is the crop box corner |

So a rect rendered at `scale` maps to CSS/canvas pixels with a plain
multiplication: `left = rect.x * scale`.

Raw PDF user space (origin bottom-left, unrotated) only appears in
`PDFPage.getBox/setBox` (`PdfBox`) and in the explicit converters
`page.toPdfPoint()` / `page.fromPdfPoint()`.

### 2.2 Colors

`ColorInput` = `'#rgb' | '#rrggbb' | '#rrggbbaa' | 'rgb(r,g,b)' | 'rgba(r,g,b,a)' | CSS name | { r, g, b, a? }`.
Colors returned by the API are `#rrggbb` strings. Opacity is always `0–1`.

### 2.3 Page references

`PageRef = PDFPage | number` (zero-based index; negative counts from the end in `getPage`).

### 2.4 Identity and lifetime

* A `PDFPage` object is **stable**: it keeps representing the same page after
  inserts / moves / deletes; `page.index` is updated. A deleted page throws on use.
* Annotation `id` is the annotation's `/NM` (unique name). Annotations created by
  xpdfjs always get one. Existing annotations without `/NM` get `#<object number>`.
* Page objects (`PageObject.index`) are positional and change after edits — re-read
  `getObjects()` after modifying content.
* Documents hold WebAssembly memory. Call `doc.close()` (or `await using doc = …`).

## 3. Errors

All failures reject with `PDFError` (`instanceof Error`) carrying a `code`:

| code | Meaning |
|---|---|
| `PASSWORD` | Document is encrypted and the password is missing/wrong |
| `FORMAT` | Not a PDF / corrupted beyond repair |
| `FILE` | File could not be read |
| `SECURITY` | Unsupported security handler, or encryption change failed |
| `PAGE` | Page index out of range / page failed to load |
| `CLOSED` | Document already closed (or worker terminated) |
| `NOT_FOUND` | Annotation / field / object / attachment does not exist |
| `INVALID_ARGUMENT` | Bad input (e.g. empty rect list, unsupported image) |
| `UNSUPPORTED` | Operation not supported for this object |
| `OPERATION_FAILED` | PDFium reported failure |

```ts
try { await PDF.open(bytes) } catch (e) {
  if (e instanceof PDFError && e.code === 'PASSWORD') askForPassword()
}
```

## 4. `PDF` (entry point)

| Member | Description |
|---|---|
| `PDF.init(options?: { wasmUrl?, wasmBinary? }): Promise<void>` | Configure where `pdfium.wasm` comes from (optional). Browser default: jsDelivr CDN pinned to the bundled version. Node default: read from `node_modules`. |
| `PDF.useWorker(worker: Worker, options?): Promise<void>` | Route all subsequent calls through a worker running `xpdfjs/worker`. |
| `PDF.addFallbackFont(source: PDFSource, { scripts?, names?, weight?, italic?, serif?, index? }?): Promise<void>` | A font for text whose font is not embedded, and for writing text the standard fonts lack. Applies to documents opened afterwards. See [Fonts & languages](./guide/fonts.md). |
| `PDF.open(source: PDFSource, { password?, onProgress?, signal?, fetch? }): Promise<PDFDocument>` | Open a document. `onProgress({ loaded, total? })`, `signal` and `fetch` (headers, credentials…) apply to downloads. |
| `PDF.create(): Promise<PDFDocument>` | New empty document. |
| `PDF.fromImages(images: Iterable<PDFSource>, { size?: 'fit' \| PaperName, margin?, dpi? }): Promise<PDFDocument>` | One image per page. PNG and JPEG everywhere; in browsers also WebP, AVIF, GIF… |
| `PDF.encodePNG(image: RenderedImage): Promise<Uint8Array>` | Encode pixels from `render()` / `extractImage()`. |
| `PDF.merge(sources: (PDFSource \| PDFDocument)[]): Promise<PDFDocument>` | Concatenate documents into a new one. |

`PDFSource = string | URL | ArrayBuffer | ArrayBufferView | Blob | Response`.
Strings are URLs in browsers, and URLs or file paths in Node.js.

## 5. `PDFDocument`

### 5.1 Properties

| Property | Type | |
|---|---|---|
| `pageCount` | `number` | |
| `pages` | `readonly PDFPage[]` | in order |
| `closed` | `boolean` | |

### 5.2 Pages

| Method | Returns |
|---|---|
| `getPage(index)` | `PDFPage` (sync) |
| `addPage({ width?, height?, size?: 'A4'\|'Letter'\|…, landscape?, at? })` | `Promise<PDFPage>` |
| `deletePages(...pages: PageRef[])` | `Promise<void>` |
| `movePage(page, to)` / `movePages(pages, to)` | `Promise<void>` — `to` is the index in the resulting document |
| `reorderPages(order: number[])` | `Promise<void>` — `order[i]` = current index of the page that ends up at `i` |
| `duplicatePage(page, at?)` | `Promise<PDFPage>` |
| `importPages(source: PDFDocument, { pages?, at? })` | `Promise<PDFPage[]>` |
| `extractPages(pages)` | `Promise<PDFDocument>` (new document) |
| `split(size = 1)` | `Promise<PDFDocument[]>` |
| `nUp({ cols, rows, width?, height? })` | `Promise<PDFDocument>` |
| `rotatePages(pages, degrees)` | `Promise<void>` |

`PageSizes` exports common sizes in points: `A3, A4, A5, Letter, Legal, Tabloid`.

### 5.3 Information

| Method | Returns |
|---|---|
| `getInfo()` | `Promise<DocumentInfo>` — `{ pageCount, version, isEncrypted, permissions, formType, isTagged, language? }` |
| `getMetadata()` | `Promise<Metadata>` — `title, author, subject, keywords, creator, producer, creationDate, modDate` + custom keys |
| `setMetadata(meta)` | `Promise<void>` — `undefined`/`null` values delete keys |
| `setLanguage(lang)` | `Promise<void>` |
| `getSignatures()` | `Promise<Signature[]>` — `{ subFilter, reason?, time?, contents, byteRange, coversDocument, docMDP? }`. `coversDocument: false` means bytes were appended after signing. Certificates are not validated. |
| `unlock(ownerPassword)` | `Promise<boolean>` — upgrade to owner permissions |

`Permissions` = `{ print, modify, copy, annotate, fillForms, extractForAccessibility, assemble, printHighQuality, raw }`.

### 5.4 Text & navigation

| Method | Returns |
|---|---|
| `getText(separator = '\n\f\n')` | `Promise<string>` |
| `search(query, SearchOptions)` | `Promise<SearchMatch[]>` |
| `searchIter(query, SearchOptions & { startPage? })` | `AsyncGenerator<SearchMatch>` — incremental, cancellable with `break` |
| `getOutline()` | `Promise<OutlineItem[]>` |
| `setOutline(items: OutlineInput[])` | `Promise<void>` — replaces the outline. `target`: page index or URL |
| `getNamedDestinations()` | `Promise<Record<string, LinkTarget>>` |

### 5.5 Editing

| Method | Returns |
|---|---|
| `loadFont(ttf: Uint8Array \| ArrayBuffer)` | `Promise<number>` font id for `addText({ font })`. Any script; only the glyphs used are embedded (TrueType outlines) |
| `measureText(text, { font?, fontSize?, maxWidth?, lineHeight? })` | `Promise<TextMetrics>` — `{ width, height, lines }`, wrapped when `maxWidth` is given |
| `addWatermark(text, { fontSize?, color?, opacity?, rotation?, font?, pages? })` | `Promise<void>` |
| `addHeaderFooter({ header?, footer?, fontSize?, font?, color?, margin?, startAt?, pages? })` | `Promise<void>` — `header` / `footer` = `{ left?, center?, right? }`; `{page}`, `{pages}`, `{title}`, `{date}` are substituted |
| `snapshot()` / `restore(snapshot)` | remember the document's state and return to it: undo for any edit. Document and page objects stay valid |
| `replaceText(search, replacement, { matchCase?, wholeWord?, fallbackFont? })` | `Promise<ReplaceTextResult>` — `{ replaced, skipped }` summed over pages |
| `redactText(query)` | `Promise<number>` — permanently removes every occurrence |
| `flatten({ forPrint? })` | `Promise<void>` — bake annotations & form fields into content |

### 5.6 Annotations

| Method | Returns |
|---|---|
| `getAnnotations({ all? })` | `Promise<Annotation[]>` of every page (links, widgets and pop-ups only with `all`) |
| `exportAnnotations()` | `Promise<AnnotationExport[]>` — JSON-safe, stamps include their artwork |
| `importAnnotations(items)` | `Promise<Annotation[]>` — same ids are replaced |

### 5.7 Forms

| Method | Returns |
|---|---|
| `getFormFields()` | `Promise<FormField[]>` |
| `setFormField(name, value: string \| boolean)` | `Promise<void>` — text/choice: string; checkbox: boolean; radio: export value |
| `fillForm(values: Record<string, string \| boolean>)` | `Promise<void>` |
| `getFormValues()` | `Promise<Record<string, string \| boolean>>` — the inverse of `fillForm` |

`FormField` = `{ name, type: 'text'|'checkbox'|'radio'|'combobox'|'listbox'|'button'|'signature'|'unknown', value, checked?, options?, readOnly, required, label?, multiline?, password?, maxLength?, fontSize?, editable?, exportValue?, widgets: { pageIndex, rect, annotationId }[] }`.

### 5.8 Attachments

| Method | Returns |
|---|---|
| `getAttachments()` | `Promise<Attachment[]>` — `{ index, name, size, description? }` |
| `getAttachmentData(attachment)` | `Promise<Uint8Array>` |
| `addAttachment(name, data: Uint8Array \| ArrayBuffer \| string, { description? })` | `Promise<void>` |
| `removeAttachment(attachment)` | `Promise<boolean>` |

### 5.9 Output & lifecycle

| Method | Returns |
|---|---|
| `save({ incremental?, version?, encrypt?, removeEncryption? })` | `Promise<Uint8Array>` |
| `toBlob(options?)` | `Promise<Blob>` (`application/pdf`) |
| `close()` / `[Symbol.asyncDispose]()` | `Promise<void>` |

`encrypt: { userPassword, ownerPassword, permissions?: Partial<Permissions> }` — AES-256.
`incremental: true` appends an update section (keeps existing digital signatures valid). The original bytes, including
replaced or redacted content, stay in the file. A normal save writes only what the document still uses.

## 6. `PDFPage`

### 6.1 Properties

`index`, `number` (1-based), `width`, `height`, `size`, `rotation` (`0|90|180|270`), `label?`, `document`.

### 6.2 Rendering

| Method | Returns |
|---|---|
| `render(RenderOptions)` | `Promise<RenderedImage>` — `{ width, height, data: Uint8ClampedArray (RGBA) }`, compatible with `new ImageData(data, width, height)` |
| `toPNG(RenderOptions)` | `Promise<Uint8Array>` |
| `toBlob(RenderOptions & { type?, quality? })` | `Promise<Blob>` — `image/png` (default); `image/jpeg` and `image/webp` in browsers |
| `renderAnnotation(id, { scale? })` | `Promise<RenderedImage & { rect }>` — one annotation on a transparent background |
| `renderToCanvas(canvas, RenderOptions)` | `Promise<RenderedImage>` — resizes the canvas |

`RenderOptions`:

| Option | Default | |
|---|---|---|
| `scale` | `1` | pixels per point |
| `dpi` | | `scale = dpi / 72` |
| `width` / `height` | | fit to pixel size (aspect preserved; both = contain) |
| `rotation` | `0` | extra clockwise rotation |
| `region` | | `Rect` tile in output orientation (points) — for tiled/zoomed rendering |
| `background` | `'#ffffff'` | any `ColorInput` or `'transparent'` |
| `annotations` | `true` | |
| `forms` | `true` | |
| `hideAnnotations` | | ids to leave out |
| `grayscale`, `printing`, `noSmoothing` | `false` | |

### 6.3 Geometry

| Method | |
|---|---|
| `getBox(name = 'crop')` / `setBox(name, PdfBox)` | `media | crop | bleed | trim | art`, raw user space |
| `toPdfPoint(point)` / `fromPdfPoint(point)` | page space ⇄ PDF user space |
| `crop(rect)` | show only this area (page space); content outside is hidden, not removed |
| `setRotation(r)` / `rotate(delta)` | |
| `delete()` / `moveTo(index)` | |

### 6.4 Text

| Method | Returns |
|---|---|
| `getText()` | `Promise<string>` |
| `getTextLayout()` | `Promise<TextLayout>` — `{ text, chars: TextChar[], lines: TextLine[] }` |
| `getCharIndexAt(point, tolerance = 4)` | `Promise<number>` (−1 if none) |
| `getTextRange(start, length)` | `Promise<TextRange>` |
| `getSelection(from, to)` | `Promise<TextRange \| null>` — caret-accurate selection between two points (same algorithm as the viewer) |
| `getTextInRect(rect)` | `Promise<string>` — marquee selection |
| `search(query, SearchOptions)` | `Promise<SearchMatch[]>` |
| `getStructure()` | `Promise<StructureElement[]>` — headings, paragraphs, tables and figures (`alt`) of tagged PDFs in reading order |
| `getLinks()` | `Promise<PageLink[]>` — link annotations + URLs detected in text |

* `TextChar` = `{ text, rect, fontSize, angle, generated, hyphen? }` (`generated` = synthesized space/line break; `hyphen` = end-of-line word break).
* `TextLine` = `{ text, start, end, rect, fontSize, words: TextWord[] }`; `TextWord` = `{ text, start, end, rect }`.
* `TextRange` = `{ pageIndex, start, length, text, rects }` — one rect per line fragment.
* `SearchOptions` = `{ matchCase?, wholeWord?, contextLength? = 30, limit? }`.
* `SearchMatch` = `TextRange & { context: { before, after } }`.
* `LinkTarget` = `{ type: 'url', url } | { type: 'page', pageIndex, x?, y?, zoom? } | { type: 'file', path } | { type: 'unknown' }`.

### 6.5 Annotations

| Method | Returns |
|---|---|
| `getAnnotations()` | `Promise<Annotation[]>` |
| `getAnnotation(id)` | `Promise<Annotation>` |
| `addAnnotation(AnnotationInput)` | `Promise<Annotation>` |
| `updateAnnotation(id, AnnotationPatch)` | `Promise<Annotation>` |
| `removeAnnotation(id \| annotation)` | `Promise<boolean>` |
| `highlight(what, { color?, opacity?, contents?, author?, style? })` | `Promise<Annotation[]>` |
| `underline(what, opts)` / `strikeout(what, opts)` | `Promise<Annotation[]>` |
| `addNote(point, text, { color?, author?, icon? })` | `Promise<Annotation>` |
| `addFreeText(rect, text, { fontSize?, fontColor?, backgroundColor?, textAlign?, borderWidth? })` | `Promise<Annotation>` |
| `addInk(strokes: Point[][], { color?, width?, opacity? })` | `Promise<Annotation>` |
| `addShape('square' \| 'circle', rect, { color?, fillColor?, width?, opacity? })` | `Promise<Annotation>` |
| `addLine(start, end, { color?, width?, arrow? })` | `Promise<Annotation>` |
| `addStamp(rect, StampName \| bytes)` | `Promise<Annotation>` — own artwork as PNG, JPEG or (vector) PDF |
| `reply(to, text, { author? })` | `Promise<Annotation>` — comment thread; replies carry `inReplyTo` and are not drawn |
| `getAnnotationAppearance(id)` | `Promise<Uint8Array \| null>` — the artwork as a single-page PDF |
| `addLink(rect, url \| { pageIndex })` | `Promise<Annotation>` |
| `flatten({ forPrint? })` | `Promise<void>` |

`what` = a search string (every match on the page), a `TextRange`/`SearchMatch`, or `Rect[]`.

`AnnotationInput` is a discriminated union on `type`:

| type | required fields | optional |
|---|---|---|
| `highlight` `underline` `squiggly` `strikeout` | `rects` | |
| `note` | `point` | `icon` (`Comment`, `Key`, `Note`, `Help`, `NewParagraph`, `Paragraph`, `Insert`) |
| `freetext` | `rect`, `text` | `fontSize`, `fontColor`, `textAlign`, `borderWidth` |
| `square` `circle` | `rect` | `fillColor`, `borderWidth` |
| `line` | `start`, `end` | `borderWidth`, `lineEndings: [LineEnding, LineEnding]` |
| `polygon` `polyline` | `vertices` | `fillColor`, `borderWidth` |
| `ink` | `inkList` | `borderWidth` |
| `stamp` | `rect` | `icon` (`Approved`, `Draft`, `Confidential`, …), `image` (PNG/JPEG/PDF) |
| `link` | `rect` + (`url` \| `pageIndex`) | |
| `redact` | `rects` | `fillColor`, `overlayText` |
| `caret` | `rect` | |

Common optional fields: `id`, `color`, `opacity`, `contents`, `author`, `subject`, `flags`, `inReplyTo`.
For `freetext`, `color` is the background.

`Annotation` (read model): `{ id, type, pageIndex, rect, color?, fillColor?, opacity, borderWidth?, contents?, author?, subject?, modified?, created?, flags, rects?, inkList?, line?, lineEndings?, vertices?, fontSize?, fontColor?, textAlign?, icon?, target?, fieldName?, inReplyTo?, overlayText? }`.
`annotationToInput(annotation)` converts it back to an `AnnotationInput` (duplicate, move to another page, re-create).

`AnnotationPatch`: `rect, color, fillColor (null clears), opacity, contents, author, subject, borderWidth, flags, rects, inkList, line, lineEndings, vertices, text, fontSize, fontColor, textAlign`.
Changing `rect` moves and scales whatever the annotation consists of: ink strokes, line ends, vertices, stamp artwork.
Markup quads are moved, not scaled.

### 6.6 Redaction

| Method | |
|---|---|
| `redact(what, { fill? = true })` | **Permanently** removes text, images and vector content under the areas, then paints black boxes. Returns the number of areas. |
| `markForRedaction(what, { overlayText? })` | Adds reviewable `redact` annotations (nothing removed yet). |
| `applyRedactions()` | Burns in all `redact` annotations on the page. |

Redaction removes content from the file — the text is no longer extractable after `save()`.

### 6.7 Content editing

| Method | Returns |
|---|---|
| `getObjects()` | `Promise<PageObject[]>` — `{ index, type: 'text'\|'path'\|'image'\|'shading'\|'form', bounds, text?, fontName?, fontSize?, fillColor?, strokeColor?, imageSize? }` |
| `removeObject(index)` / `moveObject(index, dx, dy)` | `Promise<void>` |
| `updateObject(index, { bounds?, fill?, stroke?, strokeWidth?, opacity? })` | `Promise<void>` — move, scale, recolour |
| `extractImage(index)` / `extractImages()` | decoded RGBA |
| `addText(text, AddTextOptions)` | `Promise<number>` object index. `{ x, y, fontSize?, font?, color?, opacity?, rotation?, lineHeight?, maxWidth?, align? }` — `(x, y)` = top-left of the first line; `\n` = new line; `maxWidth` wraps (also CJK); `align` works inside `maxWidth`, or around `x` without it |
| `addImage(pngOrJpeg, rect, { opacity? })` | `Promise<number>` |
| `drawRect(rect, DrawOptions)` / `drawEllipse(rect, DrawOptions)` | `Promise<number>` |
| `drawPath(points, DrawOptions & { close? })` / `drawLine(from, to, opts)` | `Promise<number>` |
| `addWatermark(text, opts)` | `Promise<void>` |
| `replaceText(search, replacement, opts)` | `Promise<ReplaceTextResult>` |
| `replaceTextRange({ start, length }, replacement, { fallbackFont? })` | `Promise<ReplaceTextResult>` — rewrite characters of `getTextLayout()`; `''` deletes |

`DrawOptions` = `{ fill?: ColorInput | null, stroke?: ColorInput | null, strokeWidth?, opacity? }`.
`StandardFont` = the 14 base fonts (`Helvetica`, `Times-Roman`, `Courier`, … bold/italic variants, `Symbol`, `ZapfDingbats`).

**Text replacement semantics.** Each match is removed glyph by glyph and the replacement is drawn at the original
baseline with the original size, angle and fill colour. The embedded font is reused if it can render every replacement
character (xpdfjs checks each glyph by rendering it). Otherwise `fallbackFont` is used; by default that is the standard
font closest to the original (serif, sans or mono, bold, italic), or a fallback font for other scripts. Pass a `loadFont()`
id to choose one.

The rest of the **line** is re-spaced: small differences go into the word spaces, so justified text stays justified.
Longer text first uses free space after the line, then tighter spaces, then slightly condensed glyphs. Text never moves
to another line. Reading order is kept, so search, selection and extraction keep working on the result.

### 6.8 Forms

| Method | Returns |
|---|---|
| `getFormFields()` | `Promise<FormField[]>` with a widget on this page |
| `addFormField(FormFieldInput)` | `Promise<FormField>` |

| `type` | fields |
|---|---|
| `text` | `rect`, `value?`, `multiline?`, `maxLength?`, `fontSize?`, `fontColor?` |
| `checkbox` | `rect`, `value?: boolean` |
| `radio` | `buttons: { value, rect }[]`, `value?` |
| `combobox` `listbox` | `rect`, `options: string[]`, `value?`, `fontSize?`, `fontColor?` |

All types: `name` (unique), `required?`, `readOnly?`, `borderColor?`, `backgroundColor?`, `borderWidth?`.

## 7. `PDFViewer`

```ts
new PDFViewer(container: HTMLElement, options?: ViewerOptions)
```

| Option | Default | |
|---|---|---|
| `zoom` | `'fit-width'` | number, `'fit-width'`, `'fit-page'` |
| `spread` | `'none'` | `'two'` (1-2, 3-4…) or `'cover'` (1, 2-3, 4-5…) |
| `gap` | `16` | px between pages |
| `textSelection` | `true` | glyph-accurate text selection drawn on canvas (see 7.1) |
| `selectionColor` | `rgba(0,110,255,.32)` | multiplied onto the page so text stays crisp |
| `formFilling` | `true` | fill in form fields on the page |
| `pageTheme` | `'light'` | `'dark'` (inverted) or `'sepia'`; screen only, never saved |
| `stickyTools` | `false` | keep shape, text, note and stamp tools active after one use |
| `maxPixelRatio` | `2` | cap on `devicePixelRatio` |
| `overscan` | `1` | viewport heights pre-rendered |
| `author` | | author of created annotations |
| `labels` | English | texts of the comment card and text boxes: `comment reply done delete close text page` |
| `requestText(kind)` | built-in editors | ask for note / text box content yourself |
| `openUrl(url)` | `window.open` | external link handler |

**State & navigation**

| Member | |
|---|---|
| `open(source \| PDFDocument, options?)` | load a document; takes all `OpenOptions` (password, progress, abort signal…). Documents the viewer opened are closed by it |
| `document`, `pageCount`, `currentPage`, `zoom`, `tool`, `spread`, `history`, `selectedAnnotation`, `searchMatches` | state |
| `setZoom(z, anchor?)`, `zoomIn()`, `zoomOut()` | `anchor` is `{ clientX, clientY }` and stays in place (default: the centre) |
| `setSpread(mode)`, `setPageTheme(theme)` | |
| `goToPage(index, point?, behavior?)`, `nextPage()`, `prevPage()` | |
| `reveal(pageIndex, rect, behavior?)` | scroll only if the area is not visible |
| `toClientRect(pageIndex, rect)`, `clientToPage(x, y)` | place your own UI next to content; locate drops and clicks |
| `find(query, opts)`, `findNext()`, `findPrevious()`, `goToMatch(i)`, `clearFind()` | matches are found again after edits |

**Editing.** Everything done through these members, and everything the reader does on the page, can be undone.

| Member | |
|---|---|
| `setTool(tool, style?)`, `setToolStyle(style)`, `toolStyle` | see 7.2 |
| `createAnnotation(pageIndex, input)`, `updateAnnotation(a, patch, { merge? })`, `removeAnnotation(a)` | like the `PDFPage` methods; `merge` joins a series of changes into one undo step |
| `duplicateAnnotation(a)`, `replyTo(a, text)` | |
| `selectAnnotation(a)`, `deleteSelectedAnnotation()` | |
| `openAnnotation(a)` | scroll to it and open its editor: the text of a text box, otherwise the comment card |
| `markSelection(style, { color, opacity, contents, overlap }?)` | `highlight underline strikeout squiggly redact` for the selected text. Replaces markup of the same style under it (comments are kept), unless `overlap` is `'stack'` |
| `setFormField(name, value)` | |
| `edit(label, (doc) => …)` | run any document API calls as one undoable step (see 7.3) |
| `undo()`, `redo()` | resolve to `false` when there is nothing to do |
| `flush()` | finish open text editors and wait for pending changes. Call it before `document.save()` |
| `refresh(pageIndex?)`, `reload()` | show changes you made with the document API outside `edit()`: page content / page structure |
| `print({ pages, dpi, onProgress }?)` | the browser's print dialog; also exported as `printDocument(doc, options)` |

**Text selection**

| Member | |
|---|---|
| `getSelection()` | `ViewerSelection \| null` — `{ text, ranges: { pageIndex, start, end, text, rects }[] }` |
| `getSelectedText()`, `copySelection()` | selected text / write it to the clipboard |
| `selectText(pageIndex, start, end)`, `selectAll(pageIndex?)`, `clearSelection()` | programmatic selection |

**Lifecycle:** `on(event, handler)` (returns an unsubscribe function), `off`, `destroy()`.

| Event | Payload | |
|---|---|---|
| `load` | `{ document }` | opened, or the page list changed |
| `pagechange` `zoomchange` `toolchange` | `{ pageIndex }` `{ zoom }` `{ tool }` | |
| `scroll` | `{ scrollTop, scrollLeft }` | at most once per frame; reposition your overlays |
| `selectionchange` | `{ text, pageIndex, selection }` | after the gesture ended |
| `annotationcreate` `annotationupdate` `annotationremove` | `{ annotation }` | also fired by undo and redo, so they can drive a sync |
| `annotationselect` | `{ annotation }` | `null` when deselected |
| `formchange` | `{ name, value }` | |
| `documentchange` | `{ pages }` | any change made through the viewer; `pages` is `null` when the page list changed |
| `historychange` | `{ canUndo, canRedo, undoLabel, redoLabel }` | |
| `searchchange` | `{ query, total, current, match }` | |
| `pagerender` `error` | `{ pageIndex }` `{ error }` | |

**Styling.** The viewer injects one `<style>` (`VIEWER_CSS`). Override the variables `--xpdf-bg`, `--xpdf-accent`,
`--xpdf-page-shadow`, `--xpdf-card-bg`, `--xpdf-card-text`, `--xpdf-font`, or any `.xpdf-*` class.

### 7.1 Text selection model

The viewer has **no DOM text layer** (only a short-lived proxy for the context menu, see *Interaction*). Text selection works like this:

1. **Geometry.** For each visible page, `page.getTextLayout()` is fetched once. It holds PDFium's own glyph boxes,
   the same data used to render, so selection can't drift from the glyphs.
2. **Hit-testing** (`hitOffset`) picks the nearest line. Within that line it returns the caret boundary between the
   two glyphs whose centres surround the pointer, projected onto the line's reading direction. This means it also
   works for rotated and vertical text.
3. **Drawing.** The selection is painted on a per-page overlay `<canvas>` (`.xpdf-highlight`, `mix-blend-mode: multiply`).
   There is one band per line, stretched to the line height, and the bands are filled as a single path so they never
   double-paint.
4. **Interaction.**
   - Drag to select, across pages, with auto-scroll near the edges.
   - Double-click selects a word, triple-click a line, Shift+click extends the selection.
   - The pointer becomes an I-beam over text.
   - Ctrl/⌘+A selects the current page. Ctrl/⌘+C copies (`copy` event) and Esc clears.
   - Right-click opens the browser's **native** text menu. On the press, a transparent element holding the selected
     text (`.xpdf-menu-proxy`) is placed under the pointer and selected in the DOM. It is removed on the next press or
     selection change. Outside the selection, macOS selects the word under the pointer and other platforms clear the
     selection; links keep their own menu. Call `preventDefault()` on `contextmenu` to show a custom menu.
5. **Text.** Copied text uses `\n` between lines. End-of-line hyphens are removed when the selection continues on the
   next line (`com-` + `pile` → `compile`).

Markup tools (`highlight`, `underline`, `strikeout`, `squiggly`, `redact`) use the same mechanism. They preview in the
tool colour and turn each page's range into an annotation (or a redaction) on release.

The helpers `hitOffset`, `charAt`, `isOverText`, `rangeRects`, `rangeText`, `wordRange` and `lineRange` are exported,
so a custom UI can reuse the same geometry on top of `getTextLayout()`.

### 7.2 Tools

| Tool | What it does | Uses |
|---|---|---|
| `select` | select text, pick / move / resize annotations, fill in forms, follow links | |
| `pan` | drag to scroll (the middle mouse button does this with any tool) | |
| `edit` | click a line of text to rewrite it in place; click an image to move, resize or delete it | |
| `highlight` `underline` `strikeout` `squiggly` | drag across text | `color`, `opacity` |
| `ink` | draw. Strokes that follow closely become one annotation, so handwriting stays together | `color`, `width`, `opacity` |
| `eraser` | drag over drawings, shapes and markup to remove them | |
| `rect` `ellipse` `line` `arrow` | drag; Shift gives squares, circles and 45° steps | `color`, `fillColor`, `width`, `opacity` |
| `text` | click and type. Double-click a text box to change it | `color`, `fontSize`, `opacity` |
| `note` | click and type a comment | `color` |
| `stamp` | click to place an image, PDF artwork or standard stamp | `stamp: { image, width, height }` |
| `redact` `redact-area` | remove text / an area **for good** (until undone) | |

| Keys (viewer focused) | |
|---|---|
| Ctrl/⌘+Z · Shift+Ctrl/⌘+Z or Ctrl+Y | undo · redo |
| arrows · Shift+arrows | move the selected annotation by 1 pt · 10 pt |
| Delete · Enter | remove · open the selected annotation |
| Ctrl/⌘+D · Ctrl/⌘+C · Ctrl/⌘+V | duplicate · copy · paste an annotation |
| Ctrl/⌘ +/−/0 | zoom in · out · 100% |
| Esc | cancel a drag, then deselect, then return to `select` |

Ctrl/⌘ + wheel or a trackpad pinch zoom at the pointer. On touch screens one finger scrolls,
two fingers zoom, a tap picks an annotation and a long press selects a word.

### 7.3 History

Annotation and form changes are undone by applying the reverse change, which is cheap. `edit()` works differently and
keeps a `doc.snapshot()`: it can undo everything, but holds a copy of the file in memory. The history keeps
at most 200 steps and 256 MB of snapshots; the oldest steps go first. Opening another document clears it.

Inside `edit(label, fn)` use the `PDFDocument` that `fn` receives. Viewer methods that edit wait for the running step
and would never finish.

## 8. Threading

* **In-thread (default)**: simplest; heavy pages block the thread while rendering.
* **Worker**: `await PDF.useWorker(new Worker(...))`. Results containing pixel
  buffers or PDF bytes are transferred (zero-copy). Inputs are copied.
* The engine is single-threaded: calls are serialized in submission order.

## 9. Memory

* Opening a document copies its bytes into the WebAssembly heap for as long as it
  is open.
* Rendered images are copied out of the heap. Nothing returned by the API keeps
  WebAssembly memory alive.
* `close()` frees everything belonging to that document. The viewer evicts canvases
  of pages far outside the viewport.

## 10. Limitations

* XFA forms are reported (`formType`) but not rendered as XFA.
* Digital signatures are preserved with `save({ incremental: true })`, but there is no signing or validation API.
* `replaceText` re-spaces the line it changes but does not re-wrap paragraphs.
* Standard fonts cover Latin-1 only; other scripts need `PDF.addFallbackFont()` or `doc.loadFont()`.
* Free-text annotations are drawn in Helvetica, or in a fallback font when the text needs one.
* Fonts with PostScript outlines (`.otf`) are embedded completely when used for writing.
