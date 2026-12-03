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
const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(url);
await page.waitForSelector('.xpdf-page canvas.xpdf-canvas', { timeout: 30000 });
await page.waitForFunction(() => window.viewer && window.doc);
await page.screenshot({ path: `${out}/e2e-1-loaded.png` });

// search
await page.fill('#query', 'TraceMonkey');
await page.waitForFunction(() => document.querySelector('#hits')?.textContent?.includes('/'));
const hits = await page.textContent('#hits');
await page.click('#findNext');

// canvas text selection: real mouse drag over the title with the select tool
await page.evaluate(() => window.viewer.goToPage(0));
await page.waitForTimeout(200);
const pb = await page.locator('.xpdf-page').first().boundingBox();
const z = await page.evaluate(() => window.viewer.zoom);
const t = await page.evaluate(async () => {
  const l = await window.doc.getPage(0).getTextLayout();
  const line = l.lines.find((x) => x.text.startsWith('Trace-based'));
  return { line: line.rect, w: line.words.map((w) => w.rect) };
});
const toClient = (x, y) => [pb.x + x * z, pb.y + y * z];
const midY = t.line.y + t.line.height / 2;
await page.mouse.move(...toClient(t.w[0].x + 0.5, midY));
await page.mouse.down();
await page.mouse.move(...toClient(t.w[2].x + t.w[2].width - 0.5, midY), { steps: 6 });
await page.mouse.up();
const sel = await page.evaluate(() => window.viewer.getSelectedText());

// the band is drawn on the highlight canvas exactly over the glyphs
const band = await page.evaluate(({ r, outside }) => {
  const cv = document.querySelector('.xpdf-page .xpdf-highlight');
  if (!cv) return null;
  const k = (cv.width / document.querySelector('.xpdf-page').offsetWidth) * window.viewer.zoom; // canvas px per point
  const a = (x, y) => cv.getContext('2d').getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data[3];
  return { inside: a(r.x + r.width / 2, r.y + r.height / 2), above: a(r.x + r.width / 2, outside) };
}, { r: t.w[1], outside: t.line.y - 3 });

// Ctrl/Cmd+C copies through the clipboard
// (headless Chromium doesn't expose event-written data to readText, so inspect the copy event itself)
await page.evaluate(() => document.addEventListener('copy', (e) => (window.__copied = e.clipboardData.getData('text/plain'))));
await page.keyboard.press('ControlOrMeta+KeyC');
const clip = await page.evaluate(() => window.__copied ?? '');
const clipApi = await page.evaluate(async () => (await window.viewer.copySelection(), navigator.clipboard.readText()));

// right-click inside the selection: the native menu must see the selected text in the DOM
await page.evaluate(() => document.addEventListener('contextmenu', (e) => {
  window.__menu = { onProxy: e.target.className === 'xpdf-menu-proxy', text: getSelection().toString() };
}));
const wordAt = (w) => toClient(w.x + w.width / 2, midY);
await page.mouse.click(...wordAt(t.w[1]), { button: 'right' });
const menu = await page.evaluate(() => ({ ...window.__menu, dom: getSelection().toString(), kept: window.viewer.getSelectedText() }));
await page.evaluate(() => (window.__copied = ''));
await page.evaluate(() => document.execCommand('copy')); // what the menu's Copy item does
menu.copied = await page.evaluate(() => window.__copied);
// right-click on another word: selects it on macOS, clears the selection elsewhere
await page.mouse.click(...wordAt(t.w[4]), { button: 'right' });
const menuOutside = await page.evaluate(() => ({ mac: /Mac/.test(navigator.platform), text: window.viewer.getSelectedText(), dom: getSelection().toString() }));
// a plain click at the same spot (on top of the proxy) clears everything
await page.mouse.click(...wordAt(t.w[4]));
await until(page, () => !window.viewer.getSelectedText() && !document.querySelector('.xpdf-menu-proxy') && !getSelection().toString());
const menuOk =
  menu.onProxy && [menu.text, menu.dom, menu.kept, menu.copied].every((x) => x === sel) &&
  menuOutside.text === menuOutside.dom && (menuOutside.mac ? /^\S+$/.test(menuOutside.text) : menuOutside.text === '');

// double-click = word, triple-click = line
await page.waitForTimeout(500);
await page.mouse.dblclick(...toClient(t.w[1].x + t.w[1].width / 2, midY));
const dblWord = await page.evaluate(() => window.viewer.getSelectedText());
await page.waitForTimeout(500);
const [lx, ly] = toClient(t.w[3].x + 2, midY);
await page.mouse.click(lx, ly);
await page.mouse.click(lx, ly);
await page.mouse.click(lx, ly);
const line = await page.evaluate(() => window.viewer.getSelectedText());
const cursor = await page.evaluate(() => document.querySelector('.xpdf-viewer').style.cursor);
await page.keyboard.press('Escape');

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

console.log(JSON.stringify({ hits, selected: sel, band, clip, clipApi, dblWord, line, cursor, menu, menuOutside, saved, wasmFromCdn, rotatedDims, redacted: wordText, errors }, null, 2));
await browser.close();
if (errors.length || !menuOk || sel !== 'Trace-based Just-in-Time Type' || clip !== sel || clipApi !== sel || dblWord !== 'Just-in-Time' || !line.startsWith('Trace-based') || !band || !band.inside || band.above || saved.annots < 3 || !wasmFromCdn || !rotatedDims) process.exit(1);
