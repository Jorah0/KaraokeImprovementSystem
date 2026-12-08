import { describe, expect, it } from 'vitest';
import { estimateLatency } from './calibrate';

const beeps = [1, 1.75, 2.5, 3.25, 4, 4.75, 5.5, 6.25];

describe('estimateLatency', () => {
  it('returns the median delay between each beep and the clap after it', () => {
    const onsets = beeps.map((b, i) => b + 0.12 + (i % 2 ? 0.01 : -0.01));
    expect(estimateLatency(beeps, onsets)).toBeCloseTo(0.12, 2);
  });

  it('ignores stray noises and an outlier', () => {
    const onsets = [0.4, ...beeps.map((b) => b + 0.1), 3.0];
    onsets[3] += 0.3; // one late clap
    expect(estimateLatency(beeps, onsets.sort((a, b) => a - b))).toBeCloseTo(0.1, 2);
  });

  it('accepts a clap slightly ahead of the beep', () => {
    expect(estimateLatency(beeps, beeps.map((b) => b - 0.02))).toBeCloseTo(-0.02, 3);
  });

  it('gives up when fewer than half the beeps got a clap', () => {
    expect(estimateLatency(beeps, [beeps[0] + 0.1, beeps[1] + 0.1, beeps[2] + 0.1])).toBeNull();
  });
});
