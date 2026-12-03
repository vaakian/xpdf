// Builds demo/public/welcome.pdf, the demo's interactive sample document, with xpdfjs itself.
// Usage: npm run build && node scripts/make-welcome.mjs   (downloads the Geist fonts, SIL OFL 1.1)
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { PDF } from '../dist/index.js';

const INK = '#14161a';
const GREY = '#6b7079';
const RULE = '#d9dce1';
const PEN = '#2447e8';
const MARKER = '#ffe45c';
const W = 595, H = 842, M = 56;

async function font(file, dir) {
  const cache = `${tmpdir()}/xpdf-fonts`;
  await mkdir(cache, { recursive: true });
  if (!existsSync(`${cache}/${file}`)) {
    const res = await fetch(`https://raw.githubusercontent.com/vercel/geist-font/main/fonts/${dir}/ttf/${file}`);
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    await writeFile(`${cache}/${file}`, new Uint8Array(await res.arrayBuffer()));
  }
  return readFile(`${cache}/${file}`);
}

const doc = await PDF.create();
const regular = await doc.loadFont(await font('Geist-Regular.ttf', 'Geist'));
const medium = await doc.loadFont(await font('Geist-Medium.ttf', 'Geist'));
const semibold = await doc.loadFont(await font('Geist-SemiBold.ttf', 'Geist'));
const mono = await doc.loadFont(await font('GeistMono-Regular.ttf', 'GeistMono'));

const text = (page, s, x, y, o = {}) => page.addText(s, { x, y, font: regular, fontSize: 11, color: INK, lineHeight: 1.5, ...o });
const rule = (page, y, x0 = M, x1 = W - M, o = {}) => page.drawLine({ x: x0, y }, { x: x1, y }, { stroke: RULE, strokeWidth: 0.75, ...o });
const caption = (page, s, x, y, o = {}) => text(page, s, x, y, { font: mono, fontSize: 7.5, color: GREY, ...o });

// ---------------------------------------------------------------- 1 cover
const p1 = await doc.addPage({ width: W, height: H });
await caption(p1, 'xpdfjs', M, 44);
await caption(p1, 'sample document', W - M, 44, { align: 'right' });
await text(p1, 'This document', M - 3, 118, { font: semibold, fontSize: 68, lineHeight: 1 });
await text(p1, 'is live.', M - 3, 186, { font: semibold, fontSize: 68, lineHeight: 1 });
await text(p1, 'Select it, mark it up, fill it in, rewrite it and sign it. Everything happens in your browser, on the PDF engine that Chrome uses. Every step can be undone.', M, 290, { fontSize: 14, maxWidth: 400, lineHeight: 1.55 });

await text(p1, 'Start here', M, 400, { font: semibold, fontSize: 11 });
await rule(p1, 422);
const rows = [
  ['Mark up', 'Drag across this sentence and pick a colour.', 0],
  ['Fill in & sign', 'Real form fields, and a line that waits for your signature.', 1],
  ['Rewrite', 'Fix the typo in the press release without leaving the page.', 2],
  ['Look closer', 'Zoom in until the hairlines turn into ribbons.', 3],
];
for (const [i, [title, body, target]] of rows.entries()) {
  const y = 436 + i * 50;
  await text(p1, title, M, y, { font: medium, fontSize: 13 });
  await text(p1, body, M + 128, y + 1.5, { color: '#3a3e45', fontSize: 11.5 });
  if (target) await caption(p1, `page ${target + 1}`, W - M, y + 5, { align: 'right' });
  await rule(p1, y + 35);
}
await caption(p1, 'This file was generated with xpdfjs: text, form fields, drawings, comments and all.', M, H - 57);

// ---------------------------------------------------------------- 2 form
const p2 = await doc.addPage({ width: W, height: H });
await caption(p2, 'fill in & sign', M, 44);
await text(p2, 'Equipment loan', M - 1, 74, { font: semibold, fontSize: 34, lineHeight: 1.1 });
await text(p2, 'Click a field and type. Tab moves on to the next one.', M, 120, { fontSize: 12, color: GREY });
const label = (s, x, y) => text(p2, s, x, y, { font: medium, fontSize: 9.5 });
const box = { borderColor: '#c6cad1', borderWidth: 1, backgroundColor: '#ffffff' };
const col = (W - M * 2 - 20) / 2;
const x2 = M + col + 20;
await label('Full name', M, 166);
await p2.addFormField({ type: 'text', name: 'Full name', rect: { x: M, y: 183, width: col, height: 26 }, fontSize: 12, ...box });
await label('Email', x2, 166);
await p2.addFormField({ type: 'text', name: 'Email', rect: { x: x2, y: 183, width: col, height: 26 }, fontSize: 12, ...box });
await label('Equipment', M, 228);
await p2.addFormField({ type: 'combobox', name: 'Equipment', rect: { x: M, y: 245, width: col, height: 26 }, options: ['Field recorder', 'Portable telescope', 'Seismometer', 'Thermal camera'], value: 'Portable telescope', fontSize: 12, ...box });
await label('Pick-up', x2, 228);
const days = ['Monday', 'Wednesday', 'Friday'];
await p2.addFormField({
  type: 'radio', name: 'Pick-up', value: 'Wednesday', ...box,
  buttons: days.map((value, i) => ({ value, rect: { x: x2 + [0, 72, 160][i], y: 251, width: 14, height: 14 } })),
});
for (const [i, d] of days.entries()) await text(p2, d, x2 + [0, 72, 160][i] + 20, 249.5, { fontSize: 11 });
await label('What will you use it for?', M, 290);
await p2.addFormField({ type: 'text', name: 'Purpose', multiline: true, rect: { x: M, y: 307, width: W - M * 2, height: 74 }, fontSize: 12, ...box });
await p2.addFormField({ type: 'checkbox', name: 'Terms', rect: { x: M, y: 402, width: 14, height: 14 }, ...box });
await text(p2, 'I will return the equipment clean and within fourteen days.', M + 22, 401, { fontSize: 11 });
await rule(p2, 560, M, M + 250, { stroke: INK });
await caption(p2, 'signature', M, 568);
await text(p2, 'Choose Sign in the toolbar, draw your name and place it on the line.', M, 596, { fontSize: 11, color: GREY, maxWidth: 260 });
await rule(p2, 560, x2 + 60, W - M, { stroke: INK });
await caption(p2, 'date', x2 + 60, 568);

// ---------------------------------------------------------------- 3 rewrite
const p3 = await doc.addPage({ width: W, height: H });
await caption(p3, 'rewrite', M, 44);
const side = 396;
await text(p3, 'Night sky opens', M - 1, 74, { font: semibold, fontSize: 34, lineHeight: 1.1 });
await text(p3, 'to everyone', M - 1, 112, { font: semibold, fontSize: 34, lineHeight: 1.1 });

// a long exposure: stars turn around the pole
const sky = await PDF.create();
const s = await sky.addPage({ width: 320, height: 200 });
await s.drawRect({ x: 0, y: 0, width: 320, height: 200 }, { fill: '#0d1428' });
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
for (let i = 0; i < 190; i++) {
  const r = 6 + rnd() ** 0.8 * 250, a0 = rnd() * Math.PI * 2, span = 0.62 + rnd() * 0.16;
  const arc = Array.from({ length: 26 }, (_, k) => ({ x: 206 + Math.cos(a0 + (span * k) / 25) * r, y: 74 + Math.sin(a0 + (span * k) / 25) * r }));
  await s.drawPath(arc, { stroke: ['#ffffff', '#cfdcff', '#ffe9c9', '#9db6ff'][i % 4], strokeWidth: 0.3 + rnd() ** 3 * 1.3, opacity: 0.35 + rnd() * 0.6 });
}
await s.drawPath([{ x: 0, y: 200 }, { x: 0, y: 172 }, { x: 52, y: 163 }, { x: 96, y: 170 }, { x: 150, y: 158 }, { x: 226, y: 172 }, { x: 320, y: 160 }, { x: 320, y: 200 }], { fill: '#05070d', close: true });
await s.drawRect({ x: 84, y: 148, width: 30, height: 24 }, { fill: '#05070d' });
await s.drawEllipse({ x: 82, y: 134, width: 34, height: 30 }, { fill: '#05070d' });
await p3.addImage(await s.toPNG({ scale: 3.5 }), { x: M, y: 168, width: 320, height: 200 });
await sky.close();

const body = { fontSize: 11.5, lineHeight: 1.6, maxWidth: 320 };
await text(p3, 'The mountain observatory opens its doors on the first Friday in March. Teh main telescope can be booked for an hour at a time, and no experience is needed.', M, 388, body);
await text(p3, 'Guides explain what you are looking at and help with the instruments. Children under twelve come in free, and the café stays open until two in the morning.', M, 474, body);
await text(p3, 'Press contact: Robin Vale, +44 20 7946 0958', M, 560, { ...body, font: medium });

await p3.drawLine({ x: side, y: 172 }, { x: side, y: 560 }, { stroke: RULE, strokeWidth: 0.75 });
const tips = [
  ['The typo', 'Choose Edit, click the line with “Teh” and correct it. The words after it make room.'],
  ['The picture', 'Still in Edit, drag it somewhere else or pull a corner.'],
  ['The phone number', 'Redact it. The text is removed from the file, not just covered.'],
  ['Second thoughts', 'Undo works for all of this.'],
];
for (const [i, [t, b]] of tips.entries()) {
  await text(p3, t, side + 16, 170 + i * 92, { font: medium, fontSize: 10.5 });
  await text(p3, b, side + 16, 187 + i * 92, { fontSize: 9.5, color: GREY, maxWidth: W - M - side - 16 });
}

// ---------------------------------------------------------------- 4 look closer
const p4 = await doc.addPage({ width: W, height: H });
await caption(p4, 'look closer', M, 44);
await text(p4, 'Zoom in', M - 1, 74, { font: semibold, fontSize: 34, lineHeight: 1.1 });
await text(p4, 'Pinch, or hold Ctrl or ⌘ and scroll.'.replace('⌘', 'Cmd'), M, 120, { fontSize: 12, color: GREY });
const cx = W / 2, cy = 412;
const TAU = Math.PI * 2;
for (let layer = 0; layer < 26; layer++) {
  const t = layer / 25;
  const pts = [];
  for (let i = 0; i <= 720; i++) {
    const a = (i / 720) * TAU;
    const r = 70 + t * 96 + Math.sin(a * 12 + t * 5.2) * (26 - t * 8) + Math.cos(a * 7 - t * 3) * 15;
    pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  await p4.drawPath(pts, { stroke: layer % 2 ? PEN : INK, strokeWidth: 0.22, close: true });
}
const micro = 'the quick brown fox jumps over the lazy dog ';
const n = 190;
for (let i = 0; i < n; i++) {
  const a = (i / n) * TAU - Math.PI / 2;
  await p4.addText(micro[i % micro.length], { x: cx + Math.cos(a) * 46, y: cy + Math.sin(a) * 46, font: medium, fontSize: 2.2, color: INK, rotation: (-(a + Math.PI / 2) * 180) / Math.PI });
}
await text(p4, 'The ring in the middle is text, 2 points high.', cx, 650, { fontSize: 11, color: GREY, align: 'center' });
await text(p4, 'You can select and search it.', cx, 667, { fontSize: 11, color: GREY, align: 'center' });

// ---------------------------------------------------------------- 5 back
const p5 = await doc.addPage({ width: W, height: H });
await p5.drawRect({ x: 0, y: 0, width: W, height: H }, { fill: INK });
await caption(p5, 'for your app', M, 44, { color: '#8b9099' });
await text(p5, 'Four lines', M - 2, 118, { font: semibold, fontSize: 56, lineHeight: 1, color: '#ffffff' });
await text(p5, 'to get here.', M - 2, 176, { font: semibold, fontSize: 56, lineHeight: 1, color: '#ffffff' });
await text(p5, "import { PDFViewer } from 'xpdfjs';\n\nconst viewer = new PDFViewer(element);\nawait viewer.open('/welcome.pdf');\nviewer.setTool('highlight');", M, 290, { font: mono, fontSize: 13, color: '#e6e8ec', lineHeight: 1.75 });
await text(p5, 'The code panel next to this document shows the call behind everything you do in it.', M, 440, { fontSize: 12, color: '#9aa0aa', maxWidth: 330 });
await text(p5, 'github.com/vaakian/xpdf', M, H - 90, { font: mono, fontSize: 11, color: '#ffffff' });
await p5.addLink({ x: M, y: H - 92, width: 160, height: 18 }, 'https://github.com/vaakian/xpdf');

// ---------------------------------------------------------------- page numbers, outline, metadata
await doc.addHeaderFooter({ footer: { right: '{page} / {pages}' }, font: mono, fontSize: 7.5, color: GREY, margin: 56, pages: [0, 1, 2, 3] });
await doc.setMetadata({ title: 'This document is live', author: 'xpdfjs', subject: 'Interactive sample document' });
await doc.setLanguage('en');
await doc.setOutline([
  { title: 'This document is live', target: 0 },
  { title: 'Fill in & sign', target: 1 },
  { title: 'Rewrite', target: 2 },
  { title: 'Look closer', target: 3 },
  { title: 'For your app', target: 4 },
]);
for (const [i, [, , target]] of rows.entries()) if (target) await p1.addLink({ x: M, y: 428 + i * 50, width: W - M * 2, height: 42 }, { pageIndex: target });

// ---------------------------------------------------------------- what earlier readers left behind
const line = (await p1.getTextLayout()).lines.find((l) => l.text.startsWith('is live'));
const ring = [];
const r = line.rect;
const [mx, my, rx, ry] = [r.x + r.width * 0.62 + 2, r.y + r.height * 0.5 + 5, r.width * 0.42, r.height * 0.43];
for (let i = 0; i <= 64; i++) {
  const a = -2.2 + (i / 64) * (TAU + 0.5);
  const k = 1 + i * 0.0011 + Math.sin(a * 2 + 0.6) * 0.025;
  ring.push({ x: mx + Math.cos(a) * rx * k, y: my + Math.sin(a) * ry * k + Math.cos(a) * 2 });
}
await p1.addAnnotation({ type: 'ink', inkList: [ring], color: PEN, borderWidth: 2.4, author: 'Ada' });
const hit = (await p1.search('Every step can be undone'))[0];
await p1.highlight(hit, { color: MARKER, author: 'Ada', contents: 'Try it: move the blue ring, then press Ctrl+Z.' });
const note = await p1.addNote({ x: W - M - 20, y: 296 }, 'Comments work too. Click to read and reply.', { author: 'Grace', color: MARKER });
await p1.reply(note, 'Like this.', { author: 'Ada' });

const bytes = await doc.save();
await writeFile(new URL('../demo/public/welcome.pdf', import.meta.url), bytes);
console.log(`demo/public/welcome.pdf: ${doc.pageCount} pages, ${(bytes.length / 1024).toFixed(0)} KB`);
if (process.argv[2]) for (const p of doc.pages) await writeFile(`${process.argv[2]}/welcome-${p.number}.png`, await p.toPNG({ scale: 1.2 }));
await doc.close();
