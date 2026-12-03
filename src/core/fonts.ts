import type { StandardFont } from './types';

/** The standard font closest to an embedded one, judging by its name. */
export function matchingStandardFont(name: string): StandardFont {
  const bold = /bold|black|heavy|semibold|demi|medi(?!um)|[-_]b\b|cmb/i.test(name);
  const italic = /ital|oblique|[-_]i\b|cmti/i.test(name);
  const pick = (n: StandardFont, b: StandardFont, i: StandardFont, bi: StandardFont) => (bold && italic ? bi : bold ? b : italic ? i : n);
  if (/mono|courier|consol|code|typewriter|cmtt/i.test(name)) return pick('Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique');
  if (!/sans/i.test(name) && /times|serif|roman|nimbusrom|garamond|georgia|cambria|palatino|minion|book|cmr|cmb|cmti/i.test(name)) {
    return pick('Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic');
  }
  return pick('Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique');
}
