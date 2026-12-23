/** A note to sing: starts at `t` seconds, lasts `dur` seconds, pitch as a MIDI number (60 = middle C). */
export type Note = { t: number; dur: number; midi: number; lyric?: string };
export type Song = { id: string; title: string; notes: Note[]; builtin?: boolean };

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Validates an imported song file (untrusted JSON). Throws an Error naming the first problem. */
export function parseSong(json: unknown, id: string = crypto.randomUUID()): Song {
  if (typeof json !== 'object' || json === null) throw new Error('Song file must be a JSON object.');
  const { title, notes } = json as Record<string, unknown>;
  if (typeof title !== 'string' || !title.trim() || title.length > 200)
    throw new Error('Song needs a "title" (text, up to 200 characters).');
  if (!Array.isArray(notes) || notes.length === 0 || notes.length > 5000)
    throw new Error('Song needs "notes": a list of 1 to 5000 notes.');
  const parsed = notes.map((n, i): Note => {
    const { t, dur, midi, lyric } = (n ?? {}) as Record<string, unknown>;
    const bad = (field: string, rule: string) => new Error(`Song note ${i + 1}: "${field}" must be ${rule}.`);
    if (!finite(t) || t < 0 || t > 36000) throw bad('t', 'a start time in seconds, 0 to 36000');
    if (!finite(dur) || dur <= 0 || dur > 30) throw bad('dur', 'a length in seconds, above 0 and up to 30');
    if (!finite(midi) || midi < 21 || midi > 108) throw bad('midi', 'a note number from 21 to 108 (60 = middle C)');
    if (lyric !== undefined && (typeof lyric !== 'string' || lyric.length > 50)) throw bad('lyric', 'text up to 50 characters');
    return lyric === undefined ? { t, dur, midi } : { t, dur, midi, lyric };
  });
  return { id, title: title.trim(), notes: parsed.sort((a, b) => a.t - b.t) };
}

/** Builds notes from [midi, beats, lyric] steps at a tempo, after a lead-in. */
function fromBeats(bpm: number, steps: [number, number, string?][], leadIn = 2): Note[] {
  const beat = 60 / bpm;
  let t = leadIn;
  return steps.map(([midi, beats, lyric]) => {
    const n: Note = { t, dur: beats * beat * 0.95, midi, ...(lyric ? { lyric } : {}) };
    t += beats * beat;
    return n;
  });
}

const [C, D, E, F, G, A] = [60, 62, 64, 65, 67, 69];
const twinkle = (words: string[], pitches: number[]) =>
  pitches.map((p, i): [number, number, string] => [p, i === 6 ? 2 : 1, words[i]]);

export const BUILTIN_SONGS: Song[] = [
  {
    id: 'builtin-scale',
    title: 'Warm-up: C major scale',
    builtin: true,
    notes: fromBeats(80, [C, D, E, F, G, A, 71, 72, 71, A, G, F, E, D, C].map((m, i) => [m, i === 14 ? 2 : 1, 'ah'])),
  },
  {
    id: 'builtin-twinkle',
    title: 'Twinkle, Twinkle, Little Star (traditional)',
    builtin: true,
    notes: fromBeats(90, [
      ...twinkle(['Twin', 'kle', 'twin', 'kle', 'lit', 'tle', 'star'], [C, C, G, G, A, A, G]),
      ...twinkle(['How', 'I', 'won', 'der', 'what', 'you', 'are'], [F, F, E, E, D, D, C]),
      ...twinkle(['Up', 'a', 'bove', 'the', 'world', 'so', 'high'], [G, G, F, F, E, E, D]),
      ...twinkle(['Like', 'a', 'dia', 'mond', 'in', 'the', 'sky'], [G, G, F, F, E, E, D]),
      ...twinkle(['Twin', 'kle', 'twin', 'kle', 'lit', 'tle', 'star'], [C, C, G, G, A, A, G]),
      ...twinkle(['How', 'I', 'won', 'der', 'what', 'you', 'are'], [F, F, E, E, D, D, C]),
    ]),
  },
];

/**
 * Your own copy of a song another PC shared: the same notes at the same times, so a backing track timed to yours fits.
 * Titles and lyrics may differ; with several copies, the one with the same title wins.
 */
export function findSameMelody(shared: Pick<Song, 'title' | 'notes'>, songs: Song[]): Song | undefined {
  const same = songs.filter(
    ({ notes }) =>
      notes.length === shared.notes.length &&
      notes.every((n, i) => n.t === shared.notes[i].t && n.dur === shared.notes[i].dur && n.midi === shared.notes[i].midi),
  );
  return same.find((s) => s.title === shared.title) ?? same[0];
}

const KEY = 'kc.songs';

/**
 * Songs from stored JSON. Entries that no longer validate are dropped; a missing, repeated or
 * built-in-looking id gets a fresh one so list keys and Delete stay unambiguous.
 */
export function restoreSongs(raw: string | null): Song[] {
  let list: unknown;
  try {
    list = JSON.parse(raw ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  return list.flatMap((s) => {
    try {
      const id = typeof s?.id === 'string' && s.id && !s.id.startsWith('builtin-') && !seen.has(s.id) ? s.id : crypto.randomUUID();
      seen.add(id);
      return [parseSong(s, id)];
    } catch {
      return [];
    }
  });
}

/** Imported songs from this browser; empty if storage is blocked (some privacy modes). */
export function loadUserSongs(): Song[] {
  try {
    return restoreSongs(localStorage.getItem(KEY));
  } catch {
    return [];
  }
}

/** Throws if the browser refuses to store them (full, or blocked); callers show that. */
export function saveUserSongs(songs: Song[]): void {
  localStorage.setItem(KEY, JSON.stringify(songs));
}
