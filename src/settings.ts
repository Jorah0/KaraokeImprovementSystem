/** Preferences from the Settings page. Stored as one JSON value; a bad or missing field falls back to its default. */
export type Strictness = 'easy' | 'normal' | 'strict';
export type Prefs = {
  /** Which microphone ('' = the system default). */
  micId: string;
  strictness: Strictness;
  /** Guide melody volume, 0–100. */
  guideVolume: number;
  /** Backing track volume, 0–100. */
  backingVolume: number;
  /** The delay was measured or set by hand at least once. */
  calibrated: boolean;
};

/** Cents off the note that still count as on it. */
export const TOLERANCE: Record<Strictness, number> = { easy: 100, normal: 50, strict: 25 };
export const DEFAULT_PREFS: Prefs = { micId: '', strictness: 'normal', guideVolume: 40, backingVolume: 80, calibrated: false };

const percent = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? Math.round(v) : fallback;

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
    guideVolume: percent(o.guideVolume, DEFAULT_PREFS.guideVolume),
    backingVolume: percent(o.backingVolume, DEFAULT_PREFS.backingVolume),
    calibrated: typeof o.calibrated === 'boolean' ? o.calibrated : DEFAULT_PREFS.calibrated,
  };
}

/** Guide volume as a synth gain: 100 is 0.3, loud enough over a backing but never harsh. */
export const guideGain = (p: Prefs) => (p.guideVolume / 100) * 0.3;

/** Backing track volume as a gain (100 = the file as it is). */
export const backingGain = (p: Prefs) => p.backingVolume / 100;
