import type { Annotation, AnnotationInput, ColorInput, Point, Rect } from '../core/types';
import { annotationLabel } from './annotations';
import { drag } from './drag';
import { editInline, openCard } from './editors';
import { hitsAnnotation, rectOf, simplify, smoothStroke } from './geometry';
import { snapAngle } from './transformer';
import type { PageView, ViewerTool } from './types';
import type { PDFViewer } from './viewer';

const SVG_NS = 'http://www.w3.org/2000/svg';
const ERASABLE = new Set(['ink', 'line', 'square', 'circle', 'polygon', 'polyline', 'highlight', 'underline', 'strikeout', 'squiggly']);
/** Strokes drawn within this time and distance belong to one drawing (handwriting). */
const INK_PAUSE = 900;
const INK_REACH = 90;

export const cssColor = (c: ColorInput | undefined, fallback: string) => (!c ? fallback : typeof c === 'string' ? c : `rgba(${c.r},${c.g},${c.b},${c.a ?? 1})`);

/** The drawing tools. */
export class Tools {
  private ink: { id: Promise<string>; strokes: Point[][]; page: PageView['page']; key: string; end: number; last: Point } | null = null;
  private ghost: { el: HTMLElement; url?: string } | null = null;

  constructor(private readonly viewer: PDFViewer) {}

  /** Forget state that belongs to the previous tool. */
  reset(): void {
    this.ink = null;
    this.ghost?.el.remove();
    if (this.ghost?.url) URL.revokeObjectURL(this.ghost.url);
    this.ghost = null;
  }

  start(v: PageView, e: PointerEvent): void {
    const run = (p: Promise<unknown>) => void p.catch((error) => this.viewer._fail(error));
    switch (this.viewer.tool) {
      case 'note':
        return run(this.note(v, this.viewer._toPagePoint(v, e)));
      case 'text':
        return run(this.text(v, this.viewer._toPagePoint(v, e)));
      case 'stamp':
        return run(this.stamp(v, this.viewer._toPagePoint(v, e, false)));
      case 'ink':
        return this.draw(v, e);
      case 'eraser':
        return this.erase(v, e);
      default:
        return this.shape(v, e);
    }
  }

  private async add(v: PageView, input: AnnotationInput): Promise<Annotation> {
    const [a] = await this.viewer._annotations.create(annotationLabel(input.type), [{ page: v.page, input }]);
    return a;
  }

  /** Back to the select tool with the new annotation selected, unless tools are sticky. */
  private finish(a: Annotation, tool: ViewerTool): void {
    if (this.viewer.options.stickyTools || this.viewer.tool !== tool) return;
    this.viewer.setTool('select');
    this.viewer.selectAnnotation(a);
  }

  private async note(v: PageView, p: Point): Promise<void> {
    const { viewer } = this;
    const pin = v.el.ownerDocument.createElement('div');
    pin.className = 'xpdf-pin';
    viewer._place(pin, { x: p.x, y: p.y, width: 0, height: 0 });
    v.uiLayer.appendChild(pin);
    try {
      const { requestText } = viewer.options;
      const text = requestText ? await requestText('note') : (await openCard(viewer, v, { ...p, width: 18, height: 18 }, null, [])).text;
      if (!text) return;
      this.finish(await this.add(v, { type: 'note', point: p, contents: text, color: viewer.toolStyle.color, author: viewer.options.author }), 'note');
    } finally {
      pin.remove();
    }
  }

  private async text(v: PageView, p: Point): Promise<void> {
    const { viewer } = this;
    const { fontSize = 14, color = '#000000' } = viewer.toolStyle;
    const line = fontSize * 1.2;
    let rect: Rect = { x: p.x, y: p.y - line / 2, width: 1, height: line };
    let text: string | null;
    if (viewer.options.requestText) {
      text = await viewer.options.requestText('text');
      if (text) {
        const m = await viewer.document!.measureText(text, { fontSize });
        rect = { ...rect, width: m.width + fontSize, height: m.height + fontSize * 0.4 };
      }
    } else {
      const r = await editInline(viewer, v, rect, { value: '', fontSize, color: cssColor(color, '#000'), multiline: true });
      text = r?.text ?? null;
      if (r) rect = { ...rect, width: r.width, height: r.height };
    }
    if (!text?.trim()) return;
    this.finish(await this.add(v, { type: 'freetext', rect, text, fontSize, fontColor: color, opacity: viewer.toolStyle.opacity, author: viewer.options.author, borderWidth: 0 }), 'text');
  }

  // ---------------------------------------------------------------- stamps

  private stampRect(p: Point): Rect | null {
    const s = this.viewer.toolStyle.stamp;
    return s ? { x: p.x - s.width / 2, y: p.y - s.height / 2, width: s.width, height: s.height } : null;
  }

  private async stamp(v: PageView, p: Point): Promise<void> {
    const rect = this.stampRect(p);
    const image = this.viewer.toolStyle.stamp?.image;
    if (!rect || !image) return;
    const input: AnnotationInput = { type: 'stamp', rect, author: this.viewer.options.author, ...(typeof image === 'string' ? { icon: image } : { image }) };
    this.finish(await this.add(v, input), 'stamp');
  }

  /** Show what the stamp tool is about to place. */
  hoverStamp(v: PageView | undefined, e: PointerEvent): void {
    const s = this.viewer.toolStyle.stamp;
    const rect = v && this.stampRect(this.viewer._toPagePoint(v, e, false));
    if (!s || !rect) return this.reset();
    if (!this.ghost) {
      const d = v.el.ownerDocument;
      const isImage = typeof s.image !== 'string' && s.image[0] !== 0x25; // not a PDF
      const el = d.createElement(isImage ? 'img' : 'div');
      el.className = 'xpdf-stamp-ghost';
      let url: string | undefined;
      if (isImage) (el as HTMLImageElement).src = url = URL.createObjectURL(new Blob([s.image as BlobPart]));
      else if (typeof s.image === 'string') el.textContent = s.image.replace(/(?<=[a-z])(?=[A-Z])/g, ' ');
      this.ghost = { el, url };
    }
    if (this.ghost.el.parentNode !== v.uiLayer) v.uiLayer.appendChild(this.ghost.el);
    this.viewer._place(this.ghost.el, rect);
  }

  // ---------------------------------------------------------------- strokes and shapes

  private svg(v: PageView, name: string): { root: SVGSVGElement; el: SVGElement } {
    const d = v.el.ownerDocument;
    const root = d.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
    root.setAttribute('viewBox', `0 0 ${v.page.width} ${v.page.height}`);
    root.setAttribute('preserveAspectRatio', 'none');
    const el = d.createElementNS(SVG_NS, name) as SVGElement;
    root.appendChild(el);
    v.uiLayer.appendChild(root);
    return { root, el };
  }

  private draw(v: PageView, e: PointerEvent): void {
    const { viewer } = this;
    const { width = 2, opacity = 1 } = viewer.toolStyle;
    const color = cssColor(viewer.toolStyle.color, '#1e88e5');
    const points: Point[] = [viewer._toPagePoint(v, e)];
    const { root, el } = this.svg(v, 'path');
    for (const [k, val] of Object.entries({ fill: 'none', stroke: color, 'stroke-width': width, 'stroke-opacity': opacity, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) el.setAttribute(k, String(val));
    const paint = () => {
      const [a, ...rest] = points;
      let path = `M${a.x} ${a.y}`;
      rest.forEach((p, i) => {
        const n = rest[i + 1];
        path += n ? `Q${p.x} ${p.y} ${(p.x + n.x) / 2} ${(p.y + n.y) / 2}` : `L${p.x} ${p.y}`;
      });
      if (!rest.length) path += `l.01 0`;
      el.setAttribute('d', path);
    };
    paint();
    drag(viewer, e, {
      move: (ev) => {
        const all = ev.getCoalescedEvents?.() ?? [];
        for (const c of all.length ? all : [ev]) points.push(viewer._toPagePoint(v, c));
        paint();
      },
      up: () => {
        // a tap leaves a dot
        const raw = points.length > 1 ? simplify(points, 0.8 / viewer.zoom) : [points[0], { x: points[0].x + 0.1, y: points[0].y }];
        const stroke = simplify(smoothStroke(raw, 1.2), 0.25);
        void this.commitStroke(v, stroke, { color, width, opacity })
          .catch((error) => viewer._fail(error))
          .finally(() => root.remove());
      },
      cancel: () => root.remove(),
    });
  }

  private async commitStroke(v: PageView, stroke: Point[], s: { color: string; width: number; opacity: number }): Promise<void> {
    const now = performance.now();
    const key = JSON.stringify(s);
    const g = this.ink;
    const layer = this.viewer._annotations;
    if (g && g.page === v.page && g.key === key && now - g.end < INK_PAUSE + stroke.length * 8 && stroke.some((p) => Math.hypot(p.x - g.last.x, p.y - g.last.y) < INK_REACH)) {
      g.strokes = [...g.strokes, stroke];
      g.end = now;
      g.last = stroke[stroke.length - 1];
      const { strokes } = g;
      const id = await g.id;
      const a = (await v.page.getAnnotations()).find((x) => x.id === id);
      if (a) {
        await layer.update(a, { inkList: strokes }, { label: 'Drawing', merge: `ink:${id}` });
        return;
      }
    }
    const id = `xpdf-ink-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const input: AnnotationInput = { type: 'ink', id, inkList: [stroke], color: s.color, borderWidth: s.width, opacity: s.opacity, author: this.viewer.options.author };
    const made = layer.create('Drawing', [{ page: v.page, input }], `ink:${id}`).then(() => id);
    this.ink = { id: made, strokes: [stroke], page: v.page, key, end: now, last: stroke[stroke.length - 1] };
    await made;
  }

  private erase(v: PageView, e: PointerEvent): void {
    const { viewer } = this;
    const hit = new Map<string, Annotation>();
    let queue: Promise<unknown> = Promise.resolve();
    const test = (ev: PointerEvent) => {
      const p = viewer._toPagePoint(v, ev);
      queue = queue.then(async () => {
        const found = (await viewer._annotations.list(v)).filter((a) => ERASABLE.has(a.type) && !a.flags.locked && !hit.has(a.id) && hitsAnnotation(a, p, 6 / viewer.zoom));
        if (!found.length) return;
        for (const a of found) {
          hit.set(a.id, a);
          v.hidden.add(a.id);
        }
        void viewer._changed([v.page], false, true);
      });
    };
    test(e);
    const done = (keep: boolean) =>
      queue
        .then(async () => {
          if (!keep) await viewer._annotations.remove([...hit.values()], 'Erase');
        })
        .catch((error) => viewer._fail(error))
        .finally(() => {
          for (const id of hit.keys()) v.hidden.delete(id);
          if (hit.size) void viewer._changed([v.page], false, true);
        });
    drag(viewer, e, { move: test, up: () => void done(false), cancel: () => void done(true) });
  }

  private shape(v: PageView, e: PointerEvent): void {
    const { viewer } = this;
    const { tool } = viewer;
    const style = viewer.toolStyle;
    const start = viewer._toPagePoint(v, e);
    const isLine = tool === 'line' || tool === 'arrow';
    const redact = tool === 'redact-area';
    const width = redact ? 1 : (style.width ?? 2);
    const stroke = redact ? '#000' : cssColor(style.color, '#e53935');
    const { root, el } = this.svg(v, isLine ? 'path' : tool === 'ellipse' ? 'ellipse' : 'rect');
    const set = (attrs: Record<string, string | number>) => Object.entries(attrs).forEach(([k, val]) => el.setAttribute(k, String(val)));
    set({ stroke, 'stroke-width': width, fill: redact ? 'rgba(0,0,0,.45)' : isLine ? 'none' : cssColor(style.fillColor, 'none'), opacity: redact ? 1 : (style.opacity ?? 1), 'stroke-linejoin': 'miter' });
    let end = start;
    const update = (ev: PointerEvent) => {
      end = viewer._toPagePoint(v, ev);
      if (ev.shiftKey && isLine) end = snapAngle(start, end);
      else if (ev.shiftKey) {
        const s = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y));
        end = { x: start.x + Math.sign(end.x - start.x) * s, y: start.y + Math.sign(end.y - start.y) * s };
      }
      const r = rectOf(start, end);
      if (isLine) {
        let d = `M${start.x} ${start.y}L${end.x} ${end.y}`;
        if (tool === 'arrow') {
          const a = Math.atan2(end.y - start.y, end.x - start.x);
          const tip = (da: number) => `${end.x - Math.cos(a + da) * width * 6} ${end.y - Math.sin(a + da) * width * 6}`;
          d += `M${tip(Math.PI / 6)}L${end.x} ${end.y}L${tip(-Math.PI / 6)}`;
        }
        set({ d });
      } else if (tool === 'ellipse') set({ cx: r.x + r.width / 2, cy: r.y + r.height / 2, rx: Math.max(0, r.width - width) / 2, ry: Math.max(0, r.height - width) / 2 });
      else set({ x: r.x + width / 2, y: r.y + width / 2, width: Math.max(0, r.width - width), height: Math.max(0, r.height - width) });
    };
    drag(viewer, e, {
      move: update,
      up: (ev) => {
        update(ev);
        void this.commitShape(v, tool, start, end)
          .catch((error) => viewer._fail(error))
          .finally(() => root.remove());
      },
      cancel: () => root.remove(),
    });
  }

  private async commitShape(v: PageView, tool: ViewerTool, start: Point, end: Point): Promise<void> {
    const { color, fillColor, width, opacity } = this.viewer.toolStyle;
    const base = { color: color ?? '#e53935', opacity, borderWidth: width, author: this.viewer.options.author };
    if (Math.hypot(end.x - start.x, end.y - start.y) < 4) return;
    if (tool === 'line' || tool === 'arrow') {
      return this.finish(await this.add(v, { ...base, type: 'line', start, end, lineEndings: tool === 'arrow' ? ['None', 'OpenArrow'] : undefined }), tool);
    }
    const rect = rectOf(start, end);
    if (rect.width < 3 || rect.height < 3) return;
    if (tool === 'redact-area') return void (await this.viewer._edit('Redact', () => v.page.redact([rect]), [v.page]));
    this.finish(await this.add(v, { ...base, type: tool === 'ellipse' ? 'circle' : 'square', rect, fillColor }), tool);
  }
}
