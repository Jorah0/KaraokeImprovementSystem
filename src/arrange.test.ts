import { describe, expect, it } from 'vitest';
import { arrange } from './arrange';
import type { Note } from './songs';

const notes: Note[] = [
  { t: 2, dur: 0.5, midi: 60, lyric: 'a' },
  { t: 3, dur: 1, midi: 64 },
];

describe('arrange', () => {
  it('leaves notes alone by default', () => {
    expect(arrange(notes, {})).toEqual(notes);
  });

  it('transposes by semitones', () => {
    expect(arrange(notes, { transpose: -3 }).map((n) => n.midi)).toEqual([57, 61]);
  });

  it('slows down by stretching times and durations', () => {
    expect(arrange(notes, { speed: 0.5 })).toEqual([
      { t: 4, dur: 1, midi: 60, lyric: 'a' },
      { t: 6, dur: 2, midi: 64 },
    ]);
  });

  it('keeps notes in the MIDI range', () => {
    expect(arrange([{ t: 0, dur: 1, midi: 106 }], { transpose: 12 })[0].midi).toBe(108);
  });

  it('does not change the input', () => {
    arrange(notes, { transpose: 5, speed: 0.75 });
    expect(notes[0]).toEqual({ t: 2, dur: 0.5, midi: 60, lyric: 'a' });
  });
});
