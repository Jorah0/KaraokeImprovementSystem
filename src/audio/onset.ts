/**
 * Detects the start of a clap or a sung "ta" from 128-sample blocks, for delay calibration.
 * The threshold follows the room's noise floor, so it works without a gain setting.
 */
export class OnsetDetector {
  private floor = 0.002;
  private armed = true;
  private last = -Infinity;

  constructor(
    private minThreshold = 0.02,
    private refractory = 0.2, // seconds before another onset can fire
  ) {}

  /** Returns `t` (the block's start time) when a new onset begins in this block, else null. */
  push(block: Float32Array, t: number): number | null {
    let s = 0;
    for (let i = 0; i < block.length; i++) s += block[i] * block[i];
    const rms = Math.sqrt(s / block.length);
    const threshold = Math.max(this.minThreshold, this.floor * 8);
    // Learn the noise floor from every block below the threshold, also between a clap and re-arming,
    // so noise that starts after a clap still lets the detector re-arm.
    if (rms < threshold) this.floor += 0.01 * (rms - this.floor);

    if (!this.armed) {
      if (rms < threshold * 0.3) this.armed = true;
      return null;
    }
    if (rms >= threshold && t - this.last >= this.refractory) {
      this.armed = false;
      this.last = t;
      return t;
    }
    return null;
  }
}
