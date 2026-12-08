import { describe, expect, it } from 'vitest';
import { GLIDER_X, newGame, step, type Game } from './pilot';

const range = { low: 48, high: 67 };
/** Advance in 1/60 s steps, singing `midi(game)` each frame. */
function run(g: Game, seconds: number, midi: (g: Game) => number | null) {
  const events: string[] = [];
  for (let i = 0; i < seconds * 60; i++) events.push(...step(g, 1 / 60, midi(g)));
  return events;
}
const nextGate = (g: Game) => g.gates.find((x) => !x.done && x.x >= GLIDER_X - 0.01);

describe('Pitch Pilot', () => {
  it('the glider rises to the note you sing', () => {
    const g = newGame(range, 1);
    run(g, 1, () => 60);
    expect(g.y).toBeCloseTo(60, 0);
  });

  it('the glider sinks while you are silent, but not off the bottom', () => {
    const g = newGame(range, 1);
    g.y = 60;
    run(g, 0.5, () => null);
    expect(g.y).toBeLessThan(60);
    run(g, 20, () => null);
    expect(g.y).toBeGreaterThanOrEqual(range.low - 2);
  });

  it('singing each gate’s note scores every gate', () => {
    const g = newGame(range, 7);
    const events = run(g, 20, (game) => nextGate(game)?.midi ?? 57);
    expect(events.filter((e) => e === 'pass').length).toBeGreaterThan(5);
    expect(events).not.toContain('crash');
    expect(g.score).toBe(events.filter((e) => e === 'pass').length);
    expect(g.lives).toBe(3);
  });

  it('missing gates costs lives and ends the game at zero', () => {
    const g = newGame(range, 7);
    const events = run(g, 60, (game) => (nextGate(game)?.midi ?? 57) + 6);
    expect(events.filter((e) => e === 'crash').length).toBe(3);
    expect(events).toContain('over');
    expect(g.over).toBe(true);
    expect(g.lives).toBe(0);
  });

  it('gate notes stay inside your range and step by at most 4 semitones', () => {
    const g = newGame(range, 3);
    run(g, 60, (game) => nextGate(game)?.midi ?? 57);
    const notes = g.history;
    expect(notes.length).toBeGreaterThan(10);
    for (const m of notes) {
      expect(m).toBeGreaterThanOrEqual(range.low + 1);
      expect(m).toBeLessThanOrEqual(range.high - 1);
    }
    for (let i = 1; i < notes.length; i++) expect(Math.abs(notes[i] - notes[i - 1])).toBeLessThanOrEqual(4);
  });

  it('widens a very narrow range so the game stays playable', () => {
    const g = newGame({ low: 57, high: 57 }, 1);
    expect(g.high - g.low).toBeGreaterThanOrEqual(8);
  });

  it('is the same game for the same seed', () => {
    const a = newGame(range, 42);
    const b = newGame(range, 42);
    run(a, 10, () => 55);
    run(b, 10, () => 55);
    expect(a.history).toEqual(b.history);
  });

  it('gets faster as you score', () => {
    const g = newGame(range, 7);
    const start = g.speed;
    run(g, 40, (game) => nextGate(game)?.midi ?? 57);
    expect(g.speed).toBeGreaterThan(start);
  });
});
