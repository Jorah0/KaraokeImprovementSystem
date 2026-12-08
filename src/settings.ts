/** Preferences from the Settings page. Stored as one JSON value; a bad or missing field falls back to its default. */
export type Strictness = 'easy' | 'normal' | 'strict';
export type Prefs = {
  /** Which microphone ('' = the system default). */
  micId: string;
  strictness: Strictness;
  /** Guide melody volume, 0–100. */
  guideVolume: number;
  /** The delay was measured or set by hand at least once. */
  calibrated: boolean;
};

/** Cents off the note that still count as on it. */
export const TOLERANCE: Record<Strictness, number> = { easy: 100, normal: 50, strict: 25 };
export const DEFAULT_PREFS: Prefs = { micId: '', strictness: 'normal', guideVolume: 40, calibrated: false };

export function parsePrefs(raw: string | null): Prefs {
  let v: unknown;
  try {
    v = JSON.parse(raw ?? '{}');
  } catch {
    return { ...DEFAULT_PREFS };
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return { ...DEFAULT_PREFS };
  const o = v as Record<string, unknown>;
  return {
    micId: typeof o.micId === 'string' && o.micId.length <= 200 ? o.micId : DEFAULT_PREFS.micId,
    strictness: o.strictness === 'easy' || o.strictness === 'normal' || o.strictness === 'strict' ? o.strictness : DEFAULT_PREFS.strictness,
    guideVolume:
      typeof o.guideVolume === 'number' && Number.isFinite(o.guideVolume) && o.guideVolume >= 0 && o.guideVolume <= 100
        ? Math.round(o.guideVolume)
        : DEFAULT_PREFS.guideVolume,
    calibrated: typeof o.calibrated === 'boolean' ? o.calibrated : DEFAULT_PREFS.calibrated,
  };
}

/** Guide volume as a synth gain: 100 is 0.3, loud enough over a backing but never harsh. */
export const guideGain = (p: Prefs) => (p.guideVolume / 100) * 0.3;
