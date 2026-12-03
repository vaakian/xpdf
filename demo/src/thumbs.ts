import type { PDFPage } from 'xpdfjs';
import { viewer } from './app';
import { h } from './ui';

// Page pictures for the sidebar and the page organiser: drawn when they come into view, redrawn after edits.

const stale = new WeakSet<HTMLElement>();
const pages = new WeakMap<HTMLElement, PDFPage>();
const visible = new Set<HTMLElement>();

const observer = new IntersectionObserver(
  (list) => {
    for (const { target, isIntersecting } of list) {
      const el = target as HTMLElement;
      if (isIntersecting) visible.add(el);
      else visible.delete(el);
      if (isIntersecting && stale.has(el)) void draw(el);
    }
  },
  { rootMargin: '200px' },
);

async function draw(el: HTMLElement) {
  const page = pages.get(el)!;
  stale.delete(el);
  try {
    const canvas = h('canvas');
    const width = Math.round((Number(el.dataset.width) || 130) * Math.min(2, devicePixelRatio || 1));
    await page.renderToCanvas(canvas, { width });
    el.replaceChildren(canvas);
  } catch {
    // the page was deleted in the meantime
  }
}

/** A picture of a page that keeps itself up to date. */
export function thumb(page: PDFPage, width: number): HTMLElement {
  const el = h('div', { class: 'thumb', 'data-width': String(width), style: `aspect-ratio:${page.width}/${page.height}` });
  pages.set(el, page);
  stale.add(el);
  observer.observe(el);
  return el;
}

viewer.on('documentchange', ({ pages: changed }) => {
  for (const el of document.querySelectorAll<HTMLElement>('.thumb')) {
    const page = pages.get(el);
    if (!page || (changed && !changed.includes(page.index))) continue;
    stale.add(el);
    if (visible.has(el)) void draw(el);
  }
});
