import { ArrowDown, ArrowUp, FileStack, ListTree, MessageSquareText, Search, X } from 'lucide';
import type { Annotation, OutlineItem, SearchOptions } from 'xpdfjs';
import { doc, goToPage, on, run, setMode, state, viewer } from './app';
import { call, code } from './code';
import { button, h, icon } from './ui';
import { thumb } from './thumbs';

type Tab = 'pages' | 'outline' | 'comments' | 'search';

const panels: Record<Tab, HTMLElement> = {
  pages: h('div', { class: 'panel thumbs' }),
  outline: h('div', { class: 'panel outline' }),
  comments: h('div', { class: 'panel comments' }),
  search: h('div', { class: 'panel search' }),
};
const badge = h('i', { class: 'badge', hidden: true });
const tabs = h('div', { class: 'tabs', role: 'tablist' });
const TABS: [Tab, string, typeof Search][] = [
  ['pages', 'Pages', FileStack],
  ['outline', 'Outline', ListTree],
  ['comments', 'Comments', MessageSquareText],
  ['search', 'Search', Search],
];
for (const [name, label, node] of TABS) {
  const b = button({ icon: node, label, role: 'tab', onclick: () => showTab(name) });
  if (name === 'comments') b.append(badge);
  tabs.append(b);
}
export const sidebar = h('aside', { class: 'sidebar', 'aria-label': 'Sidebar' }, tabs, ...Object.values(panels));
let current: Tab = 'pages';

export function showTab(tab: Tab): void {
  current = tab;
  TABS.forEach(([name], i) => {
    panels[name].hidden = name !== tab;
    tabs.children[i].setAttribute('aria-selected', String(name === tab));
  });
  if (tab === 'comments') void comments();
  if (tab === 'pages') markPage();
}

/** On narrow screens the sidebar lies over the page: get out of the way after a jump. */
const leave = () => innerWidth < 800 && document.body.classList.remove('with-sidebar');
const away = () => {
  if (state.mode === 'pages') setMode('view');
  leave();
};

const empty = (title: string, text: string) => h('div', { class: 'empty' }, h('b', {}, title), h('p', {}, text));

// ---------------------------------------------------------------- pages

function pages() {
  panels.pages.replaceChildren(
    ...doc().pages.map((p, i) =>
      h('button', {
        type: 'button',
        'aria-label': `Page ${i + 1}`,
        onclick: () => {
          away();
          goToPage(i);
        },
      }, thumb(p, 132), h('span', {}, String(i + 1))),
    ),
  );
  markPage();
}
function markPage() {
  const list = panels.pages;
  [...list.children].forEach((el, i) => {
    if (i !== viewer.currentPage) return el.removeAttribute('aria-current');
    el.setAttribute('aria-current', 'page');
    if (!list.hidden && list.offsetParent) el.scrollIntoView({ block: 'nearest' });
  });
}

// ---------------------------------------------------------------- outline

function outlineItems(items: OutlineItem[], depth = 0): HTMLElement[] {
  return items.flatMap((it) => {
    const row = h('button', {
      type: 'button',
      style: `--depth:${depth}`,
      disabled: !it.target,
      onclick: () => {
        const t = it.target;
        if (t?.type === 'url') open(t.url, '_blank', 'noopener');
        if (t?.type !== 'page') return;
        away();
        void call(code`viewer.goToPage(${t.pageIndex});`, () => viewer.goToPage(t.pageIndex, { y: t.y }), 'page');
      },
    }, h('span', {}, it.title), it.target?.type === 'page' && h('small', {}, String(it.target.pageIndex + 1)));
    return [row, ...outlineItems(it.children, depth + 1)];
  });
}
async function outline() {
  const items = await doc().getOutline();
  panels.outline.replaceChildren(...(items.length ? outlineItems(items) : [empty('No outline', 'This document does not have a table of contents.')]));
}

// ---------------------------------------------------------------- comments

const KINDS: Partial<Record<Annotation['type'], string>> = {
  highlight: 'Highlight', underline: 'Underline', strikeout: 'Strikethrough', squiggly: 'Squiggle', ink: 'Drawing', square: 'Rectangle', circle: 'Ellipse',
  line: 'Line', freetext: 'Text', note: 'Comment', stamp: 'Stamp', polygon: 'Polygon', polyline: 'Line', redact: 'Redaction mark',
};

let commentRun = 0;
async function comments() {
  const mine = ++commentRun;
  const all = (await doc().getAnnotations({ all: true })).filter((a) => KINDS[a.type]);
  const roots = all.filter((a) => !a.inReplyTo);
  const quotes = new Map<string, string>();
  if (current === 'comments') {
    for (const a of roots) {
      if (!a.rects?.length) continue;
      const parts: string[] = [];
      for (const r of a.rects) parts.push((await doc().getPage(a.pageIndex).getTextInRect(r)).trim());
      quotes.set(a.id, parts.join(' ').replace(/\s+/g, ' '));
    }
  }
  if (mine !== commentRun) return;
  badge.textContent = String(roots.length);
  badge.hidden = !roots.length;
  if (current !== 'comments') return;
  const out: HTMLElement[] = [];
  let page = -1;
  for (const a of roots) {
    if (a.pageIndex !== page) out.push(h('h3', {}, `Page ${(page = a.pageIndex) + 1}`));
    const thread = all.filter((r) => r.inReplyTo === a.id);
    const quote = quotes.get(a.id);
    out.push(
      h(
        'button',
        {
          type: 'button',
          'data-id': a.id,
          'aria-current': viewer.selectedAnnotation?.id === a.id ? 'true' : undefined,
          onclick: () => {
            away();
            if (state.mode === 'edit') setMode('annotate');
            if (a.contents && a.type !== 'freetext') return run(viewer.openAnnotation(a));
            viewer.reveal(a.pageIndex, a.rect, 'smooth');
            viewer.selectAnnotation(a);
          },
        },
        h('header', {}, h('i', { class: 'ink-dot', style: `--c:${a.color ?? a.fontColor ?? 'var(--dim)'}` }), h('b', {}, a.author || KINDS[a.type]!), a.author ? h('small', {}, KINDS[a.type]!) : null),
        quote && h('q', {}, quote.length > 120 ? `${quote.slice(0, 120)}…` : quote),
        a.contents && h('p', {}, a.contents),
        ...thread.map((r) => h('p', { class: 'reply' }, h('b', {}, `${r.author || 'Reply'} `), r.contents ?? '')),
      ),
    );
  }
  panels.comments.replaceChildren(...(out.length ? out : [empty('No comments yet', 'Select text and choose a colour, or place a comment anywhere on the page.')]));
}

// ---------------------------------------------------------------- search

const query = h('input', { type: 'search', placeholder: 'Search the document', 'aria-label': 'Search the document', spellcheck: false });
const caseBox = h('input', { type: 'checkbox' });
const wordBox = h('input', { type: 'checkbox' });
const count = h('span', { class: 'count', 'aria-live': 'polite' });
const results = h('div', { class: 'results' });
panels.search.append(
  h('div', { class: 'search-head' }, h('div', { class: 'search-box' }, icon(Search, 16), query, button({ icon: X, label: 'Clear', class: 'sm', onclick: () => clearSearch() })),
    h('div', { class: 'checks' }, h('label', { class: 'check' }, caseBox, h('span', {}, 'Match case')), h('label', { class: 'check' }, wordBox, h('span', {}, 'Whole words'))),
    h('div', { class: 'search-nav' }, count, button({ icon: ArrowUp, label: 'Previous', class: 'sm', onclick: () => step(-1) }), button({ icon: ArrowDown, label: 'Next', class: 'sm', onclick: () => step(1) }))),
  results,
);
const step = (d: 1 | -1) => (d > 0 ? void call(code`viewer.findNext();`, () => viewer.findNext(), 'find') : void call(code`viewer.findPrevious();`, () => viewer.findPrevious(), 'find'));

let timer = 0;
function search() {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    const text = query.value;
    if (!text.trim()) return clearSearch(false);
    const o: SearchOptions = { matchCase: caseBox.checked || undefined, wholeWord: wordBox.checked || undefined };
    run(call(caseBox.checked || wordBox.checked ? code`await viewer.find(${text}, ${o});` : code`await viewer.find(${text});`, () => viewer.find(text, o), 'search'));
  }, 180);
}
function clearSearch(focus = true) {
  query.value = '';
  viewer.clearFind();
  if (focus) query.focus();
}
for (const el of [query, caseBox, wordBox]) el.addEventListener('input', search);
query.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') step(e.shiftKey ? -1 : 1);
});

let shown: readonly unknown[] = [];
viewer.on('searchchange', ({ query: q, total, current: at }) => {
  count.textContent = !q ? '' : total ? `${at + 1} of ${total}` : 'Nothing found';
  const matches = viewer.searchMatches;
  if (matches !== shown || matches.length !== results.querySelectorAll('button').length) {
    shown = matches;
    let page = -1;
    results.replaceChildren(
      ...matches.slice(0, 500).flatMap((m, i) => {
        const row = h('button', { type: 'button', onclick: () => {
          away();
          viewer.goToMatch(i);
        } }, `${m.context.before.replace(/\s+/g, ' ').replace(/^\S*\s/, '')}`, h('mark', {}, m.text), m.context.after.replace(/\s+/g, ' ').replace(/\s\S*$/, ''));
        if (m.pageIndex === page) return [row];
        page = m.pageIndex;
        return [h('h3', {}, `Page ${page + 1}`), row];
      }),
    );
  }
  results.querySelectorAll('button').forEach((b, i) => {
    if (i !== at) return b.removeAttribute('aria-current');
    b.setAttribute('aria-current', 'true');
    b.scrollIntoView({ block: 'nearest' });
  });
});

export function openSearch(): void {
  document.body.classList.add('with-sidebar');
  if (state.mode === 'pages') setMode('view');
  const text = viewer.getSelectedText().replace(/\s+/g, ' ').slice(0, 80);
  showTab('search');
  if (text && text !== query.value) {
    query.value = text;
    search();
  }
  query.focus();
  query.select();
}

// ---------------------------------------------------------------- keeping up

let structure: readonly unknown[] = [];
viewer.on('load', () => {
  const now = doc().pages;
  if (structure.length === now.length && now.every((p, i) => p === structure[i])) return; // only rotated: the pictures follow by themselves
  structure = [...now];
  pages();
  run(outline());
});
viewer.on('load', () => run(comments()));
viewer.on('pagechange', markPage);
let commentTimer = 0;
viewer.on('documentchange', () => {
  clearTimeout(commentTimer);
  commentTimer = window.setTimeout(() => run(comments()), 60);
});
viewer.on('annotationselect', ({ annotation }) => {
  for (const b of panels.comments.querySelectorAll<HTMLElement>('[data-id]')) {
    if (b.dataset.id !== annotation?.id) b.removeAttribute('aria-current');
    else {
      b.setAttribute('aria-current', 'true');
      b.scrollIntoView({ block: 'nearest' });
    }
  }
});
on('sidebar', (tab) => {
  if (state.mode === 'pages') setMode('view');
  document.body.classList.add('with-sidebar');
  showTab(tab);
});
showTab('pages');
