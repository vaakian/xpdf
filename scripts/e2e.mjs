// End-to-end smoke test of the demo in Chromium. Usage: node scripts/e2e.mjs [url] [outDir]
import { chromium } from 'playwright';
const url = process.argv[2] ?? 'http://localhost:4173/';
const out = process.argv[3] ?? '.';
const browser = await chromium.launch();
/** Poll an async predicate in the page (waitForFunction treats a Promise as truthy). */
async function until(page, fn, arg, timeout = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await page.evaluate(fn, arg)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timeout waiting for ' + fn.toString().slice(0, 80));
}
const hasAnnot = (type) => window.doc.getPage(0).getAnnotations().then((l) => l.some((a) => a.type === type));
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(url);
await page.waitForSelector('.xpdf-page canvas.xpdf-canvas', { timeout: 30000 });
await page.waitForSelector('.xpdf-text-layer span');
await page.screenshot({ path: `${out}/e2e-1-loaded.png` });

// search
await page.fill('#query', 'TraceMonkey');
await page.waitForFunction(() => document.querySelector('#hits')?.textContent?.includes('/'));
const hits = await page.textContent('#hits');
await page.click('#findNext');

// native text selection via the text layer
const sel = await page.evaluate(() => {
  const span = [...document.querySelectorAll('.xpdf-text-layer span')].find((s) => s.textContent.startsWith('Trace-based'));
  const r = document.createRange();
  r.selectNodeContents(span);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
  return window.viewer.getSelectedText();
});

// highlight tool: drag across the title
await page.evaluate(() => window.viewer.goToPage(0));
await page.click('button[data-tool=highlight]');
const pageBox = await page.locator('.xpdf-page').first().boundingBox();
const zoom = await page.evaluate(() => window.viewer.zoom);
const title = await page.evaluate(async () => (await window.doc.getPage(0).getTextLayout()).lines.find((l) => l.text.startsWith('Trace-based')).rect);
const y = pageBox.y + (title.y + title.height / 2) * zoom;
await page.mouse.move(pageBox.x + (title.x + 2) * zoom, y);
await page.mouse.down();
await page.mouse.move(pageBox.x + (title.x + 200) * zoom, y, { steps: 5 });
await page.mouse.up();
await until(page, hasAnnot, 'highlight');

// ink tool
await page.click('button[data-tool=ink]');
await page.mouse.move(pageBox.x + 300 * zoom, pageBox.y + 420 * zoom);
await page.mouse.down();
for (let i = 0; i < 12; i++) await page.mouse.move(pageBox.x + (300 + i * 8) * zoom, pageBox.y + (420 + Math.sin(i) * 20) * zoom);
await page.mouse.up();
await until(page, hasAnnot, 'ink');

// rect tool
await page.click('button[data-tool=rect]');
await page.mouse.move(pageBox.x + 420 * zoom, pageBox.y + 300 * zoom);
await page.mouse.down();
await page.mouse.move(pageBox.x + 540 * zoom, pageBox.y + 360 * zoom, { steps: 4 });
await page.mouse.up();
await until(page, hasAnnot, 'square');
await page.waitForTimeout(400);
await page.click('button[data-tool=select]');
await page.click('.tabs button[data-tab=annots]');
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/e2e-2-annotated.png` });

// zoom + save round trip
await page.click('#zoomIn');
await page.waitForTimeout(500);
const saved = await page.evaluate(async () => {
  const bytes = await window.doc.save();
  const re = await window.PDF.open(bytes);
  const n = (await re.getPage(0).getAnnotations()).length;
  await re.close();
  return { size: bytes.length, annots: n };
});
await page.screenshot({ path: `${out}/e2e-3-zoomed.png` });
// ---------------------------------------------------------------- phase 2: zero-config main-thread engine (CDN wasm) + editing UI
const p2 = await browser.newPage({ viewport: { width: 1400, height: 900 } });
p2.on('pageerror', (e) => errors.push(String(e)));
p2.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
p2.on('dialog', (d) => d.accept());
await p2.goto(url + '?engine=main');
await p2.waitForSelector('.xpdf-page canvas.xpdf-canvas', { timeout: 30000 });
const wasmFromCdn = await p2.evaluate(() => performance.getEntriesByType('resource').some((r) => r.name.includes('cdn.jsdelivr.net') && r.name.endsWith('pdfium.wasm')));

// rotate + delete via Edit tab
await p2.click('.tabs button[data-tab=edit]');
await p2.click('#rotate');
await until(p2, () => window.doc.getPage(0).rotation === 90);
const rotatedDims = await p2.evaluate(() => {
  const el = document.querySelector('.xpdf-page');
  return el.offsetWidth > el.offsetHeight;
});
await p2.click('#delete');
await until(p2, () => window.doc.pageCount === 13 && document.querySelectorAll('.xpdf-page').length === 13);

// redact tool on the (new) first page
await p2.evaluate(() => window.viewer.goToPage(0));
await p2.waitForTimeout(300);
const box2 = await p2.locator('.xpdf-page').first().boundingBox();
const z2 = await p2.evaluate(() => window.viewer.zoom);
const word = await p2.evaluate(async () => {
  const l = await window.doc.getPage(0).getTextLayout();
  return l.lines.flatMap((x) => x.words).find((w) => w.text.length > 6).rect;
});
const wordText = (await p2.evaluate(async (r) => window.doc.getPage(0).getTextInRect(r), word)).trim();
const countOf = (t) => window.doc.getPage(0).getText().then((s) => s.split(t).length - 1);
const before = await p2.evaluate(countOf, wordText);
await p2.click('button[data-tool=redact]');
const wy = box2.y + (word.y + word.height / 2) * z2;
await p2.mouse.move(box2.x + (word.x + 0.5) * z2, wy);
await p2.mouse.down();
await p2.mouse.move(box2.x + (word.x + word.width - 0.5) * z2, wy, { steps: 4 });
await p2.mouse.up();
await until(p2, ([t, n]) => window.doc.getPage(0).getText().then((s) => s.split(t).length - 1 < n), [wordText, before]);

// create a shape, select it with the select tool, delete with the keyboard
const shape = await p2.evaluate(async () => (await window.doc.getPage(0).addShape('square', { x: 100, y: 100, width: 80, height: 40 })).id);
await p2.evaluate(() => window.viewer.refresh(0));
await p2.click('button[data-tool=select]');
await p2.mouse.click(box2.x + 140 * z2, box2.y + 100 * z2 + 1);
await until(p2, (id) => window.viewer.selectedAnnotation?.id === id, shape);
await p2.keyboard.press('Delete');
await until(p2, (id) => window.doc.getPage(0).getAnnotations().then((l) => !l.some((a) => a.id === id)), shape);
await p2.screenshot({ path: `${out}/e2e-4-main-thread-edits.png` });

console.log(JSON.stringify({ hits, selected: sel, saved, wasmFromCdn, rotatedDims, redacted: wordText, errors }, null, 2));
await browser.close();
if (errors.length || !sel.startsWith('Trace-based') || saved.annots < 3 || !wasmFromCdn || !rotatedDims) process.exit(1);
