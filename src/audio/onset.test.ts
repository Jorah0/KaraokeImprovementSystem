import { describe, expect, it } from 'vitest';
import { OnsetDetector } from './onset';

const Q = 128;
const SR = 48000;
const block = (amp: number) => Float32Array.from({ length: Q }, (_, i) => (i % 2 ? amp : -amp));

/** Feed a level per 128-sample block, return the onset times reported. */
function run(levels: number[]): number[] {
  const d = new OnsetDetector();
  const out: number[] = [];
  levels.forEach((amp, k) => {
    const t = d.push(block(amp), (k * Q) / SR);
    if (t !== null) out.push(t);
  });
  return out;
}

const quiet = (n: number) => Array(n).fill(0.001);
const loud = (n: number) => Array(n).fill(0.3);

describe('OnsetDetector', () => {
  it('reports the block where a clap starts', () => {
    expect(run([...quiet(100), ...loud(10), ...quiet(100)])).toEqual([(100 * Q) / SR]);
  });

  it('reports nothing in steady quiet', () => {
    expect(run(quiet(400))).toEqual([]);
  });

  it('does not retrigger while the sound is sustained', () => {
    expect(run([...quiet(50), ...loud(200)])).toHaveLength(1);
  });

  it('keeps hearing claps when room noise (~0.008 rms) starts after the first clap', () => {
    const fan = (n: number) => Array(n).fill(0.008);
    const levels = [...quiet(200), ...loud(5), ...fan(400), ...loud(5), ...fan(400), ...loud(5), ...fan(10)];
    expect(run(levels)).toHaveLength(3);
  });

  it('reports a second clap after it goes quiet again', () => {
    const levels = [...quiet(100), ...loud(5), ...quiet(200), ...loud(5), ...quiet(10)];
    expect(run(levels)).toEqual([(100 * Q) / SR, (305 * Q) / SR]);
  });
});
