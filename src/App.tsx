import { useEffect, useRef, useState } from 'react';
import { startEngine, playNotes, type Engine } from './audio/engine';
import { estimateLatency } from './calibrate';
import { centsOff, hzToMidi } from './score';
import { BUILTIN_SONGS, loadUserSongs, parseSong, saveUserSongs, type Song } from './songs';
import { parseMidi, pickMelodyTrack, singableCount, songFromMidi, type MidiFile } from './midi';
import { Sing } from './Sing';
import { JoinParty, Party, type PartyJoin } from './Party';
import { PitchPilot } from './game/PitchPilot';
import { history, noteName, songLength, store } from './ui';
import { rangeFromPitches, type Range } from './progress';

function readRange(): Range | null {
  try {
    const r = JSON.parse(store.get('kc.range') ?? 'null');
    return Number.isFinite(r?.low) && Number.isFinite(r?.high) && r.low <= r.high ? { low: r.low, high: r.high } : null;
  } catch {
    return null;
  }
}

function readLatency(): number {
  const v = Number(store.get('kc.latency') ?? NaN);
  return Number.isFinite(v) ? Math.min(600, Math.max(-100, v)) : 150;
}

export function App() {
  const [engine, setEngine] = useState<Engine | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [latencyMs, setLatencyMs] = useState(readLatency);
  const [song, setSong] = useState<Song | null>(null);
  const [range, setRange] = useState(readRange);
  const [party, setParty] = useState<PartyJoin | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => store.set('kc.latency', String(latencyMs)), [latencyMs]);
  useEffect(() => store.set('kc.range', JSON.stringify(range)), [range]);
  useEffect(() => () => engine?.stop(), [engine]);

  async function start() {
    setStarting(true);
    setError('');
    try {
      setEngine(await startEngine());
    } catch (e) {
      const name = (e as Error).name;
      setError(
        name === 'NotAllowedError'
          ? 'Microphone access was blocked. Allow it from the address bar and try again.'
          : name === 'NotFoundError'
            ? 'No microphone found. Plug one in and try again.'
            : `Could not start audio: ${(e as Error).message}`,
      );
    } finally {
      setStarting(false);
    }
  }

  if (!engine)
    return (
      <main>
        <h1>Karaoke Coach</h1>
        <p>Sing along to a melody and see how close you are to each note.</p>
        <p>
          <strong>Wear headphones</strong> so the mic hears only you.
        </p>
        <button onClick={start} disabled={starting}>
          {starting ? 'Starting microphone…' : 'Start microphone'}
        </button>
        {error && <p role="alert" className="error">{error}</p>}
      </main>
    );

  if (playing) return <PitchPilot engine={engine} range={range} onExit={() => setPlaying(false)} />;
  if (party)
    return <Party engine={engine} latency={latencyMs / 1000} range={range} join={party} onExit={() => setParty(null)} />;
  if (song) return <Sing engine={engine} song={song} latency={latencyMs / 1000} range={range} onDone={() => setSong(null)} />;

  return (
    <main>
      <h1>Karaoke Coach</h1>
      <Tuner engine={engine} />
      <Calibrate engine={engine} latencyMs={latencyMs} setLatencyMs={setLatencyMs} />
      <VocalRange engine={engine} range={range} setRange={setRange} />
      <section aria-label="Minigame">
        <h2>Pitch Pilot</h2>
        <p>A minigame: steer a glider through note gates with your voice. Good pitch practice.</p>
        <button onClick={() => setPlaying(true)}>Play Pitch Pilot</button>
      </section>
      <JoinParty onJoin={setParty} />
      <Library onPick={setSong} />
    </main>
  );
}

/** Live readout of the note you're singing. */
function Tuner({ engine }: { engine: Engine }) {
  const [hz, setHz] = useState<number | null>(null);
  useEffect(() => engine.listen((m) => m.type === 'pitch' && setHz(m.hz)), [engine]);
  const m = hz === null ? null : Math.round(hzToMidi(hz));
  return (
    <section aria-label="Tuner">
      <h2>Your voice</h2>
      <p className="tuner" aria-live="off">
        {hz === null || m === null ? (
          '— sing a note —'
        ) : (
          <>
            {noteName(m)}{' '}
            <small>{`${centsOff(hz, m) >= 0 ? '+' : ''}${Math.round(centsOff(hz, m))} cents · ${hz.toFixed(0)} Hz`}</small>
          </>
        )}
      </p>
    </section>
  );
}

const BEEPS = 10;
const GAP = 0.75;

/** Measures the round-trip delay: clap with each beep; the first two beeps are a count-in. */
function Calibrate({ engine, latencyMs, setLatencyMs }: { engine: Engine; latencyMs: number; setLatencyMs: (n: number) => void }) {
  const [state, setState] = useState<'idle' | 'running' | 'done' | 'failed'>('idle');
  const cancel = useRef(() => {});
  useEffect(() => () => cancel.current(), []); // leaving mid-run: stop beeps, timer and listener

  function run() {
    const { ctx } = engine;
    const start = ctx.currentTime + 1;
    const beeps = Array.from({ length: BEEPS }, (_, i) => start + i * GAP);
    const beepOut = playNotes(ctx, beeps.map((b) => ({ t: b - start, dur: 0.05, midi: 93 })), start, 0.3, 'sine');
    const onsets: number[] = [];
    const off = engine.listen((m) => m.type === 'onset' && onsets.push(m.t));
    setState('running');
    const timer = setTimeout(() => {
      off();
      const lat = estimateLatency(beeps.slice(2), onsets);
      if (lat === null) return setState('failed');
      setLatencyMs(Math.round(lat * 1000));
      setState('done');
    }, (1 + BEEPS * GAP + 0.8) * 1000);
    cancel.current = () => {
      clearTimeout(timer);
      off();
      beepOut.disconnect();
    };
  }

  return (
    <section aria-label="Delay calibration">
      <h2>Delay calibration</h2>
      <p>Press start, then clap or say “ta” exactly on each beep (10 beeps).</p>
      <button onClick={run} disabled={state === 'running'}>
        {state === 'running' ? 'Listening… clap on the beeps' : 'Start calibration'}
      </button>
      <p role="status">
        {state === 'done' && `Measured ${latencyMs} ms.`}
        {state === 'failed' && 'Didn’t hear enough claps. Clap louder or nearer the mic and try again.'}
      </p>
      <label>
        Delay: {latencyMs} ms{' '}
        <input type="range" min={-100} max={600} step={5} value={latencyMs} onChange={(e) => setLatencyMs(Number(e.target.value))} />
      </label>
    </section>
  );
}

const SIREN_SECONDS = 10;

/** Measures your comfortable range from a 10 s siren, used to suggest a key per song. */
function VocalRange({ engine, range, setRange }: { engine: Engine; range: Range | null; setRange: (r: Range | null) => void }) {
  const [state, setState] = useState<'idle' | 'running' | 'failed'>('idle');
  const cancel = useRef(() => {});
  useEffect(() => () => cancel.current(), []);

  function run() {
    const midis: number[] = [];
    const off = engine.listen((m) => m.type === 'pitch' && m.hz !== null && midis.push(hzToMidi(m.hz)));
    setState('running');
    const timer = setTimeout(() => {
      off();
      const r = rangeFromPitches(midis);
      setState(r ? 'idle' : 'failed');
      if (r) setRange(r);
    }, SIREN_SECONDS * 1000);
    cancel.current = () => {
      clearTimeout(timer);
      off();
    };
  }

  return (
    <section aria-label="Vocal range">
      <h2>Vocal range</h2>
      <p>
        {range ? (
          <>
            Your range: <strong>{noteName(range.low)} – {noteName(range.high)}</strong>. Songs suggest a key that fits it.
          </>
        ) : (
          'Measure your range once and each song will suggest a key that fits your voice.'
        )}
      </p>
      <button onClick={run} disabled={state === 'running'}>
        {state === 'running' ? `Slide from your lowest to your highest note… (${SIREN_SECONDS} s)` : range ? 'Measure again' : 'Measure my range'}
      </button>
      <p role="status">{state === 'failed' && 'Didn’t hear enough singing. Sing a slow “oo” siren, low to high, and try again.'}</p>
    </section>
  );
}

const MAX_BYTES = 2_000_000;
type PendingMidi = { midi: MidiFile; base: string; track: number; tracks: { i: number; name: string; count: number }[] };

function Library({ onPick }: { onPick: (s: Song) => void }) {
  const [userSongs, setUserSongs] = useState(loadUserSongs);
  const [best] = useState(() => {
    const h = history();
    return (id: string) => (h[id]?.length ? Math.max(...h[id].map((r) => r.score)) : null);
  });
  const current = useRef(userSongs); // latest list, also after an await
  current.current = userSongs;
  const [error, setError] = useState('');
  const [pending, setPending] = useState<PendingMidi | null>(null);

  /** Saves first, so the list never shows a song that would be gone after a reload. */
  function update(next: Song[]): boolean {
    try {
      saveUserSongs(next);
    } catch {
      setError('Could not save: this browser’s storage is full or blocked.');
      return false;
    }
    setUserSongs(next);
    return true;
  }

  async function importFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = ''; // so choosing the same file again (after fixing it) still fires
    if (!file) return;
    setError('');
    setPending(null);
    try {
      if (file.size > MAX_BYTES) throw new Error('file is larger than 2 MB.');
      const base = file.name.replace(/\.[^.]+$/, '');
      if (/\.(mid|midi|kar)$/i.test(file.name)) {
        const midi = parseMidi(new Uint8Array(await file.arrayBuffer()));
        const tracks = midi.tracks
          .map((t, i) => ({ i, name: t.name || `Track ${i + 1}`, count: singableCount(t) }))
          .filter((t) => t.count > 0);
        if (!tracks.length) throw new Error('no melody notes in this MIDI file.');
        setPending({ midi, base, tracks, track: pickMelodyTrack(midi) });
      } else {
        update([...current.current, parseSong(JSON.parse(await file.text()))]);
      }
    } catch (e) {
      setError(`${file.name}: ${e instanceof SyntaxError ? 'not valid JSON.' : (e as Error).message}`);
    }
  }

  function addMidi(p: PendingMidi) {
    try {
      if (update([...current.current, parseSong(songFromMidi(p.midi, p.base, p.track))])) setPending(null);
    } catch (e) {
      setError(`${p.base}: ${(e as Error).message}`);
    }
  }

  return (
    <section aria-label="Song library">
      <h2>Songs</h2>
      <ul className="songs">
        {[...BUILTIN_SONGS, ...userSongs].map((s) => (
          <li key={s.id}>
            <span>
              {s.title} <small>{Math.round(songLength(s.notes))} s{best(s.id) !== null && ` · best ${best(s.id)}`}</small>
            </span>
            <button aria-label={`Sing ${s.title}`} onClick={() => onPick(s)}>
              Sing
            </button>
            {!s.builtin && (
              <button className="secondary" aria-label={`Delete ${s.title}`} onClick={() => update(current.current.filter((u) => u.id !== s.id))}>
                Delete
              </button>
            )}
          </li>
        ))}
      </ul>
      <label className="file">
        Import a song (MIDI, .kar karaoke or .json){' '}
        <input type="file" accept=".mid,.midi,.kar,.json,audio/midi,application/json" onChange={(e) => importFile(e.target)} />
      </label>
      {pending && (
        <div className="pending" role="group" aria-label="Choose the melody track">
          <label>
            Melody track for “{pending.base}”{' '}
            <select value={pending.track} onChange={(e) => setPending({ ...pending, track: Number(e.target.value) })}>
              {pending.tracks.map((t) => (
                <option key={t.i} value={t.i}>
                  {t.name} ({t.count} notes)
                </option>
              ))}
            </select>
          </label>{' '}
          <button onClick={() => addMidi(pending)}>Add song</button>{' '}
          <button className="secondary" onClick={() => setPending(null)}>
            Cancel
          </button>
        </div>
      )}
      {error && <p role="alert" className="error">{error}</p>}
    </section>
  );
}

