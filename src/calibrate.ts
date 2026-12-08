/**
 * Delay between when a beep is scheduled and when your clap reaches the app, in seconds: output +
 * input latency (+ your own timing). Each beep is matched with the first onset in [-50 ms, +600 ms];
 * the median ignores a stray late clap. Null when fewer than half the beeps got a clap.
 */
export function estimateLatency(beeps: number[], onsets: number[]): number | null {
  const lags: number[] = [];
  for (const b of beeps) {
    const o = onsets.find((x) => x >= b - 0.05 && x <= b + 0.6);
    if (o !== undefined) lags.push(o - b);
  }
  if (lags.length < Math.ceil(beeps.length / 2)) return null;
  lags.sort((a, b) => a - b);
  const m = lags.length >> 1;
  return lags.length % 2 ? lags[m] : (lags[m - 1] + lags[m]) / 2;
}
