import { describe, expect, it } from 'vitest';
import { BUILTIN_SONGS, findSameMelody, parseSong, restoreSongs } from './songs';

describe('restoreSongs', () => {
  const note = { t: 0, dur: 1, midi: 60 };
  it('gives fresh unique ids to songs with a missing, duplicate or built-in id', () => {
    const raw = JSON.stringify([
      { title: 'a', notes: [note] },
      { id: 'x', title: 'b', notes: [note] },
      { id: 'x', title: 'c', notes: [note] },
      { id: 'builtin-twinkle', title: 'd', notes: [note] },
    ]);
    const ids = restoreSongs(raw).map((s) => s.id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect(ids).toContain('x');
    expect(ids.some((id) => id === 'undefined' || id.startsWith('builtin-'))).toBe(false);
  });

  it('drops invalid entries and survives corrupt storage', () => {
    expect(restoreSongs(JSON.stringify([{ title: 'ok', notes: [note] }, { title: '' }]))).toHaveLength(1);
    expect(restoreSongs('{not json')).toEqual([]);
    expect(restoreSongs(null)).toEqual([]);
  });
});

describe('findSameMelody', () => {
  const [scale, twinkle] = BUILTIN_SONGS;
  const overTheWire = (notes: unknown) => parseSong(JSON.parse(JSON.stringify({ title: 'Renamed by a friend', notes })), 'shared');

  it('finds your copy of a song another PC shared, whatever its title', () => {
    expect(findSameMelody(overTheWire(twinkle.notes), [scale, twinkle])?.id).toBe(twinkle.id);
  });

  it('does not match a song that differs in one note, its timing or its length', () => {
    const changed = (patch: object) => overTheWire(twinkle.notes.map((n, i) => (i === 3 ? { ...n, ...patch } : n)));
    expect(findSameMelody(changed({ midi: 61 }), [scale, twinkle])).toBeUndefined();
    expect(findSameMelody(changed({ dur: 0.1 }), [scale, twinkle])).toBeUndefined();
    expect(findSameMelody(overTheWire(twinkle.notes.slice(0, -1)), [scale, twinkle])).toBeUndefined();
  });

  it('prefers the copy with the same title when several have the same notes', () => {
    const copy = { ...twinkle, id: 'copy', title: 'Renamed by a friend' };
    expect(findSameMelody(overTheWire(twinkle.notes), [twinkle, copy])?.id).toBe('copy');
  });

  it('ignores lyrics: the same notes line up with the same backing', () => {
    expect(findSameMelody(overTheWire(twinkle.notes.map(({ t, dur, midi }) => ({ t, dur, midi }))), [twinkle])?.id).toBe(twinkle.id);
  });
});

describe('parseSong', () => {
  it('accepts a valid song and sorts its notes by time', () => {
    const s = parseSong({
      title: 'Test',
      notes: [
        { t: 1, dur: 0.5, midi: 62, lyric: 'la' },
        { t: 0, dur: 0.5, midi: 60 },
      ],
    });
    expect(s.title).toBe('Test');
    expect(s.notes.map((n) => n.midi)).toEqual([60, 62]);
  });

  it.each([
    ['not an object', 42, /object/],
    ['missing title', { notes: [{ t: 0, dur: 1, midi: 60 }] }, /title/],
    ['no notes', { title: 'x', notes: [] }, /notes/],
    ['bad time', { title: 'x', notes: [{ t: -1, dur: 1, midi: 60 }] }, /note 1/],
    ['bad pitch', { title: 'x', notes: [{ t: 0, dur: 1, midi: 200 }] }, /note 1/],
    ['NaN duration', { title: 'x', notes: [{ t: 0, dur: NaN, midi: 60 }] }, /note 1: "dur"/],
    ['a start time past 10 hours', { title: 'x', notes: [{ t: 1e9, dur: 1, midi: 60 }] }, /note 1: "t"/],
    ['a bad lyric', { title: 'x', notes: [{ t: 0, dur: 1, midi: 60, lyric: 5 }] }, /note 1: "lyric"/],
  ])('rejects %s', (_, json, msg) => {
    expect(() => parseSong(json)).toThrow(msg);
  });

  it('names the bad field', () => {
    expect(() => parseSong({ title: 'x', notes: [{ t: 0, dur: 1, midi: 200 }] })).toThrow(/note 1: "midi"/);
  });

  it('ships valid built-in songs', () => {
    for (const s of BUILTIN_SONGS) expect(parseSong(s).notes.length).toBe(s.notes.length);
  });
});
