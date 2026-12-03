import type { PDFDocument } from '../core/document';
import type { PDFPage } from '../core/page';
import type { Annotation, ColorInput, Point, Rect, SearchMatch, StampName, TextLayout } from '../core/types';
import type { ViewerLabels } from './editors';
import type { HistoryState } from './history';

export type ZoomMode = number | 'fit-width' | 'fit-page';

/** Pages side by side: none, pairs (1-2, 3-4…) or pairs after a cover page (1, 2-3, 4-5…). */
export type SpreadMode = 'none' | 'two' | 'cover';

/** How page colours are shown. Affects the screen only, never the document. */
export type PageTheme = 'light' | 'dark' | 'sepia';

/** Interaction mode of the viewer. */
export type ViewerTool =
  | 'select'
  | 'pan'
  | 'edit'
  | 'highlight'
  | 'underline'
  | 'strikeout'
  | 'squiggly'
  | 'ink'
  | 'eraser'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'note'
  | 'text'
  | 'stamp'
  | 'redact'
  | 'redact-area';

export interface ToolStyle {
  color?: ColorInput;
  /** Fill of rectangles and ellipses. */
  fillColor?: ColorInput;
  /** Stroke width for ink / shapes. */
  width?: number;
  opacity?: number;
  fontSize?: number;
  /** What the `stamp` tool places, centred on the click. Sizes are in points. */
  stamp?: { image: StampName | Uint8Array; width: number; height: number };
}

export interface ViewerOptions {
  /** Initial zoom. Default `'fit-width'`. */
  zoom?: ZoomMode;
  /** Two-page layouts. Default `'none'`. */
  spread?: SpreadMode;
  /** Gap between pages in CSS px. Default 16. */
  gap?: number;
  /** Enable text selection (drawn natively on canvas from PDFium glyph boxes). Default true. */
  textSelection?: boolean;
  /** Text selection colour. Default `rgba(0, 110, 255, 0.32)` (multiplied onto the page). */
  selectionColor?: string;
  /** Let readers fill in form fields on the page. Default true. */
  formFilling?: boolean;
  /** Show the page inverted (`dark`) or tinted (`sepia`). Default `'light'`. */
  pageTheme?: PageTheme;
  /** Keep shape, text, note and stamp tools active after use instead of returning to `select`. Default false. */
  stickyTools?: boolean;
  /** Upper bound for devicePixelRatio used when rendering (memory vs sharpness). Default 2. */
  maxPixelRatio?: number;
  /** Pages rendered beyond the viewport, in viewport heights. Default 1. */
  overscan?: number;
  /** Author name written into created annotations. */
  author?: string;
  /** Texts of the built-in comment card and text boxes. */
  labels?: Partial<ViewerLabels>;
  /** Ask for note / text box content yourself instead of using the built-in editors. */
  requestText?: (kind: 'note' | 'text') => Promise<string | null> | string | null;
  /** Open external links. Default: `window.open(url, '_blank', 'noopener')`. */
  openUrl?: (url: string) => void;
}

/** A position between two characters of a page. */
export interface TextPosition {
  pageIndex: number;
  /** Caret offset: `offset` sits before character `offset`. */
  offset: number;
}

/** The current text selection, split per page. */
export interface ViewerSelection {
  text: string;
  ranges: { pageIndex: number; start: number; end: number; text: string; rects: Rect[] }[];
}

export interface ViewerEvents {
  /** Document loaded (or re-laid out after pages were added, removed, moved or rotated). */
  load: { document: PDFDocument };
  /** The page most visible in the viewport changed. */
  pagechange: { pageIndex: number };
  zoomchange: { zoom: number };
  toolchange: { tool: ViewerTool };
  /** The view moved or zoomed; fires at most once per frame. Use it to keep your own overlays in place. */
  scroll: { scrollTop: number; scrollLeft: number };
  /** Text selection changed. `text` is empty when the selection was cleared. */
  selectionchange: { text: string; pageIndex: number | null; selection: ViewerSelection | null };
  annotationcreate: { annotation: Annotation };
  annotationupdate: { annotation: Annotation };
  annotationselect: { annotation: Annotation | null };
  annotationremove: { annotation: Annotation };
  /** A form field was filled in. */
  formchange: { name: string; value: string | boolean };
  /** The document was modified through the viewer, undo and redo included. `pages` is null when any page may have changed. */
  documentchange: { pages: number[] | null };
  historychange: HistoryState;
  searchchange: { query: string; total: number; current: number; match: SearchMatch | null };
  /** A page finished rendering. */
  pagerender: { pageIndex: number };
  error: { error: unknown };
}

/** @internal */
export interface PageView {
  page: PDFPage;
  el: HTMLDivElement;
  /** Rendered page bitmap. */
  canvas: HTMLCanvasElement | null;
  /** Pixels per point of `canvas`. */
  renderScale: number;
  renderedZoom: number;
  /** Full-resolution tile over the visible part, when the page is too large for one canvas. */
  detail: HTMLCanvasElement | null;
  /** Overlay canvas for selection + search highlights (multiplied onto the page). */
  hl: HTMLCanvasElement | null;
  linkLayer: HTMLDivElement;
  formLayer: HTMLDivElement;
  uiLayer: HTMLDivElement;
  /** Increased when the page changed, so results of older work are recognised. */
  rev: number;
  dirty: boolean;
  /** Links and form controls are up to date. */
  layersBuilt: boolean;
  /** Annotations left out while they are being edited. */
  hidden: Set<string>;
  annotations: Promise<Annotation[]> | null;
  layout: TextLayout | null;
  layoutPromise: Promise<TextLayout> | null;
}

export interface PagePosition {
  pageIndex: number;
  point: Point;
}
