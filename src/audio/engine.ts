import workletUrl from './pitch-worklet.ts?worker&url';
import type { Note } from '../songs';

export type AudioMsg = { type: 'pitch'; t: number; hz: number | null; level: number } | { type: 'onset'; t: number };

export type Engine = {
  ctx: AudioContext;
  /** The chosen microphone was not found, so the system default is used instead. */
  fellBack: boolean;
  /** The raw microphone, for recording a take. */
  stream: MediaStream;
  /** Subscribe to pitch frames and onsets; returns an unsubscribe function. */
  listen(fn: (m: AudioMsg) => void): () => void;
  stop(): void;
};

/** Microphones this browser can use. Names show only once the mic was allowed. */
export async function listMics(): Promise<{ id: string; label: string }[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
}

/**
 * Opens the mic (raw: no echo cancel, noise suppression or auto gain, which all bend pitch) and starts the worklet.
 * `micId` picks a microphone; if it is gone (unplugged), the system default is used and `fellBack` says so.
 */
export async function startEngine(micId = ''): Promise<Engine> {
  if (typeof AudioWorkletNode === 'undefined' || !navigator.mediaDevices?.getUserMedia)
    throw new Error('This browser cannot do live audio. Use a current Chrome or Edge.');
  const raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  let fellBack = false;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: micId ? { ...raw, deviceId: { exact: micId } } : raw });
  } catch (e) {
    const name = (e as Error).name;
    if (!micId || (name !== 'OverconstrainedError' && name !== 'NotFoundError')) throw e;
    stream = await navigator.mediaDevices.getUserMedia({ audio: raw });
    fellBack = true;
  }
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
    fellBack,
    stream,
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

const AHEAD = 10; // seconds of notes kept ready; well above the 1 s timers of a hidden window

/**
 * Plays `notes` (in time order) as simple synth tones from AudioContext time `start`. Used for the guide melody and
 * the calibration beeps. Set `out.gain.value` to change the volume; `stop()` ends it.
 * Notes are created a few seconds ahead: every waiting oscillator costs audio time, and a whole song of them took
 * about half a CPU core.
 */
export function playNotes(
  ctx: AudioContext,
  notes: Pick<Note, 't' | 'dur' | 'midi'>[],
  start: number,
  volume = 0.12,
  wave: OscillatorType = 'triangle',
): { out: GainNode; stop(): void } {
  const out = ctx.createGain();
  out.gain.value = volume;
  out.connect(ctx.destination);
  let next = 0;
  const createDue = () => {
    for (; next < notes.length && start + notes[next].t < ctx.currentTime + AHEAD; next++) {
      const n = notes[next];
      const on = start + n.t;
      const off = on + n.dur;
      if (off <= ctx.currentTime) continue; // over already (the PC slept): do not play it late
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
    if (next === notes.length) clearInterval(timer);
  };
  const timer = setInterval(createDue, 1000);
  createDue();
  return {
    out,
    stop() {
      clearInterval(timer);
      out.disconnect();
    },
  };
}
