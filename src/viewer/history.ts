export interface HistoryEntry {
  label: string;
  undo(): Promise<void>;
  redo(): Promise<void>;
  /** Memory held by the entry. */
  bytes?: number;
  /** Joins the previous entry when both carry the same key and follow each other closely. */
  merge?: string;
}

export interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
  /** What undo / redo would act on, e.g. `'Highlight'`. */
  undoLabel: string | null;
  redoLabel: string | null;
}

/** Undo / redo stack. All work goes through one queue, so edits and undos never interleave. */
export class History {
  private past: HistoryEntry[] = [];
  private future: HistoryEntry[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private last = 0;

  constructor(
    private readonly onChange: () => void,
    private readonly maxEntries = 200,
    private readonly maxBytes = 256 * 1024 * 1024,
  ) {}

  get state(): HistoryState {
    const u = this.past[this.past.length - 1];
    const r = this.future[this.future.length - 1];
    return { canUndo: !!u, canRedo: !!r, undoLabel: u?.label ?? null, redoLabel: r?.label ?? null };
  }

  /** Run a task after all earlier ones. A failing task does not block later ones. */
  run<T>(task: () => Promise<T>): Promise<T> {
    const p = this.queue.then(task);
    this.queue = p.catch(() => undefined);
    return p;
  }

  push(entry: HistoryEntry): void {
    const prev = this.past[this.past.length - 1];
    const now = Date.now();
    if (entry.merge && prev?.merge === entry.merge && now - this.last < 2500) {
      this.past[this.past.length - 1] = {
        ...prev,
        redo: async () => {
          await prev.redo();
          await entry.redo();
        },
      };
    } else this.past.push(entry);
    this.last = now;
    this.future = [];
    let bytes = this.past.reduce((s, e) => s + (e.bytes ?? 0), 0);
    while (this.past.length > 1 && (this.past.length > this.maxEntries || bytes > this.maxBytes)) bytes -= this.past.shift()!.bytes ?? 0;
    this.onChange();
  }

  clear(): void {
    this.past = [];
    this.future = [];
    this.onChange();
  }

  undo(): Promise<boolean> {
    return this.step('undo');
  }

  redo(): Promise<boolean> {
    return this.step('redo');
  }

  private step(dir: 'undo' | 'redo'): Promise<boolean> {
    return this.run(async () => {
      // `clear()` and `push()` replace the arrays: look them up when the task actually runs
      const src = dir === 'undo' ? this.past : this.future;
      const dst = dir === 'undo' ? this.future : this.past;
      const entry = src[src.length - 1];
      if (!entry) return false;
      await entry[dir]();
      src.pop();
      dst.push(entry);
      this.onChange();
      return true;
    });
  }
}
