import type { Annotation, AnnotationInput } from './types';

/**
 * Turn an annotation read from a page back into the input that creates it — to copy it to another
 * page, duplicate it or re-create it after deletion. Returns `null` for types that cannot be created
 * (`widget`, `popup`, `fileattachment`, `unknown`).
 *
 * Stamp artwork is not part of `Annotation`; fetch it with `page.getAnnotationAppearance(id)` and pass it as `image`.
 */
export function annotationToInput(a: Annotation): AnnotationInput | null {
  const base = {
    id: a.id.startsWith('#') ? undefined : a.id,
    color: a.color,
    opacity: a.opacity,
    contents: a.contents,
    author: a.author,
    subject: a.subject,
    flags: a.flags,
    inReplyTo: a.inReplyTo,
  };
  switch (a.type) {
    case 'highlight':
    case 'underline':
    case 'squiggly':
    case 'strikeout':
      return { ...base, type: a.type, rects: a.rects ?? [a.rect] };
    case 'redact':
      return { ...base, type: 'redact', rects: a.rects ?? [a.rect], fillColor: a.fillColor, overlayText: a.overlayText };
    case 'note':
      return { ...base, type: 'note', point: { x: a.rect.x, y: a.rect.y }, icon: a.icon as any };
    case 'freetext':
      return {
        ...base,
        type: 'freetext',
        rect: a.rect,
        text: a.contents ?? '',
        fontSize: a.fontSize,
        fontColor: a.fontColor,
        textAlign: a.textAlign,
        borderWidth: a.borderWidth,
      };
    case 'square':
    case 'circle':
      return { ...base, type: a.type, rect: a.rect, fillColor: a.fillColor, borderWidth: a.borderWidth };
    case 'line':
      return a.line ? { ...base, type: 'line', start: a.line.start, end: a.line.end, borderWidth: a.borderWidth, lineEndings: a.lineEndings } : null;
    case 'polygon':
    case 'polyline':
      return a.vertices ? { ...base, type: a.type, vertices: a.vertices, fillColor: a.fillColor, borderWidth: a.borderWidth } : null;
    case 'ink':
      return a.inkList?.length ? { ...base, type: 'ink', inkList: a.inkList, borderWidth: a.borderWidth } : null;
    case 'stamp':
      return { ...base, type: 'stamp', rect: a.rect, icon: a.icon as any };
    case 'link':
      if (a.target?.type === 'url') return { ...base, type: 'link', rect: a.rect, url: a.target.url };
      if (a.target?.type === 'page') return { ...base, type: 'link', rect: a.rect, pageIndex: a.target.pageIndex };
      return null;
    case 'caret':
      return { ...base, type: 'caret', rect: a.rect };
    default:
      return null;
  }
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}
