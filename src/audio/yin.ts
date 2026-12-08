let scratch = new Float32Array(0);

/**
 * YIN pitch detector (de Cheveigné & Kawahara, 2002). Returns the fundamental in Hz, or null when the
 * window is silent or not periodic enough to call a pitch. Pure and allocation-light: it runs on the
 * audio thread inside the worklet.
 */
export function detectPitch(
  buf: Float32Array,
  sampleRate: number,
  threshold = 0.15,
  minHz = 70,
  maxHz = 1100,
): number | null {
  let energy = 0;
  for (let i = 0; i < buf.length; i++) energy += buf[i] * buf[i];
  // Silence gate at about -46 dBFS: quiet singing on a low-gain mic still passes; lower lets mains hum through.
  if (Math.sqrt(energy / buf.length) < 0.005) return null;

  const maxTau = Math.min(Math.floor(sampleRate / minHz), buf.length >> 1);
  const minTau = Math.max(2, Math.floor(sampleRate / maxHz));
  const w = buf.length - maxTau;

  // Difference function, then cumulative-mean normalisation, in one pass (reused buffer: no GC on the audio thread).
  if (scratch.length < maxTau + 1) scratch = new Float32Array(maxTau + 1);
  const d = scratch;
  d[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    let s = 0;
    for (let i = 0; i < w; i++) {
      const diff = buf[i] - buf[i + tau];
      s += diff * diff;
    }
    running += s;
    d[tau] = running === 0 ? 1 : (s * tau) / running;
  }

  // First dip under the threshold, walked down to its local minimum.
  let tau = -1;
  for (let t = minTau; t <= maxTau; t++) {
    if (d[t] < threshold) {
      while (t + 1 <= maxTau && d[t + 1] < d[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return null;

  // Parabolic interpolation around the minimum for sub-sample accuracy.
  const a = d[tau - 1];
  const b = d[tau];
  const c = tau + 1 <= maxTau ? d[tau + 1] : b;
  const denom = a - 2 * b + c;
  const refined = denom > 0 ? tau + (a - c) / (2 * denom) : tau;
  return sampleRate / refined;
}
