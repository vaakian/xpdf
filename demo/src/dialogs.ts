import { Trash2, Upload } from 'lucide';
import type { HeaderFooterOptions, Metadata } from 'xpdfjs';
import { doc, plural, state, undo, viewer } from './app';
import { call, code } from './code';
import { button, check, dialog, field, h, keys, pickFile, readImage, toast } from './ui';

const str = (f: FormData, name: string) => String(f.get(name) ?? '').trim();
const undoable = (text: string) => toast(text, { action: 'Undo', run: () => void undo() });

export async function findReplace(): Promise<void> {
  const o = await dialog({
    title: 'Find and replace',
    intro: 'Rewrites the text in the file. The new words keep the font, size and colour of the old ones.',
    body: [
      field('Find', { name: 'find', autofocus: true, required: true, value: viewer.getSelectedText().slice(0, 80).replace(/\s+/g, ' ') }),
      field('Replace with', { name: 'to' }),
      h('div', { class: 'checks' }, check('Match case', 'matchCase'), check('Whole words', 'wholeWord')),
    ],
    submit: 'Replace all',
    result: (f) => {
      const d = new FormData(f);
      return { find: str(d, 'find'), to: String(d.get('to')), options: { matchCase: d.has('matchCase'), wholeWord: d.has('wholeWord') } };
    },
  });
  if (!o) return;
  const r = await call(code`await viewer.edit('Replace text', (doc) =>\n  doc.replaceText(${o.find}, ${o.to}, ${o.options})\n);`, () => viewer.edit('Replace text', (d) => d.replaceText(o.find, o.to, o.options)));
  if (r.replaced) undoable(`${plural(r.replaced, 'place')} changed`);
  else toast(`“${o.find}” is not in this document`);
}

export async function watermark(): Promise<void> {
  const o = await dialog({
    title: 'Watermark',
    body: [
      field('Text', { name: 'text', value: 'DRAFT', autofocus: true, required: true }),
      h('div', { class: 'cols' }, field('Colour', { name: 'color', type: 'color', value: '#e5383b' }), field('Strength', { name: 'opacity', type: 'range', min: '0.05', max: '0.6', step: '0.05', value: '0.15' })),
    ],
    submit: 'Add to every page',
    result: (f) => {
      const d = new FormData(f);
      return { text: str(d, 'text'), options: { color: str(d, 'color'), opacity: Number(d.get('opacity')) } };
    },
  });
  if (!o) return;
  await call(code`await viewer.edit('Watermark', (doc) =>\n  doc.addWatermark(${o.text}, ${o.options})\n);`, () => viewer.edit('Watermark', (d) => d.addWatermark(o.text, o.options)));
  undoable('Watermark added');
}

export async function headerFooter(): Promise<void> {
  const o = await dialog<HeaderFooterOptions>({
    title: 'Page numbers, header and footer',
    intro: 'You can use {page}, {pages}, {date} and {title}.',
    body: [
      h('div', { class: 'cols' }, field('Header left', { name: 'hl' }), field('Header right', { name: 'hr', value: '{date}' })),
      h('div', { class: 'cols' }, field('Footer centre', { name: 'fc', value: '{page} of {pages}' }), field('Size', { name: 'size', type: 'number', min: '6', max: '24', value: '9' })),
    ],
    submit: 'Add to every page',
    result: (f) => {
      const d = new FormData(f);
      const opt = (n: string) => str(d, n) || undefined;
      return { header: { left: opt('hl'), right: opt('hr') }, footer: { center: opt('fc') }, fontSize: Number(d.get('size')) || 9, color: '#6b7079' };
    },
  });
  if (!o) return;
  await call(code`await viewer.edit('Header and footer', (doc) =>\n  doc.addHeaderFooter(${o})\n);`, () => viewer.edit('Header and footer', (d) => d.addHeaderFooter(o)));
  undoable('Added to every page');
}

export async function properties(): Promise<void> {
  const d = doc();
  const [meta, info, fields] = await Promise.all([d.getMetadata(), d.getInfo(), d.getFormFields()]);
  const page = d.getPage(viewer.currentPage);
  const mm = (pt: number) => Math.round((pt / 72) * 25.4);
  const facts: [string, string][] = [
    ['Pages', `${d.pageCount}, this one ${mm(page.width)} × ${mm(page.height)} mm`],
    ['Version', `PDF ${(info.version / 10).toFixed(1)}`],
    ['Encrypted', info.isEncrypted ? (info.securityHandlerRevision >= 5 ? 'Yes, AES-256' : 'Yes') : 'No'],
    ['Form fields', String(fields.length)],
    ['Tagged', info.isTagged ? 'Yes' : 'No'],
    ['Made with', meta.producer || meta.creator || 'Unknown'],
  ];
  const keysOf = ['title', 'author', 'subject', 'keywords'] as const;
  const next = await dialog<Metadata>({
    title: state.name,
    body: [...keysOf.map((k) => field(k[0].toUpperCase() + k.slice(1), { name: k, value: meta[k] ?? '' })), h('dl', { class: 'facts' }, ...facts.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))],
    submit: 'Save',
    result: (f) => {
      const data = new FormData(f);
      return Object.fromEntries(keysOf.filter((k) => str(data, k) !== (meta[k] ?? '')).map((k) => [k, str(data, k)])) as Metadata;
    },
  });
  if (!next || !Object.keys(next).length) return;
  await call(code`await viewer.edit('Properties', (doc) => doc.setMetadata(${next}));`, () => viewer.edit('Properties', (x) => x.setMetadata(next)));
  toast('Properties saved');
}

export async function shortcuts(): Promise<void> {
  const groups: [string, [string, string][]][] = [
    ['Everywhere', [['Commands', keys('mod+k')], ['Search', keys('mod+f')], ['Undo', keys('mod+z')], ['Redo', keys('mod+shift+z')], ['Download', keys('mod+s')], ['Zoom', `${keys('mod+-')}  ${keys('mod++')}  ${keys('mod+0')}`]]],
    ['Tools', [['Select', 'V'], ['Highlighter', 'H'], ['Pen', 'P'], ['Eraser', 'E'], ['Text', 'T'], ['Comment', 'N'], ['Sign', 'S'], ['Rectangle, ellipse', 'R  O'], ['Arrow, line', 'A  L']]],
    ['Selected annotation', [['Move', 'Arrow keys'], ['Open comment', 'Enter'], ['Duplicate', keys('mod+d')], ['Copy, paste', `${keys('mod+c')}  ${keys('mod+v')}`], ['Delete', 'Delete']]],
  ];
  await dialog({
    title: 'Keyboard shortcuts',
    wide: true,
    body: [h('div', { class: 'shortcuts' }, ...groups.map(([title, rows]) => h('section', {}, h('h3', {}, title), ...rows.map(([a, b]) => h('p', {}, h('span', {}, a), h('kbd', {}, b))))))],
    result: () => true,
  });
}

// ---------------------------------------------------------------- signature

export interface SignatureImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}
let saved: SignatureImage | null = null;
/** The signature made earlier, kept in memory until the tab is closed. */
export const signature = () => saved;

/** Cut a canvas down to what is drawn on it. */
async function trim(c: HTMLCanvasElement): Promise<SignatureImage | null> {
  const { data, width, height } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0, i = 3; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (data[i] < 8) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const out = h('canvas', { width: x1 - x0 + 1, height: y1 - y0 + 1 });
  out.getContext('2d')!.drawImage(c, -x0, -y0);
  const blob = (await new Promise<Blob | null>((r) => out.toBlob(r, 'image/png')))!;
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: out.width, height: out.height };
}

/** Let the reader draw, type or upload a signature. */
export async function sign(): Promise<SignatureImage | null> {
  const [W, H, K] = [520, 190, 3];
  const canvas = h('canvas', { width: W * K, height: H * K, class: 'pad', 'aria-label': 'Draw your signature here' });
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.scale(K, K);
  let color = '#16181d';
  type P = { x: number; y: number; t: number };
  let strokes: P[][] = [];
  // speed sets the width, like a fountain pen
  const paint = () => {
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    for (const s of strokes) {
      let w = 2.6;
      if (s.length < 3) {
        ctx.beginPath();
        ctx.arc(s[0].x, s[0].y, 2, 0, 7);
        ctx.fill();
      }
      for (let i = 1; i < s.length - 1; i++) {
        const [a, b, c] = [s[i - 1], s[i], s[i + 1]];
        const v = Math.hypot(c.x - a.x, c.y - a.y) / Math.max(1, c.t - a.t);
        w += (Math.max(1.1, 3.6 - v * 1.5) - w) * 0.25;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo((a.x + b.x) / 2, (a.y + b.y) / 2);
        ctx.quadraticCurveTo(b.x, b.y, (b.x + c.x) / 2, (b.y + c.y) / 2);
        ctx.stroke();
      }
    }
    hint.hidden = !!strokes.length;
  };
  const hint = h('p', { class: 'pad-hint' }, 'Draw here');
  const at = (e: PointerEvent): P => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H, t: e.timeStamp };
  };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    strokes.push([at(e)]);
    paint();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!canvas.hasPointerCapture(e.pointerId)) return;
    for (const p of e.getCoalescedEvents?.() ?? [e]) strokes[strokes.length - 1].push(at(p));
    paint();
  });

  const typed = h('input', { type: 'text', class: 'typed', placeholder: 'Your name', 'aria-label': 'Your name', spellcheck: false, autocomplete: 'off' });
  const pads = { Draw: h('div', { class: 'pad-box' }, hint, canvas), Type: h('div', { class: 'pad-box' }, typed) };
  let kind: keyof typeof pads = 'Draw';
  let uploaded: SignatureImage | null = null;
  const show = (k: keyof typeof pads) => {
    kind = k;
    for (const [name, el] of Object.entries(pads)) el.hidden = name !== k;
    for (const b of tabs.children) b.setAttribute('aria-selected', String(b.textContent === k));
    if (k === 'Type') typed.focus();
  };
  const tabs = h('div', { class: 'segments', role: 'tablist' }, ...(['Draw', 'Type'] as const).map((k) => h('button', { type: 'button', role: 'tab', onclick: () => show(k) }, k)));
  const inks = h(
    'div',
    { class: 'swatches' },
    ...['#16181d', '#2447e8'].map((c, i) =>
      h('button', {
        type: 'button',
        class: 'swatch',
        style: `--c:${c}`,
        'aria-label': i ? 'Blue ink' : 'Black ink',
        'aria-pressed': String(!i),
        onclick: (e: MouseEvent) => {
          color = c;
          inks.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
          typed.style.color = c;
          paint();
        },
      }),
    ),
  );
  typed.style.color = color;
  const clear = () => {
    strokes = [];
    typed.value = '';
    paint();
  };
  const body = [h('div', { class: 'pad-bar' }, tabs, inks, button({ icon: Trash2, label: 'Start over', class: 'sm', onclick: clear })), pads.Draw, pads.Type];
  show('Draw');
  const upload = button({
    icon: Upload,
    label: 'Use a picture',
    text: true,
    onclick: async () => {
      const [f] = await pickFile('image/*');
      if (!f) return;
      uploaded = await readImage(f);
      upload.closest('form')!.requestSubmit();
    },
  });
  const result = await dialog<SignatureImage>({
    title: 'Your signature',
    wide: true,
    body,
    extra: upload,
    submit: 'Place it',
    result: async () => {
      if (uploaded) return uploaded;
      let c = canvas;
      if (kind === 'Type') {
        const text = typed.value.trim();
        if (!text) throw new Error('Type your name first.');
        const font = '600 160px "Caveat Variable", cursive';
        await document.fonts.load(font, text);
        c = h('canvas', { width: 160 * (text.length + 2), height: 320 });
        const g = c.getContext('2d', { willReadFrequently: true })!;
        Object.assign(g, { font, fillStyle: color, textBaseline: 'middle' });
        g.fillText(text, 80, 160);
      }
      const out = await trim(c);
      if (!out) throw new Error('Draw your signature first.');
      return out;
    },
  });
  if (result) saved = result;
  return result;
}
