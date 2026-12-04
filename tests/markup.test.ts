import { describe, expect, it } from 'vitest';
import type { Annotation, Rect } from '../src';
import { planMarkup } from '../src/viewer/markup';

const band = (x: number, width: number, y = 10): Rect => ({ x, y, width, height: 12 });
const hl = (id: string, rects: Rect[], more: Partial<Annotation> = {}): Annotation => ({ id, type: 'highlight', pageIndex: 0, rect: rects[0], rects, color: '#ffff00', opacity: 1, flags: {}, ...more });
const plan = (rects: Rect[], all: Annotation[], color = '#00ff00', more = {}, vertical = false) => {
  const p = planMarkup({ type: 'highlight', rects, color, ...more }, all, vertical);
  return { rects: p.rects, remove: p.remove.map((a) => a.id), update: p.update.map((u) => [u.a.id, u.patch]), kept: p.kept.map((a) => a.id) };
};

describe('planMarkup', () => {
  it('cuts back, splits and removes what is covered', () => {
    const all = [hl('left', [band(0, 60)]), hl('in', [band(70, 20)]), hl('wide', [band(95, 100)]), hl('far', [band(0, 200, 60)])];
    expect(plan([band(50, 70)], all)).toEqual({
      rects: [band(50, 70)],
      remove: ['in'],
      update: [['left', { rects: [band(0, 50)] }], ['wide', { rects: [band(120, 75)] }]],
      kept: [],
    });
    expect(plan([band(50, 20)], [hl('a', [band(0, 100)])]).update).toEqual([['a', { rects: [band(0, 50), band(70, 30)] }]]);
  });

  it('only fills the gaps of highlights that already look the same', () => {
    expect(plan([band(50, 70)], [hl('a', [band(0, 60)])], 'yellow')).toEqual({ rects: [band(60, 60)], remove: [], update: [], kept: ['a'] });
    expect(plan([band(50, 10)], [hl('a', [band(0, 60)])], 'yellow')).toEqual({ rects: [], remove: [], update: [], kept: ['a'] });
    expect(plan([band(50, 10)], [hl('a', [band(0, 100)])], 'yellow', { contents: '' }).rects).toEqual([band(50, 10)]);
    expect(plan([band(0, 60)], [hl('a', [band(0, 60)])], 'yellow').remove).toEqual(['a']);
  });

  it('never deletes comments or annotations it could not restore', () => {
    const reply = { ...hl('r', [], { inReplyTo: 'b' }), type: 'note' as const };
    const all = [hl('a', [band(10, 10)], { contents: 'x' }), hl('b', [band(30, 10)]), reply, hl('#7', [band(50, 10)])];
    const p = plan([band(0, 70)], all);
    expect(p.remove).toEqual([]);
    expect(p.kept).toEqual(['a', 'b', '#7']);
    expect(p.update.map((u) => u[1])).toEqual(Array(3).fill({ color: '#00ff00', opacity: 1 }));
    expect(p.rects).toEqual([band(0, 10), band(20, 10), band(40, 10), band(60, 10)]);
  });

  it('meets the lines above and below without overlapping them', () => {
    expect(plan([band(0, 50, 20)], [hl('above', [band(20, 80, 10)]), hl('below', [band(0, 80, 30)])])).toEqual({ rects: [{ x: 0, y: 22, width: 50, height: 8 }], remove: [], update: [], kept: [] });
  });

  it('follows vertical text, and narrow letters of horizontal text', () => {
    const up = (y: number, height: number): Rect => ({ x: 10, y, width: 12, height });
    expect(plan([up(40, 20)], [hl('a', [up(0, 100)])], '#00ff00', {}, true).update).toEqual([['a', { rects: [up(0, 40), up(60, 40)] }]]);
    expect(plan([band(40, 3)], [hl('a', [band(0, 100)])]).update).toEqual([['a', { rects: [band(0, 40), band(43, 57)] }]]);
  });

  it('leaves locked annotations and other kinds alone', () => {
    expect(plan([band(0, 50)], [hl('a', [band(0, 50)], { flags: { locked: true } }), hl('b', [band(0, 50)], { type: 'underline' })])).toEqual({ rects: [band(0, 50)], remove: [], update: [], kept: [] });
  });
});
