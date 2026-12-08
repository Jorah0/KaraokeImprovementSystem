import type { Note } from './songs';
import { readHistory } from './progress';

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const noteName = (m: number) => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
export const songLength = (notes: Note[]) => Math.max(...notes.map((n) => n.t + n.dur));

/** localStorage that never throws: some privacy modes block it entirely. */
export const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  /** false: blocked or full, so the value is not remembered. */
  set(key: string, value: string): boolean {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },
  remove(key: string) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* blocked: nothing was stored either */
    }
  },
};

export const history = () => readHistory(store.get('kc.history'));


export const signed = (k: number) => (k > 0 ? `+${k}` : String(k));
