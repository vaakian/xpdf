import type { Point, Rect, RenderedImage } from '../core/types';
import { drag } from './drag';
import type { PageView } from './types';
import type { PDFViewer } from './viewer';

const SVG_NS = 'http://www.w3.org/2000/svg';
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
const MIN = 6;

export interface Line {
  start: Point;
  end: Point;
}

/** Something on a page that can be moved and resized: an annotation or a content object. */
export interface TransformTarget {
  rect: Rect;
  line?: Line;
  mode: 'none' | 'move' | 'resize' | 'line';
  /** Corner handles keep the aspect ratio (Shift inverts). */
  keepRatio?: boolean;
  /** How to preview a resize: scale the artwork, draw the shape live, or only show the new frame. */
  preview: 'scale' | 'square' | 'circle' | 'line' | 'frame';
  stroke?: string;
  fill?: string;
  strokeWidth?: number;
  /** The artwork alone on a transparent background. */
  art?(scale: number): Promise<RenderedImage & { rect: Rect }>;
  /** Page pixels without the target, to hide it while it is being dragged. */
  without?(region: Rect, scale: number): Promise<RenderedImage>;
  commit(change: { rect: Rect; line?: Line }): Promise<unknown>;
  onClick?(point: Point, clicks: number): void;
}

type Grip = 'move' | 'start' | 'end' | (typeof HANDLES)[number];

/** Selection frame with handles and the drag interaction behind it. */
export class Transformer {
  private box: HTMLDivElement | null = null;
  private view: PageView | null = null;
  private target: TransformTarget | null = null;
  private art: Promise<{ canvas: HTMLCanvasElement; rect: Rect } | null> | null = null;
  private hole: Promise<{ img: ImageData; x: number; y: number } | null> | null = null;

  constructor(private readonly viewer: PDFViewer) {}

  get active(): TransformTarget | null {
    return this.target;
  }

  /** Show the frame around a target. */
  show(view: PageView, target: TransformTarget): void {
    this.hide();
    this.view = view;
    this.target = target;
    const d = this.viewer.container.ownerDocument;
    const box = d.createElement('div');
    box.className = 'xpdf-sel-box';
    box.dataset.mode = target.mode;
    const grips: string[] = target.mode === 'resize' ? [...HANDLES] : target.mode === 'line' ? ['start', 'end'] : [];
    for (const g of grips) {
      const h = d.createElement('span');
      h.className = 'xpdf-handle';
      h.dataset.grip = g;
      box.appendChild(h);
    }
    view.uiLayer.appendChild(box);
    this.box = box;
    this.layout(target.rect, target.line);
    if (target.mode !== 'none') this.prepare();
  }

  hide(): void {
    this.box?.remove();
    this.box = this.view = this.target = this.art = this.hole = null;
  }

  /** Re-position after a zoom change. */
  update(): void {
    if (!this.target) return;
    this.layout(this.target.rect, this.target.line);
    if (this.target.mode !== 'none') this.prepare();
  }

  private layout(rect: Rect, line?: Line): void {
    const { box, view } = this;
    if (!box || !view) return;
    const z = this.viewer.zoom;
    this.viewer._place(box, rect);
    // very small frames: only corner handles fit
    box.classList.toggle('xpdf-small', Math.min(rect.width, rect.height) * z < 36);
    if (!line) return;
    for (const k of ['start', 'end'] as const) {
      const h = box.querySelector<HTMLElement>(`[data-grip=${k}]`)!;
      h.style.left = `${(line[k].x - rect.x) * z}px`;
      h.style.top = `${(line[k].y - rect.y) * z}px`;
    }
  }

  /** Render the artwork and the page without it ahead of time, so the drag starts without a flash. */
  private prepare(): void {
    const { view, target } = this;
    if (!view || !target) return;
    const { rect } = target;
    this.art =
      target.art?.(Math.min(4, this.viewer.zoom * this.viewer._pixelRatio())).then(
        (img) => {
          const canvas = this.viewer.container.ownerDocument.createElement('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          canvas.getContext('2d')!.putImageData(new ImageData(img.data as any, img.width, img.height), 0, 0);
          return { canvas, rect: img.rect };
        },
        () => null,
      ) ?? null;
    const s = view.renderScale;
    this.hole = null;
    if (!target.without || !view.canvas || !s) return;
    const x = Math.max(0, Math.floor((rect.x - 3) * s));
    const y = Math.max(0, Math.floor((rect.y - 3) * s));
    const w = Math.min(view.canvas.width, Math.ceil((rect.x + rect.width + 3) * s)) - x;
    const h = Math.min(view.canvas.height, Math.ceil((rect.y + rect.height + 3) * s)) - y;
    if (w <= 0 || h <= 0) return;
    this.hole = target.without({ x: x / s, y: y / s, width: w / s, height: h / s }, s).then(
      (img) => ({ img: new ImageData(img.data as any, img.width, img.height), x, y }),
      () => null,
    );
  }

  /** Grip under a pointer event, if it hits the frame. */
  gripAt(e: PointerEvent): Grip | null {
    const el = e.target as HTMLElement;
    if (!this.box?.contains(el) || this.target?.mode === 'none') return null;
    return (el.dataset.grip as Grip) ?? 'move';
  }

  /** Drag the current target. A press without movement counts as a click. */
  start(e: PointerEvent, grip: Grip, clicks: number): void {
    const { viewer, view, target } = this;
    if (!view || !target || target.mode === 'none') return;
    const d = viewer.container.ownerDocument;
    const from = viewer._toPagePoint(view, e, false);
    const { rect } = target;
    let next: { rect: Rect; line?: Line } = { rect, line: target.line };
    let dragging = false;
    let finished = false;
    let ghost: HTMLElement | SVGSVGElement | null = null;
    let undoHole: (() => void) | null = null;

    const begin = () => {
      dragging = true;
      view.detail?.remove();
      view.detail = null;
      this.box?.classList.add('xpdf-dragging');
      void this.hole?.then((h) => {
        const canvas = view.canvas;
        if (!h || finished || !canvas) return;
        const ctx = canvas.getContext('2d')!;
        const old = ctx.getImageData(h.x, h.y, h.img.width, h.img.height);
        ctx.putImageData(h.img, h.x, h.y);
        undoHole = () => view.canvas === canvas && ctx.putImageData(old, h.x, h.y);
      });
      if (target.preview === 'scale' || target.preview === 'frame' || grip === 'move') {
        void this.art?.then((a) => {
          if (!a || finished) return;
          ghost = a.canvas;
          a.canvas.setAttribute('class', 'xpdf-ghost');
          view.uiLayer.insertBefore(a.canvas, view.uiLayer.firstChild);
          paint();
        });
      } else {
        const svg = d.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
        svg.setAttribute('class', 'xpdf-ghost-shape');
        svg.appendChild(d.createElementNS(SVG_NS, target.preview === 'circle' ? 'ellipse' : target.preview === 'square' ? 'rect' : 'line'));
        view.uiLayer.insertBefore(svg, view.uiLayer.firstChild);
        ghost = svg;
      }
    };

    const paint = () => {
      const z = viewer.zoom;
      this.layout(next.rect, next.line);
      if (!ghost) return;
      if (ghost.localName === 'canvas') {
        const r = next.rect;
        // text reflows when its frame changes: keep its size until it is drawn for real
        viewer._place(ghost as HTMLElement, target.preview === 'frame' ? { ...r, width: rect.width, height: rect.height } : r);
        return;
      }
      const el = ghost.firstElementChild as SVGElement;
      const sw = (target.strokeWidth ?? 2) * z;
      const set = (a: Record<string, number | string>) => Object.entries(a).forEach(([k, v]) => el.setAttribute(k, String(v)));
      set({ stroke: target.stroke ?? '#000', 'stroke-width': sw, fill: target.fill ?? 'none', 'stroke-linecap': 'round' });
      const r = { x: next.rect.x * z + sw / 2, y: next.rect.y * z + sw / 2, w: Math.max(0, next.rect.width * z - sw), h: Math.max(0, next.rect.height * z - sw) };
      if (target.preview === 'square') set({ x: r.x, y: r.y, width: r.w, height: r.h });
      else if (target.preview === 'circle') set({ cx: r.x + r.w / 2, cy: r.y + r.h / 2, rx: r.w / 2, ry: r.h / 2 });
      else if (next.line) set({ x1: next.line.start.x * z, y1: next.line.start.y * z, x2: next.line.end.x * z, y2: next.line.end.y * z });
    };

    const move = (ev: PointerEvent) => {
      const p = viewer._toPagePoint(view, ev, false);
      const dx = p.x - from.x;
      const dy = p.y - from.y;
      if (!dragging) {
        if (Math.hypot(dx, dy) * viewer.zoom < 3) return;
        begin();
      }
      next = transform(target, grip, dx, dy, ev.shiftKey, view.page.size);
      paint();
    };
    const stop = () => {
      this.box?.classList.remove('xpdf-dragging');
      finished = true;
    };
    const revert = () => {
      undoHole?.();
      ghost?.remove();
      if (this.target === target) this.layout(rect, target.line);
    };
    drag(viewer, e, {
      move,
      up: () => {
        stop();
        if (!dragging) return target.onClick?.(from, clicks);
        target.commit(next).then(
          () => ghost?.remove(),
          (error) => {
            revert();
            viewer._fail(error);
          },
        );
      },
      cancel: () => {
        stop();
        revert();
      },
    });
  }
}

function transform(t: TransformTarget, grip: Grip, dx: number, dy: number, shift: boolean, page: { width: number; height: number }): { rect: Rect; line?: Line } {
  const r = t.rect;
  if (grip === 'start' || grip === 'end') {
    const line = { ...t.line!, [grip]: { x: t.line![grip].x + dx, y: t.line![grip].y + dy } };
    if (shift) line[grip] = snapAngle(line[grip === 'start' ? 'end' : 'start'], line[grip]);
    const x = Math.min(line.start.x, line.end.x);
    const y = Math.min(line.start.y, line.end.y);
    return { rect: { x, y, width: Math.abs(line.start.x - line.end.x), height: Math.abs(line.start.y - line.end.y) }, line };
  }
  if (grip === 'move') {
    if (shift) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    // at least a corner stays on the page
    const keep = 8;
    dx = Math.max(keep - r.x - r.width, Math.min(page.width - keep - r.x, dx));
    dy = Math.max(keep - r.y - r.height, Math.min(page.height - keep - r.y, dy));
    const line = t.line && { start: { x: t.line.start.x + dx, y: t.line.start.y + dy }, end: { x: t.line.end.x + dx, y: t.line.end.y + dy } };
    return { rect: { ...r, x: r.x + dx, y: r.y + dy }, line };
  }
  let [l, tp, rt, b] = [r.x, r.y, r.x + r.width, r.y + r.height];
  if (grip.includes('w')) l = Math.min(rt - MIN, l + dx);
  if (grip.includes('e')) rt = Math.max(l + MIN, rt + dx);
  if (grip.includes('n')) tp = Math.min(b - MIN, tp + dy);
  if (grip.includes('s')) b = Math.max(tp + MIN, b + dy);
  if (grip.length === 2 && !!t.keepRatio !== shift && r.width > 0 && r.height > 0) {
    const k = Math.max((rt - l) / r.width, (b - tp) / r.height);
    if (grip.includes('w')) l = rt - r.width * k;
    else rt = l + r.width * k;
    if (grip.includes('n')) tp = b - r.height * k;
    else b = tp + r.height * k;
  }
  return { rect: { x: l, y: tp, width: rt - l, height: b - tp } };
}

/** Snap `p` so that the line from `from` runs at a multiple of 45°. */
export function snapAngle(from: Point, p: Point): Point {
  const step = Math.PI / 4;
  const a = Math.round(Math.atan2(p.y - from.y, p.x - from.x) / step) * step;
  const len = Math.hypot(p.x - from.x, p.y - from.y);
  return { x: from.x + Math.cos(a) * len, y: from.y + Math.sin(a) * len };
}
