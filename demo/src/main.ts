import { PDF, PDFViewer, type Annotation, type OutlineItem, type PDFDocument, type ViewerTool } from 'xpdfjs';
import PdfWorker from 'xpdfjs/worker?worker';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

// Run PDFium in a Web Worker so the UI never blocks (self-hosted wasm).
// `?engine=main` uses the zero-config default instead: main thread + wasm from the CDN.
if (new URLSearchParams(location.search).get('engine') !== 'main') {
  await PDF.useWorker(new PdfWorker(), { wasmUrl: new URL(wasmUrl, location.href).href });
}

const viewer = new PDFViewer($('#viewer'), { zoom: 'fit-width', author: 'Demo user' });
(window as any).viewer = viewer;
(window as any).PDF = PDF;

let doc: PDFDocument;
let fileName = 'document.pdf';

async function load(src: string | File) {
  doc = await viewer.open(src);
  fileName = typeof src === 'string' ? src.split('/').pop()! : src.name;
  (window as any).doc = doc;
  document.title = `${fileName} — xpdfjs`;
  await Promise.all([renderThumbs(), renderOutline(), renderAnnotations(), renderInfo(), renderForms()]);
}

// ---------------------------------------------------------------- toolbar

$('#file').addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f) load(f);
});

$('#download').addEventListener('click', async () => {
  const blob = await doc.toBlob();
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: fileName.replace(/\.pdf$/i, '') + '-edited.pdf' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
});

$('#prev').addEventListener('click', () => viewer.prevPage());
$('#next').addEventListener('click', () => viewer.nextPage());
$('#pageNum').addEventListener('change', (e) => viewer.goToPage(Number((e.target as HTMLInputElement).value) - 1));
$('#zoomIn').addEventListener('click', () => viewer.zoomIn());
$('#zoomOut').addEventListener('click', () => viewer.zoomOut());
$('#zoom').addEventListener('change', (e) => {
  const v = (e.target as HTMLSelectElement).value;
  viewer.setZoom(v.startsWith('fit') ? (v as 'fit-width') : Number(v));
});

viewer.on('pagechange', ({ pageIndex }) => {
  ($('#pageNum') as HTMLInputElement).value = String(pageIndex + 1);
  document.querySelectorAll('.thumb').forEach((t, i) => t.classList.toggle('current', i === pageIndex));
  document.querySelector('.thumb.current')?.scrollIntoView({ block: 'nearest' });
});
viewer.on('load', ({ document: d }) => ($('#pageCount').textContent = `/ ${d.pageCount}`));
viewer.on('zoomchange', ({ zoom }) => {
  const sel = $('#zoom') as HTMLSelectElement;
  let opt = [...sel.options].find((o) => o.dataset.custom);
  if (!opt) {
    opt = new Option('', '');
    opt.dataset.custom = '1';
    sel.add(opt);
  }
  opt.text = `${Math.round(zoom * 100)}%`;
  opt.value = String(zoom);
  sel.value = opt.value;
});

// search
let searchTimer = 0;
$('#query').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  const q = (e.target as HTMLInputElement).value;
  searchTimer = window.setTimeout(() => viewer.find(q), 250);
});
$('#query').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') (e.shiftKey ? viewer.findPrevious() : viewer.findNext());
});
$('#findNext').addEventListener('click', () => viewer.findNext());
$('#findPrev').addEventListener('click', () => viewer.findPrevious());
viewer.on('searchchange', ({ total, current, query }) => {
  $('#hits').textContent = query ? (total ? `${current + 1} / ${total}` : 'no match') : '';
});

// tools
const toolDefaults: Partial<Record<ViewerTool, string>> = { highlight: '#ffd400', underline: '#e53935', strikeout: '#e53935', ink: '#1e88e5', rect: '#e53935', ellipse: '#43a047', note: '#ffb300', text: '#000000' };
$('#tools').addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button[data-tool]') as HTMLButtonElement | null;
  if (!btn) return;
  const tool = btn.dataset.tool as ViewerTool;
  document.querySelectorAll('#tools button').forEach((b) => b.classList.toggle('active', b === btn));
  const color = toolDefaults[tool];
  if (color) ($('#color') as HTMLInputElement).value = color;
  viewer.setTool(tool, { color: color ?? ($('#color') as HTMLInputElement).value, width: tool === 'ink' ? 2.5 : 2 });
});
$('#color').addEventListener('input', (e) => (viewer.toolStyle.color = (e.target as HTMLInputElement).value));

viewer.on('annotationcreate', () => renderAnnotations());
viewer.on('annotationremove', () => renderAnnotations());
viewer.on('selectionchange', ({ text }) => {
  const pop = $('#selection');
  pop.hidden = !text;
  pop.textContent = text ? `Selected: “${text.slice(0, 160)}${text.length > 160 ? '…' : ''}”` : '';
});
viewer.on('error', ({ error }) => console.error(error));

// ---------------------------------------------------------------- sidebar

document.querySelector('.tabs')!.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button[data-tab]') as HTMLButtonElement | null;
  if (!btn) return;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b === btn));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === `tab-${btn.dataset.tab}`));
});

async function renderThumbs() {
  const host = $('#tab-thumbs');
  host.textContent = '';
  for (const page of doc.pages) {
    const canvas = document.createElement('canvas');
    canvas.className = 'thumb' + (page.index === viewer.currentPage ? ' current' : '');
    canvas.style.width = '150px';
    canvas.addEventListener('click', () => viewer.goToPage(page.index));
    const label = Object.assign(document.createElement('div'), { className: 'thumb-label', textContent: page.label ?? String(page.number) });
    host.append(canvas, label);
  }
  // render progressively
  for (const page of doc.pages) {
    const canvas = host.querySelectorAll('canvas')[page.index] as HTMLCanvasElement;
    if (!canvas) return;
    await page.renderToCanvas(canvas, { width: 150 * Math.min(2, devicePixelRatio) });
  }
}

async function renderOutline() {
  const host = $('#tab-outline');
  const items = await doc.getOutline();
  host.textContent = '';
  if (!items.length) {
    host.innerHTML = '<p class="muted">This document has no outline.</p>';
    return;
  }
  const build = (list: OutlineItem[]) => {
    const ul = document.createElement('ul');
    for (const it of list) {
      const li = document.createElement('li');
      const a = Object.assign(document.createElement('a'), { textContent: it.title });
      a.addEventListener('click', () => {
        if (it.target?.type === 'page') viewer.goToPage(it.target.pageIndex, { y: it.target.y });
        else if (it.target?.type === 'url') open(it.target.url, '_blank', 'noopener');
      });
      li.appendChild(a);
      if (it.children.length) li.appendChild(build(it.children));
      ul.appendChild(li);
    }
    return ul;
  };
  host.className = 'tab outline' + (host.classList.contains('active') ? ' active' : '');
  host.appendChild(build(items));
}

async function renderAnnotations() {
  const host = $('#tab-annots');
  host.textContent = '';
  const all: Annotation[] = [];
  for (const p of doc.pages) all.push(...(await p.getAnnotations()).filter((a) => !['link', 'popup', 'widget'].includes(a.type)));
  if (!all.length) {
    host.innerHTML = '<p class="muted">No annotations yet — pick a tool in the toolbar and draw on the page.</p>';
    return;
  }
  for (const a of all) {
    const el = document.createElement('div');
    el.className = 'annot';
    el.innerHTML = `<div class="meta"><span><span class="swatch" style="background:${a.color ?? '#999'}"></span>${a.type}</span><span>p.${a.pageIndex + 1}</span></div>`;
    const body = document.createElement('div');
    body.textContent = a.contents || a.icon || '';
    el.appendChild(body);
    const del = Object.assign(document.createElement('button'), { textContent: 'Delete' });
    del.style.marginTop = '4px';
    del.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      await doc.getPage(a.pageIndex).removeAnnotation(a.id);
      await viewer.refresh(a.pageIndex);
      renderAnnotations();
    });
    el.appendChild(del);
    el.addEventListener('click', () => {
      viewer.goToPage(a.pageIndex, { y: a.rect.y });
      viewer.selectAnnotation(a);
    });
    host.appendChild(el);
  }
}

async function renderInfo() {
  const [info, meta, atts] = await Promise.all([doc.getInfo(), doc.getMetadata(), doc.getAttachments()]);
  const rows: [string, unknown][] = [
    ['Pages', info.pageCount],
    ['PDF version', info.version ? (info.version / 10).toFixed(1) : '?'],
    ['Encrypted', info.isEncrypted ? 'yes' : 'no'],
    ['Tagged', info.isTagged ? 'yes' : 'no'],
    ['Forms', info.formType],
    ...Object.entries(meta),
    ['Attachments', atts.map((a) => a.name).join(', ') || '—'],
  ];
  const dl = document.createElement('dl');
  for (const [k, v] of rows) {
    dl.append(Object.assign(document.createElement('dt'), { textContent: k }), Object.assign(document.createElement('dd'), { textContent: String(v) }));
  }
  $('#tab-info').replaceChildren(dl);
}

async function renderForms() {
  const host = $('#forms');
  const fields = await doc.getFormFields();
  host.textContent = '';
  if (!fields.length) {
    host.innerHTML = '<p class="muted">No form fields.</p>';
    return;
  }
  for (const f of fields) {
    const wrap = document.createElement('div');
    wrap.className = 'field';
    wrap.append(Object.assign(document.createElement('label'), { textContent: `${f.name} (${f.type})` }));
    let input: HTMLInputElement | HTMLSelectElement;
    if (f.type === 'checkbox') {
      input = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !!f.checked });
      input.addEventListener('change', () => commit(f.name, (input as HTMLInputElement).checked));
    } else if (f.options) {
      input = document.createElement('select');
      for (const o of f.options) input.add(new Option(o.label, o.label, false, o.selected));
      input.addEventListener('change', () => commit(f.name, input.value));
    } else {
      input = Object.assign(document.createElement('input'), { type: 'text', value: f.value });
      input.addEventListener('change', () => commit(f.name, input.value));
    }
    input.disabled = f.readOnly;
    wrap.appendChild(input);
    host.appendChild(wrap);
  }
  async function commit(name: string, value: string | boolean) {
    await doc.setFormField(name, value);
    await viewer.refresh();
  }
}

// ---------------------------------------------------------------- edit tab

const status = (msg: string) => ($('#editStatus').textContent = msg);
const page = () => doc.getPage(viewer.currentPage);

$('#rotate').addEventListener('click', async () => {
  await page().rotate(90);
  viewer.reload();
  renderThumbs();
});
$('#delete').addEventListener('click', async () => {
  if (doc.pageCount < 2) return status('Cannot delete the last page.');
  await page().delete();
  viewer.reload();
  renderThumbs();
});
$('#addPage').addEventListener('click', async () => {
  const p = await doc.addPage({ width: page().width, height: page().height, at: viewer.currentPage + 1 });
  await p.addText(`New page ${p.number}`, { x: 72, y: 72, fontSize: 28 });
  viewer.reload();
  viewer.goToPage(p.index);
  renderThumbs();
});
$('#watermark').addEventListener('click', async () => {
  await doc.addWatermark(($('#wmText') as HTMLInputElement).value || 'DRAFT', { fontSize: 64, opacity: 0.18 });
  await viewer.refresh();
  status('Watermark applied to all pages.');
});
$('#replaceBtn').addEventListener('click', async () => {
  const find = ($('#find') as HTMLInputElement).value;
  const rep = ($('#replace') as HTMLInputElement).value;
  if (!find) return;
  const r = await doc.replaceText(find, rep);
  await viewer.refresh();
  status(`Replaced ${r.replaced} occurrence(s).`);
});
$('#addText').addEventListener('click', async () => {
  await page().addText(($('#stampText') as HTMLInputElement).value, { x: 40, y: 30, fontSize: 14, color: '#1a73e8' });
  await viewer.refresh(viewer.currentPage);
});
$('#stamp').addEventListener('click', async () => {
  const p = page();
  await p.addStamp({ x: p.width - 220, y: p.height - 110, width: 180, height: 56 }, ($('#stampName') as HTMLSelectElement).value as 'Approved');
  await viewer.refresh(p.index);
  renderAnnotations();
});

await load('./sample.pdf');
