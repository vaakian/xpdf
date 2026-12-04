import type { ColorInput, RGBA } from './types';

const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', lime: '#00ff00', blue: '#0000ff',
  yellow: '#ffff00', cyan: '#00ffff', magenta: '#ff00ff', orange: '#ffa500', purple: '#800080',
  pink: '#ffc0cb', gray: '#808080', grey: '#808080', transparent: '#00000000', navy: '#000080', teal: '#008080',
  maroon: '#800000', olive: '#808000', silver: '#c0c0c0', gold: '#ffd700', brown: '#a52a2a', indigo: '#4b0082',
  violet: '#ee82ee', darkred: '#8b0000', darkgreen: '#006400', darkblue: '#00008b', lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3', darkgray: '#a9a9a9', darkgrey: '#a9a9a9', aqua: '#00ffff', fuchsia: '#ff00ff',
  coral: '#ff7f50', crimson: '#dc143c', salmon: '#fa8072', tomato: '#ff6347', skyblue: '#87ceeb',
  steelblue: '#4682b4', royalblue: '#4169e1', slategray: '#708090', khaki: '#f0e68c', beige: '#f5f5dc',
};

/** Parse any supported color input into an `RGBA` object (a in 0–1). */
export function parseColor(input: ColorInput): Required<RGBA> {
  if (typeof input === 'object') {
    return { r: clamp255(input.r), g: clamp255(input.g), b: clamp255(input.b), a: clamp01(input.a ?? 1) };
  }
  let s = input.trim().toLowerCase();
  if (NAMED[s]) s = NAMED[s];
  if (s.startsWith('#')) {
    let hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map((c) => c + c).join('');
    if (hex.length !== 6 && hex.length !== 8) throw new TypeError(`Invalid color: ${input}`);
    const n = (i: number) => parseInt(hex.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: hex.length === 8 ? n(6) / 255 : 1 };
  }
  const m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.some(Number.isNaN)) throw new TypeError(`Invalid color: ${input}`);
    return { r: clamp255(parts[0]), g: clamp255(parts[1]), b: clamp255(parts[2]), a: clamp01(parts[3] ?? 1) };
  }
  throw new TypeError(`Invalid color: ${input}`);
}

/** Format an RGB(A) color as `#rrggbb` (or `#rrggbbaa` when not opaque). */
export function toHex(c: RGBA): string {
  const h = (n: number) => Math.round(n).toString(16).padStart(2, '0');
  const base = `#${h(c.r)}${h(c.g)}${h(c.b)}`;
  return c.a === undefined || c.a >= 1 ? base : base + h(c.a * 255);
}

function clamp255(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}
function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

/** Colour of text markup created without one. */
export const markupColor = (type: string) => (type === 'highlight' ? '#ffeb3b' : '#e53935');
