const TTCF = 0x74746366;
const KEEP = ['OS/2', 'cvt ', 'fpgm', 'prep'];

/** Reads TrueType fonts and cuts them down to the characters a document uses. */
export class TrueTypeFont {
  private readonly view: DataView;
  private readonly tables = new Map<string, Uint8Array>();
  private readonly unitsPerEm: number;
  private readonly glyphCount: number;
  private readonly hMetrics: number;
  private readonly cmap: (cp: number) => number;
  /** Outlines are TrueType (`glyf`), which is what {@link subset} supports. */
  readonly canSubset: boolean;

  /** @param index Which font of a collection. */
  constructor(bytes: Uint8Array, index = 0) {
    // a plain view: `slice()` of a Node Buffer would not copy
    const data = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const base = this.view.getUint32(0) === TTCF ? this.view.getUint32(12 + index * 4) : 0;
    const n = this.view.getUint16(base + 4);
    for (let i = 0; i < n; i++) {
      const p = base + 12 + i * 16;
      const tag = String.fromCharCode(...data.subarray(p, p + 4));
      const at = this.view.getUint32(p + 8);
      this.tables.set(tag, data.subarray(at, at + this.view.getUint32(p + 12)));
    }
    const head = this.table('head');
    const maxp = this.table('maxp');
    if (!head || !maxp || !this.tables.has('cmap') || !this.tables.has('hmtx')) throw new Error('Not a TrueType or OpenType font');
    this.unitsPerEm = head.getUint16(18) || 1000;
    this.glyphCount = maxp.getUint16(4);
    this.hMetrics = this.table('hhea')!.getUint16(34);
    this.cmap = this.readCmap();
    this.canSubset = this.tables.has('glyf') && this.tables.has('loca');
  }

  private table(tag: string): DataView | null {
    const t = this.tables.get(tag);
    return t ? new DataView(t.buffer, t.byteOffset, t.byteLength) : null;
  }

  private readCmap(): (cp: number) => number {
    const t = this.table('cmap')!;
    let best = -1;
    let score = 0;
    for (let i = 0; i < t.getUint16(2); i++) {
      const platform = t.getUint16(4 + i * 8);
      const encoding = t.getUint16(6 + i * 8);
      const at = t.getUint32(8 + i * 8);
      const format = t.getUint16(at);
      const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
      const s = !unicode ? 0 : format === 12 ? 2 : format === 4 ? 1 : 0;
      if (s > score) [best, score] = [at, s];
    }
    if (best < 0) return () => 0;
    if (score === 2) {
      const groups = t.getUint32(best + 12);
      return (cp) => {
        let lo = 0;
        let hi = groups - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const g = best + 16 + mid * 12;
          if (cp < t.getUint32(g)) hi = mid - 1;
          else if (cp > t.getUint32(g + 4)) lo = mid + 1;
          else return t.getUint32(g + 8) + cp - t.getUint32(g);
        }
        return 0;
      };
    }
    const seg = t.getUint16(best + 6) / 2;
    const [ends, starts, deltas, ranges] = [14, 16 + seg * 2, 16 + seg * 4, 16 + seg * 6].map((o) => best + o);
    return (cp) => {
      for (let i = 0; i < seg && cp <= 0xffff; i++) {
        if (cp > t.getUint16(ends + i * 2)) continue;
        const start = t.getUint16(starts + i * 2);
        if (cp < start) return 0;
        const delta = t.getUint16(deltas + i * 2);
        const range = t.getUint16(ranges + i * 2);
        if (!range) return (cp + delta) & 0xffff;
        const gid = t.getUint16(ranges + i * 2 + range + (cp - start) * 2);
        return gid ? (gid + delta) & 0xffff : 0;
      }
      return 0;
    };
  }

  /** Whether the font has glyphs for all visible characters of `text`. */
  has(text: string): boolean {
    for (const ch of text) if (!/\s/.test(ch) && !this.cmap(ch.codePointAt(0)!)) return false;
    return true;
  }

  /** Advance width of `text` in points. */
  width(text: string, size: number): number {
    const hmtx = this.table('hmtx')!;
    let w = 0;
    for (const ch of text) w += hmtx.getUint16(Math.min(this.cmap(ch.codePointAt(0)!), this.hMetrics - 1) * 4);
    return (w / this.unitsPerEm) * size;
  }

  private glyph(gid: number): Uint8Array {
    const loca = this.table('loca')!;
    const long = this.table('head')!.getInt16(50) === 1;
    const at = (i: number) => (long ? loca.getUint32(i * 4) : loca.getUint16(i * 2) * 2);
    return gid < this.glyphCount ? this.tables.get('glyf')!.subarray(at(gid), at(gid + 1)) : new Uint8Array();
  }

  /** Height above and below the baseline in 1/1000 of the font size. */
  get ascent(): number {
    return Math.round((this.table('hhea')!.getInt16(4) / this.unitsPerEm) * 1000);
  }
  get descent(): number {
    return Math.round((this.table('hhea')!.getInt16(6) / this.unitsPerEm) * 1000);
  }

  subsetName(tag: string): string {
    return `${tag}+${this.postScriptName()}`;
  }

  /**
   * A complete font file with only the glyphs of `chars`, and the glyph numbers of the characters in it.
   * `tag` (6 letters) marks it as a subset.
   */
  subset(chars: Iterable<string>, tag: string): { data: Uint8Array; gids: Map<number, number> } {
    const codes = [...new Set([...chars].map((c) => c.codePointAt(0)!))].sort((a, b) => a - b);
    const gids = [0];
    const map = new Map([[0, 0]]);
    const add = (old: number) => {
      if (!map.has(old)) {
        map.set(old, gids.length);
        gids.push(old);
      }
      return map.get(old)!;
    };
    const pairs = codes.map((c) => [c, this.cmap(c)]).filter(([, g]) => g).map(([c, g]) => [c, add(g)]);
    // outlines; accented letters refer to other glyphs, which join the list
    const outlines: Uint8Array[] = [];
    for (let i = 0; i < gids.length; i++) {
      const g = this.glyph(gids[i]).slice();
      const v = new DataView(g.buffer);
      if (g.length > 10 && v.getInt16(0) < 0) {
        for (let p = 10, more = true; more; ) {
          const flags = v.getUint16(p);
          v.setUint16(p + 2, add(v.getUint16(p + 2)));
          p += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
          more = !!(flags & 0x20);
        }
      }
      outlines.push(g);
    }
    const n = gids.length;
    const out = new Map<string, Uint8Array>();
    for (const t of KEEP) if (this.tables.has(t)) out.set(t, this.tables.get(t)!);
    const copy = (t: string) => {
      const c = this.tables.get(t)!.slice();
      out.set(t, c);
      return new DataView(c.buffer);
    };
    const make = (t: string, size: number) => {
      const c = new Uint8Array(size);
      out.set(t, c);
      return new DataView(c.buffer);
    };
    copy('head').setInt16(50, 1);
    copy('hhea').setUint16(34, n);
    copy('maxp').setUint16(4, n);

    const hmtx = this.table('hmtx')!;
    const metrics = make('hmtx', n * 4);
    gids.forEach((g, i) => {
      metrics.setUint16(i * 4, hmtx.getUint16(Math.min(g, this.hMetrics - 1) * 4));
      const lsb = g < this.hMetrics ? g * 4 + 2 : this.hMetrics * 4 + (g - this.hMetrics) * 2;
      metrics.setInt16(i * 4 + 2, lsb + 2 <= hmtx.byteLength ? hmtx.getInt16(lsb) : 0);
    });

    const pad = (x: number) => (x + 3) & ~3;
    const loca = make('loca', (n + 1) * 4);
    make('glyf', Math.max(4, outlines.reduce((s, g) => s + pad(g.length), 0)));
    let at = 0;
    outlines.forEach((g, i) => {
      out.get('glyf')!.set(g, at);
      at += pad(g.length);
      loca.setUint32((i + 1) * 4, at);
    });

    const cmap = make('cmap', 12 + 16 + pairs.length * 12);
    [[2, 1], [4, 3], [6, 10]].forEach(([p, v]) => cmap.setUint16(p, v));
    cmap.setUint32(8, 12);
    cmap.setUint16(12, 12); // format 12
    cmap.setUint32(16, 16 + pairs.length * 12);
    cmap.setUint32(24, pairs.length);
    pairs.forEach(([c, g], i) => [c, c, g].forEach((v, k) => cmap.setUint32(28 + i * 12 + k * 4, v)));

    make('post', 32).setUint32(0, 0x00030000);
    out.set('name', nameTable(this.subsetName(tag)));
    return { data: assemble(out), gids: new Map(pairs as [number, number][]) };
  }

  private postScriptName(): string {
    const t = this.table('name');
    let name = '';
    for (let i = 0; t && i < t.getUint16(2); i++) {
      const r = 6 + i * 12;
      const id = t.getUint16(r + 6);
      if (id !== 6 && (id !== 4 || name)) continue;
      const at = t.getUint16(4) + t.getUint16(r + 10);
      const wide = t.getUint16(r) !== 1;
      let s = '';
      for (let k = wide ? 1 : 0; k < t.getUint16(r + 8); k += wide ? 2 : 1) s += String.fromCharCode(t.getUint8(at + k));
      name = s;
      if (id === 6) break;
    }
    return name.replace(/[^\w-]/g, '') || 'Font';
  }
}

function nameTable(name: string): Uint8Array {
  const ids = [1, 4, 6];
  const b = new Uint8Array(6 + ids.length * 12 + name.length * 2);
  const v = new DataView(b.buffer);
  v.setUint16(2, ids.length);
  v.setUint16(4, 6 + ids.length * 12);
  ids.forEach((id, i) => [3, 1, 0x409, id, name.length * 2, 0].forEach((x, k) => v.setUint16(6 + i * 12 + k * 2, x)));
  [...name].forEach((c, i) => v.setUint16(6 + ids.length * 12 + i * 2, c.charCodeAt(0)));
  return b;
}

/** Write a font file from its tables (4-byte tag → data). */
export function assemble(tables: Map<string, Uint8Array>): Uint8Array {
  const list = [...tables].sort(([a], [b]) => (a < b ? -1 : 1));
  const n = list.length;
  const size = 12 + n * 16 + list.reduce((s, [, t]) => s + ((t.length + 3) & ~3), 0);
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  const pow = Math.floor(Math.log2(n));
  v.setUint32(0, 0x00010000);
  [n, 2 ** pow * 16, pow, n * 16 - 2 ** pow * 16].forEach((x, i) => v.setUint16(4 + i * 2, x));
  const sum = (from: number, length: number) => {
    let s = 0;
    for (let i = from; i < from + length; i += 4) s = (s + v.getUint32(i)) >>> 0;
    return s;
  };
  let at = 12 + n * 16;
  let head = 0;
  list.forEach(([tag, t], i) => {
    out.set(t, at);
    const r = 12 + i * 16;
    if (tag === 'head') {
      head = at;
      v.setUint32(at + 8, 0);
    }
    const length = (t.length + 3) & ~3;
    [...tag].forEach((c, k) => v.setUint8(r + k, c.charCodeAt(0)));
    [sum(at, length), at, t.length].forEach((x, k) => v.setUint32(r + 4 + k * 4, x));
    at += length;
  });
  v.setUint32(head + 8, (0xb1b0afba - sum(0, size)) >>> 0);
  return out;
}
