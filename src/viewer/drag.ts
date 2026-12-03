import type { PDFViewer } from './viewer';

export interface DragHandlers {
  move(e: PointerEvent): void;
  up(e: PointerEvent): void;
  /** Escape, a second finger, or the browser took over. */
  cancel?(): void;
}

/** Follow one pointer until it is released. Escape cancels. Returns a function that cancels from outside. */
export function drag(viewer: PDFViewer, start: PointerEvent, h: DragHandlers): () => void {
  const win = viewer.container.ownerDocument.defaultView!;
  const own = (f: (e: PointerEvent) => void) => (e: PointerEvent) => {
    if (e.pointerId === start.pointerId) f(e);
  };
  const stop = () => {
    win.removeEventListener('pointermove', move);
    win.removeEventListener('pointerup', up);
    win.removeEventListener('pointercancel', cancel);
    win.removeEventListener('keydown', key, true);
    if (viewer._gesture === cancel) viewer._gesture = null;
  };
  const move = own((e) => h.move(e));
  const up = own((e) => {
    stop();
    h.up(e);
  });
  const cancel = () => {
    stop();
    h.cancel?.();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    cancel();
  };
  win.addEventListener('pointermove', move);
  win.addEventListener('pointerup', up);
  win.addEventListener('pointercancel', cancel);
  win.addEventListener('keydown', key, true);
  viewer._gesture = cancel;
  return cancel;
}
