import { describe, expect, it } from 'vitest';
import { addResult, rangeFromPitches, suggestTranspose, weakestPhrase } from './progress';
import type { Note } from './songs';

const n = (t: number, midi: number, dur = 0.4): Note => ({ t, dur, midi });

describe('rangeFromPitches', () => {
  it('takes the low and high you held, ignoring a few glitches', () => {
    const siren = Array.from({ length: 200 }, (_, i) => 48 + (i / 199) * 19); // C3 up to G4
    const glitches = [20, 21, 100, 101];
    expect(rangeFromPitches([...siren, ...glitches])).toEqual({ low: 48, high: 67 });
  });

  it('needs enough sung frames', () => {
    expect(rangeFromPitches([60, 61, 62])).toBeNull();
  });
});

describe('suggestTranspose', () => {
  const song = [n(0, 64), n(1, 72), n(2, 76)]; // E4–E5

  it('keeps the key when the song already fits', () => {
    expect(suggestTranspose(song, { low: 60, high: 79 })).toBe(0);
  });

  it('moves the song down into a lower voice, preferring the smallest move', () => {
    expect(suggestTranspose(song, { low: 48, high: 67 })).toBe(-9); // E4–E5 → G3–G4
  });

  it('gets as many notes in range as possible when the song is wider than the voice', () => {
    const wide = [n(0, 60), n(1, 62), n(2, 64), n(3, 79)];
    expect(suggestTranspose(wide, { low: 60, high: 66 })).toBe(0);
  });
});

describe('weakestPhrase', () => {
  // two phrases separated by a 1 s gap
  const notes = [n(0, 60), n(0.5, 62), n(1, 64), n(2.5, 65), n(3, 67), n(3.5, 69)];

  it('returns the phrase with the lowest average hit', () => {
    const hits = [0.9, 1, 0.8, 0.2, 0.4, 0.3];
    expect(weakestPhrase(notes, hits)).toEqual({ from: 3, to: 6 });
  });

  it('splits long runs without gaps into 8-note phrases', () => {
    const run = Array.from({ length: 16 }, (_, i) => n(i * 0.5, 60));
    const hits = run.map((_, i) => (i >= 8 ? 0.1 : 1));
    expect(weakestPhrase(run, hits)).toEqual({ from: 8, to: 16 });
  });

  it('returns null when nothing was scored', () => {
    expect(weakestPhrase([], [])).toBeNull();
  });
});

describe('addResult', () => {
  it('appends a result, newest last, keeping 50 per song', () => {
    let h = {};
    for (let i = 0; i < 55; i++) h = addResult(h, 'song', { at: `2026-12-07T00:00:${String(i).padStart(2, '0')}Z`, score: i, key: 0, speed: 1 });
    const list = (h as Record<string, { score: number }[]>).song;
    expect(list).toHaveLength(50);
    expect(list[49].score).toBe(54);
    expect(list[0].score).toBe(5);
  });

  it('does not mutate the history it was given', () => {
    const h = { song: [] };
    addResult(h, 'song', { at: 'x', score: 1, key: 0, speed: 1 });
    expect(h.song).toEqual([]);
  });
});
