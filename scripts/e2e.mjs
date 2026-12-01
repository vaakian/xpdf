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
console.log(JSON.stringify({ hits, selected: sel, saved, errors }, null, 2));
await browser.close();
if (errors.length || !sel.startsWith('Trace-based') || saved.annots < 3) process.exit(1);
