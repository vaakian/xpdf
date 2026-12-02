/**
 * Public, serializable data types.
 *
 * Coordinate system: unless stated otherwise every coordinate is expressed in
 * **page space** — PDF points (1/72 inch), origin at the **top-left** corner of
 * the page *as displayed* (i.e. after the page's own /Rotate is applied),
 * x grows to the right and y grows downward. This matches how pages appear
 * on screen, so `rect.x * scale` is the CSS pixel offset in a rendered page.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A quadrilateral (e.g. a rotated text run). Points are in page space. */
export interface Quad {
  p1: Point;
  p2: Point;
  p3: Point;
  p4: Point;
}

export type Rotation = 0 | 90 | 180 | 270;

/**
 * Color accepted by the API: `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb(r,g,b)`, `rgba(r,g,b,a)`,
 * a few CSS names (`red`, `yellow`, …) or an `{ r, g, b, a? }` object (0–255, a in 0–1).
 */
export type ColorInput = string | RGBA;

export interface RGBA {
  r: number;
  g: number;
  b: number;
  /** Opacity, 0–1. */
  a?: number;
}

export interface Metadata {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  /** Raw PDF date string, e.g. `D:20240101120000Z`. */
  creationDate?: string;
  /** Raw PDF date string. */
  modDate?: string;
  /** Any other key in the Info dictionary. */
  [key: string]: string | undefined;
}

export interface Permissions {
  print: boolean;
  modify: boolean;
  copy: boolean;
  annotate: boolean;
  fillForms: boolean;
  extractForAccessibility: boolean;
  assemble: boolean;
  printHighQuality: boolean;
  /** The raw /P bit field. */
  raw: number;
}

export interface DocumentInfo {
  pageCount: number;
  /** PDF version * 10, e.g. 17 for PDF 1.7. `0` if unknown. */
  version: number;
  isEncrypted: boolean;
  /** Standard security handler revision (`-1` if unencrypted; `6` = AES-256). */
  securityHandlerRevision: number;
  permissions: Permissions;
  /** `none`, `acroform`, `xfa-full` or `xfa-foreground`. */
  formType: 'none' | 'acroform' | 'xfa-full' | 'xfa-foreground';
  isTagged: boolean;
  language?: string;
}

export interface PageInfo {
  index: number;
  /** Displayed width in points (after /Rotate). */
  width: number;
  /** Displayed height in points (after /Rotate). */
  height: number;
  /** The page's own /Rotate value. */
  rotation: Rotation;
  label?: string;
}

export type PageBoxName = 'media' | 'crop' | 'bleed' | 'trim' | 'art';

/** A page box in raw PDF user space (origin bottom-left). */
export interface PdfBox {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

export interface RenderOptions {
  /** Pixels per point. `1` = 72 DPI. Default `1`. Ignored when `width`, `height` or `dpi` is given. */
  scale?: number;
  /** Convenience: render at this DPI (scale = dpi / 72). */
  dpi?: number;
  /** Fit the output to this pixel width (keeps aspect ratio). */
  width?: number;
  /** Fit the output to this pixel height (keeps aspect ratio). */
  height?: number;
  /** Extra clockwise rotation applied on top of the page's own rotation. */
  rotation?: Rotation;
  /**
   * Render only a region (tile). Expressed in points in the *output* orientation
   * (after `rotation`), before scaling. The output size is `region.width * scale` × `region.height * scale`.
   */
  region?: Rect;
  /** Background color, or `'transparent'`. Default white. */
  background?: ColorInput | 'transparent';
  /** Draw annotations. Default `true`. */
  annotations?: boolean;
  /** Draw interactive form fields. Default `true`. */
  forms?: boolean;
  grayscale?: boolean;
  /** Render as for printing (some annotations differ). */
  printing?: boolean;
  /** Disable anti-aliasing of text / images / paths. */
  noSmoothing?: boolean;
}

/** An RGBA image, compatible with `ImageData`. */
export interface RenderedImage {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel, row-major, no padding. */
  data: Uint8ClampedArray;
}

export interface SaveOptions {
  /** Append changes as an incremental update (preserves signatures). Default `false`. */
  incremental?: boolean;
  /** Output PDF version, e.g. `17` for 1.7. */
  version?: number;
  /** Strip encryption from the output (requires owner permissions). */
  removeEncryption?: boolean;
  /** Encrypt the output (AES-256). */
  encrypt?: EncryptOptions;
}

export interface EncryptOptions {
  /** Password required to open the file. May be empty to allow opening without a password. */
  userPassword: string;
  /** Password granting full access. */
  ownerPassword: string;
  /** Permissions granted to users who open with the user password. Default: all. */
  permissions?: Partial<Omit<Permissions, 'raw'>>;
}

export interface OpenOptions {
  password?: string;
}

// ---------------------------------------------------------------- text

export interface TextChar {
  /** The character (may be 2 UTF-16 units for astral code points). */
  text: string;
  /** Loose bounding box (full line height) in page space. */
  rect: Rect;
  fontSize: number;
  /** Rotation of the glyph in degrees (clockwise). */
  angle: number;
  /** `true` for characters PDFium synthesised (spaces / line breaks inferred from layout). */
  generated: boolean;
  /** `true` for a hyphen that breaks a word at the end of a line (dropped when copying text). */
  hyphen?: boolean;
}

export interface TextWord {
  text: string;
  /** Index of the first character. */
  start: number;
  /** Index after the last character. */
  end: number;
  rect: Rect;
}

export interface TextLine {
  text: string;
  start: number;
  end: number;
  rect: Rect;
  fontSize: number;
  words: TextWord[];
}

/** Full text geometry of a page — everything needed to build a selectable text layer. */
export interface TextLayout {
  /** Page text; `chars[i]` corresponds to code point `i` (iterate with `[...text]`). */
  text: string;
  chars: TextChar[];
  lines: TextLine[];
}

/** A contiguous character range with highlight rectangles (one per line fragment). */
export interface TextRange {
  pageIndex: number;
  /** Index of the first character. */
  start: number;
  /** Number of characters. */
  length: number;
  text: string;
  rects: Rect[];
}

export interface SearchOptions {
  matchCase?: boolean;
  wholeWord?: boolean;
  /** Characters of surrounding context to include in each match (default 30). */
  contextLength?: number;
  /** Stop after this many matches. */
  limit?: number;
}

export interface SearchMatch extends TextRange {
  /** Text before / after the match, for result lists. */
  context: { before: string; after: string };
}

// ---------------------------------------------------------------- navigation

export type LinkTarget =
  | { type: 'url'; url: string }
  | { type: 'page'; pageIndex: number; x?: number; y?: number; zoom?: number }
  | { type: 'file'; path: string }
  | { type: 'unknown' };

export interface PageLink {
  rect: Rect;
  target: LinkTarget;
  /** `annotation` = a /Link annotation; `text` = a URL detected in the page text. */
  source: 'annotation' | 'text';
}

export interface OutlineItem {
  title: string;
  target: LinkTarget | null;
  children: OutlineItem[];
}

// ---------------------------------------------------------------- annotations

export type AnnotationType =
  | 'note'
  | 'link'
  | 'freetext'
  | 'line'
  | 'square'
  | 'circle'
  | 'polygon'
  | 'polyline'
  | 'highlight'
  | 'underline'
  | 'squiggly'
  | 'strikeout'
  | 'stamp'
  | 'caret'
  | 'ink'
  | 'popup'
  | 'fileattachment'
  | 'widget'
  | 'redact'
  | 'unknown';

export type NoteIcon = 'Comment' | 'Key' | 'Note' | 'Help' | 'NewParagraph' | 'Paragraph' | 'Insert';
export type StampName =
  | 'Approved'
  | 'Experimental'
  | 'NotApproved'
  | 'AsIs'
  | 'Expired'
  | 'NotForPublicRelease'
  | 'Confidential'
  | 'Final'
  | 'Sold'
  | 'Departmental'
  | 'ForComment'
  | 'TopSecret'
  | 'Draft'
  | 'ForPublicRelease';

export type LineEnding = 'None' | 'Square' | 'Circle' | 'Diamond' | 'OpenArrow' | 'ClosedArrow' | 'Butt' | 'ROpenArrow' | 'RClosedArrow' | 'Slash';

export interface AnnotationFlags {
  invisible?: boolean;
  hidden?: boolean;
  print?: boolean;
  noZoom?: boolean;
  noRotate?: boolean;
  noView?: boolean;
  readOnly?: boolean;
  locked?: boolean;
  lockedContents?: boolean;
}

/** An annotation as read from a page. All geometry is in page space. */
export interface Annotation {
  /** Stable identifier (the annotation's /NM, or `#<object number>` when it has none). */
  id: string;
  type: AnnotationType;
  pageIndex: number;
  rect: Rect;
  /** Stroke / main color (`#rrggbb`). */
  color?: string;
  /** Fill color for shapes (`#rrggbb`). */
  fillColor?: string;
  /** 0–1 */
  opacity: number;
  borderWidth?: number;
  contents?: string;
  author?: string;
  subject?: string;
  /** Raw PDF date string. */
  modified?: string;
  created?: string;
  flags: AnnotationFlags;
  /** Markup annotations: one rect per highlighted line fragment. */
  rects?: Rect[];
  /** Ink annotations: list of strokes. */
  inkList?: Point[][];
  /** Line annotations. */
  line?: { start: Point; end: Point };
  /** Polygon / polyline vertices. */
  vertices?: Point[];
  /** Free text. */
  fontSize?: number;
  fontColor?: string;
  textAlign?: 'left' | 'center' | 'right';
  /** Note icon / stamp name. */
  icon?: string;
  /** Link target. */
  target?: LinkTarget;
  /** Widget: the field this widget belongs to. */
  fieldName?: string;
}

interface BaseAnnotationInput {
  /** Optional custom id (stored in /NM). Generated when omitted. */
  id?: string;
  color?: ColorInput;
  /** 0–1. Default 1 (highlights default to 1 with multiply-like appearance). */
  opacity?: number;
  contents?: string;
  author?: string;
  subject?: string;
  flags?: AnnotationFlags;
}

export type AnnotationInput =
  | (BaseAnnotationInput & { type: 'highlight' | 'underline' | 'squiggly' | 'strikeout'; rects: Rect[] })
  | (BaseAnnotationInput & { type: 'note'; point: Point; icon?: NoteIcon })
  | (BaseAnnotationInput & { type: 'freetext'; rect: Rect; text: string; fontSize?: number; fontColor?: ColorInput; textAlign?: 'left' | 'center' | 'right'; borderWidth?: number })
  | (BaseAnnotationInput & { type: 'square' | 'circle'; rect: Rect; fillColor?: ColorInput; borderWidth?: number })
  | (BaseAnnotationInput & { type: 'line'; start: Point; end: Point; borderWidth?: number; lineEndings?: [LineEnding, LineEnding] })
  | (BaseAnnotationInput & { type: 'polygon' | 'polyline'; vertices: Point[]; fillColor?: ColorInput; borderWidth?: number })
  | (BaseAnnotationInput & { type: 'ink'; inkList: Point[][]; borderWidth?: number })
  | (BaseAnnotationInput & { type: 'stamp'; rect: Rect; icon?: StampName; image?: Uint8Array })
  | (BaseAnnotationInput & { type: 'link'; rect: Rect; url?: string; pageIndex?: number })
  | (BaseAnnotationInput & { type: 'redact'; rects: Rect[]; fillColor?: ColorInput; overlayText?: string })
  | (BaseAnnotationInput & { type: 'caret'; rect: Rect });

/** Fields that can be changed on an existing annotation. */
export interface AnnotationPatch {
  rect?: Rect;
  color?: ColorInput;
  fillColor?: ColorInput | null;
  opacity?: number;
  contents?: string;
  author?: string;
  subject?: string;
  borderWidth?: number;
  flags?: AnnotationFlags;
  rects?: Rect[];
  inkList?: Point[][];
  /** Free text content. */
  text?: string;
  fontSize?: number;
  fontColor?: ColorInput;
}

// ---------------------------------------------------------------- forms

export type FormFieldType = 'text' | 'checkbox' | 'radio' | 'combobox' | 'listbox' | 'button' | 'signature' | 'unknown';

export interface FormField {
  name: string;
  type: FormFieldType;
  /** Current value. For checkboxes/radios: whether the widget is checked is in `checked`. */
  value: string;
  checked?: boolean;
  /** Choice fields. */
  options?: { label: string; selected: boolean }[];
  readOnly: boolean;
  required: boolean;
  multiline?: boolean;
  password?: boolean;
  /** Export value of a checkbox/radio widget ("on" state name). */
  exportValue?: string;
  /** Where the field appears (one entry per widget). Checkbox/radio widgets carry their export ("on") value. */
  widgets: { pageIndex: number; rect: Rect; annotationId: string; exportValue?: string }[];
}

// ---------------------------------------------------------------- editing

export type PageObjectType = 'text' | 'path' | 'image' | 'shading' | 'form' | 'unknown';

/** A content object on a page (text run, vector path, image…). `index` is its z-order position. */
export interface PageObject {
  index: number;
  type: PageObjectType;
  /** Bounding box in page space. */
  bounds: Rect;
  /** Text objects. */
  text?: string;
  fontName?: string;
  fontSize?: number;
  fillColor?: string;
  strokeColor?: string;
  /** Image objects: intrinsic pixel size. */
  imageSize?: Size;
}

/** The 14 standard PDF fonts (always available, Latin-1 only). */
export type StandardFont =
  | 'Helvetica'
  | 'Helvetica-Bold'
  | 'Helvetica-Oblique'
  | 'Helvetica-BoldOblique'
  | 'Times-Roman'
  | 'Times-Bold'
  | 'Times-Italic'
  | 'Times-BoldItalic'
  | 'Courier'
  | 'Courier-Bold'
  | 'Courier-Oblique'
  | 'Courier-BoldOblique'
  | 'Symbol'
  | 'ZapfDingbats';

export interface AddTextOptions {
  /** Position of the text's top-left corner in page space (first line). */
  x: number;
  y: number;
  /** Font size in points. Default 12. */
  fontSize?: number;
  /** A standard font name, or the id returned by `doc.loadFont()` for custom TrueType/OpenType fonts (needed for CJK etc.). Default Helvetica. */
  font?: StandardFont | number;
  color?: ColorInput;
  /** 0–1 */
  opacity?: number;
  /** Counter-clockwise rotation in degrees around (x, y). */
  rotation?: number;
  /** Line height multiplier for multi-line text. Default 1.2. */
  lineHeight?: number;
}

export interface DrawOptions {
  fill?: ColorInput | null;
  stroke?: ColorInput | null;
  strokeWidth?: number;
  opacity?: number;
}

export interface ReplaceTextResult {
  /** Number of occurrences replaced. */
  replaced: number;
  /** Occurrences found in the text layer that could not be rewritten (e.g. split across objects). */
  skipped: number;
}

export interface Attachment {
  index: number;
  name: string;
  size: number;
  description?: string;
}

export interface OutlineInput {
  title: string;
  /** Destination page index or URL. */
  target?: number | string;
  children?: OutlineInput[];
}
