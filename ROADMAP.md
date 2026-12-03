# Roadmap

Each milestone = feature + tests + docs section, committed & pushed to `main`.

- [x] M0 — Repository scaffold
- [x] M1 — Core: engine bootstrap (Node + browser), open/close, metadata, render, PNG, save, encryption, page ops (add/delete/move/rotate/import/merge/split/n-up)
- [x] M2 — Text: extraction, char/word/line geometry, selection, search, links, outline
- [x] M3 — Annotations: read/create/update/delete (highlight, underline, strikeout, ink, square, circle, line, free text, note, stamp, link), forms, redaction
- [x] M4 — Editing: page ops (insert/delete/move/rotate/merge/split/import), page objects (text/image/path), text replace, redaction, outline, attachments, encryption
- [x] M5 — Worker backend: same API off the main thread
- [x] M6 — Viewer (`PDFViewer`): virtualized pages, text-layer selection, search highlight, annotation tools
- [x] M7 — Docs site (VitePress) + SPEC + demo app
- [x] M8 — CI (typecheck/test/build) + GitHub Pages
- [x] M9 — Deeper core: text reflow, every field type, signatures, structure tree, comment threads, images to PDF, snapshots
- [x] M10 — Viewer for real work: undo/redo, handles, in-page forms, in-place text editing, comment cards, page layouts, printing
- [x] M11 — Fonts: fallback fonts for unembedded and non-Latin text, subsetting
- [x] M12 — New demo: modes, pen tray, live code panel, page organiser, signing

## Not there yet

- npm release
- Creating and validating digital signatures
- OCR of scanned pages
- Editing whole paragraphs across lines
- Automated tests in Firefox and Safari
