import { annotationToInput, PDF, PDFError, PDFViewer, type Annotation, type OpenOptions, type PDFDocument, type PageTheme, type SpreadMode, type ToolStyle, type ViewerTool, type ZoomMode } from 'xpdfjs';
import { call, code, raw, reset } from './code';
import { dialog, download, fail, field, h, pickFile, readImage, toast } from './ui';

// State and actions shared by all parts of the demo.

export type Mode = 'view' | 'annotate' | 'edit' | 'pages';

export const stage = h('main', { class: 'stage' });
const host = h('div', { class: 'viewer', 'aria-label': 'Document' });
const progress = h('div', { class: 'progress', hidden: true });
stage.append(host, progress);

export const viewer = new PDFViewer(host, { zoom: 'fit-width', author: 'You', gap: 20 });

export const state = {
  name: 'document.pdf',
  mode: 'annotate' as Mode,
  zoom: 'fit-width' as ZoomMode,
  pageTheme: 'light' as PageTheme,
};
export const doc = (): PDFDocument => viewer.document!;

// ---------------------------------------------------------------- app events

type AppEvents = { mode: Mode; file: string; style: ViewerTool; sidebar: 'pages' | 'outline' | 'comments' | 'search' };
const bus = new EventTarget();
export const emit = <K extends keyof AppEvents>(name: K, detail: AppEvents[K]) => bus.dispatchEvent(new CustomEvent(name, { detail }));
export const on = <K extends keyof AppEvents>(name: K, fn: (detail: AppEvents[K]) => void) => bus.addEventListener(name, (e) => fn((e as CustomEvent).detail));

/** Run something for a click: errors end up in a toast. */
export const run = (p: Promise<unknown> | unknown): void => void Promise.resolve(p).catch(fail);

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---------------------------------------------------------------- files

export const SAMPLES = [
  { label: 'Welcome', hint: 'Form, picture and comments', url: 'welcome.pdf' },
  { label: 'TraceMonkey', hint: 'A 14-page paper in two columns', url: 'sample.pdf' },
];

const askPassword = (wrong: boolean) =>
  dialog<string>({
    title: 'This file is protected',
    intro: wrong ? 'That password did not open it. Try another one.' : 'Enter its password to open it.',
    body: [field('Password', { type: 'password', name: 'password', autofocus: true, required: true })],
    submit: 'Open',
    result: (f) => new FormData(f).get('password') as string,
  });

export async function open(source: string | File): Promise<void> {
  const name = typeof source === 'string' ? source.split('/').pop()! : source.name;
  const timer = setTimeout(() => (progress.hidden = false), 150);
  progress.style.setProperty('--p', '0.05');
  const options: OpenOptions = { onProgress: ({ loaded, total }) => total && progress.style.setProperty('--p', String(loaded / total)) };
  try {
    for (;;) {
      try {
        await viewer.open(source, options);
        break;
      } catch (e) {
        if (!(e instanceof PDFError) || e.code !== 'PASSWORD') throw e;
        const password = await askPassword(options.password !== undefined);
        if (password === null) return;
        options.password = password;
      }
    }
  } finally {
    clearTimeout(timer);
    progress.hidden = true;
  }
  state.name = name;
  window.doc = doc();
  document.title = `${name} – xpdfjs`;
  const from = typeof source === 'string' ? `'/${name}'` : 'file';
  const pass = options.password === undefined ? '' : ", { password: '…' }";
  reset(code`import { PDFViewer } from 'xpdfjs';\n\nconst viewer = new PDFViewer(element);\nawait viewer.open(${raw(from + pass)});`);
  emit('file', name);
}

/** A PDF replaces the document, a picture is placed on the page. */
export async function openFiles(files: File[], at?: { x: number; y: number }): Promise<void> {
  const file = files[0];
  if (!file) return;
  if (file.type.startsWith('image/')) await placeImage(file, at);
  else await open(file);
}

export const pickAndOpen = async () => openFiles(await pickFile('application/pdf,image/*'));

const base = () => state.name.replace(/\.pdf$/i, '');

export async function savePdf(): Promise<void> {
  await viewer.flush();
  download(await call(code`const blob = await viewer.document.toBlob();`, () => doc().toBlob()), `${base()}.pdf`);
}

export async function saveFlat(): Promise<void> {
  await viewer.flush();
  const bytes = await call(
    code`const copy = await PDF.open(await viewer.document.save());\nawait copy.flatten(); // comments and fields become page content\nconst bytes = await copy.save();`,
    async () => {
      const copy = await PDF.open(await doc().save());
      await copy.flatten();
      const out = await copy.save();
      await copy.close();
      return out;
    },
  );
  download(bytes, `${base()}-flat.pdf`);
}

export async function saveProtected(): Promise<void> {
  const r = await dialog<{ userPassword: string; copy: boolean; print: boolean }>({
    title: 'Download with a password',
    intro: 'The copy is encrypted with AES-256. The open document stays as it is.',
    body: [
      field('Password', { type: 'password', name: 'password', autofocus: true, required: true, autocomplete: 'new-password' }),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'copy', checked: true }), h('span', {}, 'Allow copying text')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'print', checked: true }), h('span', {}, 'Allow printing')),
    ],
    submit: 'Download',
    result: (f) => {
      const d = new FormData(f);
      return { userPassword: String(d.get('password')), copy: d.has('copy'), print: d.has('print') };
    },
  });
  if (!r) return;
  await viewer.flush();
  const permissions = { copy: r.copy, print: r.print };
  // saving with `encrypt` changes the document it is called on, so protect a copy
  const bytes = await call(code`const bytes = await copy.save({\n  encrypt: {\n    userPassword: '…',\n    ownerPassword: '…',\n    permissions: ${permissions},\n  },\n});`, async () => {
    const copy = await PDF.open(await doc().save());
    const out = await copy.save({ encrypt: { userPassword: r.userPassword, ownerPassword: crypto.getRandomValues(new Uint32Array(4)).join(''), permissions } });
    await copy.close();
    return out;
  });
  download(bytes, `${base()}-protected.pdf`);
}

export async function savePagePng(): Promise<void> {
  const i = viewer.currentPage;
  download(await call(code`const png = await viewer.document.getPage(${i}).toPNG({ dpi: 200 });`, () => doc().getPage(i).toPNG({ dpi: 200 })), `${base()}-${i + 1}.png`, 'image/png');
}

export async function saveComments(): Promise<void> {
  const items = await call(code`const items = await viewer.document.exportAnnotations();`, () => doc().exportAnnotations());
  const text = JSON.stringify(items, (_, v) => (v instanceof Uint8Array ? { base64: btoa(v.reduce((s, b) => s + String.fromCharCode(b), '')) } : v), 1);
  download(text, `${base()}-comments.json`, 'application/json');
}

export async function loadComments(): Promise<void> {
  const [file] = await pickFile('application/json');
  if (!file) return;
  const items = JSON.parse(await file.text(), (_, v) => (typeof v?.base64 === 'string' ? Uint8Array.from(atob(v.base64), (c) => c.charCodeAt(0)) : v));
  const added = await call(code`await viewer.edit('Import comments', (doc) => doc.importAnnotations(items));`, () => viewer.edit('Import comments', (d) => d.importAnnotations(items)));
  toast(`${plural(added.length, 'annotation')} imported`);
}

export const print = () => call(code`await viewer.print();`, () => viewer.print());

// ---------------------------------------------------------------- view

export function setZoom(zoom: ZoomMode): void {
  state.zoom = zoom;
  void call(code`viewer.setZoom(${zoom});`, () => viewer.setZoom(zoom), 'zoom');
}
export function zoomBy(dir: 1 | -1): void {
  if (dir > 0) void call(code`viewer.zoomIn();`, () => viewer.zoomIn(), 'zoom');
  else void call(code`viewer.zoomOut();`, () => viewer.zoomOut(), 'zoom');
}
export const goToPage = (i: number) => void call(code`viewer.goToPage(${i});`, () => viewer.goToPage(i), 'page');
export const setSpread = (s: SpreadMode) => void call(code`viewer.setSpread(${s});`, () => viewer.setSpread(s), 'spread');
export function setPageTheme(t: PageTheme): void {
  state.pageTheme = t;
  void call(code`viewer.setPageTheme(${t});`, () => viewer.setPageTheme(t), 'theme');
}

export const undo = () => viewer.undo();
export const redo = () => viewer.redo();

// ---------------------------------------------------------------- tools

/** Ink of every tool, kept while switching between them. */
export const styles: Partial<Record<ViewerTool, ToolStyle>> = {
  highlight: { color: '#ffe45c' },
  underline: { color: '#2447e8' },
  strikeout: { color: '#e5383b' },
  squiggly: { color: '#0e9f6e' },
  ink: { color: '#2447e8', width: 2.4 },
  rect: { color: '#e5383b', width: 2 },
  ellipse: { color: '#e5383b', width: 2 },
  line: { color: '#e5383b', width: 2 },
  arrow: { color: '#e5383b', width: 2 },
  text: { color: '#16181d', fontSize: 14 },
  note: { color: '#ffe45c' },
};
const SHAPES: ViewerTool[] = ['rect', 'ellipse', 'line', 'arrow'];

export function setTool(tool: ViewerTool, style?: ToolStyle): void {
  if (state.mode === 'view' && tool !== 'select' && tool !== 'pan') setMode('annotate');
  else if (state.mode === 'pages' && tool !== 'select') setMode(tool === 'redact' || tool === 'redact-area' || tool === 'edit' ? 'edit' : 'annotate');
  const s = style ?? styles[tool];
  void call(s ? code`viewer.setTool(${tool}, ${s});` : code`viewer.setTool(${tool});`, () => viewer.setTool(tool, s), 'tool');
  host.focus({ preventScroll: true });
}

export function setStyle(tool: ViewerTool, patch: ToolStyle): void {
  for (const t of SHAPES.includes(tool) ? SHAPES : [tool]) styles[t] = { ...styles[t], ...patch };
  void call(code`viewer.setToolStyle(${patch});`, () => viewer.setToolStyle(styles[tool]!), 'style');
  emit('style', tool);
}

export function setMode(mode: Mode): void {
  if (mode === state.mode) return;
  state.mode = mode;
  document.body.dataset.mode = mode;
  if (mode === 'edit') setTool('edit');
  else if (viewer.tool !== 'select') setTool('select');
  emit('mode', mode);
}

/** Put a picture on the page: where it was dropped, or in the middle of what is visible. */
export async function placeImage(file: Blob, at?: { x: number; y: number }): Promise<void> {
  const { bytes, width, height } = await readImage(file);
  const box = host.getBoundingClientRect();
  const pos = viewer.clientToPage(at?.x ?? box.left + box.width / 2, at?.y ?? box.top + box.height / 2);
  const index = pos?.pageIndex ?? viewer.currentPage;
  const page = doc().getPage(index);
  const k = Math.min(1, (page.width * 0.45) / width, (page.height * 0.45) / height);
  const [w, ht] = [width * k, height * k];
  const c = pos?.point ?? { x: page.width / 2, y: page.height / 2 };
  const rect = { x: Math.max(0, Math.min(page.width - w, c.x - w / 2)), y: Math.max(0, Math.min(page.height - ht, c.y - ht / 2)), width: w, height: ht };
  if (state.mode === 'edit') {
    await call(code`await viewer.edit('Add image', (doc) =>\n  doc.getPage(${index}).addImage(imageBytes, ${rect})\n);`, () => viewer.edit('Add image', (d) => d.getPage(index).addImage(bytes, rect)));
    return;
  }
  if (state.mode !== 'annotate') setMode('annotate');
  const a = await viewer.createAnnotation(index, { type: 'stamp', rect, image: bytes });
  setTool('select');
  viewer.selectAnnotation(a);
}

/** Copy of an annotation in another colour, for the swatches of the toolbar. */
export const hasStroke = (a: Annotation) => ['ink', 'square', 'circle', 'line', 'polygon', 'polyline'].includes(a.type);
export const canCopy = (a: Annotation) => a.type === 'stamp' || !!annotationToInput(a);

declare global {
  interface Window {
    viewer: PDFViewer;
    doc: PDFDocument;
    PDF: typeof PDF;
  }
}
window.viewer = viewer;
window.PDF = PDF;
