import { describe, expect, it } from 'vitest';
import { hitsAnnotation, smoothStroke, wordDiff } from '../src/viewer/geometry';
import { History } from '../src/viewer/history';
import type { Annotation } from '../src';

const apply = (from: string, to: string) => {
  const d = wordDiff(from, to);
  if (!d) return from;
  const a = [...from];
  a.splice(d.start, d.length, d.text);
  return a.join('');
};

describe('wordDiff', () => {
  it('finds whole-word edits', () => {
    expect(wordDiff('a b c', 'a b c')).toBeNull();
    expect(wordDiff('the quick fox', 'the quack fox')).toEqual({ start: 4, length: 5, text: 'quack' });
    expect(wordDiff('one two', 'one two three')).toEqual({ start: 4, length: 3, text: 'two three' });
    expect(wordDiff('one two', 'zero one two')).toEqual({ start: 0, length: 3, text: 'zero one' });
  });
  it('always reproduces the target and never yields an empty range', () => {
    const words = ['', 'a', 'a a', 'alpha beta', 'alpha  beta', 'beta', '日本 語', 'x alpha beta y', '😀 alpha'];
    for (const f of words)
      for (const t of words) {
        expect(apply(f, t)).toBe(t);
        if (f && f !== t) expect(wordDiff(f, t)!.length).toBeGreaterThan(0);
      }
  });
});

describe('hit testing', () => {
  const base: Annotation = { id: 'x', type: 'square', pageIndex: 0, rect: { x: 10, y: 10, width: 100, height: 60 }, opacity: 1, flags: {}, borderWidth: 2 };
  it('hits frames on their border only', () => {
    expect(hitsAnnotation(base, { x: 10, y: 30 }, 3)).toBe(true);
    expect(hitsAnnotation(base, { x: 60, y: 40 }, 3)).toBe(false);
    expect(hitsAnnotation({ ...base, fillColor: '#fff' }, { x: 60, y: 40 }, 3)).toBe(true);
    expect(hitsAnnotation({ ...base, type: 'circle' }, { x: 60, y: 10 }, 3)).toBe(true);
    expect(hitsAnnotation({ ...base, type: 'circle' }, { x: 12, y: 12 }, 3)).toBe(false);
  });
  it('hits strokes near their path', () => {
    const ink: Annotation = { ...base, type: 'ink', inkList: [[{ x: 10, y: 10 }, { x: 110, y: 70 }]] };
    expect(hitsAnnotation(ink, { x: 60, y: 41 }, 3)).toBe(true);
    expect(hitsAnnotation(ink, { x: 100, y: 20 }, 3)).toBe(false);
    expect(hitsAnnotation({ ...ink, inReplyTo: 'y' }, { x: 60, y: 41 }, 3)).toBe(false);
  });
  it('smooths strokes between their end points', () => {
    const pts = [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }];
    const s = smoothStroke(pts, 1);
    expect(s[0]).toEqual(pts[0]);
    expect(s.at(-1)).toEqual(pts[2]);
    expect(s.length).toBeGreaterThan(15);
  });
});

describe('History', () => {
  it('runs undo and redo in order and drops the redo branch on new edits', async () => {
    const log: string[] = [];
    const h = new History(() => undefined);
    const entry = (label: string) => ({ label, undo: async () => void log.push(`-${label}`), redo: async () => void log.push(`+${label}`) });
    h.push(entry('a'));
    h.push(entry('b'));
    expect(h.state).toMatchObject({ canUndo: true, undoLabel: 'b', canRedo: false });
    await Promise.all([h.undo(), h.undo(), h.undo()]);
    expect(log).toEqual(['-b', '-a']);
    expect(h.state).toMatchObject({ canUndo: false, redoLabel: 'a' });
    await h.redo();
    h.push(entry('c'));
    expect(await h.redo()).toBe(false);
    expect(h.state.undoLabel).toBe('c');
  });
  it('limits memory but keeps the latest entry, and keeps a failed step', async () => {
    const h = new History(() => undefined, 10, 100);
    const nop = async () => undefined;
    h.push({ label: 'a', undo: nop, redo: nop, bytes: 80 });
    h.push({ label: 'b', undo: async () => Promise.reject(new Error('x')), redo: nop, bytes: 500 });
    await expect(h.undo()).rejects.toThrow('x');
    expect(h.state.undoLabel).toBe('b');
  });
});
