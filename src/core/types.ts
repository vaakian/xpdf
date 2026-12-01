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
