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
  /** Ids of annotations to leave out (e.g. the one being dragged). */
  hideAnnotations?: string[];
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
  /** Download progress (URL and `Response` sources). `total` is undefined when the server sends no length. */
  onProgress?: (progress: { loaded: number; total?: number }) => void;
  /** Abort the download. */
  signal?: AbortSignal;
  /** Extra `fetch` options for URL sources: headers, credentials… */
  fetch?: RequestInit;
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
  /** Font and colour of the line's first glyph. */
  fontName?: string;
  color?: string;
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
  /** Line / polyline endings `[start, end]`. */
  lineEndings?: [LineEnding, LineEnding];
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
  /** Id of the annotation this one replies to (comment threads). */
  inReplyTo?: string;
  /** Redact annotations: text printed over the redacted area. */
  overlayText?: string;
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
  /** Make this a reply to another annotation on the same page (comment thread). */
  inReplyTo?: string;
}

export type AnnotationInput =
  | (BaseAnnotationInput & { type: 'highlight' | 'underline' | 'squiggly' | 'strikeout'; rects: Rect[] })
  | (BaseAnnotationInput & { type: 'note'; point: Point; icon?: NoteIcon })
  | (BaseAnnotationInput & { type: 'freetext'; rect: Rect; text: string; fontSize?: number; fontColor?: ColorInput; textAlign?: 'left' | 'center' | 'right'; borderWidth?: number })
  | (BaseAnnotationInput & { type: 'square' | 'circle'; rect: Rect; fillColor?: ColorInput; borderWidth?: number })
  | (BaseAnnotationInput & { type: 'line'; start: Point; end: Point; borderWidth?: number; lineEndings?: [LineEnding, LineEnding] })
  | (BaseAnnotationInput & { type: 'polygon' | 'polyline'; vertices: Point[]; fillColor?: ColorInput; borderWidth?: number })
  | (BaseAnnotationInput & { type: 'ink'; inkList: Point[][]; borderWidth?: number })
  | (BaseAnnotationInput & { type: 'stamp'; rect: Rect; icon?: StampName; /** PNG, JPEG or (vector) PDF bytes; the first PDF page is used. */ image?: Uint8Array })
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
  /** Line end points. */
  line?: { start: Point; end: Point };
  lineEndings?: [LineEnding, LineEnding];
  /** Polygon / polyline vertices (the number of vertices may change). */
  vertices?: Point[];
  /** Free text content. */
  text?: string;
  fontSize?: number;
  fontColor?: ColorInput;
  textAlign?: 'left' | 'center' | 'right';
}

/** A portable annotation, as returned by `doc.exportAnnotations()`. JSON-safe. */
export type AnnotationExport = AnnotationInput & {
  pageIndex: number;
  /** Stamps: base64-encoded single-page PDF with the stamp's artwork. */
  appearance?: string;
};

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
  /** Text fields: maximum number of characters. */
  maxLength?: number;
  /** Font size of the field (`0` = automatic). */
  fontSize?: number;
  /** Combo boxes that also accept free text. */
  editable?: boolean;
  /** Human-readable name shown as tooltip (/TU). */
  label?: string;
  /** Export value of a checkbox/radio widget ("on" state name). */
  exportValue?: string;
  /** Where the field appears (one entry per widget). Checkbox/radio widgets carry their export ("on") value. */
  widgets: { pageIndex: number; rect: Rect; annotationId: string; exportValue?: string }[];
}

interface BaseFormFieldInput {
  /** Fully qualified, unique field name. */
  name: string;
  readOnly?: boolean;
  required?: boolean;
  /** Border and background of the field's box. */
  borderColor?: ColorInput;
  backgroundColor?: ColorInput;
  borderWidth?: number;
}

export type FormFieldInput =
  | (BaseFormFieldInput & {
      type: 'text';
      rect: Rect;
      value?: string;
      /** Default: fits the field's height, at most 12. */
      fontSize?: number;
      fontColor?: ColorInput;
      multiline?: boolean;
      maxLength?: number;
    })
  | (BaseFormFieldInput & { type: 'checkbox'; rect: Rect; value?: boolean })
  | (BaseFormFieldInput & { type: 'combobox' | 'listbox'; rect: Rect; options: string[]; value?: string; fontSize?: number; fontColor?: ColorInput })
  | (BaseFormFieldInput & {
      type: 'radio';
      /** One button per choice. `value` is what `doc.setFormField(name, value)` takes. */
      buttons: { value: string; rect: Rect }[];
      value?: string;
    });

// ---------------------------------------------------------------- signatures & structure

/** A digital signature found in the document. xpdfjs reads signatures; it does not validate certificates. */
export interface Signature {
  index: number;
  /** Encoding of `contents`, e.g. `adbe.pkcs7.detached` or `ETSI.CAdES.detached`. */
  subFilter: string;
  reason?: string;
  /** Raw PDF date string. */
  time?: string;
  /** DER-encoded PKCS#1 / PKCS#7 signature. */
  contents: Uint8Array;
  /** `[offset, length]` pairs of the signed bytes. */
  byteRange: [number, number][];
  /** `false` when bytes were appended after signing (the document was changed). */
  coversDocument: boolean;
  /** Certification level: 1 = no changes, 2 = form filling, 3 = form filling and annotations. */
  docMDP?: 1 | 2 | 3;
}

/** Element of a tagged PDF's logical structure (`H1`, `P`, `Table`, `Figure`…), in reading order. */
export interface StructureElement {
  type: string;
  title?: string;
  /** Alternate text, e.g. of a figure. */
  alt?: string;
  actualText?: string;
  lang?: string;
  /** Text directly inside this element (not of its children). */
  text?: string;
  children: StructureElement[];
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

export type FontScript =
  | 'latin'
  | 'cyrillic'
  | 'greek'
  | 'chinese-simplified'
  | 'chinese-traditional'
  | 'japanese'
  | 'korean'
  | 'arabic'
  | 'hebrew'
  | 'thai';

/** A font to use when a document refers to a font it does not contain. */
export interface FallbackFont {
  /** TrueType / OpenType file, or a collection (`.ttc`). */
  data: Uint8Array;
  /** Scripts to use it for. Without `scripts` and `names`: everything but Latin. */
  scripts?: FontScript[];
  /** Font names it stands in for, e.g. `['SimSun', 'Calibri']`. */
  names?: string[];
  /** 100–900. Default 400. */
  weight?: number;
  italic?: boolean;
  serif?: boolean;
  /** Collections: which font to use. Default 0. */
  index?: number;
}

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
  /** Wrap lines at this width (points). */
  maxWidth?: number;
  /** Alignment inside `maxWidth`, or around `x` when `maxWidth` is not set. Default `left`. */
  align?: 'left' | 'center' | 'right';
}

export interface MeasureTextOptions {
  font?: StandardFont | number;
  fontSize?: number;
  maxWidth?: number;
  lineHeight?: number;
}

export interface TextMetrics {
  width: number;
  height: number;
  /** The text after wrapping. */
  lines: string[];
}

/** Changes for an existing content object (see `page.updateObject`). */
export interface PageObjectPatch {
  /** Move and scale the object so its bounding box becomes this rect. */
  bounds?: Rect;
  fill?: ColorInput;
  stroke?: ColorInput;
  strokeWidth?: number;
  /** 0–1 */
  opacity?: number;
}

/** `{page}`, `{pages}`, `{title}` and `{date}` are substituted. */
export interface HeaderFooterOptions {
  header?: { left?: string; center?: string; right?: string };
  footer?: { left?: string; center?: string; right?: string };
  fontSize?: number;
  font?: StandardFont | number;
  color?: ColorInput;
  opacity?: number;
  /** Distance from the page edges in points. Default 36. */
  margin?: number;
  /** Number printed on the first affected page. Default: its real page number. */
  startAt?: number;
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
