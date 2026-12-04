import type { Rect, RGBA } from './types';
import type { TrueTypeFont } from './truetype';

export interface TextArt {
  width: number;
  height: number;
  font: TrueTypeFont;
  fontSize: number;
  color: RGBA;
  /** `x` and `y` are the left end of the baseline, from the top left. */
  lines: { text: string; x: number; y: number }[];
  background?: RGBA;
  border?: { color: RGBA; width: number };
  opacity: number;
}

const n = (v: number) => String(Math.round(v * 1000) / 1000);
const rgb = (c: RGBA) => [c.r, c.g, c.b].map((v) => n(v / 255)).join(' ');
const hex = (v: number) => v.toString(16).padStart(4, '0');

const stream = (dict: string, body: string) => `<<${dict}/Length ${body.length}>>stream\n${body}\nendstream`;

/**
 * The first objects of a one-page PDF to be used as the appearance of an annotation.
 * The artwork is a form called /EPDFWRAP: PDFium copies the page's content next to a resource of exactly that name.
 */
function artwork(width: number, height: number, resources: string, ops: string[]): string[] {
  const box = `[0 0 ${n(width)} ${n(height)}]`;
  return [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    `<</Type/Page/Parent 2 0 R/MediaBox${box}/Contents 4 0 R/Resources<</XObject<</EPDFWRAP 5 0 R>>>>>>`,
    stream('', '/EPDFWRAP Do'),
    stream(`/Type/XObject/Subtype/Form/BBox${box}/Resources<<${resources}>>`, ops.join('\n')),
  ];
}

/**
 * Bands of colour that darken the page like a marker. All of them are one path, so the page stays evenly
 * coloured where the bands of neighbouring lines overlap. `rects` have their origin at the bottom left.
 */
export function highlightArtwork(width: number, height: number, rects: Rect[], color: RGBA, opacity: number): Uint8Array {
  const bands = rects.map((r) => `${n(r.x)} ${n(r.y)} ${n(r.width)} ${n(r.height)} re`);
  return file(artwork(width, height, `/ExtGState<</G<</BM/Multiply/ca ${n(opacity)}/CA ${n(opacity)}>>>>`, [`/G gs ${rgb(color)} rg`, ...bands, 'f']));
}

/** Text in an embedded font subset, for text boxes. */
export function textArtwork(a: TextArt): Uint8Array {
  const { data, gids } = a.font.subset(a.lines.map((l) => l.text).join(''), 'TEXTBX');
  const code = (ch: string) => gids.get(ch.codePointAt(0)!) ?? 0;
  const ops = ['/G gs'];
  const b = a.border?.width ?? 0;
  if (a.background) ops.push(`${rgb(a.background)} rg 0 0 ${n(a.width)} ${n(a.height)} re f`);
  if (a.border && b) ops.push(`${rgb(a.border.color)} RG ${n(b)} w ${n(b / 2)} ${n(b / 2)} ${n(a.width - b)} ${n(a.height - b)} re S`);
  ops.push(`${rgb(a.color)} rg BT /F ${n(a.fontSize)} Tf`);
  for (const l of a.lines) ops.push(`1 0 0 1 ${n(l.x)} ${n(a.height - l.y)} Tm <${[...l.text].map((c) => hex(code(c))).join('')}> Tj`);
  ops.push('ET');

  const used = [...gids].sort((x, y) => x[1] - y[1]);
  const widths = used.map(([cp, g]) => `${g}[${Math.round(a.font.width(String.fromCodePoint(cp), 1000))}]`).join('');
  const utf16 = (cp: number) => [...String.fromCodePoint(cp).split('')].map((c) => hex(c.charCodeAt(0))).join('');
  const maps: string[] = [];
  for (let i = 0; i < used.length; i += 100) {
    const part = used.slice(i, i + 100);
    maps.push(`${part.length} beginbfchar\n${part.map(([cp, g]) => `<${hex(g)}><${utf16(cp)}>`).join('\n')}\nendbfchar`);
  }
  const toUnicode = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo<</Registry(Adobe)/Ordering(UCS)/Supplement 0>>def /CMapName/U def /CMapType 2 def
1 begincodespacerange<0000><ffff>endcodespacerange
${maps.join('\n')}
endcmap CMapName currentdict/CMap defineresource pop end end`;
  const name = a.font.subsetName('TEXTBX');
  const { ascent, descent } = a.font;
  return file([
    ...artwork(a.width, a.height, `/Font<</F 6 0 R>>/ExtGState<</G<</ca ${n(a.opacity)}/CA ${n(a.opacity)}>>>>`, ops),
    `<</Type/Font/Subtype/Type0/BaseFont/${name}/Encoding/Identity-H/DescendantFonts[7 0 R]/ToUnicode 10 0 R>>`,
    `<</Type/Font/Subtype/CIDFontType2/BaseFont/${name}/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/CIDToGIDMap/Identity/DW 1000/W[${widths}]/FontDescriptor 8 0 R>>`,
    `<</Type/FontDescriptor/FontName/${name}/Flags 4/FontBBox[0 ${descent} 1000 ${ascent}]/ItalicAngle 0/Ascent ${ascent}/Descent ${descent}/CapHeight ${ascent}/StemV 80/FontFile2 9 0 R>>`,
    [`<</Length ${data.length}/Length1 ${data.length}>>stream\n`, data, '\nendstream'],
    stream('', toUnicode),
  ]);
}

/** Put objects 1…n into a PDF file; object 1 is the catalog. */
function file(objects: (string | (string | Uint8Array)[])[]): Uint8Array {
  const parts: Uint8Array[] = [];
  let size = 0;
  const put = (p: string | Uint8Array) => {
    const bytes = typeof p === 'string' ? Uint8Array.from(p, (c) => c.charCodeAt(0)) : p;
    parts.push(bytes);
    size += bytes.length;
  };
  put('%PDF-1.7\n');
  const offsets = objects.map((o, i) => {
    const at = size;
    put(`${i + 1} 0 obj\n`);
    for (const p of typeof o === 'string' ? [o] : o) put(p);
    put('\nendobj\n');
    return at;
  });
  const xref = size;
  put(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  put(`trailer\n<</Root 1 0 R/Size ${objects.length + 1}>>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
