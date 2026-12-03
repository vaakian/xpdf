import { PDFError } from '../core/errors';
import type { PageObject, Point, TextLine } from '../core/types';
import { editInline } from './editors';
import { contains, wordDiff } from './geometry';
import type { PageView } from './types';
import type { PDFViewer } from './viewer';

/** The `edit` tool: change text lines in place; move, resize and delete images. */
export class ContentEditor {
  private outline: HTMLElement | null = null;
  private images = new WeakMap<PageView, { rev: number; list: Promise<PageObject[]>; ready?: PageObject[] }>();
  /** Selected image. */
  private selected: { v: PageView; object: PageObject } | null = null;

  constructor(private readonly viewer: PDFViewer) {}

  get active(): boolean {
    return !!this.selected;
  }

  reset(): void {
    this.outline?.remove();
    this.outline = null;
    if (this.selected) {
      this.selected = null;
      this.viewer._transformer.hide();
    }
  }

  private imagesOf(v: PageView): { list: Promise<PageObject[]>; ready?: PageObject[] } {
    const known = this.images.get(v);
    if (known?.rev === v.rev) return known;
    // very large images are usually scanned pages or backgrounds
    const big = v.page.width * v.page.height * 0.9;
    const entry: { rev: number; list: Promise<PageObject[]>; ready?: PageObject[] } = {
      rev: v.rev,
      list: v.page.getObjects().then((l) => (entry.ready = l.filter((o) => o.type === 'image' && Math.min(o.bounds.width, o.bounds.height) > 4 && o.bounds.width * o.bounds.height < big))),
    };
    this.images.set(v, entry);
    return entry;
  }

  private lineAt(v: PageView, p: Point): TextLine | undefined {
    return v.layout?.lines.find((l) => l.text.trim() && contains(l.rect, p, 1) && !v.layout!.chars[l.start]?.angle);
  }

  /** Outline what a click would edit. */
  hover(v: PageView | undefined, e: PointerEvent): void {
    const p = v && this.viewer._toPagePoint(v, e, false);
    const line = v && this.lineAt(v, p!);
    const image = v && !line ? this.imagesOf(v).ready?.find((o) => contains(o.bounds, p!)) : undefined;
    const rect = line?.rect ?? image?.bounds;
    this.viewer.container.style.cursor = line ? 'text' : image ? 'move' : 'default';
    if (!v || !rect) return this.outline?.remove();
    if (!this.outline) {
      this.outline = v.el.ownerDocument.createElement('div');
      this.outline.className = 'xpdf-edit-outline';
    }
    if (this.outline.parentNode !== v.uiLayer) v.uiLayer.appendChild(this.outline);
    this.viewer._place(this.outline, rect);
  }

  async start(v: PageView, e: PointerEvent): Promise<void> {
    const p = this.viewer._toPagePoint(v, e, false);
    await this.viewer._ensureLayout(v);
    const line = this.lineAt(v, p);
    if (line) {
      this.reset();
      return this.editLine(v, line);
    }
    const image = [...(await this.imagesOf(v).list)].reverse().find((o) => contains(o.bounds, p));
    this.reset();
    if (image) this.selectImage(v, image);
  }

  private async editLine(v: PageView, line: TextLine): Promise<void> {
    const text = line.text.replace(/[\r\n]+$/, '');
    const r = await editInline(this.viewer, v, line.rect, {
      value: text,
      fontSize: line.fontSize,
      fontName: line.fontName,
      color: line.color,
      background: this.background(v, line),
      multiline: false,
      keepCaret: true,
    });
    const diff = r && wordDiff(text, r.text.replace(/\n/g, ' '));
    if (!diff) return;
    await this.viewer._edit(
      diff.text ? 'Edit text' : 'Delete text',
      async () => {
        const res = await v.page.replaceTextRange({ start: line.start + diff.start, length: diff.length }, diff.text);
        if (!res.replaced) throw new PDFError('UNSUPPORTED', 'This text cannot be edited');
      },
      [v.page],
    );
  }

  /** Most frequent colour around a line, so the editor covers the old text. */
  private background(v: PageView, line: TextLine): string {
    const k = v.renderScale;
    if (!v.canvas || !k) return '#fff';
    const r = line.rect;
    const w = Math.min(v.canvas.width, Math.ceil((r.x + r.width) * k)) - Math.max(0, Math.floor(r.x * k));
    const h = Math.max(1, Math.round(r.height * k));
    if (w <= 0) return '#fff';
    const { data } = v.canvas.getContext('2d')!.getImageData(Math.max(0, Math.floor(r.x * k)), Math.max(0, Math.round(r.y * k)), w, h);
    const count = new Map<number, number>();
    let best = 0xffffff;
    for (let i = 0; i < data.length; i += 16) {
      const c = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      const n = (count.get(c) ?? 0) + 1;
      count.set(c, n);
      if (n > (count.get(best) ?? 0)) best = c;
    }
    return `#${best.toString(16).padStart(6, '0')}`;
  }

  private selectImage(v: PageView, object: PageObject): void {
    this.selected = { v, object };
    this.viewer._transformer.show(v, {
      rect: object.bounds,
      mode: 'resize',
      keepRatio: true,
      preview: 'scale',
      art: async (scale) => ({ ...(await v.page.render({ region: object.bounds, scale, annotations: false })), rect: object.bounds }),
      commit: async ({ rect }) => {
        await this.viewer._edit('Move image', () => v.page.updateObject(object.index, { bounds: rect }), [v.page]);
        const moved = (await this.imagesOf(v).list).find((o) => o.index === object.index);
        this.reset();
        if (moved) this.selectImage(v, moved);
      },
    });
  }

  async removeSelected(): Promise<void> {
    const s = this.selected;
    if (!s) return;
    this.reset();
    await this.viewer._edit('Delete image', () => s.v.page.removeObject(s.object.index), [s.v.page]);
  }
}
