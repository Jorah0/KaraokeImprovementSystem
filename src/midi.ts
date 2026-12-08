import type { Note } from './songs';

export type MidiNote = { t: number; dur: number; midi: number; channel: number };
export type MidiTrack = { name: string; notes: MidiNote[] };
export type MidiFile = { title: string; tracks: MidiTrack[]; lyrics: { t: number; text: string }[] };

const CORRUPT = 'This MIDI file is truncated or corrupt.';

/**
 * Parses a Standard MIDI File (.mid, .midi, .kar; formats 0 and 1) into notes and lyrics in seconds.
 * The bytes are untrusted: every read is bounds-checked and throws an Error on bad data.
 */
export function parseMidi(bytes: Uint8Array): MidiFile {
  let pos = 0;
  const need = (n: number, end = bytes.length) => {
    if (pos + n > end) throw new Error(CORRUPT);
  };
  const u8 = (end?: number) => (need(1, end), bytes[pos++]);
  const u16 = () => (need(2), (bytes[pos++] << 8) | bytes[pos++]);
  const u32 = () => (need(4), ((bytes[pos++] << 24) | (bytes[pos++] << 16) | (bytes[pos++] << 8) | bytes[pos++]) >>> 0);
  const id = () => (need(4), String.fromCharCode(...bytes.subarray(pos, (pos += 4))));
  const vlq = (end: number) => {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const b = u8(end);
      v = (v << 7) | (b & 0x7f);
      if (!(b & 0x80)) return v;
    }
    throw new Error(CORRUPT);
  };

  if (bytes.length < 14 || id() !== 'MThd') throw new Error('Not a MIDI file.');
  const headerLen = u32();
  const headerEnd = pos + headerLen;
  if (headerLen < 6) throw new Error(CORRUPT);
  u16(); // format: 0 and 1 parse the same way here; 2 is rare and treated as 1
  const ntracks = u16();
  const division = u16();
  if (division & 0x8000) throw new Error('SMPTE-timed MIDI files are not supported.');
  if (division === 0) throw new Error(CORRUPT);
  pos = headerEnd;

  type Raw = { name: string; notes: { on: number; off: number; midi: number; channel: number }[] };
  const raw: Raw[] = [];
  const tempos: { tick: number; us: number }[] = [];
  const lyricEvents: { tick: number; text: string }[] = [];
  const textEvents: { tick: number; text: string }[] = [];
  let karaoke = false;

  while (raw.length < ntracks && pos < bytes.length) {
    const chunk = id();
    const len = u32();
    const end = pos + len;
    if (end > bytes.length) throw new Error(CORRUPT);
    if (chunk !== 'MTrk') {
      pos = end; // unknown chunks are allowed and skipped
      continue;
    }
    const track: Raw = { name: '', notes: [] };
    const open = new Map<number, number>(); // channel*128+note -> start tick of the sounding note
    let tick = 0;
    let status = 0;
    while (pos < end) {
      tick += vlq(end);
      const b = u8(end);
      if (b === 0xff) {
        const type = u8(end);
        const n = vlq(end);
        need(n, end);
        const data = bytes.subarray(pos, (pos += n));
        if (type === 0x51 && n === 3) tempos.push({ tick, us: (data[0] << 16) | (data[1] << 8) | data[2] });
        else if (type === 0x03 && !track.name) track.name = decode(data).trim();
        else if (type === 0x05) lyricEvents.push({ tick, text: decode(data) });
        else if (type === 0x01) {
          const s = decode(data);
          if (s.startsWith('@K')) karaoke = true;
          if (!s.startsWith('@')) textEvents.push({ tick, text: s });
        } else if (type === 0x2f) break;
        continue;
      }
      if (b === 0xf0 || b === 0xf7) {
        const n = vlq(end);
        need(n, end);
        pos += n;
        continue;
      }
      let d1: number;
      if (b & 0x80) {
        if (b > 0xef) throw new Error(CORRUPT);
        status = b;
        d1 = u8(end);
      } else {
        if (!status) throw new Error(CORRUPT);
        d1 = b; // running status
      }
      const kind = status >> 4;
      const channel = status & 0x0f;
      const d2 = kind === 0xc || kind === 0xd ? 0 : u8(end);
      if (kind !== 0x8 && kind !== 0x9) continue;
      const key = channel * 128 + d1;
      const on = open.get(key);
      // A note ends at its note-off, or when the same key is struck again (as a synth would do).
      if (on !== undefined) {
        track.notes.push({ on, off: tick, midi: d1, channel });
        open.delete(key);
      }
      if (kind === 0x9 && d2 > 0) open.set(key, tick);
    }
    for (const [key, on] of open) track.notes.push({ on, off: tick, midi: key % 128, channel: key >> 7 }); // never switched off
    track.notes.sort((a, b) => a.on - b.on || b.midi - a.midi);
    raw.push(track);
    pos = end;
  }
  if (raw.length === 0) throw new Error(CORRUPT);

  // Tempo map: ticks -> seconds, 120 bpm until the first tempo event.
  const map = [{ tick: 0, sec: 0, us: 500000 }];
  for (const { tick, us } of tempos.sort((a, b) => a.tick - b.tick)) {
    const last = map[map.length - 1];
    const sec = last.sec + ((tick - last.tick) * last.us) / 1e6 / division;
    if (tick === last.tick) map[map.length - 1] = { tick, sec: last.sec, us };
    else map.push({ tick, sec, us });
  }
  const seconds = (tick: number) => {
    // Binary search for the last tempo segment starting at or before `tick` (files can hold 100k+ tempo events).
    let lo = 0;
    let hi = map.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (map[mid].tick <= tick) lo = mid;
      else hi = mid - 1;
    }
    return map[lo].sec + ((tick - map[lo].tick) * map[lo].us) / 1e6 / division;
  };

  const lyrics = (karaoke ? textEvents : lyricEvents) // .kar files carry the sung lyrics as text events
    .map(({ tick, text }) => ({ t: seconds(tick), text: text.replace(/^[/\\]+/, '').trim() }))
    .filter((l) => l.text);

  const tracks = raw.map((r) => ({
    name: r.name,
    notes: r.notes.map((n) => ({ t: seconds(n.on), dur: seconds(n.off) - seconds(n.on), midi: n.midi, channel: n.channel })),
  }));
  return { title: raw[0].name || raw.find((r) => r.name)?.name || '', tracks, lyrics };
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
const latin1 = new TextDecoder('latin1');
function decode(data: Uint8Array): string {
  try {
    return utf8.decode(data);
  } catch {
    return latin1.decode(data); // most .kar files are Latin-1
  }
}

const singable = (n: MidiNote) => n.channel !== 9 && n.midi >= 21 && n.midi <= 108 && n.dur > 0;
/** Notes in a track that could be sung (no drums, inside the piano range). */
export const singableCount = (t: MidiTrack) => t.notes.filter(singable).length;

/** Index of the time in ascending `ts` nearest to `t` (ts must be non-empty). */
function nearest(ts: number[], t: number): number {
  let lo = 0;
  let hi = ts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ts[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && Math.abs(ts[lo - 1] - t) <= Math.abs(ts[lo] - t) ? lo - 1 : lo;
}

/**
 * Guesses which track holds the melody: one named vocal/melody/lead, else the one whose notes line up
 * with the lyrics, else the one with the most notes. Drums (channel 10) never count.
 */
export function pickMelodyTrack(f: MidiFile): number {
  const score = (tr: MidiTrack) => {
    const notes = tr.notes.filter(singable);
    if (!notes.length) return -1;
    const named = /vocal|voice|melody|lead|sing|vox/i.test(tr.name) ? 1e9 : 0;
    const onsets = notes.map((n) => n.t); // already in time order
    const lyricHits = f.lyrics.filter((l) => Math.abs(onsets[nearest(onsets, l.t)] - l.t) < 0.15).length;
    return named + lyricHits * 1000 + notes.length;
  };
  const scores = f.tracks.map(score);
  return scores.indexOf(Math.max(...scores));
}

/** Turns one MIDI track into a singable song: one note at a time (top note of chords), lyrics attached, 2 s lead-in. */
export function songFromMidi(f: MidiFile, fallbackTitle: string, trackIndex = pickMelodyTrack(f)): { title: string; notes: Note[] } {
  const pitched = (f.tracks[trackIndex]?.notes ?? []).filter(singable);
  if (!pitched.length) throw new Error('That track has no notes to sing (drum tracks are skipped).');

  const mono: MidiNote[] = [];
  for (const n of [...pitched].sort((a, b) => a.t - b.t || b.midi - a.midi)) {
    const last = mono[mono.length - 1];
    if (last && n.t - last.t < 0.01) continue; // same onset: the higher note was kept
    if (last && last.t + last.dur > n.t) last.dur = n.t - last.t; // overlapping: cut the earlier one
    mono.push({ ...n });
  }

  if (mono.length > 5000) throw new Error(`This melody has ${mono.length} notes; a song can have at most 5000.`);
  if (mono[mono.length - 1].t - mono[0].t > 36000) throw new Error('This melody is longer than 10 hours.');

  const words: string[] = mono.map(() => '');
  const onsets = mono.map((n) => n.t);
  for (const l of f.lyrics) {
    const i = nearest(onsets, l.t);
    if (Math.abs(onsets[i] - l.t) < 0.15) words[i] = (words[i] + ' ' + l.text).trim().slice(0, 50);
  }

  // ponytail: intro silence is dropped (first note at 2 s); keep the offset when backing tracks arrive (Phase 4).
  const shift = 2 - mono[0].t;
  const ms = (x: number) => Math.round(x * 1000) / 1000;
  const notes = mono.map((n, i): Note => {
    const note: Note = { t: ms(n.t + shift), dur: ms(Math.min(30, n.dur)), midi: n.midi };
    return words[i] ? { ...note, lyric: words[i].slice(0, 50) } : note;
  });
  return { title: (f.title || fallbackTitle).slice(0, 200), notes: notes.filter((n) => n.dur > 0) };
}
