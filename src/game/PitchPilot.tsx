import { useEffect, useRef, useState } from 'react';
import type { Engine } from '../audio/engine';
import { hzToMidi } from '../score';
import type { Range } from '../progress';
import { noteName, store } from '../ui';
import { GLIDER_X, newGame, step, type Game } from './pilot';

const DEFAULT_RANGE = { low: 48, high: 67 }; // C3–G4 until you measure yours

/** Pitch Pilot screen: sing to steer the glider through the note gates. */
export function PitchPilot({ engine, range, onExit }: { engine: Engine; range: Range | null; onExit: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const game = useRef<Game | null>(null);
  const voice = useRef<{ midi: number | null; at: number }>({ midi: null, at: 0 });
  const [hud, setHud] = useState({ score: 0, lives: 3, over: false, playing: false, note: '' });
  const [best, setBest] = useState(() => Number(store.get('kc.pilotBest')) || 0);

  useEffect(
    () =>
      engine.listen((m) => {
        if (m.type === 'pitch') voice.current = { midi: m.hz === null ? null : hzToMidi(m.hz), at: performance.now() };
      }),
    [engine],
  );

  function start() {
    game.current = newGame(range ?? DEFAULT_RANGE);
    setHud({ score: 0, lives: 3, over: false, playing: true, note: '' });
  }

  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext('2d')!;
    let raf = 0;
    let last = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); // a background tab must not teleport the glider
      last = now;
      const g = game.current;
      const v = voice.current;
      const midi = now - v.at < 200 ? v.midi : null; // stale pitch = silence

      if (g && !g.over) {
        const events = step(g, dt, midi);
        if (events.length || Math.round(now / 250) !== Math.round((now - dt * 1000) / 250))
          setHud({ score: g.score, lives: g.lives, over: g.over, playing: true, note: midi === null ? '' : noteName(Math.round(midi)) });
        if (events.includes('over') && g.score > Number(store.get('kc.pilotBest') ?? 0)) {
          store.set('kc.pilotBest', String(g.score));
          setBest(g.score);
        }
      }

      // Draw
      const dpr = devicePixelRatio || 1;
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) [c.width, c.height] = [Math.round(w * dpr), Math.round(h * dpr)];
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const lo = (g?.low ?? DEFAULT_RANGE.low) - 3;
      const hi = (g?.high ?? DEFAULT_RANGE.high) + 3;
      const y = (m: number) => h - ((m - lo) / (hi - lo)) * h;

      if (g) {
        ctx.font = 'bold 14px system-ui';
        for (const gate of g.gates) {
          const x = gate.x * w;
          const top = y(gate.midi + g.gap);
          const bottom = y(gate.midi - g.gap);
          ctx.fillStyle = gate.done ? '#2c3656' : '#7aa2ff';
          ctx.fillRect(x - 10, 0, 20, top);
          ctx.fillRect(x - 10, bottom, 20, h - bottom);
          ctx.fillStyle = '#fbbf24';
          ctx.fillText(noteName(gate.midi), x + 14, (top + bottom) / 2 + 5);
        }
        if (midi !== null) {
          ctx.strokeStyle = '#ffffff22';
          ctx.beginPath();
          ctx.moveTo(0, y(midi));
          ctx.lineTo(w, y(midi));
          ctx.stroke();
        }
        const gx = GLIDER_X * w;
        const gy = y(g.y);
        ctx.fillStyle = g.over ? '#fb923c' : '#4ade80';
        ctx.beginPath();
        ctx.moveTo(gx + 18, gy);
        ctx.lineTo(gx - 12, gy - 10);
        ctx.lineTo(gx - 6, gy);
        ctx.lineTo(gx - 12, gy + 10);
        ctx.closePath();
        ctx.fill();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <main className="sing">
      <h1>Pitch Pilot</h1>
      <p>
        Sing to fly: higher notes lift the glider, lower notes drop it, silence lets it sink. Fly through each gate by
        singing the note written on it. {range ? '' : 'Measure your vocal range on the home screen for gates that fit your voice.'}
      </p>
      <canvas ref={canvas} className="lane" role="img" aria-label="Pitch Pilot: gates with note names scroll towards your glider" />
      <div className="controls">
        <span className="hud">
          Score {hud.score} · Lives {'♥'.repeat(Math.max(0, hud.lives))} · Best {best}
          {hud.note && ` · You: ${hud.note}`}
        </span>
        {(!hud.playing || hud.over) && <button onClick={start}>{hud.over ? 'Play again' : 'Start'}</button>}
        <button className="secondary" onClick={onExit}>
          Back
        </button>
      </div>
      <p role="status">{hud.over && `Game over: you flew through ${hud.score} gates.`}</p>
    </main>
  );
}
