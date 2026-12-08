/**
 * Runs on the audio rendering thread, off the UI thread. Takes mic input, averages it down to about
 * 24 kHz (voice needs < 12 kHz), runs YIN on a sliding window and posts pitch frames and clap onsets,
 * each stamped in AudioContext time.
 */
import { detectPitch } from './yin';
import { OnsetDetector } from './onset';

declare const sampleRate: number;
declare const currentTime: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const WINDOW = 1024; // decimated samples: ~43 ms at ~24 kHz, enough for 70 Hz
const HOP = 512; // ~47 pitch frames per second
const FACTOR = Math.max(1, Math.round(sampleRate / 24000)); // 2 at 44.1/48 kHz, 4 at 96 kHz

class PitchProcessor extends AudioWorkletProcessor {
  private buf = new Float32Array(WINDOW);
  private filled = 0;
  private acc = 0; // running sum of the current decimation group
  private count = 0;
  private onsets = new OnsetDetector();

  process(inputs: Float32Array[][]): boolean {
    const ch = inputs[0]?.[0];
    if (!ch) return true;

    const onset = this.onsets.push(ch, currentTime);
    if (onset !== null) this.port.postMessage({ type: 'onset', t: onset });

    const rate = sampleRate / FACTOR;
    for (let i = 0; i < ch.length; i++) {
      this.acc += ch[i];
      if (++this.count < FACTOR) continue;
      this.buf[this.filled++] = this.acc / FACTOR; // boxcar average = crude low-pass
      this.acc = 0;
      this.count = 0;
      if (this.filled === WINDOW) {
        const hz = detectPitch(this.buf, rate);
        const t = currentTime + i / sampleRate - WINDOW / 2 / rate; // centre of the window
        let sum = 0;
        for (let k = 0; k < WINDOW; k++) sum += this.buf[k] * this.buf[k];
        this.port.postMessage({ type: 'pitch', t, hz, level: Math.sqrt(sum / WINDOW) }); // level: RMS, for the mic meter
        this.buf.copyWithin(0, HOP);
        this.filled = WINDOW - HOP;
      }
    }
    return true;
  }
}

registerProcessor('pitch-processor', PitchProcessor);
