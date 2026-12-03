// Page driven by scripts/e2e-viewer.mjs: the viewer alone, on a document with text, an image and a form.
// @ts-expect-error resolved by Vite
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import { PDF, PDFViewer } from '../../src';

await PDF.init({ wasmUrl: new URL(wasmUrl, location.href).href });

export async function makeDocument() {
  const doc = await PDF.create();
  const page = await doc.addPage({ width: 595, height: 842 });
  await page.addText('Quarterly report', { x: 60, y: 60, fontSize: 24, font: 'Helvetica-Bold' });
  await page.addText('The quick brown fox jumps over the lazy dog.', { x: 60, y: 110, fontSize: 12, font: 'Times-Roman' });
  await page.addText('A second line of text follows right below it.', { x: 60, y: 128, fontSize: 12, font: 'Times-Roman' });
  const canvas = new OffscreenCanvas(120, 80);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#2d7';
  ctx.fillRect(0, 0, 120, 80);
  const png = await (await canvas.convertToBlob()).arrayBuffer();
  await page.addImage(png, { x: 380, y: 200, width: 120, height: 80 });
  await page.addFormField({ type: 'text', name: 'name', rect: { x: 60, y: 600, width: 200, height: 20 }, borderColor: '#999' });
  await page.addFormField({ type: 'checkbox', name: 'agree', rect: { x: 60, y: 640, width: 14, height: 14 }, borderColor: '#999' });
  await page.addFormField({ type: 'combobox', name: 'plan', rect: { x: 60, y: 670, width: 120, height: 20 }, options: ['Free', 'Pro'], value: 'Free', borderColor: '#999' });
  await page.addFormField({ type: 'radio', name: 'size', buttons: [{ value: 'S', rect: { x: 60, y: 710, width: 14, height: 14 } }, { value: 'L', rect: { x: 90, y: 710, width: 14, height: 14 } }] });
  for (let i = 2; i <= 5; i++) await (await doc.addPage({ width: 595, height: 842 })).addText(`Page ${i}`, { x: 60, y: 60, fontSize: 24 });
  return doc;
}

const viewer = new PDFViewer(document.getElementById('v')!, { zoom: 1, author: 'Tester' });
viewer.on('error', ({ error }) => console.error(error));
const doc = await viewer.open(await makeDocument());
Object.assign(window, { viewer, doc, PDF, makeDocument });
