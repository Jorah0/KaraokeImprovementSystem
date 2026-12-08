import type { Note } from './songs';

/** A detected pitch at song time `t` (seconds, already corrected for latency). */
export type Frame = { t: number; hz: number | null };
export type NoteScore = { hit: number; meanCents: number | null };

export const hzToMidi = (hz: number) => 69 + 12 * Math.log2(hz / 440);

/** Cents from `hz` to the nearest octave of `midi`, in [-600, 600). Positive = sharp. */
export function centsOff(hz: number, midi: number): number {
  const c = (hzToMidi(hz) - midi) * 100;
  return ((((c + 600) % 1200) + 1200) % 1200) - 600;
}

const ATTACK = 0.08; // ignore the first 80 ms of each note: nobody lands it instantly

/**
 * Share of each note's frames sung within `tolerance` cents (any octave), and a duration-weighted
 * total out of 100. Silence during a note counts as a miss.
 */
export function scoreSong(notes: Note[], frames: Frame[], tolerance = 50) {
  // Frames arrive in time order; binary-search each note's window instead of scanning every frame
  // (live scoring runs this every second over long songs).
  const sorted = frames.every((f, i) => i === 0 || frames[i - 1].t <= f.t) ? frames : [...frames].sort((a, b) => a.t - b.t);
  const firstAtOrAfter = (t: number) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid].t < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const perNote: NoteScore[] = notes.map((n) => {
    const inNote = sorted.slice(firstAtOrAfter(n.t + Math.min(ATTACK, n.dur / 4)), firstAtOrAfter(n.t + n.dur));
    if (inNote.length === 0) return { hit: 0, meanCents: null };
    const voiced = inNote.filter((f) => f.hz !== null).map((f) => centsOff(f.hz!, n.midi));
    const hits = voiced.filter((c) => Math.abs(c) <= tolerance).length;
    return {
      hit: hits / inNote.length,
      meanCents: voiced.length ? voiced.reduce((a, b) => a + b, 0) / voiced.length : null,
    };
  });
  const totalDur = notes.reduce((a, n) => a + n.dur, 0);
  const total = Math.round((100 * notes.reduce((a, n, i) => a + perNote[i].hit * n.dur, 0)) / totalDur);
  return { total, perNote };
}
