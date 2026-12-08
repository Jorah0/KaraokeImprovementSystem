import { describe, expect, it } from 'vitest';
import { centsOff, hzToMidi, scoreSong, type Frame } from './score';
import type { Note } from './songs';

const midiToHz = (m: number) => 440 * 2 ** ((m - 69) / 12);
const notes: Note[] = [
  { t: 0, dur: 1, midi: 60 },
  { t: 1, dur: 1, midi: 67 },
];
/** One pitch frame every 20 ms across the song, sung at `pitch(t)`. */
const sing = (pitch: (t: number) => number | null): Frame[] =>
  Array.from({ length: 100 }, (_, i) => ({ t: i * 0.02, hz: pitch(i * 0.02) }));
const exact = (t: number) => midiToHz(t < 1 ? 60 : 67);

describe('pitch maths', () => {
  it('converts A4 to MIDI 69', () => expect(hzToMidi(440)).toBeCloseTo(69, 6));
  it('folds octaves', () => expect(centsOff(midiToHz(48), 60)).toBeCloseTo(0, 6));
  it('signs sharp as positive', () => expect(centsOff(midiToHz(60.3), 60)).toBeCloseTo(30, 4));
});

describe('scoreSong', () => {
  it('gives 100 for singing every note exactly', () => {
    expect(scoreSong(notes, sing(exact)).total).toBe(100);
  });

  it('gives 100 an octave down (any octave counts)', () => {
    expect(scoreSong(notes, sing((t) => exact(t) / 2)).total).toBe(100);
  });

  it('gives 0 a semitone sharp', () => {
    expect(scoreSong(notes, sing((t) => exact(t) * 2 ** (1 / 12))).total).toBe(0);
  });

  it('gives 0 for silence', () => {
    expect(scoreSong(notes, sing(() => null)).total).toBe(0);
  });

  it('scores each note on its own', () => {
    const r = scoreSong(notes, sing((t) => (t < 1 ? exact(t) : null)));
    expect(r.perNote.map((n) => n.hit)).toEqual([1, 0]);
    expect(r.total).toBe(50);
  });

  it('scores a 5000-note song against 30k frames quickly', () => {
    const long: Note[] = Array.from({ length: 5000 }, (_, i) => ({ t: i * 0.3, dur: 0.25, midi: 60 }));
    const f: Frame[] = Array.from({ length: 30_000 }, (_, i) => ({ t: i * 0.05, hz: midiToHz(60) }));
    const t0 = performance.now();
    expect(scoreSong(long, f).total).toBe(100);
    expect(performance.now() - t0).toBeLessThan(200);
  });

  it('copes with frames out of time order', () => {
    expect(scoreSong(notes, sing(exact).reverse()).total).toBe(100);
  });

  it('reports the average cents off for voiced frames', () => {
    const r = scoreSong(notes, sing((t) => exact(t) * 2 ** (20 / 1200)));
    expect(r.perNote[0].meanCents).toBeCloseTo(20, 1);
  });
});
