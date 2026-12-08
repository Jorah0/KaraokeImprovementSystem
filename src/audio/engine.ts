import workletUrl from './pitch-worklet.ts?worker&url';
import type { Note } from '../songs';

export type AudioMsg = { type: 'pitch'; t: number; hz: number | null } | { type: 'onset'; t: number };

export type Engine = {
  ctx: AudioContext;
  /** Subscribe to pitch frames and onsets; returns an unsubscribe function. */
  listen(fn: (m: AudioMsg) => void): () => void;
  stop(): void;
};

/** Opens the mic (raw: no echo cancel, noise suppression or auto gain, which all bend pitch) and starts the worklet. */
export async function startEngine(): Promise<Engine> {
  if (typeof AudioWorkletNode === 'undefined' || !navigator.mediaDevices?.getUserMedia)
    throw new Error('This browser cannot do live audio. Use a current Chrome or Edge.');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  let node: AudioWorkletNode;
  try {
    await ctx.audioWorklet.addModule(workletUrl);
    // No outputs: the browser still runs it every render quantum, and it adds nothing to the mix.
    node = new AudioWorkletNode(ctx, 'pitch-processor', { numberOfInputs: 1, numberOfOutputs: 0 });
    ctx.createMediaStreamSource(stream).connect(node);
    if (ctx.state === 'suspended') await ctx.resume(); // else beeps never play and the clock stands still
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
    throw e;
  }
  const listeners = new Set<(m: AudioMsg) => void>();
  node.port.onmessage = (e: MessageEvent<AudioMsg>) => listeners.forEach((fn) => fn(e.data));
  return {
    ctx,
    listen(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    stop() {
      node.port.onmessage = null;
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}

export const midiToHz = (m: number) => 440 * 2 ** ((m - 69) / 12);

/**
 * Schedules `notes` as simple synth tones from AudioContext time `start`. Used for the guide melody and
 * the calibration beeps. Returns the output gain: set `.gain.value` to change volume, `disconnect()` to silence.
 */
export function playNotes(
  ctx: AudioContext,
  notes: Pick<Note, 't' | 'dur' | 'midi'>[],
  start: number,
  volume = 0.12,
  wave: OscillatorType = 'triangle',
): GainNode {
  const out = ctx.createGain();
  out.gain.value = volume;
  out.connect(ctx.destination);
  for (const n of notes) {
    const on = start + n.t;
    const off = on + n.dur;
    const osc = ctx.createOscillator();
    osc.type = wave;
    osc.frequency.value = midiToHz(n.midi);
    const env = ctx.createGain(); // short fades so notes don't click
    env.gain.setValueAtTime(0, on);
    env.gain.linearRampToValueAtTime(1, on + 0.005);
    env.gain.setValueAtTime(1, Math.max(on + 0.005, off - 0.02));
    env.gain.linearRampToValueAtTime(0, off);
    osc.connect(env).connect(out);
    osc.start(on);
    osc.stop(off);
  }
  return out;
}
