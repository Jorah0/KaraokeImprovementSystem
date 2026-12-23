import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playNotes } from './engine';

/** Just enough AudioContext to see which notes were created, and when. */
function fakeContext() {
  const started: number[] = [];
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {} });
  const node = () => ({ gain: param(), frequency: param(), connect: (n: unknown) => n, disconnect: vi.fn(), start: (t: number) => started.push(t), stop() {} });
  const ctx = { currentTime: 0, destination: {}, createGain: node, createOscillator: node };
  const pass = (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      ctx.currentTime += 1;
      vi.advanceTimersByTime(1000);
    }
  };
  return { ctx: ctx as unknown as AudioContext, started, pass };
}

describe('playNotes', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const notes = Array.from({ length: 100 }, (_, i) => ({ t: i, dur: 0.5, midi: 60 }));

  it('creates only the next few seconds of notes up front, then each note once and before it is due', () => {
    const { ctx, started, pass } = fakeContext();
    playNotes(ctx, notes, 1);
    expect(started.length).toBeLessThan(15);
    for (let s = 0; s < 105; s++) {
      expect(started.length).toBeGreaterThanOrEqual(Math.min(100, s + 2)); // the notes of the next second or two are ready
      pass(1);
    }
    expect(started).toEqual(notes.map((n) => n.t + 1));
    expect(vi.getTimerCount()).toBe(0); // all created: nothing keeps running
  });

  it('creates nothing more once stopped', () => {
    const { ctx, started, pass } = fakeContext();
    const guide = playNotes(ctx, notes, 0);
    const before = started.length;
    guide.stop();
    pass(60);
    expect(started.length).toBe(before);
    expect(vi.getTimerCount()).toBe(0);
    expect(guide.out.disconnect).toHaveBeenCalled();
  });

  it('skips notes that were over before it got to them (a page that was asleep), instead of playing them all at once', () => {
    const { ctx, started } = fakeContext();
    playNotes(ctx, notes, 0);
    const before = started.length;
    (ctx as { currentTime: number }).currentTime = 60;
    vi.advanceTimersByTime(1000);
    expect(started[before]).toBe(60);
  });
});
