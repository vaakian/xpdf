import * as L from 'lucide';
import type { IconNode } from 'lucide';
import type { ViewerTool } from 'xpdfjs';
import * as app from './app';
import * as dialogs from './dialogs';
import { pickShape, startSigning } from './dock';
import { emit, run } from './app';
import { openSearch } from './sidebar';
import { h, icon, keys } from './ui';

export interface Command {
  label: string;
  icon: IconNode;
  key?: string;
  /** Other words to find it by. */
  also?: string;
  run: () => unknown;
}

export const toggleTheme = () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = localStorage.theme = next;
};
export const toggleCode = () => {
  const on = document.body.classList.toggle('with-code');
  localStorage.code = on ? '1' : '0';
};
export const toggleSidebar = () => document.body.classList.toggle('with-sidebar');

const tool = (label: string, node: IconNode, t: ViewerTool, key: string, also?: string): Command => ({ label, icon: node, key, also, run: () => app.setTool(t) });

export const commands: Command[] = [
  { label: 'Open a file', icon: L.FolderOpen, key: 'mod+o', run: app.pickAndOpen },
  ...app.SAMPLES.map((s) => ({ label: `Open sample: ${s.label}`, icon: L.FileText, run: () => app.open(s.url) })),
  { label: 'Download', icon: L.Download, key: 'mod+s', also: 'save export', run: app.savePdf },
  { label: 'Download with a password', icon: L.Lock, also: 'encrypt protect', run: app.saveProtected },
  { label: 'Download flattened', icon: L.Layers, also: 'burn in', run: app.saveFlat },
  { label: 'Download this page as a picture', icon: L.Image, also: 'png export', run: app.savePagePng },
  { label: 'Export comments', icon: L.MessageSquareShare, also: 'json annotations', run: app.saveComments },
  { label: 'Import comments', icon: L.MessageSquarePlus, also: 'json annotations', run: app.loadComments },
  { label: 'Print', icon: L.Printer, key: 'mod+p', run: app.print },
  { label: 'Undo', icon: L.Undo2, key: 'mod+z', run: app.undo },
  { label: 'Redo', icon: L.Redo2, key: 'mod+shift+z', run: app.redo },
  { label: 'Search', icon: L.Search, key: 'mod+f', also: 'find', run: openSearch },
  tool('Select', L.MousePointer2, 'select', 'V'),
  tool('Pan', L.Hand, 'pan', 'G', 'hand move'),
  tool('Highlighter', L.Highlighter, 'highlight', 'H', 'mark'),
  tool('Underline', L.Underline, 'underline', 'U'),
  tool('Pen', L.PenLine, 'ink', 'P', 'draw ink'),
  tool('Eraser', L.Eraser, 'eraser', 'E'),
  tool('Text', L.Type, 'text', 'T', 'write'),
  tool('Comment', L.StickyNote, 'note', 'N', 'note'),
  { label: 'Sign', icon: L.Signature, key: 'S', run: () => startSigning() },
  ...([['Rectangle', L.Square, 'rect', 'R'], ['Ellipse', L.Circle, 'ellipse', 'O'], ['Arrow', L.ArrowUpRight, 'arrow', 'A'], ['Line', L.Slash, 'line', 'L']] as const).map(([label, node, t, key]) => ({ label, icon: node, key, also: 'shape', run: () => pickShape(t) })),
  { label: 'Edit text and pictures', icon: L.Pencil, also: 'rewrite change', run: () => app.setMode('edit') },
  { label: 'Redact text', icon: L.EyeOff, also: 'remove black', run: () => app.setTool('redact') },
  { label: 'Find and replace', icon: L.Replace, run: dialogs.findReplace },
  { label: 'Add a watermark', icon: L.Droplet, run: dialogs.watermark },
  { label: 'Add page numbers, header or footer', icon: L.PanelTop, run: dialogs.headerFooter },
  { label: 'Organise pages', icon: L.LayoutGrid, also: 'reorder delete rotate split merge', run: () => app.setMode('pages') },
  { label: 'Rotate this page', icon: L.RotateCw, run: () => import('./organize').then((o) => o.rotate([app.viewer.currentPage])) },
  { label: 'Document properties', icon: L.Info, also: 'metadata title author', run: dialogs.properties },
  { label: 'Fit width', icon: L.MoveHorizontal, also: 'zoom', run: () => app.setZoom('fit-width') },
  { label: 'Fit page', icon: L.Maximize, also: 'zoom', run: () => app.setZoom('fit-page') },
  { label: 'Two pages side by side', icon: L.BookOpen, also: 'spread', run: () => app.setSpread(app.viewer.spread === 'none' ? 'cover' : 'none') },
  { label: 'Dark paper', icon: L.MoonStar, also: 'invert night', run: () => app.setPageTheme(app.state.pageTheme === 'dark' ? 'light' : 'dark') },
  { label: 'Light or dark interface', icon: L.SunMoon, also: 'theme', run: toggleTheme },
  { label: 'Show comments', icon: L.MessageSquareText, run: () => emit('sidebar', 'comments') },
  { label: 'Show or hide the code', icon: L.CodeXml, run: toggleCode },
  { label: 'Keyboard shortcuts', icon: L.Keyboard, key: '?', run: dialogs.shortcuts },
];

// ---------------------------------------------------------------- palette

export function palette(): void {
  if (document.querySelector('dialog')) return;
  const input = h('input', { type: 'text', placeholder: 'What do you want to do?', 'aria-label': 'Command', spellcheck: false, autocomplete: 'off', role: 'combobox', 'aria-expanded': 'true' });
  const list = h('div', { class: 'palette-list', role: 'listbox' });
  const dlg = h('dialog', { class: 'palette' }, h('div', { class: 'palette-input' }, icon(L.Search, 18), input), list);
  let hits: Command[] = [];
  let at = 0;
  const exec = (c: Command) => {
    dlg.close();
    run(c.run());
  };
  const draw = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const rank = (c: Command) => (c.label.toLowerCase().startsWith(words[0] ?? '') ? 0 : c.label.toLowerCase().includes(words[0] ?? '') ? 1 : 2);
    hits = commands.filter((c) => words.every((w) => `${c.label} ${c.also ?? ''}`.toLowerCase().includes(w)));
    if (words.length) hits.sort((a, b) => rank(a) - rank(b));
    at = Math.max(0, Math.min(at, hits.length - 1));
    list.replaceChildren(
      ...hits.map((c, i) => h('button', { type: 'button', role: 'option', tabIndex: -1, 'aria-selected': String(i === at), onclick: () => exec(c), onpointermove: () => i !== at && ((at = i), mark()) }, icon(c.icon, 17), h('span', {}, c.label), c.key && h('kbd', {}, keys(c.key)))),
      ...(hits.length ? [] : [h('p', { class: 'none' }, 'No command with that name')]),
    );
  };
  const mark = () => [...list.children].forEach((el, i) => el.setAttribute('aria-selected', String(i === at)));
  input.addEventListener('input', () => {
    at = 0;
    draw();
    list.scrollTop = 0;
  });
  dlg.addEventListener('keydown', (e) => {
    e.stopPropagation();
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && hits.length) {
      at = (at + step + hits.length) % hits.length;
      mark();
      list.children[at].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && hits[at]) exec(hits[at]);
    else return;
    e.preventDefault();
  });
  dlg.addEventListener('pointerdown', (e) => e.target === dlg && dlg.close());
  dlg.addEventListener('close', () => dlg.remove());
  draw();
  document.body.append(dlg);
  dlg.showModal();
  input.focus();
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

addEventListener('keydown', (e) => {
  if (document.querySelector('dialog') || e.altKey) return;
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();
  if (mod && key === 'k') {
    e.preventDefault();
    return palette();
  }
  if (typing(e.target) && !(mod && 'ops f'.includes(key))) return;
  if (e.repeat && !mod) return;
  const combo = `${mod ? 'mod+' : ''}${mod && e.shiftKey ? 'shift+' : ''}${key}`;
  const hit = combo === 'mod+y' ? commands.find((c) => c.label === 'Redo') : commands.find((c) => c.key?.toLowerCase() === combo);
  if (hit) run(hit.run());
  else if (combo === 'mod+=' || combo === 'mod++') app.zoomBy(1);
  else if (combo === 'mod+-') app.zoomBy(-1);
  else if (combo === 'mod+0') app.setZoom(1);
  else return;
  e.preventDefault();
});

