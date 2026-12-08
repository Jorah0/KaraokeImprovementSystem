import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, guideGain, parsePrefs, TOLERANCE } from './settings';

describe('parsePrefs', () => {
  it('gives the defaults for nothing stored, or garbage', () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{not json')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('[1,2]')).toEqual(DEFAULT_PREFS);
  });

  it('keeps every valid value', () => {
    const p = { micId: 'abc123', strictness: 'strict', guideVolume: 75, backingVolume: 60, calibrated: true };
    expect(parsePrefs(JSON.stringify(p))).toEqual(p);
  });

  it('replaces only the bad values with defaults', () => {
    const p = parsePrefs(JSON.stringify({ micId: 42, strictness: 'brutal', guideVolume: 300, backingVolume: -1, calibrated: 'yes' }));
    expect(p).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(JSON.stringify({ guideVolume: 0, strictness: 'easy' }))).toMatchObject({ guideVolume: 0, strictness: 'easy' });
  });
});

describe('what the settings mean', () => {
  it('strictness is how many cents off still counts as on the note', () => {
    expect(TOLERANCE).toEqual({ easy: 100, normal: 50, strict: 25 });
  });

  it('guide volume 0–100 maps to a gentle synth level', () => {
    expect(guideGain({ ...DEFAULT_PREFS, guideVolume: 0 })).toBe(0);
    expect(guideGain({ ...DEFAULT_PREFS, guideVolume: 40 })).toBeCloseTo(0.12, 5); // the level used before settings existed
    expect(guideGain({ ...DEFAULT_PREFS, guideVolume: 100 })).toBeCloseTo(0.3, 5);
  });
});
