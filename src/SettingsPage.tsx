import { useEffect, useRef, useState } from 'react';
import { listMics, playNotes, type Engine } from './audio/engine';
import { estimateLatency } from './calibrate';
import { hzToMidi } from './score';
import { rangeFromPitches, type Range } from './progress';
import { loadUserSongs, saveUserSongs } from './songs';
import { TOLERANCE, type Prefs, type Strictness } from './settings';
import { noteName, store } from './ui';
import { clearMusic, forgetMusic } from './musicStore';

type Props = {
  engine: Engine;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  /** A microphone is being opened. */
  starting: boolean;
  latencyMs: number;
  setLatencyMs: (n: number) => void;
  range: Range | null;
  setRange: (r: Range | null) => void;
};

/** The Settings page. Every change is saved at once. */
export function SettingsPage(p: Props) {
  return (
    <main className="settings">
      <h1>Settings</h1>
      <Microphone {...p} />
      <Calibrate {...p} />
      <VocalRange {...p} />
      <Scoring {...p} />
      <Together />
      <Data />
    </main>
  );
}

function Microphone({ engine, prefs, setPrefs, starting }: Props) {
  const [mics, setMics] = useState<{ id: string; label: string }[]>([]);
  const [level, setLevel] = useState(0);
  useEffect(() => {
    const load = () => listMics().then(setMics, () => setMics([]));
    load();
    navigator.mediaDevices.addEventListener?.('devicechange', load);
    return () => navigator.mediaDevices.removeEventListener?.('devicechange', load);
  }, []);
  useEffect(() => engine.listen((m) => m.type === 'pitch' && setLevel(m.level)), [engine]);
  const pct = Math.min(100, Math.round((Math.log10(Math.max(level, 1e-4)) + 4) * 25)); // -80..0 dBFS -> 0..100

  return (
    <section className="panel" aria-labelledby="mic-h">
      <h2 id="mic-h">Microphone</h2>
      <label className="row">
        <span>Use</span>
        <select value={prefs.micId} disabled={starting} onChange={(e) => setPrefs({ micId: e.target.value })}>
          <option value="">The system default</option>
          {mics.filter((m) => m.id && m.id !== 'default').map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      <div className="row">
        <span>Level</span>
        <div className="meter" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <div style={{ width: `${pct}%` }} />
        </div>
      </div>
      <p className="meta" role="status">{starting ? 'Switching microphone…' : 'Sing or speak: the bar should move. Wear headphones so the mic hears only you.'}</p>
      {engine.fellBack && <p role="alert" className="error">The chosen microphone was not found, so the system default is used.</p>}
    </section>
  );
}

const BEEPS = 10;
const GAP = 0.75;

/** Measures the round-trip delay: clap with each beep; the first two beeps are a count-in. */
function Calibrate({ engine, latencyMs, setLatencyMs, setPrefs }: Props) {
  const [state, setState] = useState<'idle' | 'running' | 'done' | 'failed'>('idle');
  const cancel = useRef(() => {});
  // Leaving mid-run, or another mic (a new engine): stop beeps, timer and listener, and start over.
  useEffect(() => () => {
    cancel.current();
    cancel.current = () => {};
    setState('idle');
  }, [engine]);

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
      setPrefs({ calibrated: true });
      setState('done');
    }, (1 + BEEPS * GAP + 0.8) * 1000);
    cancel.current = () => {
      clearTimeout(timer);
      off();
      beepOut.disconnect();
    };
  }

  return (
    <section className="panel" aria-labelledby="delay-h">
      <h2 id="delay-h">Delay</h2>
      <p className="meta">
        Headphones and mics add a delay. Measure it once per headset: press start, then clap or say “ta” exactly on each
        of the 10 beeps.
      </p>
      <button onClick={run} disabled={state === 'running'}>
        {state === 'running' ? 'Listening… clap on the beeps' : 'Measure the delay'}
      </button>
      <p role="status">
        {state === 'done' && `Measured ${latencyMs} ms.`}
        {state === 'failed' && 'Didn’t hear enough claps. Clap louder or nearer the mic and try again.'}
      </p>
      <label className="row">
        <span>Delay: {latencyMs} ms</span>
        <input
          type="range"
          min={-100}
          max={600}
          step={5}
          value={latencyMs}
          onChange={(e) => {
            setLatencyMs(Number(e.target.value));
            setPrefs({ calibrated: true });
          }}
        />
      </label>
      <p className="meta">If your dots still look late, move it right; early, move it left.</p>
    </section>
  );
}

const SIREN_SECONDS = 10;

/** Measures your comfortable range from a 10 s siren, used to suggest a key per song. */
function VocalRange({ engine, range, setRange }: Props) {
  const [state, setState] = useState<'idle' | 'running' | 'failed'>('idle');
  const cancel = useRef(() => {});
  useEffect(() => () => {
    cancel.current();
    cancel.current = () => {};
    setState('idle');
  }, [engine]); // another mic: start over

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
    <section className="panel" aria-labelledby="range-h">
      <h2 id="range-h">Vocal range</h2>
      <p>
        {range ? (
          <>
            Your range: <strong>{noteName(range.low)} – {noteName(range.high)}</strong>. Songs suggest a key that fits it,
            and Pitch Pilot uses it.
          </>
        ) : (
          'Measure your range once: each song then suggests a key that fits your voice.'
        )}
      </p>
      <button onClick={run} disabled={state === 'running'}>
        {state === 'running' ? `Slide from your lowest to your highest note… (${SIREN_SECONDS} s)` : range ? 'Measure again' : 'Measure my range'}
      </button>
      <p role="status">{state === 'failed' && 'Didn’t hear enough singing. Sing a slow “oo” siren, low to high, and try again.'}</p>
    </section>
  );
}

const STRICT: [Strictness, string][] = [
  ['easy', 'Easy'],
  ['normal', 'Normal'],
  ['strict', 'Strict'],
];

function Scoring({ prefs, setPrefs }: Props) {
  return (
    <section className="panel" aria-labelledby="score-h">
      <h2 id="score-h">Scoring and sound</h2>
      <fieldset className="segmented">
        <legend>How close counts as on the note</legend>
        {STRICT.map(([v, label]) => (
          <label key={v}>
            <input type="radio" name="strictness" value={v} checked={prefs.strictness === v} onChange={() => setPrefs({ strictness: v })} />
            <span>
              {label} <small>±{TOLERANCE[v]}¢</small>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="meta">Rooms in Sing together always score on Normal, so everyone plays by the same rule.</p>
      <label className="row">
        <span>Guide melody volume: {prefs.guideVolume}%</span>
        <input type="range" min={0} max={100} step={5} value={prefs.guideVolume} onChange={(e) => setPrefs({ guideVolume: Number(e.target.value) })} />
      </label>
      <label className="row">
        <span>Backing track volume: {prefs.backingVolume}%</span>
        <input type="range" min={0} max={100} step={5} value={prefs.backingVolume} onChange={(e) => setPrefs({ backingVolume: Number(e.target.value) })} />
      </label>
      <p className="meta">Backing tracks are your own audio files, attached to a song under Songs → Music.</p>
    </section>
  );
}

function Together() {
  const [name, setName] = useState(() => store.get('kc.name') ?? '');
  const [url, setUrl] = useState(() => store.get('kc.partyUrl') || 'ws://localhost:8787');
  return (
    <section className="panel" aria-labelledby="together-h">
      <h2 id="together-h">Sing together</h2>
      <label className="row">
        <span>Your name</span>
        <input value={name} maxLength={24} onChange={(e) => (setName(e.target.value), store.set('kc.name', e.target.value.trim()))} />
      </label>
      <label className="row">
        <span>Room server</span>
        <input value={url} placeholder="ws://192.168.1.20:8787" onChange={(e) => (setUrl(e.target.value), store.set('kc.partyUrl', e.target.value.trim()))} />
      </label>
    </section>
  );
}

/** A button that asks once more before it does something that can not be undone. */
function Confirm({ label, done, run }: { label: string; done: string; run: () => void }) {
  const [stage, setStage] = useState<'idle' | 'ask' | 'done'>('idle');
  return (
    <span>
      <span role="status">{stage === 'done' ? done : ''}</span>
      {stage === 'done' ? null : stage === 'ask' ? (
    <span className="confirm" role="group" aria-label={label}>
      <span>Sure? This can’t be undone.</span>
      <button className="danger" onClick={() => (run(), setStage('done'))}>
        Yes, {label.toLowerCase()}
      </button>
      <button className="secondary" autoFocus onClick={() => setStage('idle')}>
        Keep it
      </button>
    </span>
      ) : (
        <button className="secondary" onClick={() => setStage('ask')}>
          {label}
        </button>
      )}
    </span>
  );
}

function Data() {
  return (
    <section className="panel" aria-labelledby="data-h">
      <h2 id="data-h">Your data</h2>
      <p className="meta">Everything stays on this PC: imported songs, music links, backing tracks, scores, your range, delay and settings.</p>
      <div className="stack">
        <Confirm label="Clear score history" done="Score history cleared." run={() => store.set('kc.history', '{}')} />
        <Confirm label="Delete imported songs" done="Imported songs deleted." run={() => {
            const gone = loadUserSongs();
            saveUserSongs([]);
            for (const s of gone) forgetMusic(s.id); // their links and backing audio go too
          }}
        />
        <Confirm
          label="Reset everything"
          done="Everything reset."
          run={() => {
            for (const k of ['kc.history', 'kc.songs', 'kc.range', 'kc.latency', 'kc.settings', 'kc.name', 'kc.partyUrl', 'kc.pilotBest']) store.remove(k);
            // Links, backing details and the backing audio; reload only once the audio database is really gone.
            void clearMusic().then(() => location.reload());
          }}
        />
      </div>
    </section>
  );
}
