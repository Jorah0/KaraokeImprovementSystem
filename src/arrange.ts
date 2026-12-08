import type { Note } from './songs';

export type Arrangement = { transpose?: number; speed?: number };

/** Returns new notes moved by `transpose` semitones and played at `speed` (0.5 = half speed). */
export function arrange(notes: Note[], { transpose = 0, speed = 1 }: Arrangement): Note[] {
  return notes.map((n) => ({
    ...n,
    t: n.t / speed,
    dur: n.dur / speed,
    midi: Math.min(108, Math.max(21, n.midi + transpose)),
  }));
}
