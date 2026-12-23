import { useEffect, useRef } from 'react';
import type { Note } from './songs';
import { centsOff, hzToMidi, type Frame } from './score';

const BEHIND = 3; // seconds of past shown left of the playhead
const AHEAD = 5;

/** Scrolling piano-roll: target notes as bars, your pitch as dots (green within 50 cents). */
export function Lane({ notes, frames, playhead, tolerance = 50 }: { notes: Note[]; frames: Frame[]; playhead: () => number; tolerance?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const g = canvas.getContext('2d')!;
    const lo = Math.min(...notes.map((n) => n.midi)) - 3;
    const hi = Math.max(...notes.map((n) => n.midi)) + 3;
    let raf = 0;
    let drawn = ''; // what the canvas shows now: before Start and on the results nothing moves, so nothing is repainted
    const forget = () => void (drawn = '');
    canvas.addEventListener('contextrestored', forget); // the graphics driver dropped the picture

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const dpr = devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const now = playhead();
      const key = `${w} ${h} ${dpr} ${now} ${frames.length}`;
      if (key === drawn) return;
      drawn = key;
      // Rounded: at 125%/150% display scaling w*dpr is fractional and would never equal canvas.width.
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr))
        [canvas.width, canvas.height] = [Math.round(w * dpr), Math.round(h * dpr)];
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const x = (t: number) => ((t - now + BEHIND) / (BEHIND + AHEAD)) * w;
      const y = (m: number) => h - ((m - lo) / (hi - lo)) * h;
      const row = h / (hi - lo);

      g.clearRect(0, 0, w, h);
      g.font = '13px system-ui';
      for (const n of notes) {
        if (n.t > now + AHEAD || n.t + n.dur < now - BEHIND) continue;
        const active = now >= n.t && now < n.t + n.dur;
        g.fillStyle = active ? '#7aa2ff' : '#3b4a78';
        g.fillRect(x(n.t), y(n.midi) - row * 0.4, x(n.t + n.dur) - x(n.t), row * 0.8);
        if (n.lyric) {
          g.fillStyle = '#c9d1e8';
          g.fillText(n.lyric, x(n.t), y(n.midi) + row * 0.4 + 14);
        }
      }

      let ni = 0;
      for (const f of frames) {
        if (f.hz === null || f.t < now - BEHIND) continue;
        while (ni < notes.length - 1 && notes[ni + 1].t <= f.t) ni++;
        const target = notes[ni].midi;
        const c = centsOff(f.hz, target);
        // Draw in the target's octave, so singing an octave down still lines up.
        const m = target + c / 100;
        g.fillStyle = Math.abs(c) <= tolerance ? '#4ade80' : '#fb923c';
        g.beginPath();
        g.arc(x(f.t), y(Number.isFinite(m) ? m : hzToMidi(f.hz)), 3, 0, Math.PI * 2);
        g.fill();
      }

      g.fillStyle = '#ffffff88';
      g.fillRect(x(now), 0, 2, h);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      canvas.removeEventListener('contextrestored', forget);
    };
  }, [notes, frames, playhead, tolerance]);

  return (
    <canvas
      ref={ref}
      className="lane"
      role="img"
      aria-label="Scrolling note lane: target notes as bars, your sung pitch as dots"
    />
  );
}
