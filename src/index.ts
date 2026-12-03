export { PDF, type InitOptions } from './core/pdf';
export { PDFDocument, PageSizes, type AddPageOptions, type ImportPagesOptions, type PageRef, type DocumentSnapshot } from './core/document';
export { PDFPage } from './core/page';
export { PDFError, type PDFErrorCode } from './core/errors';
export { annotationToInput } from './core/annotation-io';
export { parseColor, toHex } from './core/color';
export type { WasmOptions } from './engine/loader';
/** URL of the PDFium wasm binary on jsDelivr that matches the bundled glue code. */
export const PDFIUM_WASM_CDN_URL = 'https://cdn.jsdelivr.net/npm/@embedpdf/pdfium@2.15.1/dist/pdfium.wasm';
export type { PDFSource } from './core/source';
export type * from './core/types';
export {
  PDFViewer,
  VIEWER_CSS,
  type ViewerOptions,
  type ViewerEvents,
  type ViewerTool,
  type ToolStyle,
  type ZoomMode,
  type TextPosition,
  type ViewerSelection,
  type SpreadMode,
  type PageTheme,
  type PagePosition,
  type MarkupStyle,
  type ViewerLabels,
  type HistoryState,
  printDocument,
  type PrintOptions,
} from './viewer';
/** Glyph-accurate hit-testing & selection helpers for building custom UIs on top of `page.getTextLayout()`. */
export { hitOffset, charAt, isOverText, rangeRects, rangeText, wordRange, lineRange } from './core/text-geometry';
