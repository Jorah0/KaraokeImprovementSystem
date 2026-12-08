import type { Note } from './songs';

export type Range = { low: number; high: number };
export type Result = { at: string; score: number; key: number; speed: number };
export type History = Record<string, Result[]>;

/**
 * Your range from a siren (lowest to highest note), as rounded MIDI numbers. The extreme 2.5% at each
 * end is dropped so a crack or a stray detection doesn't widen it. Null with fewer than 20 sung frames.
 */
export function rangeFromPitches(midis: number[]): Range | null {
  if (midis.length < 20) return null;
  const s = [...midis].sort((a, b) => a - b);
  const at = (p: number) => s[Math.round(p * (s.length - 1))];
  return { low: Math.round(at(0.025)), high: Math.round(at(0.975)) };
}

/** Key change (-12..12 semitones) that puts the most notes inside your range; the smallest change wins ties. */
export function suggestTranspose(notes: Note[], range: Range): number {
  let best = 0;
  let bestOut = Infinity;
  for (const t of Array.from({ length: 25 }, (_, i) => i - 12).sort((a, b) => Math.abs(a) - Math.abs(b) || a - b)) {
    const out = notes.filter((n) => n.midi + t < range.low || n.midi + t > range.high).length;
    if (out < bestOut) [best, bestOut] = [t, out];
  }
  return best;
}

/**
 * The phrase with the lowest average hit rate, as note indexes [from, to). Phrases break at a gap of
 * more than 0.6 s or after 8 notes. Only the first `hits.length` notes count (a stopped-early take).
 */
export function weakestPhrase(notes: Note[], hits: number[]): { from: number; to: number } | null {
  const count = Math.min(notes.length, hits.length);
  let worst: { from: number; to: number } | null = null;
  let worstMean = Infinity;
  let from = 0;
  for (let i = 1; i <= count; i++) {
    const gap = i < count ? notes[i].t - (notes[i - 1].t + notes[i - 1].dur) : Infinity;
    if (gap > 0.6 || i - from >= 8) {
      const mean = hits.slice(from, i).reduce((a, b) => a + b, 0) / (i - from);
      if (mean < worstMean) [worst, worstMean] = [{ from, to: i }, mean];
      from = i;
    }
  }
  return worst;
}

/** New history with `result` added for `songId` (newest last, 50 kept per song). */
export function addResult(history: History, songId: string, result: Result): History {
  return { ...history, [songId]: [...(history[songId] ?? []), result].slice(-50) };
}

/** History from stored JSON; anything malformed reads as no history. */
export function readHistory(raw: string | null): History {
  try {
    const h = JSON.parse(raw ?? '{}');
    if (typeof h !== 'object' || h === null || Array.isArray(h)) return {};
    const out: History = {};
    for (const [id, list] of Object.entries(h))
      if (Array.isArray(list))
        out[id] = list.filter((r): r is Result => typeof r?.score === 'number' && typeof r?.at === 'string');
    return out;
  } catch {
    return {};
  }
}
