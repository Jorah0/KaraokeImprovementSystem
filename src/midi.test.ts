import { describe, expect, it } from 'vitest';
import { parseMidi, songFromMidi } from './midi';
import { parseSong } from './songs';

// --- tiny Standard MIDI File writer for tests ---
const vlq = (n: number) => {
  const out = [n & 0x7f];
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
};
const text = (s: string) => [...new TextEncoder().encode(s)];
const meta = (type: number, data: number[]) => [0xff, type, ...vlq(data.length), ...data];
const tempo = (us: number) => meta(0x51, [(us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff]);
/** events: [deltaTicks, ...bytes] */
function trackOf(events: number[][]): number[] {
  const body: number[] = [];
  for (const [d, ...b] of events) for (const x of [...vlq(d), ...b]) body.push(x); // no spread of huge arrays
  for (const x of [0, ...meta(0x2f, [])]) body.push(x);
  const len = body.length;
  return [...text('MTrk'), (len >>> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff].concat(body);
}
const track = (...events: number[][]) => trackOf(events);
function smf(format: number, division: number, ...tracks: number[][]): Uint8Array {
  const header = [...text('MThd'), 0, 0, 0, 6, 0, format, 0, tracks.length, division >> 8, division & 0xff];
  return Uint8Array.from(header.concat(...tracks));
}
const on = (d: number, ch: number, n: number, v = 100) => [d, 0x90 | ch, n, v];
const off = (d: number, ch: number, n: number) => [d, 0x80 | ch, n, 0];

describe('parseMidi', () => {
  it('converts ticks to seconds at the file tempo', () => {
    const f = parseMidi(smf(0, 480, track([0, ...tempo(500000)], on(0, 0, 60), off(480, 0, 60), on(0, 0, 64), off(960, 0, 64))));
    expect(f.tracks[0].notes).toEqual([
      { t: 0, dur: 0.5, midi: 60, channel: 0 },
      { t: 0.5, dur: 1, midi: 64, channel: 0 },
    ]);
  });

  it('applies a tempo change from track 0 to notes in track 1 (format 1)', () => {
    const conductor = track([0, ...tempo(500000)], [960, ...tempo(1000000)]);
    const melody = track(on(1440, 0, 67), off(480, 0, 67));
    const f = parseMidi(smf(1, 480, conductor, melody));
    expect(f.tracks[1].notes[0].t).toBeCloseTo(2.0, 6); // 960 ticks at 0.5 s/q + 480 at 1 s/q
    expect(f.tracks[1].notes[0].dur).toBeCloseTo(1.0, 6);
  });

  it('handles running status and note-on with velocity 0 as note-off', () => {
    // 0x90 then bare [note, vel] pairs reuse the status byte
    const f = parseMidi(smf(0, 96, track([0, 0x90, 60, 90], [96, 60, 0], [0, 62, 90], [96, 62, 0])));
    expect(f.tracks[0].notes.map((n) => [n.midi, n.dur])).toEqual([[60, 0.5], [62, 0.5]]);
  });

  it('collects lyric events', () => {
    const f = parseMidi(smf(0, 96, track([0, ...meta(0x05, text('Hel'))], [96, ...meta(0x05, text('lo'))])));
    expect(f.lyrics).toEqual([
      { t: 0, text: 'Hel' },
      { t: 0.5, text: 'lo' },
    ]);
  });

  it('reads .kar lyrics from text events, dropping @ headers and / line markers', () => {
    const f = parseMidi(
      smf(0, 96, track([0, ...meta(0x01, text('@KMIDI KARAOKE FILE'))], [0, ...meta(0x01, text('Hel'))], [96, ...meta(0x01, text('/lo'))])),
    );
    expect(f.lyrics).toEqual([
      { t: 0, text: 'Hel' },
      { t: 0.5, text: 'lo' },
    ]);
  });

  it('ignores plain text events (comments) in non-karaoke files', () => {
    const f = parseMidi(smf(0, 96, track([0, ...meta(0x01, text('Sequenced by someone'))], on(0, 0, 60), off(96, 0, 60))));
    expect(f.lyrics).toEqual([]);
  });

  it.each([
    ['not a MIDI file', new Uint8Array(text('hello world, not midi'))],
    ['a truncated track', smf(0, 96, track(on(0, 0, 60), off(96, 0, 60))).slice(0, 30)],
    ['SMPTE timing', smf(0, 0xe728, track(on(0, 0, 60), off(96, 0, 60)))],
  ])('rejects %s with an error', (_, bytes) => {
    expect(() => parseMidi(bytes)).toThrow();
  });
});

describe('parseMidi on large or hostile files', () => {
  it('imports 100k notes, 50k tempo changes and 50k lyrics in under 2 s', () => {
    const notes: number[][] = [];
    for (let i = 0; i < 50_000; i++) notes.push([0, ...tempo(500000 + (i % 7))], [0, ...meta(0x05, text('la'))], on(0, 0, 60 + (i % 12)), off(24, 0, 60 + (i % 12)), on(0, 0, 50), off(24, 0, 50));
    const file = smf(0, 96, trackOf(notes));
    const t0 = performance.now();
    const f = parseMidi(file);
    expect(() => songFromMidi(f, 'big')).toThrow(/100000 notes.*at most 5000/); // after picking the track and reducing chords
    const ms = performance.now() - t0;
    expect(f.tracks[0].notes).toHaveLength(100_000);
    expect(f.lyrics).toHaveLength(50_000);
    expect(ms).toBeLessThan(2000);
  });

  it('handles 200k note-ons for one key that are never switched off, quickly', () => {
    const ev: number[][] = [[0, 0x90, 60, 64]];
    for (let i = 0; i < 200_000; i++) ev.push([1, 60, 64]); // running status, same key
    const t0 = performance.now();
    const f = parseMidi(smf(0, 96, trackOf(ev)));
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(f.tracks[0].notes.length).toBe(200_001);
  });

  it('refuses a melody over the 5000-note song limit with a clear message', () => {
    const ev: number[][] = [];
    for (let i = 0; i < 5001; i++) ev.push(on(0, 0, 60), off(24, 0, 60));
    expect(() => songFromMidi(parseMidi(smf(0, 96, trackOf(ev))), 'long')).toThrow(/5001 notes.*5000/);
  });
});

describe('songFromMidi', () => {
  const conductor = track([0, ...tempo(500000)], [0, ...meta(0x03, text('My Song'))]);
  const drums = track(...Array.from({ length: 20 }, (_, i) => [i ? 0 : 0, 0x99, 36, 100]), off(48, 9, 36));
  const melody = track(
    [0, ...meta(0x03, text('Vocal'))],
    on(0, 0, 60), on(0, 0, 64), // chord: keep the top note
    off(96, 0, 60), off(0, 0, 64),
    on(0, 0, 67), off(96, 0, 67),
  );
  const lyricsTrack = track([0, ...meta(0x05, text('Ah'))], [96, ...meta(0x05, text('oh'))]);
  const file = smf(1, 96, conductor, drums, melody, lyricsTrack);

  it('picks the melody track (not drums), keeps one note per onset, attaches lyrics and adds a 2 s lead-in', () => {
    const song = songFromMidi(parseMidi(file), 'fallback');
    expect(song.title).toBe('My Song');
    expect(song.notes).toEqual([
      { t: 2, dur: 0.5, midi: 64, lyric: 'Ah' },
      { t: 2.5, dur: 0.5, midi: 67, lyric: 'oh' },
    ]);
  });

  it('produces a song the library accepts', () => {
    expect(() => parseSong(songFromMidi(parseMidi(file), 'x'))).not.toThrow();
  });

  it('can use a specific track', () => {
    const f = parseMidi(file);
    expect(() => songFromMidi(f, 'x', 1)).toThrow(/drum|no notes/i);
  });
});
