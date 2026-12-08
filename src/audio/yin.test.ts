import { describe, expect, it } from 'vitest';
import { detectPitch } from './yin';

const SR = 24000; // the worklet decimates 48 kHz input by 2 before detecting
const N = 1024;
const cents = (hz: number, ref: number) => 1200 * Math.log2(hz / ref);

function tone(f0: number, harmonics: number[] = [1], amp = 0.3): Float32Array {
  const b = new Float32Array(N);
  for (let i = 0; i < N; i++)
    harmonics.forEach((a, h) => (b[i] += amp * a * Math.sin((2 * Math.PI * f0 * (h + 1) * i) / SR)));
  return b;
}

describe('detectPitch', () => {
  it.each([82.4, 110, 220, 261.6, 440, 659.3, 987.8])('finds a %f Hz sine within 5 cents', (f) => {
    const hz = detectPitch(tone(f), SR);
    expect(hz).not.toBeNull();
    expect(Math.abs(cents(hz!, f))).toBeLessThan(5);
  });

  it('finds the fundamental of a voice-like tone whose 2nd harmonic is louder (no octave error)', () => {
    const hz = detectPitch(tone(196, [0.5, 1, 0.6, 0.3]), SR);
    expect(Math.abs(cents(hz!, 196))).toBeLessThan(5);
  });

  it('returns null for silence', () => {
    expect(detectPitch(new Float32Array(N), SR)).toBeNull();
  });

  it('returns null for white noise', () => {
    let seed = 1;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
    const b = Float32Array.from({ length: N }, () => 0.3 * rnd());
    expect(detectPitch(b, SR)).toBeNull();
  });
});
