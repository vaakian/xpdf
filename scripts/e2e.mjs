// End-to-end test of the demo in Chromium. Usage: node scripts/e2e.mjs [url] [outDir]
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const url = process.argv[2] ?? 'http://localhost:4173/';
const out = process.argv[3] ?? (await mkdtemp(join(tmpdir(), 'e2e-')));
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', acceptDownloads: true });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });

const errors = [];
let failed = 0;
async function check(name, fn) {
  try {
    const note = await fn();
    console.log(`ok   ${name}${note ? `  (${note})` : ''}`);
  } catch (e) {
    failed++;
    if (process.env.GITHUB_ACTIONS) console.log(`::error::${name}: ${String(e.message ?? e).split('\n').slice(0, 3).join(' ')}`);
    console.log(`FAIL ${name}\n     ${String(e.message ?? e).split('\n').slice(0, 4).join('\n     ')}`);
  }
}
const is = (a, b, what = '') => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
};
const ok = (v, what) => {
  if (!v) throw new Error(what);
};

async function start(query = '', width = 1440) {
  const page = await context.newPage();
  if (width !== 1440) await page.setViewportSize({ width, height: 800 });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !m.text().includes('willReadFrequently') && errors.push(m.text()));
  await page.goto(url + query);
  await page.waitForSelector('.xpdf-page canvas.xpdf-canvas', { timeout: 30000 });
  await page.waitForFunction(() => window.doc);
  await page.waitForTimeout(300);
  return page;
}
/** Poll an async predicate in the page (waitForFunction treats a Promise as truthy). */
async function until(page, fn, arg, timeout = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await page.evaluate(fn, arg)) return;
    await page.waitForTimeout(80);
  }
  throw new Error(`timeout waiting for ${fn.toString().slice(0, 110)}`);
}
const annots = (page, i, type) => page.evaluate(([n, t]) => window.doc.getPage(n).getAnnotations().then((l) => l.filter((a) => !t || a.type === t)), [i, type]);
const hasMore = (page, i, type, n) => until(page, ([p, t, min]) => window.doc.getPage(p).getAnnotations().then((l) => l.filter((a) => a.type === t).length > min), [i, type, n]);
const point = (page, i, x, y) => page.evaluate(([p, a, b]) => { const r = window.viewer.toClientRect(p, { x: a, y: b, width: 0, height: 0 }); return [r.left, r.top]; }, [i, x, y]);
const words = (page, i, starts) => page.evaluate(async ([n, s]) => (await window.doc.getPage(n).getTextLayout()).lines.find((l) => l.text.includes(s)).words.map((w) => ({ text: w.text, ...w.rect })), [i, starts]);
const code = (page) => page.evaluate(() => [...document.querySelectorAll('.entry pre')].map((e) => e.textContent).join('\n'));
async function drag(page, from, to, steps = 6) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps });
  await page.mouse.up();
}

// ---------------------------------------------------------------- text selection, on a two-column paper

const paper = await start('?file=sample.pdf');
const title = await words(paper, 0, 'Trace-based');
const midY = title[0].y + title[0].height / 2;
const at = (w, f = 0.5) => point(paper, 0, w.x + w.width * f, midY);
const selected = () => paper.evaluate(() => window.viewer.getSelectedText());
const PHRASE = 'Trace-based Just-in-Time Type';

await check('selects text by dragging and shows the toolbar', async () => {
  await drag(paper, await at(title[0], 0.01), await at(title[2], 0.99));
  is(await selected(), PHRASE);
  await paper.waitForSelector('.floating:not([hidden])');
  const alpha = await paper.evaluate(({ r, outside }) => {
    const cv = document.querySelector('.xpdf-page .xpdf-highlight');
    const k = (cv.width / document.querySelector('.xpdf-page').offsetWidth) * window.viewer.zoom;
    const a = (x, y) => cv.getContext('2d').getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data[3];
    return [a(r.x + r.width / 2, r.y + r.height / 2) > 0, a(r.x + r.width / 2, outside)];
  }, { r: title[1], outside: title[0].y - 3 });
  is(alpha, [true, 0], 'band over the glyphs');
});

await check('copies with the keyboard', async () => {
  await paper.evaluate(() => document.addEventListener('copy', (e) => (window.__copied = e.clipboardData.getData('text/plain'))));
  await paper.keyboard.press('ControlOrMeta+KeyC');
  is(await paper.evaluate(() => window.__copied), PHRASE);
  await paper.click('.floating [aria-label=Copy]');
  is(await paper.evaluate(() => navigator.clipboard.readText()), PHRASE);
});

await check('gives the native context menu the selected text', async () => {
  await paper.evaluate(() => document.addEventListener('contextmenu', (e) => (window.__menu = [e.target.className, getSelection().toString()])));
  await paper.mouse.click(...(await at(title[1])), { button: 'right' });
  is(await paper.evaluate(() => window.__menu), ['xpdf-menu-proxy', PHRASE]);
  await paper.evaluate(() => ((window.__copied = ''), document.execCommand('copy')));
  is(await paper.evaluate(() => window.__copied), PHRASE);
  // another word: macOS selects it, other systems clear the selection
  await paper.mouse.click(...(await at(title[4])), { button: 'right' });
  const mac = await paper.evaluate(() => /Mac/.test(navigator.platform));
  ok(mac ? /^\S+$/.test(await selected()) : (await selected()) === '', 'selection after a right-click elsewhere');
  await paper.mouse.click(...(await at(title[4])));
  await until(paper, () => !window.viewer.getSelectedText() && !document.querySelector('.xpdf-menu-proxy') && !getSelection().toString());
});

await check('double-click selects a word, triple-click a line', async () => {
  await paper.waitForTimeout(500);
  await paper.mouse.dblclick(...(await at(title[1])));
  is(await selected(), 'Just-in-Time');
  await paper.waitForTimeout(500);
  const p = await at(title[3], 0.2);
  for (let i = 0; i < 3; i++) await paper.mouse.click(...p);
  ok((await selected()).startsWith(PHRASE), 'line');
  await paper.keyboard.press('Escape');
});

await check('searches and lists the results', async () => {
  await paper.keyboard.press('ControlOrMeta+f');
  await paper.keyboard.type('TraceMonkey');
  await paper.waitForFunction(() => / of /.test(document.querySelector('.search .count').textContent));
  const n = await paper.locator('.results button').count();
  ok(n > 30, `${n} results`);
  await paper.locator('.results button').nth(20).click();
  ok((await paper.textContent('.search .count')).startsWith('21 of'), 'goes to a result');
  ok((await paper.evaluate(() => window.viewer.currentPage)) > 0, 'scrolls there');
  return `${n} results`;
});
await paper.screenshot({ path: `${out}/e2e-search.png` });
await paper.close();

// ---------------------------------------------------------------- annotating, on the welcome document

const p = await start();
await p.screenshot({ path: `${out}/e2e-start.png` });

await check('highlights the selection from the toolbar', async () => {
  const n = (await annots(p, 0, 'highlight')).length;
  const w = await words(p, 0, 'Drag across');
  await drag(p, await point(p, 0, w[0].x + 1, w[0].y + 6), await point(p, 0, w.at(-1).x + w.at(-1).width, w[0].y + 6));
  await p.click('.floating .swatch >> nth=1');
  await hasMore(p, 0, 'highlight', n);
  ok((await code(p)).includes("viewer.markSelection('highlight', {"), 'code');
  await p.click('.top [aria-label=Undo]');
  await until(p, (k) => window.doc.getPage(0).getAnnotations().then((l) => l.filter((a) => a.type === 'highlight').length === k), n);
  await p.click('.top [aria-label=Redo]');
  await hasMore(p, 0, 'highlight', n);
});

await check('draws with the pen in the chosen colour', async () => {
  const n = (await annots(p, 0, 'ink')).length;
  await p.keyboard.press('p');
  await p.click('.options .swatch[aria-label="#e5383b"]');
  const [x, y] = await point(p, 0, 330, 500);
  await drag(p, [x, y], [x + 120, y + 30], 15);
  await hasMore(p, 0, 'ink', n);
  is((await annots(p, 0, 'ink')).at(-1).color, '#e5383b');
});

await check('draws a shape, recolours and deletes it', async () => {
  await p.keyboard.press('r');
  await drag(p, await point(p, 0, 400, 360), await point(p, 0, 500, 400));
  await hasMore(p, 0, 'square', 0);
  await until(p, () => window.viewer.selectedAnnotation?.type === 'square' && window.viewer.tool === 'select');
  await p.click('.floating .swatch[aria-label="#0e9f6e"]');
  await until(p, () => window.doc.getPage(0).getAnnotations().then((l) => l.some((a) => a.type === 'square' && a.color === '#0e9f6e')));
  await p.keyboard.press('Delete');
  await until(p, () => window.doc.getPage(0).getAnnotations().then((l) => !l.some((a) => a.type === 'square')));
});

await check('shows comments with their replies and answers one', async () => {
  await p.click('.tabs [aria-label=Comments]');
  await p.click('.comments button:has-text("Comments work too")');
  await p.fill('.xpdf-card-reply', 'Got it');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.comments .reply:has-text("Got it")');
});

await check('fills in the form and signs it', async () => {
  await p.evaluate(() => window.viewer.goToPage(1, { y: 150 }));
  const name = p.locator('.xpdf-field[aria-label="Full name"], .xpdf-field[name="Full name"], .xpdf-field[title="Full name"]').first();
  await name.fill('Ada Lovelace');
  await p.keyboard.press('Tab');
  await until(p, () => window.doc.getFormValues().then((v) => v['Full name'] === 'Ada Lovelace'));
  ok((await code(p)).includes("viewer.setFormField('Full name', 'Ada Lovelace')"), 'code');
  await p.mouse.click(...(await point(p, 1, 300, 500)));
  await p.click('[data-tool=sign]');
  const b = await p.locator('.pad').boundingBox();
  await p.mouse.move(b.x + 60, b.y + 110);
  await p.mouse.down();
  for (let i = 0; i < 40; i++) await p.mouse.move(b.x + 60 + i * 8 + Math.sin(i / 2) * 22, b.y + 95 - Math.cos(i / 2) * 30);
  await p.mouse.up();
  await p.click('dialog button[type=submit]');
  await p.waitForFunction(() => window.viewer.tool === 'stamp' && !document.querySelector('dialog'));
  await p.mouse.move(...(await point(p, 1, 150, 535)));
  await p.mouse.click(...(await point(p, 1, 150, 535)));
  await hasMore(p, 1, 'stamp', 0);
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${out}/e2e-signed.png` });
});

await check('downloads what was made', async () => {
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('.save')]);
  const bytes = [...(await readFile(await d.path()))];
  const got = await p.evaluate(async (b) => {
    const re = await window.PDF.open(new Uint8Array(b));
    const all = await re.getAnnotations();
    return [(await re.getFormValues())['Full name'], all.some((a) => a.type === 'stamp'), all.filter((a) => a.type === 'ink').length];
  }, bytes);
  is(got, ['Ada Lovelace', true, 2]);
  return `${d.suggestedFilename()}, ${Math.round(bytes.length / 1024)} KB`;
});

await check('protects a copy, and asks for the password when it is opened', async () => {
  await p.keyboard.press('ControlOrMeta+k');
  await p.keyboard.type('password');
  await p.keyboard.press('Enter');
  await p.fill('dialog [name=password]', 'secret');
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('dialog button[type=submit]')]);
  const path = await d.path();
  const q = await start();
  await q.click('.file');
  const [chooser] = await Promise.all([q.waitForEvent('filechooser'), q.click('.menu button:has-text("Open a file")')]);
  await chooser.setFiles({ name: 'locked.pdf', mimeType: 'application/pdf', buffer: await readFile(path) });
  await q.fill('dialog [name=password]', 'wrong');
  await q.keyboard.press('Enter');
  await q.waitForSelector('dialog .intro:has-text("did not open it")');
  await q.fill('dialog [name=password]', 'secret');
  await q.keyboard.press('Enter');
  await q.waitForFunction(() => document.querySelector('.file-name').textContent === 'locked.pdf');
  is(await q.evaluate(() => window.doc.getFormValues().then((v) => v['Full name'])), 'Ada Lovelace');
  await q.close();
});

// ---------------------------------------------------------------- editing

const textOf = (page, i) => page.evaluate((n) => window.doc.getPage(n).getText().then((t) => t.replace(/\s+/g, ' ')), i);

await check('corrects a word on the page', async () => {
  await p.click('.modes [data-mode=edit]');
  await p.evaluate(() => window.viewer.goToPage(2, { y: 150 }));
  const w = (await words(p, 2, 'Teh main')).find((x) => x.text.includes('Teh'));
  await p.mouse.click(...(await point(p, 2, w.x + 5, w.y + 6)));
  const box = p.locator('.xpdf-inline');
  await box.fill((await box.inputValue()).replace('Teh', 'The'));
  await p.keyboard.press('Enter');
  await until(p, () => window.doc.getPage(2).getText().then((t) => /March\.\s+The main/.test(t)));
  ok((await code(p)).includes('replaceTextRange('), 'code');
});

await check('redacts the phone number for good', async () => {
  await p.click('[data-tool=redact]');
  const w = (await words(p, 2, 'Press contact')).filter((x) => /\d/.test(x.text));
  await drag(p, await point(p, 2, w[0].x + 0.5, w[0].y + 6), await point(p, 2, w.at(-1).x + w.at(-1).width, w[0].y + 6));
  await until(p, () => window.doc.getPage(2).getText().then((t) => !t.includes('7946')));
  ok((await textOf(p, 2)).includes('Robin Vale'), 'keeps the rest');
});

await check('replaces text everywhere and undoes it', async () => {
  await p.click('.dock button:has-text("Replace")');
  await p.fill('dialog [name=find]', 'telescope');
  await p.fill('dialog [name=to]', 'mirror');
  await p.click('dialog button[type=submit]');
  await p.waitForSelector('.toast:has-text("changed")');
  ok((await textOf(p, 2)).includes('main mirror'), 'replaced');
  await p.click('.toast button');
  await until(p, () => window.doc.getPage(2).getText().then((t) => t.includes('main telescope')));
});
await p.screenshot({ path: `${out}/e2e-edit.png` });

// ---------------------------------------------------------------- pages

await check('reorders, rotates and deletes pages', async () => {
  await p.click('.modes [data-mode=pages]');
  await p.waitForSelector('.card canvas');
  const first = await p.locator('.card[data-i="0"]').boundingBox();
  const last = await p.locator('.card[data-i="4"]').boundingBox();
  await drag(p, [last.x + 60, last.y + 60], [first.x + 4, first.y + 80], 10);
  await until(p, () => window.doc.getPage(0).getText().then((t) => t.includes('Four lines')));
  await p.click('.card[data-i="0"]'); // was selected by the drag
  await p.click('.card[data-i="1"]');
  await p.click('.card[data-i="0"]');
  await p.click('.dock button:has-text("Rotate")');
  await until(p, () => window.doc.getPage(0).rotation === 90 && window.doc.getPage(1).rotation === 90);
  await p.click('.dock button:has-text("Delete")');
  await until(p, () => window.doc.pageCount === 3 && document.querySelectorAll('.card').length === 3);
  await p.click('.toast button');
  await until(p, () => window.doc.pageCount === 5);
  for (let i = 0; i < 2; i++) await p.click('.top [aria-label=Undo]');
  await until(p, () => window.doc.getPage(0).getText().then((t) => t.includes('This document')));
});

await check('extracts pages into a file', async () => {
  await p.click('.organizer', { position: { x: 5, y: 5 } });
  await p.click('.card[data-i="1"]');
  await p.click('.card[data-i="2"]', { modifiers: ['Shift'] });
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('.dock button:has-text("Extract")')]);
  const n = await p.evaluate(async (b) => (await window.PDF.open(new Uint8Array(b))).pageCount, [...(await readFile(await d.path()))]);
  is(n, 2);
});
await p.screenshot({ path: `${out}/e2e-pages.png` });
await p.close();

// ---------------------------------------------------------------- dropping a picture, narrow screens, zero configuration

await check('places a dropped picture', async () => {
  const q = await start();
  const [x, y] = await point(q, 0, 300, 650);
  await q.evaluate(async ([cx, cy]) => {
    const c = Object.assign(document.createElement('canvas'), { width: 80, height: 40 });
    c.getContext('2d').fillRect(0, 0, 80, 40);
    const data = new DataTransfer();
    data.items.add(new File([await new Promise((r) => c.toBlob(r))], 'logo.png', { type: 'image/png' }));
    for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { dataTransfer: data, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
  }, [x, y]);
  await hasMore(q, 0, 'stamp', 0);
  const [a] = await annots(q, 0, 'stamp');
  ok(Math.abs(a.rect.x + a.rect.width / 2 - 300) < 2 && Math.abs(a.rect.width / a.rect.height - 2) < 0.05, JSON.stringify(a.rect));
  await q.close();
});

await check('fits a phone', async () => {
  const q = await start('', 390);
  is(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.top button, .dock button')].filter((b) => b.offsetParent).every((b) => b.getBoundingClientRect().right <= innerWidth + 1)), true, 'everything on screen');
  await q.screenshot({ path: `${out}/e2e-phone.png` });
  await q.close();
});

await check('runs without any setup on the main thread', async () => {
  const q = await start('?engine=main');
  ok(await q.evaluate(() => performance.getEntriesByType('resource').some((r) => r.name.includes('cdn.jsdelivr.net') && r.name.endsWith('pdfium.wasm'))), 'wasm from the CDN');
  await q.close();
});

await check('logs nothing to the console', () => is(errors, []));
console.log(failed ? `${failed} failed` : `all passed, screenshots in ${out}`);
await browser.close();
process.exit(failed ? 1 : 0);
