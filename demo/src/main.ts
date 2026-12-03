import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/geist-mono/index.css';
import '@fontsource-variable/caveat/index.css';
import './style.css';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import { BookText, ChevronDown, CodeXml, Download, FileText, FolderOpen, Info, Keyboard, Layers, Lock, MessageSquareShare, PanelLeft, Printer, Redo2, Search, SunMoon, Undo2, Image } from 'lucide';
import { PDF } from 'xpdfjs';
import PdfWorker from 'xpdfjs/worker?worker';
import * as app from './app';
import { on, run, setMode, stage, state, viewer, type Mode } from './app';
import { call, code, codePanel, instrument } from './code';
import { palette, toggleCode, toggleSidebar, toggleTheme } from './commands';
import { properties, shortcuts } from './dialogs';
import { dock } from './dock';
import './floating';
import { organizer } from './organize';
import { openSearch, sidebar } from './sidebar';
import { button, fail, h, icon, keys, menu } from './ui';

instrument();

// undo and redo, from the buttons as well as the viewer's own shortcuts, count as one call
for (const name of ['undo', 'redo'] as const) {
  const original = viewer[name].bind(viewer);
  viewer[name] = () => {
    const can = name === 'undo' ? viewer.history.canUndo : viewer.history.canRedo;
    return can ? call(code`await viewer.${{ raw: name }}();`, original) : original();
  };
}

// ---------------------------------------------------------------- top bar

const fileButton = h(
  'button',
  {
    type: 'button',
    class: 'btn file',
    'aria-haspopup': 'menu',
    onclick: () =>
      menu(fileButton, [
        { label: 'Open a file', icon: FolderOpen, key: 'mod+o', run: () => run(app.pickAndOpen()) },
        'Samples',
        ...app.SAMPLES.map((s) => ({ label: s.label, hint: s.hint, icon: FileText, run: () => run(app.open(s.url)) })),
        '',
        { label: 'Print', icon: Printer, key: 'mod+p', run: () => run(app.print()) },
        { label: 'Properties', icon: Info, run: () => run(properties()) },
        { label: 'Keyboard shortcuts', icon: Keyboard, key: '?', run: () => run(shortcuts()) },
        '',
        { label: 'Documentation', icon: BookText, run: () => window.open('https://vaakian.github.io/xpdf/', '_blank', 'noopener') },
      ]),
  },
  h('span', { class: 'mark', 'aria-hidden': 'true' }),
  h('span', { class: 'file-name' }, 'Opening…'),
  icon(ChevronDown, 14),
);

const MODES: [Mode, string][] = [['view', 'View'], ['annotate', 'Annotate'], ['edit', 'Edit'], ['pages', 'Pages']];
const modes = h('div', { class: 'segments modes', role: 'tablist', 'aria-label': 'Mode' }, ...MODES.map(([m, label]) => h('button', { type: 'button', role: 'tab', 'data-mode': m, onclick: () => setMode(m) }, label)));
const thumbOfModes = h('i', { class: 'segment-thumb' });
modes.prepend(thumbOfModes);
const showMode = () => {
  for (const b of modes.querySelectorAll<HTMLElement>('button')) {
    const active = b.dataset.mode === state.mode;
    b.setAttribute('aria-selected', String(active));
    if (active) thumbOfModes.style.cssText = `width:${b.offsetWidth}px;transform:translateX(${b.offsetLeft}px)`;
  }
};
on('mode', showMode);

const undoButton = button({ icon: Undo2, label: 'Undo', key: 'mod+z', disabled: true, onclick: () => run(app.undo()) });
const redoButton = button({ icon: Redo2, label: 'Redo', key: 'mod+shift+z', disabled: true, onclick: () => run(app.redo()) });
viewer.on('historychange', ({ canUndo, canRedo, undoLabel, redoLabel }) => {
  undoButton.disabled = !canUndo;
  redoButton.disabled = !canRedo;
  undoButton.dataset.tip = undoLabel ? `Undo: ${undoLabel}` : 'Undo';
  redoButton.dataset.tip = redoLabel ? `Redo: ${redoLabel}` : 'Redo';
});

const more: HTMLButtonElement = button({
  icon: ChevronDown,
  label: 'More ways to download',
  class: 'primary',
  onclick: () =>
    menu(more, [
      { label: 'PDF', hint: 'With everything you changed', icon: Download, key: 'mod+s', run: () => run(app.savePdf()) },
      { label: 'Flattened PDF', hint: 'Comments and fields become part of the page', icon: Layers, run: () => run(app.saveFlat()) },
      { label: 'PDF with a password', hint: 'AES-256', icon: Lock, run: () => run(app.saveProtected()) },
      '',
      { label: 'This page as PNG', icon: Image, run: () => run(app.savePagePng()) },
      { label: 'Comments as JSON', icon: MessageSquareShare, run: () => run(app.saveComments()) },
    ], 'end'),
});

const top = h(
  'header',
  { class: 'top' },
  h('div', { class: 'left' }, button({ icon: PanelLeft, label: 'Sidebar', class: 'toggle-sidebar', onclick: toggleSidebar }), fileButton),
  modes,
  h(
    'div',
    { class: 'right' },
    button({ icon: Search, label: 'Search', key: 'mod+f', onclick: openSearch }),
    undoButton,
    redoButton,
    h('i', { class: 'sep' }),
    button({ icon: SunMoon, label: 'Light or dark', class: 'toggle-theme', onclick: toggleTheme }),
    button({ icon: CodeXml, label: 'Code', class: 'toggle-code', onclick: toggleCode }),
    h('button', { type: 'button', class: 'btn cmd', 'aria-label': 'Commands', 'data-tip': 'Commands', onclick: palette }, h('kbd', {}, keys('mod+k'))),
    h('div', { class: 'split' }, h('button', { type: 'button', class: 'btn primary save', onclick: () => run(app.savePdf()) }, icon(Download, 16), h('span', {}, 'Download')), more),
  ),
);

// ---------------------------------------------------------------- page

const drop = h('div', { class: 'drop', hidden: true }, h('b', {}, 'Drop it here'), h('span', {}, 'A PDF opens. A picture is placed on the page.'));
stage.append(organizer, dock, drop);
document.querySelector('#app')!.append(top, h('div', { class: 'body' }, sidebar, stage, codePanel(toggleCode)));
document.body.dataset.mode = state.mode;
if (innerWidth >= 1000) document.body.classList.add('with-sidebar');
if (innerWidth >= 1280 && localStorage.code !== '0') document.body.classList.add('with-code');
showMode();
void document.fonts.ready.then(showMode);
addEventListener('resize', showMode);

on('file', (name) => {
  fileButton.querySelector('.file-name')!.textContent = name;
  if (state.mode === 'pages') setMode('view');
});

viewer.on('error', ({ error }) => fail(error));

let depth = 0;
const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (e) => hasFiles(e) && depth++ === 0 && (drop.hidden = false));
addEventListener('dragleave', (e) => hasFiles(e) && --depth === 0 && (drop.hidden = true));
addEventListener('dragover', (e) => hasFiles(e) && e.preventDefault());
addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  depth = 0;
  drop.hidden = true;
  run(app.openFiles([...e.dataTransfer!.files], { x: e.clientX, y: e.clientY }));
});

// ---------------------------------------------------------------- start

const params = new URLSearchParams(location.search);
try {
  // PDFium runs in a worker, so the interface never waits for it. `?engine=main` shows the zero-config default
  // instead: the main thread, with the wasm file from a CDN.
  if (params.get('engine') !== 'main') await PDF.useWorker(new PdfWorker(), { wasmUrl: new URL(wasmUrl, location.href).href });
  await app.open(params.get('file') ?? app.SAMPLES[0].url);
} catch (e) {
  fail(e);
  fileButton.querySelector('.file-name')!.textContent = 'Open a file';
}

