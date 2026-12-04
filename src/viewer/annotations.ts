import { annotationToInput } from '../core/annotation-io';
import type { PDFPage } from '../core/page';
import type { Annotation, AnnotationInput, AnnotationPatch, Point } from '../core/types';
import { editInline, openCard } from './editors';
import { hitsAnnotation, manipulation } from './geometry';
import type { HistoryEntry } from './history';
import { planMarkup, type MarkupInput } from './markup';
import type { TransformTarget } from './transformer';
import type { PageView } from './types';
import type { PDFViewer } from './viewer';

const LABELS: Partial<Record<Annotation['type'], string>> = {
  note: 'Comment',
  freetext: 'Text box',
  square: 'Rectangle',
  circle: 'Ellipse',
  ink: 'Drawing',
  strikeout: 'Strikethrough',
  redact: 'Redaction mark',
};
export const annotationLabel = (type: Annotation['type']) => LABELS[type] ?? type[0].toUpperCase() + type.slice(1);

/** The patch that takes `a` back to how it is now, after `patch` was applied. */
export function inversePatch(a: Annotation, patch: AnnotationPatch): AnnotationPatch {
  const out: AnnotationPatch = {};
  for (const k of Object.keys(patch) as (keyof AnnotationPatch)[]) {
    if (patch[k] === undefined) continue;
    if (k === 'rect') {
      // shapes made of points: go back to the exact points instead of scaling twice
      if (a.type === 'ink') out.inkList = a.inkList;
      else if (a.type === 'line') out.line = a.line;
      else if (a.vertices) out.vertices = a.vertices;
      else if (a.rects) out.rects = a.rects;
      else out.rect = a.rect;
    } else if (k === 'fillColor') out.fillColor = a.fillColor ?? null;
    else if (k === 'text' || k === 'contents') out[k] = a.contents ?? '';
    else if (k === 'lineEndings') out.lineEndings = a.lineEndings ?? ['None', 'None'];
    else if (k === 'author' || k === 'subject') out[k] = a[k] ?? '';
    else (out as Record<string, unknown>)[k] = a[k as keyof Annotation];
  }
  return out;
}

/** Creates, changes and removes annotations with undo, and lets the reader manipulate them on the page. */
export class AnnotationLayer {
  selected: Annotation | null = null;
  private clipboard: { input: AnnotationInput; pageIndex: number; pasted: number } | null = null;

  constructor(private readonly viewer: PDFViewer) {}

  // ---------------------------------------------------------------- commands

  create(label: string, items: { page: PDFPage; input: AnnotationInput }[], merge?: string): Promise<Annotation[]> {
    return this.viewer._history.run(async () => {
      const pages = items.map((i) => i.page);
      const add = async () => {
        const out: Annotation[] = [];
        for (const it of items) {
          const a = await it.page.addAnnotation(it.input);
          if (!a.id.startsWith('#')) it.input = { ...it.input, id: a.id };
          out.push(a);
        }
        await this.changed(pages, 'annotationcreate', out);
        return out;
      };
      let made = await add();
      this.viewer._history.push({
        label,
        merge,
        undo: async () => {
          for (const [i, a] of made.entries()) await pages[i].removeAnnotation(a.id);
          await this.changed(pages, 'annotationremove', made);
        },
        redo: async () => void (made = await add()),
      });
      return made;
    });
  }

  /** Mark up text in place of the markup of the same kind that is already there. */
  mark(label: string, items: { page: PDFPage; input: MarkupInput; vertical: boolean }[]): Promise<Annotation[]> {
    return this.viewer._history.run(async () => {
      type Event = ['annotationcreate' | 'annotationupdate' | 'annotationremove', Annotation];
      const steps: { redo(): Promise<Event>; undo(): Promise<Event> }[] = [];
      const kept: Annotation[] = [];
      const add = (page: PDFPage, input: AnnotationInput) => async (): Promise<Event> => ['annotationcreate', await page.addAnnotation(input)];
      const remove = (page: PDFPage, id: string) => async (): Promise<Event> => {
        const a = await page.getAnnotation(id);
        await page.removeAnnotation(id);
        return ['annotationremove', a];
      };
      const update = (page: PDFPage, id: string, patch: AnnotationPatch) => async (): Promise<Event> => ['annotationupdate', await page.updateAnnotation(id, patch)];
      const create = (page: PDFPage, input: AnnotationInput) => {
        const id = `xpdf-mark-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        steps.push({ redo: add(page, { ...input, id }), undo: remove(page, id) });
      };
      for (const { page, input, vertical } of items) {
        const plan = planMarkup(input, await page.getAnnotations(), vertical);
        for (const a of plan.remove) steps.push({ redo: remove(page, a.id), undo: add(page, annotationToInput(a)!) });
        for (const { a, patch } of plan.update) steps.push({ redo: update(page, a.id, patch), undo: update(page, a.id, inversePatch(a, patch)) });
        kept.push(...plan.kept);
        if (plan.rects.length) create(page, { ...input, rects: plan.rects });
        // all of the text belongs to annotations with comments of their own: join the conversation
        else if (input.contents) create(page, { type: 'note', point: { x: plan.kept[0].rect.x, y: plan.kept[0].rect.y }, contents: input.contents, author: input.author, inReplyTo: plan.kept[0].id });
      }
      const pages = [...new Set(items.map((i) => i.page))];
      const run = async (list: (() => Promise<Event>)[]) => {
        const events: Event[] = [];
        for (const step of list) events.push(await step());
        await this.viewer._changed(pages, false);
        for (const [name, annotation] of events) this.viewer._emit(name, { annotation });
        return events;
      };
      if (!steps.length) return kept;
      const redo = () => run(steps.map((s) => s.redo));
      const events = await redo();
      this.viewer._history.push({ label, undo: async () => void (await run(steps.map((s) => s.undo).reverse())), redo: async () => void (await redo()) });
      const changed = new Map(events.map(([, a]) => [a.id, a]));
      return [...events.filter(([name, a]) => name === 'annotationcreate' && !a.inReplyTo).map(([, a]) => a), ...kept.map((a) => changed.get(a.id) ?? a)];
    });
  }

  update(a: Annotation, patch: AnnotationPatch, opts: { label?: string; merge?: string } = {}): Promise<Annotation> {
    const page = this.viewer._page(a.pageIndex);
    return this.viewer._history.run(async () => {
      const before = await page.getAnnotation(a.id);
      const apply = async (p: AnnotationPatch) => {
        const next = await page.updateAnnotation(a.id, p);
        await this.changed([page], 'annotationupdate', [next]);
        return next;
      };
      const next = await apply(patch);
      const back = inversePatch(before, patch);
      this.viewer._history.push({ label: opts.label ?? annotationLabel(a.type), merge: opts.merge, undo: async () => void (await apply(back)), redo: async () => void (await apply(patch)) });
      return next;
    });
  }

  async remove(list: Annotation[], label?: string): Promise<void> {
    if (!list.length) return;
    const items: { page: PDFPage; a: Annotation; input: AnnotationInput | null }[] = [];
    for (const a of list) {
      const page = this.viewer._page(a.pageIndex);
      const all = await page.getAnnotations();
      // replies go with their parent
      const thread = [a];
      for (let i = 0; i < thread.length; i++) thread.push(...all.filter((r) => r.inReplyTo === thread[i].id));
      for (const t of thread) {
        const input = t.id.startsWith('#') ? null : annotationToInput(t);
        if (input?.type === 'stamp') input.image = (await page.getAnnotationAppearance(t.id)) ?? undefined;
        items.push({ page, a: t, input });
      }
    }
    const text = label ?? `Delete ${annotationLabel(list[0].type).toLowerCase()}`;
    const pages = items.map((i) => i.page);
    const del = async () => {
      for (const i of [...items].reverse()) await i.page.removeAnnotation(i.a.id);
    };
    if (this.selected && items.some((i) => i.a.id === this.selected!.id)) this.select(null);
    // made by other software in a way we cannot re-create exactly: keep a copy of the document instead
    if (items.some((i) => !i.input)) {
      await this.viewer._edit(text, del, [...new Set(pages)]);
      for (const a of list) this.viewer._emit('annotationremove', { annotation: a });
      return;
    }
    await this.viewer._history.run(async () => {
      const run = async () => {
        await del();
        await this.changed(pages, 'annotationremove', list);
      };
      await run();
      this.viewer._history.push({
        label: text,
        undo: async () => {
          for (const i of items) await i.page.addAnnotation(i.input!);
          await this.changed(pages, 'annotationcreate', list);
        },
        redo: run,
        bytes: items.reduce((s, i) => s + (i.input?.type === 'stamp' ? (i.input.image?.length ?? 0) : 0), 0),
      } satisfies HistoryEntry);
    });
  }

  private async changed(pages: PDFPage[], event: 'annotationcreate' | 'annotationupdate' | 'annotationremove', list: Annotation[]): Promise<void> {
    await this.viewer._changed([...new Set(pages)], false);
    for (const annotation of list) this.viewer._emit(event, { annotation });
  }

  // ---------------------------------------------------------------- selection

  select(a: Annotation | null): void {
    if (!a && !this.selected) return;
    this.selected = a;
    this.show();
    this.viewer._emit('annotationselect', { annotation: a });
  }

  /** Draw the frame of the selected annotation. */
  show(): void {
    const a = this.selected;
    const v = a && this.viewer._views[a.pageIndex];
    if (!a || !v) return this.viewer._transformer.hide();
    this.viewer._transformer.show(v, this.target(v, a));
  }

  /** The page changed: take over the new state of the selected annotation, or drop it when it is gone. */
  async sync(pages: PDFPage[]): Promise<void> {
    const a = this.selected;
    if (!a) return;
    const page = pages.find((p) => p.index === a.pageIndex);
    if (!page) return;
    const now = (await page.getAnnotations()).find((x) => x.id === a.id);
    if (this.selected !== a) return;
    if (!now) return this.select(null);
    this.selected = now;
    this.show();
  }

  private target(v: PageView, a: Annotation): TransformTarget {
    const viewer = this.viewer;
    const previews: Partial<Record<Annotation['type'], TransformTarget['preview']>> = { square: 'square', circle: 'circle', line: 'line', freetext: 'frame' };
    return {
      rect: a.rect,
      line: a.line,
      mode: manipulation(a),
      keepRatio: a.type === 'stamp' || a.type === 'ink',
      preview: previews[a.type] ?? 'scale',
      stroke: a.color,
      fill: a.fillColor,
      strokeWidth: a.borderWidth,
      art: (scale) => v.page.renderAnnotation(a.id, { scale }),
      without: (region, scale) => v.page.render({ region, scale, hideAnnotations: [a.id, ...v.hidden] }),
      commit: ({ rect, line }) => this.update(a, a.type === 'line' && line ? { line } : { rect }, { label: `Move ${annotationLabel(a.type).toLowerCase()}` }),
      onClick: (p, clicks) => {
        if (a.type === 'note' || clicks === 2) void viewer.openAnnotation(a).catch((e) => viewer._fail(e));
        else if (!hitsAnnotation(a, p, 5 / viewer.zoom)) this.select(null);
      },
    };
  }

  async at(v: PageView, p: Point): Promise<Annotation | null> {
    const list = await this.list(v);
    const tol = 5 / this.viewer.zoom;
    return [...list].reverse().find((a) => hitsAnnotation(a, p, tol)) ?? null;
  }

  list(v: PageView): Promise<Annotation[]> {
    return (v.annotations ??= v.page.getAnnotations().catch((e) => {
      v.annotations = null;
      throw e;
    }));
  }

  // ---------------------------------------------------------------- keyboard actions

  nudge(dx: number, dy: number): void {
    const a = this.selected;
    if (!a || manipulation(a) === 'none') return;
    const move = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
    const patch: AnnotationPatch = a.line ? { line: { start: move(a.line.start), end: move(a.line.end) } } : { rect: { ...a.rect, ...move(a.rect) } };
    // later key presses build on this position, even while the engine is still busy
    this.selected = { ...a, rect: { ...a.rect, ...move(a.rect) }, line: patch.line ?? a.line };
    void this.update(a, patch, { label: `Move ${annotationLabel(a.type).toLowerCase()}`, merge: `nudge:${a.id}` }).catch((e) => this.viewer._fail(e));
  }

  async copy(a: Annotation): Promise<boolean> {
    const input = annotationToInput(a);
    if (!input || manipulation(a) === 'none') return false;
    if (input.type === 'stamp') input.image = (await this.viewer._page(a.pageIndex).getAnnotationAppearance(a.id)) ?? undefined;
    this.clipboard = { input: { ...input, id: undefined, inReplyTo: undefined }, pageIndex: a.pageIndex, pasted: 0 };
    return true;
  }

  async paste(pageIndex: number): Promise<Annotation | null> {
    const c = this.clipboard;
    if (!c) return null;
    const d = c.pageIndex === pageIndex ? 12 * ++c.pasted : 0;
    const move = <T extends Point>(p: T): T => ({ ...p, x: p.x + d, y: p.y + d });
    const i = { ...c.input } as any;
    for (const k of ['rect', 'point', 'start', 'end']) if (i[k]) i[k] = move(i[k]);
    if (i.vertices) i.vertices = i.vertices.map(move);
    if (i.inkList) i.inkList = i.inkList.map((s: Point[]) => s.map(move));
    const [a] = await this.create(`Paste ${annotationLabel(i.type).toLowerCase()}`, [{ page: this.viewer._page(pageIndex), input: i }]);
    this.select(a);
    return a;
  }

  async duplicate(a: Annotation): Promise<Annotation | null> {
    return (await this.copy(a)) ? this.paste(a.pageIndex) : null;
  }

  // ---------------------------------------------------------------- editors

  /** Edit the text of a text box on the page. */
  async editText(a: Annotation): Promise<void> {
    const { viewer } = this;
    const v = viewer._views[a.pageIndex];
    this.select(null);
    v.hidden.add(a.id);
    await viewer._changed([v.page], false, true);
    const r = await editInline(viewer, v, a.rect, {
      value: a.contents ?? '',
      fontSize: a.fontSize ?? 12,
      color: a.fontColor,
      background: a.color,
      multiline: true,
      fixedWidth: true,
      align: a.textAlign,
    });
    v.hidden.delete(a.id);
    const back = viewer._changed([v.page], false, true);
    if (!r || r.text === (a.contents ?? '')) return back;
    if (!r.text.trim()) return this.remove([a]);
    this.select(await this.update(a, { text: r.text, rect: { ...a.rect, height: Math.max(a.rect.height, r.height) } }, { label: 'Edit text box' }));
  }

  /** Open the comment card of an annotation. */
  async openComment(a: Annotation): Promise<void> {
    const { viewer } = this;
    const v = viewer._views[a.pageIndex];
    const all = await v.page.getAnnotations();
    const thread: Annotation[] = [];
    const queue = [a.id];
    for (let id = queue.shift(); id; id = queue.shift()) {
      const replies = all.filter((r) => r.inReplyTo === id);
      thread.push(...replies);
      queue.push(...replies.map((r) => r.id));
    }
    thread.sort((x, y) => (x.created ?? x.modified ?? '').localeCompare(y.created ?? y.modified ?? ''));
    const r = await openCard(viewer, v, a.rect, a, thread);
    if (r.remove) return this.remove([a]);
    if (r.text !== (a.contents ?? '').trim()) await this.update(a, { contents: r.text }, { label: 'Edit comment' });
    if (r.reply) await this.reply(a, r.reply);
  }

  async reply(to: Annotation, text: string): Promise<Annotation> {
    const input: AnnotationInput = { type: 'note', point: { x: to.rect.x, y: to.rect.y }, contents: text, inReplyTo: to.id, author: this.viewer.options.author };
    return (await this.create('Reply', [{ page: this.viewer._page(to.pageIndex), input }]))[0];
  }
}
