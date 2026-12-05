# AGENTS.md

xpdfjs: a TypeScript PDF toolkit on PDFium WebAssembly (render, text, search, annotate, edit, redact, forms, save). Runs in browsers and Node >= 18. ESM package with a CJS build.

## Commands

- `npm run typecheck`: `tsc --noEmit`
- `npm test`: vitest (Node, uses `tests/fixtures`)
- `npm run build`: tsup, writes `dist/` including `pdfium.wasm`
- `npm run e2e` / `npm run e2e:viewer`: Playwright browser tests. Run `build` first.
- `npm run e2e:docs`: Playwright test of the docs site and its animated demos. Run `docs:build` first.
- `npm run demo`: build and start the demo app in `demo/`
- `npm run docs:dev`: VitePress docs in `docs/`

CI runs typecheck, test, build and the e2e viewer and docs tests. Run the first three before finishing a change.

## Layout

- `src/core/`: public API (`PDF`, document, page, types, fonts, text geometry, reflow)
- `src/engine/`: low-level PDFium bindings and memory handling. Core calls into it.
- `src/worker/`: Web Worker backend (`PDF.useWorker()`). It must expose the same API as the main-thread backend, so a new engine call needs a protocol, host and client entry.
- `src/viewer/`: the drop-in `PDFViewer` (DOM, text layer, annotation tools, forms, undo, print)
- `tests/`: `*.test.ts` per area, plus `tests/browser/` for Playwright
- `docs/spec.md`: API spec. `ROADMAP.md`: milestones.
- `scratch/` is gitignored. Use it for throwaway experiments and never commit from it.

## Conventions

- The API is async and typed, and returns plain data.
- All geometry is top-left origin, in points. Convert from PDFium's bottom-left origin at the engine boundary.
- Free every PDFium allocation (see `src/engine/memory.ts`). Leaks matter in a long-lived viewer.
- Edits write real PDF objects (annotations with appearance streams, subset fonts). Redaction must remove content, not cover it.
- A feature ships with tests and a docs update. Update `docs/spec.md` when the public API changes.
- The README has translations in `i18n/` (zh-CN, ja, fr). Keep them in sync when you change the English README.
- Use imperative commit messages with a prefix, such as `feat:`, `fix:`, `docs:` or `test:`.
