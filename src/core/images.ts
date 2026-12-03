import { PDFError } from './errors';
import type { Size } from './types';

/** Pixel size of a PNG or JPEG file, or null for other formats. */
export function imageSize(b: Uint8Array): Size | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length > 24 && v.getUint32(0) === 0x89504e47) return { width: v.getUint32(16), height: v.getUint32(20) };
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) {
      i++; // fill byte
      continue;
    }
    // SOF0-15 except DHT (C4), JPG (C8), DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { width: v.getUint16(i + 7), height: v.getUint16(i + 5) };
    }
    i += 2 + v.getUint16(i + 2);
  }
  return null;
}

/** Return the bytes unchanged if PDFium can embed them; otherwise (WebP, AVIF, GIF, …) convert to PNG in browsers. */
export async function embeddableImage(bytes: Uint8Array): Promise<{ bytes: Uint8Array; size: Size }> {
  const size = imageSize(bytes);
  if (size) return { bytes, size };
  if (typeof createImageBitmap === 'undefined' || typeof document === 'undefined') {
    throw new PDFError('INVALID_ARGUMENT', 'Unsupported image format (PNG or JPEG expected)');
  }
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart])).catch(() => {
    throw new PDFError('INVALID_ARGUMENT', 'Unsupported image format');
  });
  const canvas = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
  canvas.getContext('2d')!.drawImage(bmp, 0, 0);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new PDFError('OPERATION_FAILED', 'Failed to convert image');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), size: { width: bmp.width, height: bmp.height } };
}
