// Interaction tests of PDFViewer in Chromium, without a build. Usage: node scripts/e2e-viewer.mjs [outDir]
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = process.argv[2];
const server = await createServer({ root, configFile: false, logLevel: 'error', optimizeDeps: { exclude: ['@embedpdf/pdfium'], noDiscovery: true }, server: { port: 4199 } });
await server.listen();
const browser = await chromium.launch();
const url = 'http://localhost:4199/tests/browser/index.html';
let page;
const errors = [];
const results = [];

async function test(name, fn, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 }, reducedMotion: 'reduce', ...options });
  page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.doc && document.querySelector('.xpdf-canvas'));
    await page.waitForTimeout(100);
    await fn(page);
    results.push(`✓ ${name}`);
  } catch (e) {
    errors.push(`${name}: ${e.stack}`);
    results.push(`✗ ${name}`);
  }
  if (out) await page.screenshot({ path: `${out}/viewer-${name.replace(/\W+/g, '-')}.png` });
  await context.close();
}

/** Poll an async predicate in the page. */
async function until(fn, arg, timeout = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await page.evaluate(fn, arg)) return;
    await page.waitForTimeout(40);
  }
  throw new Error(`timeout: ${fn} ${JSON.stringify(arg) ?? ''}`);
}
/** Client position of a point on a page. */
const at = async (x, y, p = 0) => page.evaluate(([x, y, p]) => { const r = viewer.toClientRect(p, { x, y, width: 0, height: 0 }); return [r.x, r.y]; }, [x, y, p]);
async function dragTo(from, to, opts = {}) {
  await page.mouse.move(...(await at(...from)));
  await page.mouse.down();
  await page.mouse.move(...(await at(...to)), { steps: opts.steps ?? 6 });
  await opts.before?.();
  await page.mouse.up();
}
const annots = () => page.evaluate(() => doc.getPage(0).getAnnotations().then((l) => l.filter((a) => a.type !== 'widget')));
const count = (n) => until((n) => doc.getPage(0).getAnnotations().then((l) => l.filter((a) => a.type !== 'widget').length === n), n);
const near = (a, b, tol = 1.5) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);
const key = (k) => page.keyboard.press(k);
const undo = () => key('ControlOrMeta+z');
const redo = () => key('ControlOrMeta+Shift+z');
const settled = () => page.evaluate(() => viewer.flush());

await test('shape: draw, move, resize, undo', async () => {
  await page.evaluate(() => viewer.setTool('rect', { color: '#e11', width: 2 }));
  await dragTo([100, 300], [200, 360]);
  await count(1);
  await until(() => viewer.tool === 'select' && viewer.selectedAnnotation?.type === 'square');
  await dragTo([150, 330], [180, 350]);
  await until(() => Math.abs(viewer.selectedAnnotation.rect.x - 130) < 1.5);
  let [a] = await annots();
  near(a.rect.y, 320); near(a.rect.width, 100);
  await dragTo([a.rect.x + a.rect.width + 1, a.rect.y + a.rect.height + 1], [a.rect.x + a.rect.width + 41, a.rect.y + a.rect.height + 21]);
  await until(() => Math.abs(viewer.selectedAnnotation.rect.width - 140) < 1.5);
  await undo(); await undo(); await settled();
  [a] = await annots();
  near(a.rect.x, 100); near(a.rect.width, 100);
  await undo(); await count(0);
  await redo(); await redo(); await redo(); await settled();
  [a] = await annots();
  near(a.rect.x, 130); near(a.rect.width, 140);
  // Escape cancels a drag
  await page.evaluate(async () => viewer.selectAnnotation((await doc.getPage(0).getAnnotations()).at(-1)));
  await page.waitForTimeout(100);
  await dragTo([180, 340], [250, 420], { before: () => key('Escape') });
  await settled();
  near((await annots())[0].rect.x, 130);
});

await test('keyboard: nudge, duplicate, delete', async () => {
  await page.evaluate(async () => { const a = await viewer.createAnnotation(0, { type: 'circle', rect: { x: 100, y: 300, width: 60, height: 40 }, color: '#06c' }); viewer.selectAnnotation(a); viewer.container.focus(); });
  await key('ArrowRight'); await key('ArrowRight'); await key('Shift+ArrowDown');
  await settled();
  let [a] = await annots();
  near(a.rect.x, 102, 0.1); near(a.rect.y, 310, 0.1);
  await undo(); await settled();
  [a] = await annots();
  near(a.rect.x, 100, 0.1);
  await key('ControlOrMeta+d');
  await count(2);
  await until(() => viewer.selectedAnnotation?.rect.x > 110);
  await key('Delete'); await count(1);
  await undo(); await count(2);
});

await test('arrow: end points', async () => {
  await page.evaluate(() => viewer.setTool('arrow', { color: '#06c', width: 3 }));
  await dragTo([100, 300], [220, 340]);
  await count(1);
  await until(() => viewer.selectedAnnotation?.lineEndings?.[1] === 'OpenArrow');
  await page.waitForTimeout(100);
  await dragTo([220, 340], [260, 400]);
  await until(() => Math.abs(viewer.selectedAnnotation.line.end.x - 260) < 1.5);
  near((await annots())[0].line.start.x, 100);
});

await test('ink: strokes join, eraser removes', async () => {
  await page.evaluate(() => viewer.setTool('ink', { color: '#111', width: 2 }));
  await dragTo([100, 300], [150, 340], { steps: 12 });
  await dragTo([150, 300], [100, 340], { steps: 12 });
  await until(() => doc.getPage(0).getAnnotations().then((l) => l.at(-1).inkList?.length === 2));
  await page.waitForTimeout(1000);
  await dragTo([400, 400], [450, 440]);
  await count(2);
  await page.evaluate(() => viewer.setTool('eraser'));
  await dragTo([125, 290], [125, 350], { steps: 10 });
  await count(1);
  await undo(); await count(2);
  assert.equal((await annots()).at(-1).inkList.length, 2);
});

await test('text box: type, edit again', async () => {
  await page.evaluate(() => viewer.setTool('text', { color: '#0a5', fontSize: 18 }));
  await page.mouse.click(...(await at(100, 300)));
  await page.keyboard.type('Hello there');
  if (out) await page.screenshot({ path: `${out}/viewer-text-typing.png` });
  await page.mouse.click(...(await at(400, 500)));
  await count(1);
  await until(() => viewer.selectedAnnotation?.contents === 'Hello there');
  const [a] = await annots();
  await page.mouse.dblclick(...(await at(a.rect.x + 20, a.rect.y + 10)));
  await page.waitForSelector('.xpdf-inline');
  await key('ArrowRight');
  await page.keyboard.type(', world');
  if (out) await page.screenshot({ path: `${out}/viewer-text-editing.png` });
  await key('ControlOrMeta+Enter');
  await until(() => doc.getPage(0).getAnnotations().then((l) => l.at(-1).contents === 'Hello there, world'));
  await undo();
  await until(() => doc.getPage(0).getAnnotations().then((l) => l.at(-1).contents === 'Hello there'));
});

await test('note: card, reply, thread', async () => {
  await page.evaluate(() => viewer.setTool('note'));
  await page.mouse.click(...(await at(300, 300)));
  await page.keyboard.type('Please check');
  await page.click('.xpdf-card-ok');
  await count(1);
  await page.evaluate(() => viewer.setTool('select'));
  await page.mouse.click(...(await at(308, 308)));
  await page.waitForSelector('.xpdf-card-reply');
  await page.fill('.xpdf-card-reply', 'Done!');
  await key('Enter');
  await count(2);
  await page.evaluate(() => viewer.selectAnnotation(null));
  await page.mouse.click(...(await at(308, 308)));
  await page.waitForSelector('.xpdf-card-item');
  if (out) await page.screenshot({ path: `${out}/viewer-note-card.png` });
  await page.click('.xpdf-card-delete');
  await count(0);
  await undo(); await count(2);
});

await test('edit: text line and image', async () => {
  await page.evaluate(() => viewer.setTool('edit'));
  await page.mouse.move(...(await at(100, 116)));
  await page.waitForSelector('.xpdf-edit-outline');
  if (out) await page.screenshot({ path: `${out}/viewer-edit-hover.png` });
  await page.mouse.click(...(await at(100, 116)));
  await page.waitForSelector('.xpdf-inline');
  const value = await page.inputValue('.xpdf-inline');
  assert.equal(value, 'The quick brown fox jumps over the lazy dog.');
  if (out) await page.screenshot({ path: `${out}/viewer-edit-line.png` });
  await page.fill('.xpdf-inline', value.replace('brown', 'remarkably red'));
  await key('Enter');
  await until(() => doc.getPage(0).getText().then((t) => t.includes('The quick remarkably red fox jumps over')));
  await undo();
  await until(() => doc.getPage(0).getText().then((t) => t.includes('quick brown fox')));
  await page.mouse.click(...(await at(440, 240)));
  await page.waitForSelector('.xpdf-handle');
  await page.waitForTimeout(150);
  await dragTo([440, 240], [340, 300]);
  await until(() => doc.getPage(0).getObjects().then((l) => Math.abs(l.find((o) => o.type === 'image').bounds.x - 280) < 2));
  await page.waitForTimeout(200);
  await key('Delete');
  await until(() => doc.getPage(0).getObjects().then((l) => !l.some((o) => o.type === 'image')));
  await undo();
  await until(() => doc.getPage(0).getObjects().then((l) => l.some((o) => o.type === 'image')));
});

await test('form: fill in, tab, undo', async () => {
  await page.evaluate(() => viewer.container.scrollTo(0, 100));
  const value = (name) => page.evaluate((n) => doc.getFormFields().then((l) => { const f = l.find((x) => x.name === n); return f.type === 'checkbox' ? f.checked : f.value; }), name);
  await page.click('.xpdf-field[data-field=name]');
  await page.keyboard.type('Ada Lovelace');
  await key('Tab');
  await until(() => doc.getFormFields().then((l) => l[0].value === 'Ada Lovelace'));
  await key('Space');
  await until(() => doc.getFormFields().then((l) => l.find((f) => f.name === 'agree').checked));
  assert.equal(await page.evaluate(() => document.activeElement.dataset.field), 'agree');
  await page.selectOption('.xpdf-field[data-field=plan]', 'Pro');
  await until(() => doc.getFormFields().then((l) => l.find((f) => f.name === 'plan').value === 'Pro'));
  await page.click('.xpdf-field[data-field=size] >> nth=1');
  await until(() => doc.getFormFields().then((l) => l.find((f) => f.name === 'size').value === 'L'));
  await page.waitForTimeout(200);
  if (out) await page.screenshot({ path: `${out}/viewer-form-filled.png` });
  for (let i = 0; i < 4; i++) await page.evaluate(() => viewer.undo());
  assert.deepEqual([await value('name'), await value('agree'), await value('plan'), await value('size')], ['', false, 'Free', '']);
});

await test('pages: edit() with undo, spreads', async () => {
  await page.evaluate(() => viewer.edit('Delete page', (d) => d.deletePages(1)));
  assert.equal(await page.locator('.xpdf-page').count(), 4);
  await page.evaluate(() => viewer.edit('Rotate', (d) => d.getPage(0).rotate(90)));
  assert.ok(await page.evaluate(() => { const e = document.querySelector('.xpdf-page'); return e.offsetWidth > e.offsetHeight; }));
  await page.evaluate(async () => { await viewer.undo(); await viewer.undo(); });
  assert.equal(await page.locator('.xpdf-page').count(), 5);
  assert.equal(await page.evaluate(() => viewer.history.redoLabel), 'Delete page');
  const failed = await page.evaluate(() => viewer.edit('Broken', async (d) => { await d.deletePages(0); throw new Error('no'); }).catch((e) => e.message));
  assert.equal(failed, 'no');
  assert.equal(await page.locator('.xpdf-page').count(), 5);
  await page.evaluate(() => { viewer.setSpread('cover'); viewer.setZoom('fit-width'); });
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.xpdf-row')].map((r) => r.children.length)), [1, 2, 2]);
  const fits = await page.evaluate(() => viewer.container.scrollWidth <= viewer.container.clientWidth);
  assert.ok(fits);
});

await test('zoom: anchored at the pointer, sharp tiles', async () => {
  await page.evaluate(() => { viewer.setZoom(2); viewer.container.scrollTo(100, 100); });
  const p = await at(200, 160);
  await page.mouse.move(...p);
  await page.keyboard.down('Control');
  for (let i = 0; i < 40 && (await page.evaluate(() => viewer.zoom)) < 5; i++) await page.mouse.wheel(0, -20);
  await page.keyboard.up('Control');
  await page.waitForTimeout(100);
  const q = await page.evaluate(([x, y]) => viewer.clientToPage(x, y), p);
  near(q.point.x, 200); near(q.point.y, 160);
  await page.waitForSelector('.xpdf-detail');
  const k = await page.evaluate(() => { const c = document.querySelector('.xpdf-detail'); return c.width / c.offsetWidth; });
  near(k, 2, 0.02);
}, { deviceScaleFactor: 2 });

await test('selection: mark with undo, search follows edits', async () => {
  await page.evaluate(async () => { const t = (await doc.getPage(0).getText()).indexOf('quick'); await viewer.selectText(0, t, t + 15); await viewer.markSelection('highlight', { color: '#ffe066' }); });
  await count(1);
  assert.equal(await page.evaluate(() => viewer.find('fox')), 1);
  await page.evaluate(() => viewer.edit('Replace', (d) => d.replaceText('dog', 'fox')));
  await until(() => viewer.searchMatches.length === 2);
  await page.evaluate(async () => { await viewer.undo(); await viewer.undo(); });
  await count(0);
  await until(() => viewer.searchMatches.length === 1);
});

await test('highlighter: even across lines, replaces what it passes over', async () => {
  // the box of a phrase on the page
  const box = (t) => page.evaluate(async (t) => { const [m] = await doc.getPage(0).search(t); return m.rects[0]; }, t);
  const brush = async (from, to, color) => {
    await page.evaluate((c) => viewer.setTool('highlight', { color: c }), color);
    const [a, b] = [await box(from), await box(to)];
    await dragTo([a.x + 0.5, a.y + a.height / 2], [b.x + b.width - 0.5, b.y + b.height / 2]);
    await settled();
    await page.waitForTimeout(60);
    await settled();
  };
  const marks = async () => (await annots()).filter((a) => a.type === 'highlight');
  /** Colours of the page over an area, apart from black text: each must be one of the markers or paper. */
  const colours = (r) => page.evaluate(async (r) => {
    const { data } = await doc.getPage(0).render({ region: r, scale: 3 });
    const seen = {};
    for (let i = 0; i < data.length; i += 4) if (data[i] > 200 || data[i + 1] > 200) { const k = [data[i], data[i + 1], data[i + 2]].join(); seen[k] = (seen[k] ?? 0) + 1; }
    return Object.entries(seen).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  }, r);

  await brush('quick', 'right below', '#ffe45c');
  let [a, ...more] = await marks();
  assert.equal(more.length, 0); assert.equal(a.rects.length, 2);
  // where the bands of the two lines meet, no pixel has the marker's colour twice
  const both = { x: a.rects[0].x + 5, y: a.rects[0].y + 1, width: 100, height: a.rects[1].y + a.rects[1].height - a.rects[0].y - 2 };
  assert.ok(a.rects[0].y + a.rects[0].height + 8 > a.rects[1].y);
  const seen = await colours(both);
  assert.equal(seen[0], '255,228,92');
  assert.ok(!seen.includes('255,203,33'), 'dark stripe');

  // the same colour again changes nothing, not even the history
  const label = await page.evaluate(() => JSON.stringify(viewer.history));
  await brush('brown', 'fox', '#ffe45c');
  assert.equal((await marks()).length, 1);
  assert.equal(await page.evaluate(() => JSON.stringify(viewer.history)), label);

  // another colour takes over its part
  await brush('brown', 'fox', '#a5d6a7');
  let list = await marks();
  assert.deepEqual(list.map((x) => [x.color, x.rects.length]), [['#ffe45c', 3], ['#a5d6a7', 1]]);
  assert.equal((await colours(await box('brown')))[0], '165,214,167');
  await undo(); await settled();
  list = await marks();
  assert.equal(list.length, 1); assert.deepEqual(list[0].rects, a.rects);
  await redo(); await settled();
  assert.equal((await marks()).length, 2);

  // passing over everything leaves one mark, at the same strength
  await brush('quick', 'right below', '#90caf9');
  list = await marks();
  assert.deepEqual(list.map((x) => [x.color, x.rects.length]), [['#90caf9', 2]]);
  assert.equal((await colours(await box('brown')))[0], '144,202,249');

  // comments survive: the annotation takes on the new colour
  await page.evaluate(async (a) => { await viewer.updateAnnotation(a, { contents: 'Check this' }); }, list[0]);
  await brush('The', 'right below', '#ffe45c');
  list = await marks();
  assert.deepEqual(list.map((x) => [x.color, x.contents ?? '']), [['#ffe45c', 'Check this'], ['#ffe45c', '']]);
  await undo(); await settled();
  assert.deepEqual((await marks()).map((x) => x.color), ['#90caf9']);

  // on request, annotations pile up
  await page.evaluate(async () => { const t = (await doc.getPage(0).getText()).indexOf('quick'); await viewer.selectText(0, t, t + 5); await viewer.markSelection('highlight', { color: '#ffe45c', overlap: 'stack' }); });
  assert.equal((await marks()).length, 2);
});

await test('stamp: ghost and placement', async () => {
  await page.evaluate(async () => { const c = new OffscreenCanvas(80, 40); const x = c.getContext('2d'); x.strokeStyle = '#00f'; x.lineWidth = 4; x.ellipse(40, 20, 30, 12, 0, 0, 7); x.stroke(); const image = new Uint8Array(await (await c.convertToBlob()).arrayBuffer()); viewer.setTool('stamp', { stamp: { image, width: 120, height: 60 } }); });
  await page.mouse.move(...(await at(300, 300)));
  await page.mouse.move(...(await at(310, 310)));
  await page.waitForSelector('.xpdf-stamp-ghost');
  await page.mouse.click(...(await at(310, 310)));
  await count(1);
  near((await annots())[0].rect.x, 250);
  await page.waitForTimeout(150);
  await key('Delete'); await count(0);
  await undo(); await count(1);
});

await test('touch: tap and long press', async () => {
  const client = await page.context().newCDPSession(page);
  const [x, y] = await at(100, 116);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(600);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await until(() => /^\w+$/.test(viewer.getSelectedText()));
  const z = await page.evaluate(() => viewer.zoom);
  const pts = (d) => [{ x: 300 - d, y: 300, id: 0 }, { x: 300 + d, y: 300, id: 1 }];
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(50) });
  for (let d = 55; d <= 100; d += 5) await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(d) });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  near(await page.evaluate(() => viewer.zoom), z * 2, 0.1);
}, { hasTouch: true, isMobile: true });

console.log(results.join('\n'));
if (errors.length) console.error('\n' + errors.join('\n'));
await browser.close();
await server.close();
process.exit(errors.length ? 1 : 0);
