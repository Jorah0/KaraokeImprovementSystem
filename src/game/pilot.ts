/**
 * Pitch Pilot: steer a glider with your voice through gates labelled with notes. Pure game rules,
 * no drawing: `step` advances the game by `dt` seconds given the note you're singing (or null).
 * Heights are MIDI note numbers; x runs 0 (left edge) to 1 (right edge).
 */
export const GLIDER_X = 0.2;
export type Gate = { x: number; midi: number; done: boolean };
export type GameEvent = 'pass' | 'crash' | 'over';
export type Game = {
  low: number;
  high: number;
  y: number;
  gates: Gate[];
  score: number;
  lives: number;
  over: boolean;
  speed: number; // screen widths per second
  gap: number; // half the gate opening, in semitones
  spawnIn: number;
  last: number;
  history: number[]; // every gate note, in order
  rng: () => number;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Small seeded PRNG (mulberry32): same seed, same game. */
function prng(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function newGame(range: { low: number; high: number }, seed = Date.now()): Game {
  let { low, high } = range;
  if (high - low < 8) {
    // A one-note "range" (or none) would make every gate the same: give it at least 8 semitones.
    low = Math.floor((low + high) / 2 - 4);
    high = low + 8;
  }
  const mid = Math.round((low + high) / 2);
  return { low, high, y: mid, gates: [], score: 0, lives: 3, over: false, speed: 0.2, gap: 2, spawnIn: 1, last: mid, history: [], rng: prng(seed) };
}

export function step(g: Game, dt: number, midi: number | null): GameEvent[] {
  if (g.over) return [];
  const events: GameEvent[] = [];

  // The glider glides towards your note; silence lets it sink.
  if (midi !== null && Number.isFinite(midi)) g.y += (clamp(midi, g.low - 2, g.high + 2) - g.y) * Math.min(1, dt * 10);
  else g.y = Math.max(g.low - 2, g.y - 4 * dt);

  // New gates: a step of up to 4 semitones from the last one, so the tune stays singable.
  g.spawnIn -= dt;
  if (g.spawnIn <= 0) {
    const m = clamp(g.last + Math.round((g.rng() * 2 - 1) * 4), g.low + 1, g.high - 1);
    g.last = m;
    g.history.push(m);
    g.gates.push({ x: 1.1, midi: m, done: false });
    g.spawnIn = Math.max(1.3, 2.4 - g.score * 0.04);
  }

  for (const gate of g.gates) {
    const before = gate.x;
    gate.x -= g.speed * dt;
    if (gate.done || before <= GLIDER_X || gate.x > GLIDER_X) continue;
    gate.done = true;
    if (Math.abs(g.y - gate.midi) <= g.gap) {
      g.score++;
      g.speed = Math.min(0.4, 0.2 + g.score * 0.008);
      g.gap = Math.max(1.1, 2 - g.score * 0.03);
      events.push('pass');
    } else {
      g.lives--;
      events.push('crash');
      if (g.lives <= 0) {
        g.over = true;
        events.push('over');
        break;
      }
    }
  }
  g.gates = g.gates.filter((x) => x.x > -0.2);
  return events;
}
