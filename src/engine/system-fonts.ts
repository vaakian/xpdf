import type { FallbackFont, FontScript } from '../core/types';
import { TrueTypeFont } from '../core/truetype';
import type { PdfiumModule } from './loader';
import type { Memory } from './memory';

/** Windows charset numbers, the way PDFium asks for scripts. */
const CHARSETS: Record<FontScript, number[]> = {
  latin: [0, 1, 238, 186, 162, 163],
  cyrillic: [204],
  greek: [161],
  'chinese-simplified': [134],
  'chinese-traditional': [136],
  japanese: [128],
  korean: [129, 130],
  arabic: [178],
  hebrew: [177],
  thai: [222],
};
const SYMBOL = 2;
const TTCF = 0x74746366;
const FF_ROMAN = 0x10;

interface Entry extends Omit<FallbackFont, 'data'> {
  data: Uint8Array;
  /** Where the chosen face of a collection starts. */
  offset: number;
  collection: boolean;
  /** Parsed on first use; null when that fails. */
  parsed?: TrueTypeFont | null;
}

const normal = (name: string) => name.replace(/^[A-Z]{6}\+/, '').replace(/[\s,_-]/g, '').toLowerCase();

/** Answers PDFium's requests for fonts that a document uses but does not contain. */
export class SystemFonts {
  private fonts: Entry[] = [];
  private installed = false;

  constructor(
    private readonly m: PdfiumModule,
    private readonly mem: Memory,
  ) {}

  add(font: FallbackFont): void {
    const { data } = font;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const collection = data.length > 16 && view.getUint32(0) === TTCF;
    const offset = collection ? view.getUint32(12 + 4 * (font.index ?? 0)) : 0;
    this.fonts.push({ ...font, names: font.names?.map(normal), data, offset, collection });
    if (!this.installed) this.install();
  }

  /** The best font to write `text` with, or null. */
  forText(text: string, weight = 400, italic = false): { id: number; data: Uint8Array; font: TrueTypeFont; index?: number } | null {
    let best: Entry | null = null;
    const cost = (f: Entry) => (!!f.italic !== italic ? 1000 : 0) + Math.abs((f.weight ?? 400) - weight);
    for (const f of this.fonts) {
      if (f.parsed === undefined) {
        try {
          f.parsed = new TrueTypeFont(f.data, f.index);
        } catch {
          f.parsed = null;
        }
      }
      if (f.parsed?.has(text) && (!best || cost(f) < cost(best))) best = f;
    }
    return best && { id: this.fonts.indexOf(best), data: best.data, font: best.parsed!, index: best.index };
  }

  private pick(face: string, charset: number, weight: number, italic: boolean, serif: boolean): number {
    const name = normal(face);
    const named = this.fonts.filter((f) => f.names?.some((n) => name.startsWith(n)));
    const scripted = this.fonts.filter((f) => f.scripts?.some((s) => CHARSETS[s].includes(charset)));
    // fonts without names and scripts stand in for everything the built-in Latin fonts cannot draw
    const general = charset === SYMBOL || CHARSETS.latin.includes(charset) ? [] : this.fonts.filter((f) => !f.names && !f.scripts);
    const list = named.length ? named : scripted.length ? scripted : general;
    const cost = (f: Entry) => (!!f.italic !== italic ? 1000 : 0) + Math.abs((f.weight ?? 400) - (weight || 400)) + (!!f.serif !== serif ? 50 : 0);
    const best = list.reduce<Entry | null>((a, b) => (a && cost(a) <= cost(b) ? a : b), null);
    return best ? this.fonts.indexOf(best) + 1 : 0;
  }

  private read(handle: number, table: number, buffer: number, size: number): number {
    const f = this.fonts[handle - 1];
    if (!f) return 0;
    if (table !== 0 && !(table === TTCF && f.collection)) return 0;
    const bytes = table === TTCF ? f.data : f.data.subarray(f.offset);
    if (buffer && size >= bytes.length) this.mem.u8.set(bytes, buffer);
    return bytes.length;
  }

  private install(): void {
    this.installed = true;
    const p = this.m.pdfium;
    const face = (ptr: number) => (ptr ? p.UTF8ToString(ptr) : '');
    // FPDF_SYSFONTINFO: version, Release, EnumFonts, MapFont, GetFont, GetFontData, GetFaceName, GetFontCharset, DeleteFont
    const info = this.mem.malloc(36);
    const fields = [
      1,
      p.addFunction(() => undefined, 'vi'),
      p.addFunction(() => undefined, 'vii'),
      p.addFunction((_: number, weight: number, italic: number, charset: number, pitch: number, name: number, exact: number) => {
        if (exact) this.mem.setI32(exact, 0);
        return this.pick(face(name), charset, weight, !!italic, (pitch & 0xf0) === FF_ROMAN);
      }, 'iiiiiiii'),
      p.addFunction((_: number, name: number) => this.pick(face(name), -1, 400, false, false), 'iii'),
      p.addFunction((_: number, handle: number, table: number, buffer: number, size: number) => this.read(handle, table >>> 0, buffer, size), 'iiiiii'),
      p.addFunction(() => 0, 'iiiii'),
      p.addFunction((_: number, handle: number) => CHARSETS[this.fonts[handle - 1]?.scripts?.[0] ?? 'latin'][0], 'iii'),
      p.addFunction(() => undefined, 'vii'),
    ];
    fields.forEach((v, i) => this.mem.setI32(info + i * 4, v));
    this.m.FPDF_SetSystemFontInfo(info);
  }
}
