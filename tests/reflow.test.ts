import { describe, expect, it } from 'vitest';
import { reflowLine } from '../src/core/reflow';

// three words of 40 with gaps of 10: [0,40] [50,90] [100,140]
const line = (newWidth: number) => [
  { start: 0, width: 40, newWidth },
  { start: 50, width: 40, newWidth: 40 },
  { start: 100, width: 40, newWidth: 40 },
];
const end = (r: { starts: number[]; scale: number }) => r.starts[2] + 40 * r.scale;

describe('reflowLine', () => {
  it('absorbs small changes in the word spaces', () => {
    const r = reflowLine(line(43), 0);
    expect(r).toEqual({ starts: [0, 51.5, 100], scale: 1 });
  });
  it('closes up after much shorter text', () => {
    expect(reflowLine(line(10), 0).starts).toEqual([0, 20, 70]);
  });
  it('grows into free space before tightening', () => {
    expect(reflowLine(line(60), 50).starts).toEqual([0, 70, 120]);
  });
  it('tightens, then condenses, but never passes the limit', () => {
    const tight = reflowLine(line(60), 17);
    expect(tight.scale).toBe(1);
    expect(end(tight)).toBeCloseTo(157);
    const squeezed = reflowLine(line(100), 10);
    expect(squeezed.scale).toBeLessThan(1);
    expect(end(squeezed)).toBeCloseTo(150);
  });
  it('removes the space after deleted text', () => {
    expect(reflowLine(line(0), 0).starts).toEqual([0, 0, 50]);
  });
});
